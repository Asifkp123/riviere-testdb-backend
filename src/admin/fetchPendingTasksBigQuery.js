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
  console.error("Error initializing BigQuery client in fetchPendingTasksBigQuery:", err);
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
 * Endpoint handler to fetch Customer Care Pending Tasks via BigQuery.
 * Replaces high-volume Firestore reads from CUSTOMER_CARE_PENDING_TASKS and CUSTOMER_CARE_LOGS.
 */
async function fetchPendingTasksBigQuery(req, res) {
  try {
    const rawCallType = (req.query.callType || req.body?.callType || "ALL").trim();
    let callType = rawCallType;
    if (callType === "All") callType = "ALL";

    const searchText = (req.query.searchText || req.body?.searchText || "").trim();
    const productId = (req.query.productId || req.body?.productId || "").trim();
    const complaintTypeId = (req.query.complaintTypeId || req.body?.complaintTypeId || "").trim();
    const rawStartDate = req.query.startDate || req.body?.startDate || null;
    const rawEndDate = req.query.endDate || req.body?.endDate || null;
    const region = (req.query.region || req.body?.region || "").trim();
    const channel = (req.query.channel || req.body?.channel || "").trim();
    const agent = (req.query.agent || req.body?.agent || "").trim();
    const route = (req.query.route || req.body?.route || "").trim();
    const status = (req.query.status || req.body?.status || "").trim();
    const userID = (req.query.userID || req.body?.userID || "Unknown").trim();

    const page = parseInt(req.query.page || req.body?.page || 0, 10);
    const pageSize = parseInt(req.query.pageSize || req.body?.pageSize || 50, 10);
    const offset = Math.max(0, page * pageSize);

    const startDateIso = parseToIsoUtc(rawStartDate);
    const endDateIso = parseToIsoUtc(rawEndDate);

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
      WITH latest_pending AS (
        SELECT
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM \`${T_PENDING}\`
      ),
      latest_logs AS (
        SELECT
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM \`${T_LOGS}\`
      ),
      unified_source AS (
        SELECT document_id, data, operation, 'PENDING' AS source_type
        FROM latest_pending
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
          AND UPPER(@callType) NOT IN ('CANCELLED', 'RESCHEDULED')

        UNION ALL

        SELECT document_id, data, operation, 'LOGS' AS source_type
        FROM latest_logs
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
          AND UPPER(@callType) IN ('CANCELLED', 'RESCHEDULED')
      ),
      filtered_base AS (
        SELECT
          document_id,
          data,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64)),
            SAFE_CAST(JSON_VALUE(data, '$.SHIFTING_DATE') AS TIMESTAMP),
            SAFE_CAST(JSON_VALUE(data, '$.RETURN_DATE') AS TIMESTAMP),
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))
          ) AS EFFECTIVE_DATE_TS
        FROM unified_source
        WHERE
          (
            (UPPER(@callType) = 'CANCELLED' AND (
              UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'PHONEORDER'
              AND UPPER(TRIM(JSON_VALUE(data, '$.PHONE_ORDER_STATUS'))) = 'CANCELLED'
              AND (JSON_VALUE(data, '$.CANCELLED_BY_DESIGNATION') IS NULL OR JSON_VALUE(data, '$.CANCELLED_BY_DESIGNATION') != 'Customer Care')
            ))
            OR
            (UPPER(@callType) = 'RESCHEDULED' AND (
              JSON_VALUE(data, '$.CALLED_STATUS') = 'Rescheduled'
            ))
            OR
            (UPPER(@callType) = 'PHONEORDER' AND (
              UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'PHONEORDER'
              AND UPPER(TRIM(JSON_VALUE(data, '$.PHONE_ORDER_STATUS'))) = 'PENDING'
            ))
            OR
            (UPPER(@callType) IN ('ALL', '') AND (
              JSON_VALUE(data, '$.CALL_TYPE') IS NOT NULL
              AND TRIM(JSON_VALUE(data, '$.CALL_TYPE')) != ''
              AND (
                (
                  UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'PHONEORDER'
                  AND (JSON_VALUE(data, '$.PHONE_ORDER_STATUS') IS NULL OR TRIM(JSON_VALUE(data, '$.PHONE_ORDER_STATUS')) = '' OR UPPER(TRIM(JSON_VALUE(data, '$.PHONE_ORDER_STATUS'))) = 'PENDING')
                )
                OR
                (
                  UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'CALL_BACK'
                  AND (
                    JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') IS NULL
                    OR JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') = 'null'
                    OR JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') = '[]'
                    OR EXISTS (
                      SELECT 1 
                      FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SPECIFIED_ASSIGNED_ID')) AS elem
                      WHERE JSON_VALUE(elem) = @userID OR TRIM(CAST(elem AS STRING), '"') = @userID
                    )
                  )
                )
                OR
                (
                  UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) NOT IN ('PHONEORDER', 'CALL_BACK')
                )
              )
            ))
            OR
            (UPPER(@callType) = 'CALL_BACK' AND (
              UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'CALL_BACK'
              AND (
                JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') IS NULL
                OR JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') = 'null'
                OR JSON_QUERY(data, '$.SPECIFIED_ASSIGNED_ID') = '[]'
                OR EXISTS (
                  SELECT 1 
                  FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SPECIFIED_ASSIGNED_ID')) AS elem
                  WHERE JSON_VALUE(elem) = @userID OR TRIM(CAST(elem AS STRING), '"') = @userID
                )
              )
            ))
            OR
            (
              UPPER(@callType) NOT IN ('ALL', '', 'CANCELLED', 'RESCHEDULED', 'PHONEORDER', 'CALL_BACK')
              AND UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = UPPER(@callType)
            )
          )
          AND (@searchText = '' OR EXISTS (
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SEARCHABLE_FIELD')) AS sf
            WHERE LOWER(TRIM(CAST(sf AS STRING), '"')) LIKE CONCAT('%', LOWER(@searchText), '%')
          ) OR LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.NAME'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.PHONE'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) LIKE CONCAT('%', LOWER(@searchText), '%'))
          AND (@channel = '' OR @channel = 'Channel' OR JSON_VALUE(data, '$.SELECTED_CHANNEL') = CASE WHEN @channel = 'Wati' THEN 'WhatsApp' ELSE @channel END)
          AND (@productId = '' OR @productId = 'Product' OR EXISTS (
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCTS_IDS')) AS pid
            WHERE TRIM(CAST(pid AS STRING), '"') = @productId
          ))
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
          AND (@agent = '' OR @agent = 'Agent' OR JSON_VALUE(data, '$.ADDED_BY_NAME') = @agent)
          AND (@region = '' OR @region = 'Select Region' OR @region = 'Region' OR JSON_VALUE(data, '$.REGION') = @region)
          AND (@route = '' OR @route = 'Select Route' OR @route = 'Route' OR (
            CASE WHEN UPPER(@callType) = 'SHIFT_LOCATION' THEN JSON_VALUE(data, '$.SHIFTED_ROUTE') ELSE COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE')) END = @route
          ))
          AND (@complaintTypeId = '' OR @complaintTypeId = 'Complaint' OR JSON_VALUE(data, '$.MAIN_ISSUE_ID') = @complaintTypeId)
      ),
      filtered_docs AS (
        SELECT *
        FROM filtered_base
        WHERE (@status = '' OR @status = 'Status' OR UPPER(JSON_VALUE(data, '$.CALLED_STATUS')) = UPPER(@status))
      )
      SELECT
        (SELECT COUNT(1) FROM filtered_base) AS total_count,
        (SELECT COUNTIF(
          UPPER(COALESCE(TRIM(JSON_VALUE(data, '$.CALLED_STATUS')), 'PENDING')) IN ('PENDING', 'RESCHEDULED')
          OR (JSON_VALUE(data, '$.CALLED_STATUS') IS NULL AND (JSON_VALUE(data, '$.CUSTOMER_STATUS') IS NULL OR UPPER(TRIM(JSON_VALUE(data, '$.CUSTOMER_STATUS'))) = 'PENDING'))
        ) FROM filtered_base) AS pending_count,
        (SELECT COUNTIF(
          UPPER(TRIM(JSON_VALUE(data, '$.CALLED_STATUS'))) = 'ATTENDING'
          OR UPPER(TRIM(JSON_VALUE(data, '$.CUSTOMER_STATUS'))) = 'ATTENDING'
        ) FROM filtered_base) AS attending_count,
        (SELECT COUNTIF(
          UPPER(TRIM(JSON_VALUE(data, '$.CALLED_STATUS'))) IN ('COMPLETED', 'VERIFIED', 'RESOLVED', 'ACTIVE')
          OR UPPER(TRIM(JSON_VALUE(data, '$.CUSTOMER_STATUS'))) IN ('COMPLETED', 'VERIFIED', 'RESOLVED', 'ACTIVE')
        ) FROM filtered_base) AS completed_count,
        document_id,
        data,
        EFFECTIVE_DATE_TS
      FROM filtered_docs
      ORDER BY EFFECTIVE_DATE_TS ASC NULLS LAST, document_id ASC
      LIMIT @pageSize OFFSET @offset
    `;

    const options = {
      query: sqlQuery,
      params: {
        callType: callType || "",
        searchText: searchText || "",
        productId: productId || "",
        complaintTypeId: complaintTypeId || "",
        startDate: startDateIso || "",
        endDate: endDateIso || "",
        region: region || "",
        channel: channel || "",
        agent: agent || "",
        route: route || "",
        status: status || "",
        userID: userID || "Unknown",
        pageSize: pageSize,
        offset: offset,
      },
    };

    const [rows] = await bigquery.query(options);
    const totalCount = rows.length > 0 ? Number(rows[0].total_count || 0) : 0;
    const pendingCount = rows.length > 0 ? Number(rows[0].pending_count || 0) : 0;
    const attendingCount = rows.length > 0 ? Number(rows[0].attending_count || 0) : 0;
    const completedCount = rows.length > 0 ? Number(rows[0].completed_count || 0) : 0;

    const docs = rows.map((row) => {
      let docData = {};
      if (typeof row.data === "string") {
        try {
          docData = JSON.parse(row.data);
        } catch (e) {
          console.error("Error parsing JSON data for doc:", row.document_id, e);
        }
      } else if (typeof row.data === "object" && row.data !== null) {
        docData = row.data;
      }
      docData.id = row.document_id;
      docData.document_id = row.document_id;
      docData.objectID = row.document_id;
      if (!docData.EFFECTIVE_DATE && row.EFFECTIVE_DATE_TS) {
        docData.EFFECTIVE_DATE = typeof row.EFFECTIVE_DATE_TS === "object" && row.EFFECTIVE_DATE_TS.value
          ? row.EFFECTIVE_DATE_TS.value
          : row.EFFECTIVE_DATE_TS;
      }
      return docData;
    });

    return res.status(200).json({
      success: true,
      count: totalCount,
      pendingCount: pendingCount,
      attendingCount: attendingCount,
      completedCount: completedCount,
      data: docs,
    });
  } catch (error) {
    console.error("Error in fetchPendingTasksBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch pending tasks from BigQuery",
    });
  }
}

module.exports = { fetchPendingTasksBigQuery };
