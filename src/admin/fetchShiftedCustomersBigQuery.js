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

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live view
const T_LOGS = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.shifted_customers_search_live\``;

// In-memory LRU cache for Shifted Customers report results (TTL: 60 seconds)
const shiftedCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getShiftedCache(key) {
  const entry = shiftedCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    shiftedCache.delete(key);
    return null;
  }
  return entry.data;
}

function setShiftedCache(key, data) {
  if (shiftedCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = shiftedCache.keys().next().value;
    shiftedCache.delete(oldestKey);
  }
  shiftedCache.set(key, { data, timestamp: Date.now() });
}

function clearShiftedCache() {
  shiftedCache.clear();
}

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.shiftedRegionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.shiftedRouteQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchShiftedCustomersBigQuery({
  startDate,
  endDate,
  regionQuery,
  shiftedRegionQuery,
  routeQuery,
  shiftedRouteQuery,
  customerTypeQuery,
  staffType,
  staffName,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
} = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchShiftedCustomersBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params:", JSON.stringify({
    startDate,
    endDate,
    regionQuery,
    shiftedRegionQuery,
    routeQuery,
    shiftedRouteQuery,
    customerTypeQuery,
    staffType,
    staffName,
    queryText,
    page,
    pageSize,
    isExport,
  }, null, 2));
  console.log("=======================================================");

  // Fast In-Memory LRU Cache Check (0 MB / 0ms)
  const cacheKey = JSON.stringify({
    startDate,
    endDate,
    regionQuery,
    shiftedRegionQuery,
    routeQuery,
    shiftedRouteQuery,
    customerTypeQuery,
    staffType,
    staffName,
    queryText,
    page,
    pageSize,
    isExport,
  });

  const cachedResult = getShiftedCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [fetchShiftedCustomersBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return cachedResult;
  }

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
  const offset = isExport ? 0 : currentPage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (CREATED_AT) - PARTITION PRUNING & TIMEZONE-PROOF BOUNDARY
  if (startDate && endDate) {
    const startStr = typeof startDate === "string" && startDate.length >= 10 ? startDate.slice(0, 10) : (() => {
      const s = toDateObj(startDate);
      return s ? `${s.getFullYear()}-${pad2(s.getMonth() + 1)}-${pad2(s.getDate())}` : "";
    })();
    const endStr = typeof endDate === "string" && endDate.length >= 10 ? endDate.slice(0, 10) : (() => {
      const e = toDateObj(endDate);
      return e ? `${e.getFullYear()}-${pad2(e.getMonth() + 1)}-${pad2(e.getDate())}` : "";
    })();

    if (startStr && endStr) {
      const startOfDay = `${startStr} 00:00:00`;
      const endOfDay = `${endStr} 23:59:59`;
      const startMillis = new Date(`${startStr}T00:00:00Z`).getTime() - (4 * 3600 * 1000);
      const endMillis = new Date(`${endStr}T23:59:59.999Z`).getTime() + (4 * 3600 * 1000);

      queryParams.startStr = startStr;
      queryParams.endStr = endStr;
      queryParams.startOfDay = startOfDay;
      queryParams.endOfDay = endOfDay;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;

      dynamicFilters += ` AND shift_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startStr), INTERVAL 1 DAY) 
                                        AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endStr), INTERVAL 1 DAY)
                          AND (
                            (JSON_VALUE(raw_data, '$.CREATED_AT') >= @startOfDay AND JSON_VALUE(raw_data, '$.CREATED_AT') <= @endOfDay)
                            OR (CREATED_AT_MILLIS >= @startMillis AND CREATED_AT_MILLIS <= @endMillis)
                          )`;
    }
  }

  // 2. REGION (PREVIOUS REGION - CLUSTERED)
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    dynamicFilters += " AND LOWER(REGION) = LOWER(@regionQuery)";
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. SHIFTED REGION (CLUSTERED)
  if (shiftedRegionQuery && shiftedRegionQuery !== "Region" && shiftedRegionQuery !== "All" && shiftedRegionQuery !== "Shifted Region" && shiftedRegionQuery.trim().length > 0) {
    dynamicFilters += " AND LOWER(SHIFTED_REGION) = LOWER(@shiftedRegionQuery)";
    queryParams.shiftedRegionQuery = shiftedRegionQuery.trim();
  }

  // 4. ROUTE (PREVIOUS ROUTE - CLUSTERED)
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    dynamicFilters += " AND ROUTE = @routeQuery";
    queryParams.routeQuery = routeQuery.trim();
  }

  // 5. SHIFTED ROUTE (CLUSTERED)
  if (shiftedRouteQuery && shiftedRouteQuery !== "Route" && shiftedRouteQuery !== "All" && shiftedRouteQuery !== "Shifted Route" && shiftedRouteQuery.trim().length > 0) {
    dynamicFilters += " AND SHIFTED_ROUTE = @shiftedRouteQuery";
    queryParams.shiftedRouteQuery = shiftedRouteQuery.trim();
  }

  // 6. CUSTOMER TYPE / CATEGORY
  if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
    dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)";
    queryParams.customerTypeQuery = customerTypeQuery.trim();
  }

  // 7. STAFF TYPE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)";
    queryParams.staffType = staffType.trim();
  }

  // 8. STAFF NAME / SALES EXECUTIVE
  if (staffName && staffName !== "Staff Name" && staffName !== "All" && staffName.trim().length > 0) {
    dynamicFilters += " AND LOWER(ADDED_BY_NAME) = LOWER(@staffName)";
    queryParams.staffName = staffName.trim();
  }

  // 9. QUERY TEXT / SEARCH (BigQuery SEARCH INDEX + Substring)
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, BUILDING_NAME, SHIFTED_BUILDING_NAME, SHIFTING_LOCATION, ADDED_BY_NAME), @searchIndexQuery)
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
      OR BUILDING_NAME_LOWERCASE LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(SHIFTED_BUILDING_NAME) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(SHIFTING_LOCATION) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(CUSTOMER_PHONE) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(PHONE_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(CUSTOMER_CODE) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(CUSTOMER_ID) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(REGION) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(SHIFTED_REGION) LIKE CONCAT('%', @cleanQuery, '%')
      OR ROUTE = @rawQuery
      OR SHIFTED_ROUTE = @rawQuery
      OR document_id = @rawQuery
    )`;
    queryParams.searchIndexQuery = queryText.trim();
    queryParams.cleanQuery = cleanQuery;
    queryParams.rawQuery = queryText.trim();
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // 10. SINGLE-PASS QUERY WITH WINDOW FUNCTION COUNTING (No double table scan!)
  const query = `
    SELECT 
      document_id,
      raw_data AS data,
      COUNT(1) OVER() AS total_count
    FROM ${T_LOGS}
    WHERE 1=1
      ${dynamicFilters}
    ORDER BY CREATED_AT_MILLIS DESC
    ${paginationClause}
  `;

  console.log("🔍 [fetchShiftedCustomersBigQuery] Generated dynamicFilters:", dynamicFilters || "(No dynamic filters)");

  // Run query with BigQuery MB statistics tracking
  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows, , dataResp] = await dataJob.getQueryResults();

  // Fetch completed job metadata
  const [metadata] = await dataJob.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
  const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
  const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
  const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

  console.log("\n=================== BIGQUERY MB STATS ===================");
  console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
  console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
  console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
  console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
  console.log("=========================================================\n");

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
      console.error("Error parsing shifted customer row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit) || 1;
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchShiftedCustomersBigQuery] Execution completed in ${duration}ms`);
  console.log(`📊 [fetchShiftedCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);
  if (resultList.length > 0) {
    console.log("🎯 [fetchShiftedCustomersBigQuery] First row preview:", {
      id: resultList[0].id,
      CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
      REGION: resultList[0].REGION,
      SHIFTED_REGION: resultList[0].SHIFTED_REGION,
      ROUTE: resultList[0].ROUTE,
      SHIFTED_ROUTE: resultList[0].SHIFTED_ROUTE,
      CREATED_AT: resultList[0].CREATED_AT,
    });
  } else {
    console.log("⚠️ [fetchShiftedCustomersBigQuery] 0 rows matched the query and filters.");
  }
  console.log("=======================================================\n");

  const resultPayload = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
    bigQueryStats: {
      bytesProcessed: dataBytesProcessed,
      bytesProcessedMB: totalBytesProcessed_MB,
      bytesBilledMB: totalBytesBilled_MB,
      cached: isCacheHit,
      durationMs: duration,
    },
  };

  setShiftedCache(cacheKey, resultPayload);

  return resultPayload;
}

module.exports = fetchShiftedCustomersBigQuery;
module.exports.fetchShiftedCustomersBigQuery = fetchShiftedCustomersBigQuery;
module.exports.clearShiftedCache = clearShiftedCache;
