const { bigquery: defaultBigQuery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_DSR_CLEARANCE = `\`${BQ_PROJECT}.DSR_CLEARANCE_REQUESTS.DSR_CLEARANCE_REQUESTS_raw_changelog\``;

// In-memory LRU cache for DSR Clearance Report results (TTL: 60 seconds)
const dsrClearanceCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getDsrClearanceCache(key) {
  const entry = dsrClearanceCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    dsrClearanceCache.delete(key);
    return null;
  }
  return entry.data;
}

function setDsrClearanceCache(key, data) {
  if (dsrClearanceCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = dsrClearanceCache.keys().next().value;
    dsrClearanceCache.delete(oldestKey);
  }
  dsrClearanceCache.set(key, { data, timestamp: Date.now() });
}

function clearDsrClearanceCache() {
  dsrClearanceCache.clear();
}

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

/**
 * Fetch DSR Clearance Report from BigQuery with full filtering and pagination.
 */
async function fetchDsrClearanceReportBigQuery(arg1, arg2) {
  let bigquery = defaultBigQuery;
  let filters = {};

  if (arg1 && typeof arg1.query === "function") {
    bigquery = arg1;
    filters = arg2 || {};
  } else if (arg1 && typeof arg1 === "object") {
    filters = arg1;
    if (arg2 && typeof arg2.query === "function") {
      bigquery = arg2;
    }
  }

  const {
    limit = 50,
    pageSize,
    page = 0,
    currentPage,
    fromDate,
    toDate,
    startDate,
    endDate,
    regionQuery,
    region,
    routeQuery,
    routeNumber,
    route,
    statusQuery,
    status,
    selectedStaff,
    staffName,
    staff,
    salesExecutiveQuery,
    customerName,
    customerTypeQuery,
    customerType,
    customerCategory,
    queryText,
    isExport = false,
  } = filters;

  const effectivePageSize = Math.max(1, toInt(pageSize || limit, 50));
  const effectivePage = Math.max(0, toInt(page !== undefined ? page : (currentPage ? currentPage - 1 : 0), 0));
  const offset = effectivePage * effectivePageSize;

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = routeQuery || routeNumber || route;
  const effectiveStatus = statusQuery || status;
  const effectiveStaff = selectedStaff || staffName || staff || salesExecutiveQuery || customerName;
  const effectiveCustomerType = customerTypeQuery || customerType || customerCategory;

  console.log("========== fetchDsrClearanceReportBigQuery ==========");
  console.log("Filters received:", JSON.stringify(filters));

  const cacheKey = JSON.stringify({
    effectiveFromDate,
    effectiveToDate,
    effectiveRegion,
    effectiveRoute,
    effectiveStatus,
    effectiveStaff,
    effectiveCustomerType,
    queryText: (queryText || "").trim(),
    effectivePage,
    effectivePageSize,
    isExport,
  });

  const cachedResult = getDsrClearanceCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [fetchDsrClearanceReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return cachedResult;
  }

  const timestampLimit = "2020-01-01 00:00:00 UTC";

  let dynamicFilters = "";
  const queryParams = {
    limit: effectivePageSize,
    offset: offset,
  };

  // 1. DATE RANGE
  if (effectiveFromDate && effectiveToDate) {
    const startObj = toDateObj(effectiveFromDate);
    const endObj = toDateObj(effectiveToDate);
    if (startObj && endObj) {
      startObj.setHours(0, 0, 0, 0);
      endObj.setHours(23, 59, 59, 999);
      const startMs = startObj.getTime();
      const endMs = endObj.getTime();

      queryParams.startTimestampMs = startMs;
      queryParams.endTimestampMs = endMs;
      queryParams.startTimestampSeconds = Math.floor(startMs / 1000);
      queryParams.endTimestampSeconds = Math.floor(endMs / 1000);

      const startDateStr = `${startObj.getFullYear()}-${pad2(startObj.getMonth() + 1)}-${pad2(startObj.getDate())}`;
      const endDateStr = `${endObj.getFullYear()}-${pad2(endObj.getMonth() + 1)}-${pad2(endObj.getDate())}`;
      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;

      dynamicFilters += ` AND (
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE_MILLIS') AS INT64) >= @startTimestampMs AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE_MILLIS') AS INT64) <= @endTimestampMs) OR
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE._seconds') AS INT64) <= @endTimestampSeconds) OR
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE.seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE.seconds') AS INT64) <= @endTimestampSeconds) OR
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE_MILLIS') AS INT64) >= @startTimestampMs AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE_MILLIS') AS INT64) <= @endTimestampMs) OR
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE._seconds') AS INT64) <= @endTimestampSeconds) OR
        (SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE.seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE.seconds') AS INT64) <= @endTimestampSeconds) OR
        (JSON_VALUE(data, '$.DSR_CLEAREDDATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.DSR_CLEAREDDATE') <= @endDateStr) OR
        (JSON_VALUE(data, '$.DSR_CLEARED_DATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.DSR_CLEARED_DATE') <= @endDateStr)
      )`;
    }
  }

  // 2. STATUS - Only DSR_CLEARED
  dynamicFilters += ` AND JSON_VALUE(data, '$.STATUS') = 'DSR_CLEARED'`;

  // 3. REGION
  if (
    effectiveRegion &&
    effectiveRegion !== "Region" &&
    effectiveRegion !== "All" &&
    effectiveRegion.trim().length > 0
  ) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.REGION') = @regionVal OR
      JSON_VALUE(data, '$.REGION_ID') = @regionVal
    )`;
    queryParams.regionVal = effectiveRegion.trim();
  }

  // 4. ROUTE
  if (
    effectiveRoute &&
    effectiveRoute !== "Route" &&
    effectiveRoute !== "All" &&
    effectiveRoute.trim().length > 0
  ) {
    dynamicFilters += ` AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeVal`;
    queryParams.routeVal = effectiveRoute.trim();
  }

  // 5. STAFF / CUSTOMER NAME / SALES EXECUTIVE
  if (
    effectiveStaff &&
    effectiveStaff !== "Staff" &&
    effectiveStaff !== "All" &&
    effectiveStaff !== "Sales Executive" &&
    effectiveStaff.trim().length > 0
  ) {
    dynamicFilters += ` AND (
      LOWER(TRIM(JSON_VALUE(data, '$.SALES_EXECUTIVE_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.EXECUTIVE_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.SALES_MANAGER_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.MANAGER_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.REQUEST_APPROVED_BY_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.DSR_CLEARED_BY_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.CLEARED_BY_NAME'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.DSR_CLEARED_BY'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.ADDED_BY'))) = LOWER(@staffVal) OR
      LOWER(TRIM(JSON_VALUE(data, '$.CUSTOMER_NAME'))) = LOWER(@staffVal)
    )`;
    queryParams.staffVal = effectiveStaff.trim();
  }

  // 6. CUSTOMER TYPE / CATEGORY
  if (
    effectiveCustomerType &&
    effectiveCustomerType !== "Customer Type" &&
    effectiveCustomerType !== "All" &&
    effectiveCustomerType.trim().length > 0
  ) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = @custTypeVal OR
      JSON_VALUE(data, '$.CUSTOMER_TYPE') = @custTypeVal
    )`;
    queryParams.custTypeVal = effectiveCustomerType.trim();
  }

  // 7. SEARCH / QUERY TEXT
  if (queryText && queryText.trim().length > 0) {
    const q = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.WHATSAPP_NUMBER')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.SALES_EXECUTIVE_NAME')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.SALES_MANAGER_NAME')) LIKE @searchPattern OR
      LOWER(document_name) LIKE @searchPattern
    )`;
    queryParams.searchPattern = `%${q}%`;
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestDsrClearance AS (
      SELECT
        document_name,
        ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)] AS document_id,
        ARRAY_AGG(
          STRUCT(data, operation, timestamp)
          ORDER BY timestamp DESC
          LIMIT 1
        )[OFFSET(0)] as latest
      FROM ${T_DSR_CLEARANCE}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
      GROUP BY document_name
    ),
    Base AS (
      SELECT
        document_name,
        document_id,
        latest.data as data,
        latest.operation as operation
      FROM LatestDsrClearance
    ),
    Filtered AS (
      SELECT
        document_id,
        data,
        COUNT(1) OVER() as total_count
      FROM Base
      WHERE operation != 'DELETE'
        ${dynamicFilters}
    )
    SELECT
      document_id,
      data,
      total_count
    FROM Filtered
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEAREDDATE.seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(data, '$.DSR_CLEARED_DATE.seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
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
      dataObj.documentId = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing DSR Clearance row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_DSR_CLEARANCE}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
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

  const totalPages = Math.ceil(totalCount / effectivePageSize);

  const result = {
    success: true,
    data: resultList,
    totalCount: totalCount,
    totalPages: totalPages,
    currentPage: effectivePage,
    pageSize: effectivePageSize,
  };

  setDsrClearanceCache(cacheKey, result);
  return result;
}

module.exports = fetchDsrClearanceReportBigQuery;
module.exports.fetchDsrClearanceReportBigQuery = fetchDsrClearanceReportBigQuery;
module.exports.clearDsrClearanceCache = clearDsrClearanceCache;
module.exports.default = fetchDsrClearanceReportBigQuery;
