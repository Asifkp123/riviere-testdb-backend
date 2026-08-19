const { BigQuery } = require("@google-cloud/bigquery");
const path = require("path");

let bigquery;
try {
  bigquery = new BigQuery({
    projectId: process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4",
    keyFilename: path.join(__dirname, "../serviceAccountKey.json"),
  });
} catch (err) {
  console.error("Error initializing BigQuery client:", err);
}

const DATASET_ID = process.env.BIGQUERY_DATASET_ID || "firestore_export";
const PENDING_TABLE = process.env.BIGQUERY_PENDING_TASKS_TABLE || "CUSTOMER_CARE_PENDING_TASKS_raw_latest";
const LOGS_TABLE = process.env.BIGQUERY_LOGS_TABLE || "CUSTOMER_CARE_LOGS_raw_latest";

/**
 * Endpoint handler to compute pending tasks header count via BigQuery.
 * Prevents thousands of document reads from Firestore while returning
 * exact metrics and maintaining backward compatibility.
 */
async function fetchPendingTasksHeaderCount(req, res) {
  try {
    const userID = req.query.userID || req.body.userID || "Unknown";

    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const sqlQuery = `
      WITH pending_parsed AS (
        SELECT 
          COALESCE(
            SAFE_CAST(CALL_TYPE AS STRING),
            JSON_VALUE(data, '$.CALL_TYPE')
          ) AS CALL_TYPE,
          COALESCE(
            SAFE_CAST(PHONE_ORDER_STATUS AS STRING),
            JSON_VALUE(data, '$.PHONE_ORDER_STATUS')
          ) AS PHONE_ORDER_STATUS,
          COALESCE(
            SAFE_CAST(CALLED_STATUS AS STRING),
            JSON_VALUE(data, '$.CALLED_STATUS')
          ) AS CALLED_STATUS,
          COALESCE(
            SPECIFIED_ASSIGNED_ID,
            JSON_QUERY_ARRAY(data, '$.SPECIFIED_ASSIGNED_ID')
          ) AS SPECIFIED_ASSIGNED_ID
        FROM \`${bigquery.projectId}.${DATASET_ID}.${PENDING_TABLE}\`
      ),
      logs_parsed AS (
        SELECT
          COALESCE(
            SAFE_CAST(CALL_TYPE AS STRING),
            JSON_VALUE(data, '$.CALL_TYPE')
          ) AS CALL_TYPE,
          COALESCE(
            SAFE_CAST(PHONE_ORDER_STATUS AS STRING),
            JSON_VALUE(data, '$.PHONE_ORDER_STATUS')
          ) AS PHONE_ORDER_STATUS,
          COALESCE(
            SAFE_CAST(CANCELLED_BY_DESIGNATION AS STRING),
            JSON_VALUE(data, '$.CANCELLED_BY_DESIGNATION')
          ) AS CANCELLED_BY_DESIGNATION,
          COALESCE(
            SAFE_CAST(CALLED_STATUS AS STRING),
            JSON_VALUE(data, '$.CALLED_STATUS')
          ) AS CALLED_STATUS
        FROM \`${bigquery.projectId}.${DATASET_ID}.${LOGS_TABLE}\`
      )
      SELECT
        COUNTIF(CALL_TYPE = 'MARK VACATION') AS count_MARK_VACATION,
        COUNTIF(CALL_TYPE = 'TICKET') AS count_TICKET,
        COUNTIF(CALL_TYPE = 'OTHERCALL') AS count_OTHERCALL,
        COUNTIF(CALL_TYPE = 'SHIFT_LOCATION') AS count_SHIFT_LOCATION,
        COUNTIF(CALL_TYPE = 'EXISTING CUSTOMER') AS count_EXISTING_CUSTOMER,
        COUNTIF(CALL_TYPE = 'SERVICE_REQUEST') AS count_SERVICE_REQUEST,
        COUNTIF(CALL_TYPE = 'CANCELLED_ORDER') AS count_CANCELLED_ORDER,
        COUNTIF(CALL_TYPE = 'NEW CUSTOMER') AS count_NEW_CUSTOMER,
        COUNTIF(CALL_TYPE = 'NEW_CONNECTION') AS count_NEW_CONNECTION,
        COUNTIF(CALL_TYPE = 'PRODUCT RETURN') AS count_PRODUCT_RETURN,
        
        COUNTIF(
          CALL_TYPE = 'PHONEORDER' 
          AND (PHONE_ORDER_STATUS IS NULL OR PHONE_ORDER_STATUS NOT IN ('CANCELLED', 'Rescheduled'))
        ) AS count_PHONEORDER,
        
        COUNTIF(
          CALL_TYPE = 'CALL_BACK'
          AND (CALLED_STATUS IS NULL OR CALLED_STATUS != 'Completed')
          AND (
            SPECIFIED_ASSIGNED_ID IS NULL 
            OR ARRAY_LENGTH(SPECIFIED_ASSIGNED_ID) = 0 
            OR @userID IN UNNEST(ARRAY(SELECT JSON_VALUE(x) FROM UNNEST(SPECIFIED_ASSIGNED_ID) AS x))
            OR @userID IN UNNEST(ARRAY(SELECT SAFE_CAST(x AS STRING) FROM UNNEST(SPECIFIED_ASSIGNED_ID) AS x))
          )
        ) AS count_CALL_BACK,

        (
          SELECT COUNTIF(
            CALL_TYPE = 'PHONEORDER' 
            AND PHONE_ORDER_STATUS = 'CANCELLED' 
            AND (CANCELLED_BY_DESIGNATION IS NULL OR CANCELLED_BY_DESIGNATION != 'Customer Care')
          ) FROM logs_parsed
        ) AS cancelledCount,

        (
          SELECT COUNTIF(CALLED_STATUS = 'Rescheduled') FROM logs_parsed
        ) AS rescheduledCount
      FROM pending_parsed
    `;

    const options = {
      query: sqlQuery,
      params: { userID },
    };

    const [rows] = await bigquery.query(options);
    const result = rows[0] || {};

    const callTypeCounts = {
      'MARK VACATION': parseInt(result.count_MARK_VACATION || 0, 10),
      'TICKET': parseInt(result.count_TICKET || 0, 10),
      'OTHERCALL': parseInt(result.count_OTHERCALL || 0, 10),
      'SHIFT_LOCATION': parseInt(result.count_SHIFT_LOCATION || 0, 10),
      'PHONEORDER': parseInt(result.count_PHONEORDER || 0, 10),
      'EXISTING CUSTOMER': parseInt(result.count_EXISTING_CUSTOMER || 0, 10),
      'SERVICE_REQUEST': parseInt(result.count_SERVICE_REQUEST || 0, 10),
      'CALL_BACK': parseInt(result.count_CALL_BACK || 0, 10),
      'CANCELLED_ORDER': parseInt(result.count_CANCELLED_ORDER || 0, 10),
      'NEW CUSTOMER': parseInt(result.count_NEW_CUSTOMER || 0, 10),
      'NEW_CONNECTION': parseInt(result.count_NEW_CONNECTION || 0, 10),
      'PRODUCT RETURN': parseInt(result.count_PRODUCT_RETURN || 0, 10),
    };

    const cancelledCount = parseInt(result.cancelledCount || 0, 10);
    const rescheduledCount = parseInt(result.rescheduledCount || 0, 10);

    callTypeCounts['Cancelled & Rescheduled Phone Orders'] = cancelledCount + rescheduledCount;
    callTypeCounts['Cancelled'] = cancelledCount;
    callTypeCounts['Rescheduled'] = rescheduledCount;

    let totalAssignToCallCenterCount = 0;
    Object.keys(callTypeCounts).forEach((key) => {
      if (
        key !== 'CALL_BACK' &&
        key !== 'CANCELLED_ORDER' &&
        key !== 'Cancelled & Rescheduled Phone Orders'
      ) {
        totalAssignToCallCenterCount += callTypeCounts[key];
      }
    });

    let totalallCount = 0;
    Object.keys(callTypeCounts).forEach((key) => {
      if (
        key !== 'Cancelled' &&
        key !== 'Rescheduled' &&
        key !== 'Cancelled & Rescheduled Phone Orders'
      ) {
        totalallCount += callTypeCounts[key];
      }
    });

    return res.status(200).json({
      success: true,
      data: {
        callTypeCounts,
        totalAssignToCallCenterCount,
        totalallCount,
      },
    });
  } catch (error) {
    console.error("Error in fetchPendingTasksHeaderCount (BigQuery):", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

module.exports = { fetchPendingTasksHeaderCount };
