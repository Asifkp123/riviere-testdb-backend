const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

function pad2(n) {
  return String(n).padStart(2, "0");
}

/**
 * BigQuery-backed replacement for SalesManagerMainProvider.fetchTotalProductSalesAmount
 */
async function fetchTotalProductSalesAmountBigQuery({
  regionId,
  startDate,
  endDate,
  startDateStr,
  endDateStr,
  startString,
  endString,
}) {
  if (!regionId || !startDate || !endDate) {
    throw new Error("regionId, startDate and endDate are required");
  }

  const sDate = new Date(startDate);
  const eDate = new Date(endDate);

  const effStartDateStr =
    startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(startDateStr).trim())
      ? String(startDateStr).trim()
      : `${sDate.getFullYear()}-${pad2(sDate.getMonth() + 1)}-${pad2(sDate.getDate())}`;

  const effEndDateStr =
    endDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(endDateStr).trim())
      ? String(endDateStr).trim()
      : `${eDate.getFullYear()}-${pad2(eDate.getMonth() + 1)}-${pad2(eDate.getDate())}`;

  const effStartString = startString || `${effStartDateStr} 00:00:00`;
  const effEndString = endString || `${effEndDateStr} 23:59:59`;

  const query = `
    SELECT
      COALESCE(SUM(SAFE_CAST(JSON_VALUE(raw_data, '$.SALES_AMOUNT_TOTAL_ONLY') AS FLOAT64)), 0.0) AS totalSalesAmount
    FROM ${T_BILLS}
    WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                        AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
      AND JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
      AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') IS NOT NULL
      AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') >= @startString
      AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') <= @endString
  `;

  const [job] = await bigquery.createQueryJob({
    query,
    params: {
      regionId: String(regionId),
      startDateStr: effStartDateStr,
      endDateStr: effEndDateStr,
      startString: effStartString,
      endString: effEndString,
    },
  });

  const [rows] = await job.getQueryResults();
  const totalSalesAmount = rows && rows.length > 0 ? Number(rows[0].totalSalesAmount || 0) : 0.0;

  return { totalSalesAmount };
}

module.exports = { fetchTotalProductSalesAmountBigQuery };
