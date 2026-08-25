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
  console.error("Error initializing BigQuery client in fetchCancelledOrdersStatusCounts:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS =
  process.env.BIGQUERY_LOGS_TABLE ||
  `${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog`;

/**
 * Endpoint handler to fetch cancelled orders status counts via BigQuery.
 * Computes pending, attending, completed, and total counts for cancelled phone orders.
 */
async function fetchCancelledOrdersStatusCounts(req, res) {
  try {
    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const sqlQuery = `
      WITH logs_parsed AS (
        SELECT
          JSON_VALUE(data, '$.CALL_TYPE') AS CALL_TYPE,
          JSON_VALUE(data, '$.PHONE_ORDER_STATUS') AS PHONE_ORDER_STATUS,
          JSON_VALUE(data, '$.CANCELLED_BY_DESIGNATION') AS CANCELLED_BY_DESIGNATION,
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
          CALL_TYPE = 'PHONEORDER'
          AND PHONE_ORDER_STATUS = 'CANCELLED'
          AND (CANCELLED_BY_DESIGNATION IS NULL OR CANCELLED_BY_DESIGNATION != 'Customer Care')
          AND CALLED_STATUS = 'Pending'
        ) AS cancelledOrders_PendingCount,

        COUNTIF(
          CALL_TYPE = 'PHONEORDER'
          AND PHONE_ORDER_STATUS = 'CANCELLED'
          AND (CANCELLED_BY_DESIGNATION IS NULL OR CANCELLED_BY_DESIGNATION != 'Customer Care')
          AND CALLED_STATUS = 'Attending'
        ) AS cancelledOrders_AttendingCount,

        COUNTIF(
          CALL_TYPE = 'PHONEORDER'
          AND PHONE_ORDER_STATUS = 'CANCELLED'
          AND (CANCELLED_BY_DESIGNATION IS NULL OR CANCELLED_BY_DESIGNATION != 'Customer Care')
          AND CALLED_STATUS = 'Completed'
        ) AS cancelledOrders_CompletedCount,

        COUNTIF(
          CALL_TYPE = 'PHONEORDER'
          AND PHONE_ORDER_STATUS = 'CANCELLED'
          AND (CANCELLED_BY_DESIGNATION IS NULL OR CANCELLED_BY_DESIGNATION != 'Customer Care')
        ) AS cancelledOrders_TotalCount
      FROM logs_parsed
    `;

    const options = {
      query: sqlQuery,
    };

    const [rows] = await bigquery.query(options);
    const result = rows[0] || {};

    const cancelledOrders_PendingCount = parseInt(result.cancelledOrders_PendingCount || 0, 10);
    const cancelledOrders_AttendingCount = parseInt(result.cancelledOrders_AttendingCount || 0, 10);
    const cancelledOrders_CompletedCount = parseInt(result.cancelledOrders_CompletedCount || 0, 10);
    const cancelledOrders_TotalCount = parseInt(result.cancelledOrders_TotalCount || 0, 10);

    return res.status(200).json({
      success: true,
      data: {
        cancelledOrders_PendingCount,
        cancelledOrders_AttendingCount,
        cancelledOrders_CompletedCount,
        cancelledOrders_TotalCount,
      },
    });
  } catch (error) {
    console.error("Error in fetchCancelledOrdersStatusCounts (BigQuery):", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

module.exports = { fetchCancelledOrdersStatusCounts };
