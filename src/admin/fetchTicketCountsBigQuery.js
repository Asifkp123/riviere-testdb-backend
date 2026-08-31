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
  console.error("Error initializing BigQuery client in fetchTicketCountsBigQuery:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS =
  process.env.BIGQUERY_LOGS_TABLE ||
  `${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog`;

/**
 * Endpoint handler to fetch Ticket counts (Pending and Resolved/Completed) via BigQuery.
 * Replaces high volume Firestore reads from CUSTOMER_CARE_LOGS collection.
 */
async function fetchTicketCountsBigQuery(req, res) {
  try {
    const startDate = req.query.startDate || req.body?.startDate || null;
    const endDate = req.query.endDate || req.body?.endDate || null;

    if (!bigquery) {
      try {
        const { bigquery: sharedBigQuery } = require("../bigquery");
        bigquery = sharedBigQuery;
      } catch (err) {
        console.error("Failed to load shared bigquery:", err);
      }
    }

    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const sqlQuery = `
      WITH latest_logs AS (
        SELECT
          UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) AS CALL_TYPE,
          UPPER(TRIM(JSON_VALUE(data, '$.COMPLAINT_STATUS'))) AS COMPLAINT_STATUS,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
          ) AS EFFECTIVE_DATE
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
          CALL_TYPE = 'TICKET'
          AND COMPLAINT_STATUS = 'PENDING'
          AND (@startDate IS NULL OR @startDate = '' OR EFFECTIVE_DATE >= SAFE_CAST(@startDate AS TIMESTAMP))
          AND (@endDate IS NULL OR @endDate = '' OR EFFECTIVE_DATE <= SAFE_CAST(@endDate AS TIMESTAMP))
        ) AS pendingCount,

        COUNTIF(
          CALL_TYPE = 'TICKET'
          AND COMPLAINT_STATUS = 'COMPLETED'
          AND (@startDate IS NULL OR @startDate = '' OR EFFECTIVE_DATE >= SAFE_CAST(@startDate AS TIMESTAMP))
          AND (@endDate IS NULL OR @endDate = '' OR EFFECTIVE_DATE <= SAFE_CAST(@endDate AS TIMESTAMP))
        ) AS resolvedCount
      FROM latest_logs
    `;

    const options = {
      query: sqlQuery,
      params: {
        startDate: startDate || "",
        endDate: endDate || "",
      },
    };

    const [rows] = await bigquery.query(options);
    const row = rows[0] || {};

    const pendingCount = Number(row.pendingCount || 0);
    const resolvedCount = Number(row.resolvedCount || 0);

    return res.status(200).json({
      success: true,
      pendingCount,
      resolvedCount,
      data: {
        pendingCount,
        resolvedCount,
      },
    });
  } catch (error) {
    console.error("Error in fetchTicketCountsBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch ticket counts from BigQuery",
    });
  }
}

module.exports = { fetchTicketCountsBigQuery };
