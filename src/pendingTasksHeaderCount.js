const { BigQuery } = require("@google-cloud/bigquery");
const path = require("path");
const fs = require("fs");

let bigquery;
try {
  const keyFilePath = path.join(__dirname, "../serviceAccountKey.json");
  const options = {
    projectId: process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4",
  };
  if (fs.existsSync(keyFilePath)) {
    options.keyFilename = keyFilePath;
  }
  bigquery = new BigQuery(options);
} catch (err) {
  console.error("Error initializing BigQuery client in pendingTasksHeaderCount:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_PENDING =
  process.env.BIGQUERY_PENDING_TASKS_TABLE ||
  `${BQ_PROJECT}.CUSTOMER_CARE_PENDING_TASKS.CUSTOMER_CARE_PENDING_TASKS_raw_changelog`;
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
 * Endpoint handler to compute pending tasks header count via BigQuery.
 * Prevents thousands of document reads from Firestore while returning
 * exact metrics and maintaining backward compatibility.
 */
async function fetchPendingTasksHeaderCount(req, res) {
  try {
    const userID = req.query.userID || req.body?.userID || "Unknown";
    const rawStartDate = req.query.startDate || req.body?.startDate || null;
    const rawEndDate = req.query.endDate || req.body?.endDate || null;
    const startDate = parseToIsoUtc(rawStartDate);
    const endDate = parseToIsoUtc(rawEndDate);

    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const pendingQuery = `
      WITH latest_pending AS (
        SELECT
          JSON_VALUE(data, '$.CALL_TYPE') AS call_type,
          JSON_VALUE(data, '$.PHONE_ORDER_STATUS') AS phone_order_status,
          JSON_VALUE(data, '$.CALLED_STATUS') AS called_status,
          JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') AS specified_assigned_id_json,
          data
        FROM (
          SELECT 
            document_id,
            data,
            operation,
            timestamp,
            ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
          FROM \`${T_PENDING}\`
        )
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
          AND (
            @startDate IS NULL OR @startDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
              SAFE_CAST(JSON_VALUE(data, '$.SHIFTING_DATE') AS TIMESTAMP),
              SAFE_CAST(JSON_VALUE(data, '$.RETURN_DATE') AS TIMESTAMP),
              SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
            ) >= SAFE_CAST(@startDate AS TIMESTAMP)
          )
          AND (
            @endDate IS NULL OR @endDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
              SAFE_CAST(JSON_VALUE(data, '$.SHIFTING_DATE') AS TIMESTAMP),
              SAFE_CAST(JSON_VALUE(data, '$.RETURN_DATE') AS TIMESTAMP),
              SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
            ) <= SAFE_CAST(@endDate AS TIMESTAMP)
          )
      )
      SELECT
        COUNTIF(call_type = 'MARK VACATION') AS mark_vacation,
        COUNTIF(call_type = 'TICKET') AS ticket,
        COUNTIF(call_type = 'OTHERCALL') AS othercall,
        COUNTIF(call_type = 'SHIFT_LOCATION') AS shift_location,
        COUNTIF(call_type = 'EXISTING CUSTOMER') AS existing_customer,
        COUNTIF(call_type = 'SERVICE_REQUEST') AS service_request,
        COUNTIF(call_type = 'CANCELLED_ORDER') AS cancelled_order,
        COUNTIF(call_type = 'NEW CUSTOMER') AS new_customer,
        COUNTIF(call_type = 'NEW_CONNECTION') AS new_connection,
        COUNTIF(call_type = 'PRODUCT RETURN') AS product_return,
        COUNTIF(
          call_type = 'PHONEORDER' 
          AND (phone_order_status IS NULL OR phone_order_status NOT IN ('CANCELLED', 'Rescheduled'))
        ) AS phoneorder,
        COUNTIF(
          call_type = 'CALL_BACK'
          AND (called_status IS NULL OR called_status != 'Completed')
          AND (
            specified_assigned_id_json IS NULL
            OR EXISTS (
              SELECT 1 
              FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SPECIFIED_ASSIGNED_ID')) AS elem
              WHERE JSON_VALUE(elem) = @userID OR TRIM(CAST(elem AS STRING), '"') = @userID
            )
          )
        ) AS call_back
      FROM latest_pending;
    `;

    const logsQuery = `
      WITH latest_logs AS (
        SELECT
          JSON_VALUE(data, '$.CALL_TYPE') AS call_type,
          JSON_VALUE(data, '$.PHONE_ORDER_STATUS') AS phone_order_status,
          JSON_VALUE(data, '$.CALLED_STATUS') AS called_status,
          JSON_VALUE(data, '$.CANCELLED_BY_DESIGNATION') AS cancelled_by_designation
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
          AND (
            @startDate IS NULL OR @startDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
              SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
            ) >= SAFE_CAST(@startDate AS TIMESTAMP)
          )
          AND (
            @endDate IS NULL OR @endDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
              SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
            ) <= SAFE_CAST(@endDate AS TIMESTAMP)
          )
      )
      SELECT
        COUNTIF(
          call_type = 'PHONEORDER'
          AND phone_order_status = 'CANCELLED'
          AND (cancelled_by_designation IS NULL OR cancelled_by_designation != 'Customer Care')
        ) AS cancelled_count,
        COUNTIF(called_status = 'Rescheduled') AS rescheduled_count
      FROM latest_logs;
    `;

    const queryOptionsPending = {
      query: pendingQuery,
      params: { userID, startDate: startDate || "", endDate: endDate || "" },
    };

    const queryOptionsLogs = {
      query: logsQuery,
      params: { startDate: startDate || "", endDate: endDate || "" },
    };

    const [[pendingRows], [logsRows]] = await Promise.all([
      bigquery.query(queryOptionsPending),
      bigquery.query(queryOptionsLogs),
    ]);

    const pendingRow = pendingRows[0] || {};
    const logsRow = logsRows[0] || {};

    const cancelledCount = Number(logsRow.cancelled_count || 0);
    const rescheduledCount = Number(logsRow.rescheduled_count || 0);

    const callTypeCounts = {
      "MARK VACATION": Number(pendingRow.mark_vacation || 0),
      "TICKET": Number(pendingRow.ticket || 0),
      "OTHERCALL": Number(pendingRow.othercall || 0),
      "SHIFT_LOCATION": Number(pendingRow.shift_location || 0),
      "PHONEORDER": Number(pendingRow.phoneorder || 0),
      "EXISTING CUSTOMER": Number(pendingRow.existing_customer || 0),
      "SERVICE_REQUEST": Number(pendingRow.service_request || 0),
      "CALL_BACK": Number(pendingRow.call_back || 0),
      "CANCELLED_ORDER": Number(pendingRow.cancelled_order || 0),
      "NEW CUSTOMER": Number(pendingRow.new_customer || 0),
      "NEW_CONNECTION": Number(pendingRow.new_connection || 0),
      "PRODUCT RETURN": Number(pendingRow.product_return || 0),
      "Cancelled & Rescheduled Phone Orders": cancelledCount + rescheduledCount,
      "Cancelled": cancelledCount,
      "Rescheduled": rescheduledCount,
    };

    const totalAssignToCallCenterCount = Object.entries(callTypeCounts)
      .filter(
        ([key]) =>
          key !== "CALL_BACK" &&
          key !== "CANCELLED_ORDER" &&
          key !== "Cancelled & Rescheduled Phone Orders"
      )
      .reduce((sum, [, val]) => sum + val, 0);

    const totalallCount = Object.entries(callTypeCounts)
      .filter(
        ([key]) =>
          key !== "Cancelled" &&
          key !== "Rescheduled" &&
          key !== "Cancelled & Rescheduled Phone Orders"
      )
      .reduce((sum, [, val]) => sum + val, 0);

    return res.status(200).json({
      success: true,
      data: {
        callTypeCounts,
        totalAssignToCallCenterCount,
        totalallCount,
      },
    });
  } catch (error) {
    console.error("Error in fetchPendingTasksHeaderCount:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch pending tasks header count",
    });
  }
}

module.exports = { fetchPendingTasksHeaderCount };
