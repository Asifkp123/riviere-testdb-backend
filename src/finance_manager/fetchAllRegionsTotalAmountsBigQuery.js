const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

function parseDateString(dateStr) {
    if (!dateStr) return new Date();
    if (dateStr instanceof Date) return dateStr;
    if (typeof dateStr.toDate === "function") return dateStr.toDate();
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
        const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? new Date() : d;
}

/**
 * Calculates sum of SALES_AMOUNT_TOTAL_ONLY grouped by REGION directly inside BigQuery.
 * Prevents client browser crashes caused by streaming 850k+ raw Firestore bill docs.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchAllRegionsTotalAmountsBigQuery({ startDate, endDate }) {
    console.log("🚀 Function Started: fetchAllRegionsTotalAmountsBigQuery");
    const startTime = Date.now();

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startDateStr = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())}`;
    const endDateStr = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())}`;

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startMillis = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(endDateObj.getFullYear(), endDateObj.getMonth(), endDateObj.getDate(), 23, 59, 59, 999).getTime();

    const query = `
      SELECT 
        COALESCE(REGION, JSON_VALUE(raw_data, '$.REGION'), 'Unknown') AS regionName,
        SUM(COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.SALES_AMOUNT_TOTAL_ONLY') AS FLOAT64), 0)) AS totalAmount
      FROM ${T_BILLS}
      WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                          AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
        AND (
          (ADDED_BY_DATE_MILLIS > 0 AND ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
          OR (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
        )
      GROUP BY regionName
    `;

    try {
        const [rows] = await bigquery.query({
            query,
            params: { startDateStr, endDateStr, startOfDay, endOfDay, startMillis, endMillis }
        });

        const regionTotalAmounts = {};
        for (const r of rows) {
            const name = (r.regionName || "").toString().trim();
            if (name && name !== 'Unknown') {
                regionTotalAmounts[name] = Number(r.totalAmount || 0);
            }
        }

        console.log(`⚡ [fetchAllRegionsTotalAmountsBigQuery] Fetched ${Object.keys(regionTotalAmounts).length} regions in ${Date.now() - startTime}ms`);
        return regionTotalAmounts;
    } catch (e) {
        console.error("Error in fetchAllRegionsTotalAmountsBigQuery:", e);
        throw e;
    }
}

module.exports = fetchAllRegionsTotalAmountsBigQuery;
