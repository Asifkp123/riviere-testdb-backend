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
  console.error("Error initializing BigQuery client in fetchActivityCountBigQuery:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS =
  process.env.BIGQUERY_LOGS_TABLE ||
  `${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog`;

/**
 * Endpoint handler to fetch Customer Care activity count via BigQuery.
 * Avoids reading high volume of documents from Firestore CUSTOMER_CARE_LOGS collection.
 */
async function fetchActivityCountBigQuery(req, res) {
  try {
    const callType = req.query.callType || req.body?.callType || "ALL";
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
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM \`${T_LOGS}\`
      )
      SELECT
        COUNT(1) AS total_count
      FROM latest_logs
      WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
        AND (
          (@callType = 'ALL' AND (
            JSON_VALUE(data, '$.CALL_TYPE') != 'MARK VACATION'
            OR (JSON_VALUE(data, '$.CALL_TYPE') = 'MARK VACATION' AND JSON_VALUE(data, '$.VACATION_STATUS') = 'ON_VACATION')
          ))
          OR (@callType IN ('Pending', '') AND TRUE)
          OR (@callType = 'MARK VACATION' AND (
            JSON_VALUE(data, '$.CALL_TYPE') = 'MARK VACATION' AND JSON_VALUE(data, '$.VACATION_STATUS') = 'ON_VACATION'
          ))
          OR (@callType NOT IN ('ALL', 'Pending', '', 'MARK VACATION') AND JSON_VALUE(data, '$.CALL_TYPE') = @callType)
        )
        AND (@startDate IS NULL OR @startDate = '' OR COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
          SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
        ) >= SAFE_CAST(@startDate AS TIMESTAMP))
        AND (@endDate IS NULL OR @endDate = '' OR COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
          SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
        ) <= SAFE_CAST(@endDate AS TIMESTAMP))
    `;

    const options = {
      query: sqlQuery,
      params: {
        callType: callType,
        startDate: startDate || "",
        endDate: endDate || "",
      },
    };

    const [rows] = await bigquery.query(options);
    const count = rows.length > 0 ? Number(rows[0].total_count || 0) : 0;

    return res.status(200).json({
      success: true,
      count: count,
    });
  } catch (error) {
    console.error("Error in fetchActivityCountBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch activity count from BigQuery",
    });
  }
}

module.exports = { fetchActivityCountBigQuery };
