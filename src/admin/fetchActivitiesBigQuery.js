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
  console.error("Error initializing BigQuery client in fetchActivitiesBigQuery:", err);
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
 * Endpoint handler to fetch Customer Care activity documents via BigQuery.
 * Replaces high volume Firestore reads from CUSTOMER_CARE_LOGS collection.
 */
async function fetchActivitiesBigQuery(req, res) {
  try {
    const callType = (req.query.callType || req.body?.callType || "ALL").trim();
    const searchText = (req.query.searchText || req.body?.searchText || "").trim();
    const productId = (req.query.productId || req.body?.productId || "").trim();
    const complaintTypeId = (req.query.complaintTypeId || req.body?.complaintTypeId || "").trim();
    const rawStartDate = req.query.startDate || req.body?.startDate || null;
    const rawEndDate = req.query.endDate || req.body?.endDate || null;
    const region = (req.query.region || req.body?.region || "").trim();
    const channel = (req.query.channel || req.body?.channel || "").trim();
    const agent = (req.query.agent || req.body?.agent || "").trim();
    const addedBy = (req.query.addedBy || req.body?.addedBy || "").trim();
    const route = (req.query.route || req.body?.route || "").trim();
    const complaint = (req.query.complaint || req.body?.complaint || "").trim();
    const status = (req.query.status || req.body?.status || "").trim();
    const acknowledgment = (req.query.acknowledgment || req.body?.acknowledgment || "").trim();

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
      WITH latest_logs AS (
        SELECT
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM \`${T_LOGS}\`
      ),
      filtered_logs AS (
        SELECT
          document_id,
          data,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
          ) AS EFFECTIVE_TS
        FROM latest_logs
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
          AND (
            (@callType = 'ALL' AND (
              COALESCE(UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))), '') != 'MARK VACATION'
              OR (UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'MARK VACATION' AND UPPER(TRIM(JSON_VALUE(data, '$.VACATION_STATUS'))) = 'ON_VACATION')
            ))
            OR (@callType IN ('Pending', '') AND TRUE)
            OR (@callType = 'MARK VACATION' AND (
              UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'MARK VACATION' AND UPPER(TRIM(JSON_VALUE(data, '$.VACATION_STATUS'))) = 'ON_VACATION'
            ))
            OR (@callType NOT IN ('ALL', 'Pending', '', 'MARK VACATION') AND UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = UPPER(@callType))
          )
          AND (@searchText = '' OR EXISTS (
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SEARCHABLE_FIELD')) AS sf
            WHERE LOWER(TRIM(CAST(sf AS STRING), '"')) LIKE CONCAT('%', LOWER(@searchText), '%')
          ) OR LOWER(COALESCE(JSON_VALUE(data, '$.NAME'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.PHONE'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) LIKE CONCAT('%', LOWER(@searchText), '%')
            OR LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) LIKE CONCAT('%', LOWER(@searchText), '%'))
          AND (@productId = '' OR @productId = 'Product' OR EXISTS (
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCTS_IDS')) AS pid
            WHERE TRIM(CAST(pid AS STRING), '"') = @productId
          ))
          AND (@complaintTypeId = '' OR @complaintTypeId = 'Complaint' OR JSON_VALUE(data, '$.MAIN_ISSUE_ID') = @complaintTypeId)
          AND (
            (@callType = 'SHIFT_LOCATION' AND (
              (@startDate IS NULL OR @startDate = '' OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
              ) >= SAFE_CAST(@startDate AS TIMESTAMP) OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.RESCHEDULED_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.RESCHEDULED_DATE._seconds') AS INT64))
              ) >= SAFE_CAST(@startDate AS TIMESTAMP))
              AND
              (@endDate IS NULL OR @endDate = '' OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
              ) <= SAFE_CAST(@endDate AS TIMESTAMP) OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.RESCHEDULED_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.RESCHEDULED_DATE._seconds') AS INT64))
              ) <= SAFE_CAST(@endDate AS TIMESTAMP))
            ))
            OR
            (@callType != 'SHIFT_LOCATION' AND (
              (@startDate IS NULL OR @startDate = '' OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
              ) >= SAFE_CAST(@startDate AS TIMESTAMP))
              AND
              (@endDate IS NULL OR @endDate = '' OR COALESCE(
                SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
                SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
              ) <= SAFE_CAST(@endDate AS TIMESTAMP))
            ))
          )
          AND (@region = '' OR @region = 'Select Region' OR @region = 'Region' OR JSON_VALUE(data, '$.REGION') = @region)
          AND (@channel = '' OR @channel = 'Channel' OR JSON_VALUE(data, '$.SELECTED_CHANNEL') = @channel)
          AND (@agent = '' OR @agent = 'Agent' OR JSON_VALUE(data, '$.ADDED_BY_NAME') = @agent)
          AND (@addedBy = '' OR @addedBy = 'Added By' OR JSON_VALUE(data, '$.ADDED_BY_NAME') = @addedBy)
          AND (@route = '' OR @route = 'Select Route' OR @route = 'Route' OR (
            CASE WHEN @callType = 'SHIFT_LOCATION' THEN JSON_VALUE(data, '$.SHIFTED_ROUTE') ELSE COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE')) END = @route
          ))
          AND (@complaint = '' OR JSON_VALUE(data, '$.ISSUE') = @complaint)
          AND (@status = '' OR @status = 'Status' OR UPPER(CASE
            WHEN UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'PHONEORDER' THEN JSON_VALUE(data, '$.PHONE_ORDER_STATUS')
            WHEN UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) IN ('TICKET', 'OTHERCALL') THEN JSON_VALUE(data, '$.CALL_TYPE_STATUS')
            WHEN UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'SHIFT_LOCATION' THEN JSON_VALUE(data, '$.SHIFTED_STATUS')
            WHEN UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) IN ('NEW CUSTOMER', 'SERVICE_REQUEST', 'NEW_CONNECTION') THEN JSON_VALUE(data, '$.CUSTOMER_STATUS')
            WHEN UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'PRODUCT RETURN' THEN JSON_VALUE(data, '$.RETURN_STATUS')
            ELSE NULL
          END) = UPPER(@status))
          AND (@acknowledgment = '' OR @acknowledgment = 'Acknowledgement' OR UPPER(COALESCE(JSON_VALUE(data, '$.ACKNOWLEDGMENT_STATUS'), 'PENDING')) = UPPER(@acknowledgment))
      )
      SELECT
        (SELECT COUNT(1) FROM filtered_logs) AS total_count,
        document_id,
        data,
        EFFECTIVE_TS
      FROM filtered_logs
      ORDER BY EFFECTIVE_TS DESC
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
        addedBy: addedBy || "",
        route: route || "",
        complaint: complaint || "",
        status: status || "",
        acknowledgment: acknowledgment || "",
        pageSize: pageSize,
        offset: offset,
      },
    };

    const [rows] = await bigquery.query(options);
    const totalCount = rows.length > 0 ? Number(rows[0].total_count || 0) : 0;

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
      return docData;
    });

    return res.status(200).json({
      success: true,
      count: totalCount,
      data: docs,
    });
  } catch (error) {
    console.error("Error in fetchActivitiesBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch activities from BigQuery",
    });
  }
}

module.exports = { fetchActivitiesBigQuery };
