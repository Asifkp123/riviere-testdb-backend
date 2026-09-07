const { bigquery } = require("../bigquery");

function pad2(n) {
  return n.toString().padStart(2, "0");
}

function toDateObj(input) {
  if (!input) return null;
  if (input instanceof Date) return input;
  if (typeof input.toDate === "function") return input.toDate();
  const d = new Date(input);
  return isNaN(d.getTime()) ? null : d;
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_LOGS = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog\``;

const COMPLAINT_CALL_TYPES = [
  "TICKET",
  "QUALITY",
  "SERVICE ISSUE",
  "EQUIPMENT ISSUE",
  "SUPPORT AGENT",
  "REPLACEMENT",
  "OTHER",
  "COMPLAINT",
  "CUSTOMER COMPLAINT",
  "MAINTENANCE"
];

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.complaintType]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.status]
 * @param {string} [params.location]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 * @param {boolean} [params.isIndividual]
 * @param {boolean} [params.exactMatch]
 */
async function fetchComplaintReportBigQuery({
  startDate,
  endDate,
  regionQuery,
  routeQuery,
  customerTypeQuery,
  complaintType,
  staffType,
  staffName,
  status,
  serviceStatus,
  location,
  buildingName,
  buildingNumber,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
  isIndividual = false,
  exactMatch = false,
}) {
  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(pageSize, 50));
  const offset = currentPage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  const timestampLimit = "2020-01-01 00:00:00 UTC";

  // 1. DATE RANGE
  if (startDate && endDate) {
    const start = toDateObj(startDate);
    const end = toDateObj(endDate);
    if (start && end) {
      const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
      const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

      const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
      const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

      const startTimestampSeconds = Math.floor(startMillis / 1000);
      const endTimestampSeconds = Math.floor(endMillis / 1000);

      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      dynamicFilters += ` AND (
        (JSON_VALUE(data, '$.CREATED_AT_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.TIME_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.CREATED_AT._seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) <= @endTimestampSeconds)
        OR 
        (JSON_VALUE(data, '$.CREATED_AT') IS NOT NULL AND 
         JSON_VALUE(data, '$.CREATED_AT') >= @startOfDay AND 
         JSON_VALUE(data, '$.CREATED_AT') <= @endOfDay)
        OR
        (JSON_VALUE(data, '$.DATE') IS NOT NULL AND 
         JSON_VALUE(data, '$.DATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.DATE') <= @endDateStr)
      )`;

      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
      queryParams.startTimestampSeconds = startTimestampSeconds;
      queryParams.endTimestampSeconds = endTimestampSeconds;
      queryParams.startOfDay = startOfDay;
      queryParams.endOfDay = endOfDay;
      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
    }
  }

  // 2. REGION
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.REGION')) = LOWER(@regionQuery) OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_REGION')) = LOWER(@regionQuery) OR
      LOWER(JSON_VALUE(data, '$.region')) = LOWER(@regionQuery)
    )`;
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. ROUTE
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
      JSON_VALUE(data, '$.ROUTE') = @routeQuery OR
      JSON_VALUE(data, '$.route') = @routeQuery OR
      JSON_VALUE(data, '$.routeNumber') = @routeQuery
    )`;
    queryParams.routeQuery = routeQuery.trim();
  }

  // 4. CUSTOMER TYPE
  if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerTypeQuery) OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_TYPE')) = LOWER(@customerTypeQuery) OR
      LOWER(JSON_VALUE(data, '$.customerType')) = LOWER(@customerTypeQuery)
    )`;
    queryParams.customerTypeQuery = customerTypeQuery.trim();
  }

  // 5. COMPLAINT TYPE / CATEGORY
  if (complaintType && complaintType !== "Complaint Type" && complaintType !== "Complaint" && complaintType !== "All" && complaintType.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SUB_ISSUE'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SUB_DETAILS_ISSUE'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.COMPLAINT_TITLE'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.COMPLAINT_CATEGORY'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE_ID'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.complaintCategory'), '')) LIKE @complaintTypePattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '')) LIKE @complaintTypePattern
    )`;
    queryParams.complaintTypePattern = `%${complaintType.trim().toLowerCase()}%`;
  }

  // 6. STAFF TYPE / ASSIGNED STAFF ROLE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    dynamicFilters += ` AND (
      UPPER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = @staffType OR
      UPPER(JSON_VALUE(data, '$.ASSIGNED_TO')) = @staffType OR
      UPPER(JSON_VALUE(data, '$.ROLE')) = @staffType OR
      UPPER(JSON_VALUE(data, '$.staff')) = @staffType OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ADDED_ADMIN_TYPE')) AS st
        WHERE UPPER(TRIM(CAST(st AS STRING), '"')) = @staffType
      )
    )`;
    queryParams.staffType = staffType.trim().toUpperCase();
  }

  // 7. STAFF NAME / SALES EXECUTIVE
  if (staffName && staffName !== "Staff" && staffName !== "Staff Name" && staffName !== "All" && staffName.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.STAFF_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.salesExecutive')) = LOWER(@staffName) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ASSIGNED_STAFF_NAME')) AS asn
        WHERE LOWER(TRIM(CAST(asn AS STRING), '"')) = LOWER(@staffName)
      )
    )`;
    queryParams.staffName = staffName.trim();
  }

  // 8. STATUS / CALL TYPE STATUS / COMPLAINT STATUS
  const effectiveStatus = status || serviceStatus;
  if (effectiveStatus && effectiveStatus !== "Status" && effectiveStatus !== "Service Status" && effectiveStatus !== "All" && effectiveStatus.trim().length > 0) {
    dynamicFilters += ` AND (
      UPPER(COALESCE(JSON_VALUE(data, '$.COMPLAINT_STATUS'), '')) = @status OR
      UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) = @status OR
      UPPER(COALESCE(JSON_VALUE(data, '$.CALL_TYPE_STATUS'), '')) = @status OR
      UPPER(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), '')) = @status OR
      UPPER(COALESCE(JSON_VALUE(data, '$.ACKNOWLEDGMENT_STATUS'), '')) = @status OR
      UPPER(COALESCE(JSON_VALUE(data, '$.status'), '')) = @status
    )`;
    queryParams.status = effectiveStatus.trim().toUpperCase();
  }

  // 9. LOCATION
  if (location && location.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @locationPattern";
    queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
  }

  // 10. BUILDING NAME
  if (buildingName && buildingName.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @buildingNamePattern";
    queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
  }

  // 11. BUILDING NUMBER
  if (buildingNumber && buildingNumber.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @buildingNumberPattern";
    queryParams.buildingNumberPattern = `%${buildingNumber.trim().toLowerCase()}%`;
  }

  // 12. SEARCH QUERY / INDIVIDUAL
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      dynamicFilters += ` AND (
        LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.TICKET_ID')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.ORDER_NUMBER')) = @exactQuery
      )`;
      queryParams.exactQuery = cleanQuery;
    } else {
      dynamicFilters += ` AND (
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.TICKET_ID'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) LIKE @queryPattern OR
        EXISTS(
          SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ASSIGNED_STAFF_NAME')) AS asn
          WHERE LOWER(CAST(asn AS STRING)) LIKE @queryPattern
        ) OR
        EXISTS(
          SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SEARCHABLE_FIELD')) AS sf
          WHERE LOWER(JSON_VALUE(sf)) LIKE @queryPattern
        )
      )`;
      queryParams.queryPattern = `%${cleanQuery}%`;
    }
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestLogs AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_LOGS}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND (
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) IN ('TICKET', 'QUALITY', 'SERVICE ISSUE', 'EQUIPMENT ISSUE', 'SUPPORT AGENT', 'REPLACEMENT', 'OTHER', 'COMPLAINT', 'CUSTOMER COMPLAINT', 'MAINTENANCE')
          OR JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL
          OR JSON_VALUE(data, '$.COMPLAINT_BRIEF') IS NOT NULL
          OR JSON_VALUE(data, '$.TICKET_ID') IS NOT NULL
        )
        ${dynamicFilters}
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    ),
    TotalCount AS (
      SELECT COUNT(1) AS total_count FROM LatestLogs
    )
    SELECT 
      L.document_id,
      L.data,
      T.total_count
    FROM LatestLogs L
    CROSS JOIN TotalCount T
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(L.data, '$.TIME_MILLIS') AS INT64),
      0
    ) DESC
    ${paginationClause}
  `;

  const bqOptions = {
    query: query,
    params: queryParams,
  };

  const [rows] = await bigquery.query(bqOptions);

  let totalCount = 0;
  const resultList = [];

  for (const row of rows) {
    if (totalCount === 0 && row.total_count) {
      totalCount = Number(row.total_count) || 0;
    }
    if (!row.data) continue;
    try {
      const dataObj = JSON.parse(row.data);
      dataObj.id = row.document_id;
      dataObj.objectID = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing complaint report row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport && offset > 0) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_LOGS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND (
            UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) IN ('TICKET', 'QUALITY', 'SERVICE ISSUE', 'EQUIPMENT ISSUE', 'SUPPORT AGENT', 'REPLACEMENT', 'OTHER', 'COMPLAINT', 'CUSTOMER COMPLAINT', 'MAINTENANCE')
            OR JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL
            OR JSON_VALUE(data, '$.COMPLAINT_BRIEF') IS NOT NULL
            OR JSON_VALUE(data, '$.TICKET_ID') IS NOT NULL
          )
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      )
    `;
    const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
    if (countRows.length > 0) {
      totalCount = Number(countRows[0].total_count) || 0;
    }
  }

  const totalPages = Math.ceil(totalCount / limit);

  return {
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
  };
}

module.exports = fetchComplaintReportBigQuery;
