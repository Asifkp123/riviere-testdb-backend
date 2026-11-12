const { BigQuery } = require("@google-cloud/bigquery");
const path = require("path");
const fs = require("fs");

let bigquery;
try {
  const keyFilePath = path.join(__dirname, "../../serviceAccountKey.json");
  const options = {
    projectId: process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4",
  };
  if (fs.existsSync(keyFilePath)) {
    options.keyFilename = keyFilePath;
  }
  bigquery = new BigQuery(options);
} catch (err) {
  console.error("Error initializing BigQuery client in fetchRescheduledOrdersStatusCounts:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS =
  process.env.BIGQUERY_LOGS_TABLE ||
  `${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog`;

function parseToIsoUtc(dateVal) {
  if (!dateVal) return null;
  let str = String(dateVal).trim();
  if (!str || str === "null" || str === "undefined") return null;
  let d = new Date(str);
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
}

/**
 * Endpoint handler to fetch rescheduled orders status counts via BigQuery.
 * Computes pending, attending, completed, and total counts for rescheduled orders,
 * with support for optional startDate and endDate filters.
 */
async function fetchRescheduledOrdersStatusCounts(req, res) {
  try {
    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const rawStartDate = req.query.startDate || req.body?.startDate || null;
    const rawEndDate = req.query.endDate || req.body?.endDate || null;
    const startDateIso = parseToIsoUtc(rawStartDate);
    const endDateIso = parseToIsoUtc(rawEndDate);

    const sqlQuery = `
      WITH logs_parsed AS (
        SELECT
          JSON_VALUE(data, '$.CALL_TYPE_STATUS') AS CALL_TYPE_STATUS,
          JSON_VALUE(data, '$.CALLED_STATUS') AS CALLED_STATUS,
          JSON_VALUE(data, '$.CANCELLED_ORDER_STATUS') AS CANCELLED_ORDER_STATUS,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
            SAFE_CAST(JSON_VALUE(data, '$.SHIFTING_DATE') AS TIMESTAMP),
            SAFE_CAST(JSON_VALUE(data, '$.RETURN_DATE') AS TIMESTAMP),
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
          ) AS CREATED_AT_TS
        FROM (
          SELECT 
            document_id,
            data,
            operation,
            timestamp,
            ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
          FROM \`${T_LOGS}\`
        )
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
      ),
      logs_filtered AS (
        SELECT *
        FROM logs_parsed
        WHERE (@startDate = '' OR CREATED_AT_TS >= SAFE_CAST(@startDate AS TIMESTAMP))
          AND (@endDate = '' OR CREATED_AT_TS <= SAFE_CAST(@endDate AS TIMESTAMP))
      )
      SELECT
        COUNTIF(
          CALLED_STATUS = 'Rescheduled'
          AND (CANCELLED_ORDER_STATUS IN ('Pending', 'Rescheduled') OR CANCELLED_ORDER_STATUS IS NULL OR CALLED_STATUS = 'Rescheduled')
        ) AS rescheduledOrders_PendingCount,

        COUNTIF(
          CALLED_STATUS = 'Rescheduled'
          AND CANCELLED_ORDER_STATUS = 'Attending'
        ) AS rescheduledOrders_AttendingCount,

        COUNTIF(
          CALLED_STATUS = 'Rescheduled'
          AND CANCELLED_ORDER_STATUS = 'Completed'
        ) AS rescheduledOrders_CompletedCount,

        COUNTIF(
          CALLED_STATUS = 'Rescheduled'
        ) AS rescheduledOrders_TotalCount
      FROM logs_filtered
    `;

    const options = {
      query: sqlQuery,
      params: {
        startDate: startDateIso || "",
        endDate: endDateIso || "",
      },
    };

    const [rows] = await bigquery.query(options);
    const result = rows[0] || {};

    const rescheduledOrders_PendingCount = parseInt(result.rescheduledOrders_PendingCount || 0, 10);
    const rescheduledOrders_AttendingCount = parseInt(result.rescheduledOrders_AttendingCount || 0, 10);
    const rescheduledOrders_CompletedCount = parseInt(result.rescheduledOrders_CompletedCount || 0, 10);
    const rescheduledOrders_TotalCount = parseInt(result.rescheduledOrders_TotalCount || 0, 10);

    return res.status(200).json({
      success: true,
      data: {
        rescheduledOrders_PendingCount,
        rescheduledOrders_AttendingCount,
        rescheduledOrders_CompletedCount,
        rescheduledOrders_TotalCount,
      },
    });
  } catch (error) {
    console.error("Error in fetchRescheduledOrdersStatusCounts (BigQuery):", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

module.exports = { fetchRescheduledOrdersStatusCounts };
