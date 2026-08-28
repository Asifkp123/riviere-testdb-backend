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

/**
 * Endpoint handler to fetch rescheduled orders status counts via BigQuery.
 * Computes pending, attending, completed, and total counts for rescheduled orders.
 */
async function fetchRescheduledOrdersStatusCounts(req, res) {
  try {
    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const sqlQuery = `
      WITH latest_logs AS (
        SELECT
          JSON_VALUE(data, '$.CALL_TYPE_STATUS') AS CALL_TYPE_STATUS,
          JSON_VALUE(data, '$.CALLED_STATUS') AS CALLED_STATUS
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
      )
      SELECT
        COUNTIF(
          CALL_TYPE_STATUS = 'RESCHEDULED'
          AND CALLED_STATUS IN ('Pending', 'Rescheduled')
        ) AS rescheduledOrders_PendingCount,

        COUNTIF(
          CALL_TYPE_STATUS = 'RESCHEDULED'
          AND CALLED_STATUS = 'Attending'
        ) AS rescheduledOrders_AttendingCount,

        COUNTIF(
          CALL_TYPE_STATUS = 'RESCHEDULED'
          AND CALLED_STATUS = 'Completed'
        ) AS rescheduledOrders_CompletedCount,

        COUNTIF(
          CALL_TYPE_STATUS = 'RESCHEDULED'
        ) AS rescheduledOrders_TotalCount
      FROM latest_logs
    `;

    const options = {
      query: sqlQuery,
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
