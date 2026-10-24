const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_FOC = `\`${BQ_PROJECT}.FOC_REQUESTS.foc_search_live\``;
const T_MFOC = `\`${BQ_PROJECT}.MARKETING_FOC_REQUESTS.marketing_foc_search_live\``;
const T_PETBOTTLE_FOC = `\`${BQ_PROJECT}.PETBOTTLE_FOC_REQUESTS.petbottle_foc_search_live\``;

// In-memory LRU cache for FOC Request Report results (TTL: 60 seconds)
const focRequestCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getFocRequestCache(key) {
  const entry = focRequestCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    focRequestCache.delete(key);
    return null;
  }
  return entry.data;
}

function setFocRequestCache(key, data) {
  if (focRequestCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = focRequestCache.keys().next().value;
    focRequestCache.delete(oldestKey);
  }
  focRequestCache.set(key, { data, timestamp: Date.now() });
}

function clearFocRequestCache() {
  focRequestCache.clear();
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
 * Optimized FOC Request Report BigQuery Fetch
 */
async function fetchFocRequestReportBigQuery(params = {}) {
  const startTime = Date.now();
  const {
    type = "FOC",
    status = "ALL",
    region,
    regionQuery,
    regionId,
    route,
    routeQuery,
    routeNumber,
    startDate,
    fromDate,
    endDate,
    toDate,
    searchText,
    queryText,
    searchTerm,
    staffType,
    staffTypeQuery,
    staffName,
    staff,
    staffQuery,
    page,
    pageSize,
    limit: directLimit,
    offset: directOffset,
    isExport = false,
  } = params;

  const reqType = String(type || "FOC").trim().toUpperCase().replace(/\s+/g, "_");
  const effectiveLimit = pageSize !== undefined ? pageSize : directLimit;
  const isPaginated = !isExport && (page !== undefined || effectiveLimit !== undefined);
  const currentPage = isPaginated ? Math.max(0, toInt(page, 0)) : 0;
  const limit = isPaginated ? Math.max(1, toInt(effectiveLimit, 50)) : 1000000;
  const offset = directOffset !== undefined ? Math.max(0, toInt(directOffset, 0)) : (isPaginated ? currentPage * limit : 0);

  let tableName = T_FOC;
  if (reqType === "MARKETING_FOC" || reqType === "MFOC" || reqType === "MARKETING_FOC_REQUESTS") {
    tableName = T_MFOC;
  } else if (
    reqType === "PET_BOTTLE_FOC" ||
    reqType === "PETBOTTLE_FOC" ||
    reqType === "PETBOTTLE_FOC_REQUESTS" ||
    reqType === "PETBOTTLE_MFOC"
  ) {
    tableName = T_PETBOTTLE_FOC;
  }

  console.log("\n=======================================================");
  console.log(`🔍 [fetchFocRequestReportBigQuery] REQUEST (${reqType})`);
  console.log("Query Params:", JSON.stringify(params));
  console.log("=======================================================");

  // Check LRU Cache for repeat queries (non-export)
  const cacheKey = JSON.stringify({
    reqType,
    currentPage,
    limit,
    status,
    region,
    regionQuery,
    regionId,
    route,
    routeQuery,
    routeNumber,
    startDate,
    fromDate,
    endDate,
    toDate,
    searchText,
    queryText,
    searchTerm,
    staffType,
    staffTypeQuery,
    staffName,
    staff,
    staffQuery,
    isExport,
  });

  if (!isExport) {
    const cachedResult = getFocRequestCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchFocRequestReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const conditions = [];
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (Partition Pruning + Millisecond Bounds + Approval/Rejection Date awareness)
  const effectiveStart = startDate || fromDate;
  const effectiveEnd = endDate || toDate;
  if (effectiveStart && effectiveEnd) {
    const start = toDateObj(effectiveStart);
    const end = toDateObj(effectiveEnd);
    if (start && end) {
      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;
      const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
      const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

      const reqStatusCheck = String(status || "").trim().toUpperCase();
      if (reqStatusCheck === "APPROVED") {
        conditions.push(`(
          (
            SUBSTR(COALESCE(JSON_VALUE(f.raw_data, '$.APPROVED_TIME'), JSON_VALUE(f.raw_data, '$.APPROVED_DATE')), 1, 10) >= @startDateStr
            AND SUBSTR(COALESCE(JSON_VALUE(f.raw_data, '$.APPROVED_TIME'), JSON_VALUE(f.raw_data, '$.APPROVED_DATE')), 1, 10) <= @endDateStr
          )
          OR
          (f.added_millis >= @startMillis AND f.added_millis <= @endMillis)
        )`);
      } else if (reqStatusCheck === "REJECTED" || reqStatusCheck === "REJECT") {
        conditions.push(`(
          (
            SUBSTR(COALESCE(JSON_VALUE(f.raw_data, '$.REJECTED_TIME'), JSON_VALUE(f.raw_data, '$.REJECTED_DATE')), 1, 10) >= @startDateStr
            AND SUBSTR(COALESCE(JSON_VALUE(f.raw_data, '$.REJECTED_TIME'), JSON_VALUE(f.raw_data, '$.REJECTED_DATE')), 1, 10) <= @endDateStr
          )
          OR
          (f.added_millis >= @startMillis AND f.added_millis <= @endMillis)
        )`);
      } else {
        conditions.push(`f.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
        conditions.push(`f.added_millis >= @startMillis AND f.added_millis <= @endMillis`);
      }

      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
    }
  }

  // 2. STATUS FILTER
  const reqStatus = String(status || "").trim().toUpperCase();
  if (reqStatus && reqStatus !== "ALL" && reqStatus !== "NULL" && reqStatus !== "UNDEFINED") {
    if (reqStatus === "PENDING") {
      conditions.push(`f.STATUS = 'PENDING'`);
    } else if (reqStatus === "APPROVED") {
      conditions.push(`f.STATUS = 'APPROVED'`);
    } else if (reqStatus === "REJECTED" || reqStatus === "REJECT") {
      conditions.push(`f.STATUS IN ('REJECTED', 'REJECT')`);
    } else {
      conditions.push(`f.STATUS = @statusParam`);
      queryParams.statusParam = reqStatus;
    }
  }

  // 3. REGION FILTER
  const targetRegion = region || regionQuery || regionId;
  if (targetRegion && String(targetRegion).trim().length > 0) {
    const regStr = String(targetRegion).trim();
    const regLower = regStr.toLowerCase();
    if (regLower !== "all" && regLower !== "region" && regLower !== "null" && regLower !== "undefined") {
      conditions.push(`(
        LOWER(TRIM(f.REGION)) = @regionQueryLower OR
        LOWER(TRIM(f.REGION_NAME)) = @regionQueryLower OR
        f.REGION_ID = @regionQueryLower
      )`);
      queryParams.regionQueryLower = regLower;
    }
  }

  // 4. ROUTE FILTER
  const targetRoute = route || routeQuery || routeNumber;
  if (targetRoute && String(targetRoute).trim().length > 0) {
    const rtStr = String(targetRoute).trim();
    const rtLower = rtStr.toLowerCase();
    if (rtLower !== "all" && rtLower !== "route" && rtLower !== "routes" && rtLower !== "null" && rtLower !== "undefined") {
      conditions.push(`(
        LOWER(TRIM(f.ROUTE_NUMBER)) = @routeQueryLower OR
        LOWER(TRIM(f.ROUTE)) = @routeQueryLower
      )`);
      queryParams.routeQueryLower = rtLower;
    }
  }

  // 5. STAFF TYPE FILTER (Matches either document STAFF_TYPE or staff_optimized.STAFF_JOB_ROLE for Added By)
  const targetStaffType = staffType || staffTypeQuery;
  if (targetStaffType && String(targetStaffType).trim().length > 0) {
    const cleanStaffType = String(targetStaffType).trim();
    if (
      cleanStaffType.toLowerCase() !== "all" &&
      cleanStaffType.toLowerCase() !== "staff type" &&
      cleanStaffType.toLowerCase() !== "null" &&
      cleanStaffType.toLowerCase() !== "undefined"
    ) {
      const upperType = cleanStaffType.toUpperCase();
      if (upperType === "SALES MAN" || upperType === "SALESMAN" || upperType === "SALES_MAN") {
        conditions.push(`(
          f.STAFF_TYPE IN ('SALES MAN', 'SALESMAN', 'SALES_MAN')
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) IN ('SALES MAN', 'SALESMAN', 'SALES_MAN')
        )`);
      } else if (upperType === "SALES EXECUTIVE" || upperType === "SALES_EXECUTIVE" || upperType === "SALESEXECUTIVE") {
        conditions.push(`(
          f.STAFF_TYPE IN ('SALES EXECUTIVE', 'SALES_EXECUTIVE', 'SALESEXECUTIVE')
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) IN ('SALES EXECUTIVE', 'SALES_EXECUTIVE', 'SALESEXECUTIVE')
        )`);
      } else if (upperType === "SALES MANAGER" || upperType === "SALESMANAGER" || upperType === "SALES_MANAGER") {
        conditions.push(`(
          f.STAFF_TYPE IN ('SALES MANAGER', 'SALESMANAGER', 'SALES_MANAGER')
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) IN ('SALES MANAGER', 'SALESMANAGER', 'SALES_MANAGER')
        )`);
      } else if (upperType === "DRIVER") {
        conditions.push(`(
          f.STAFF_TYPE = 'DRIVER'
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) = 'DRIVER'
        )`);
      } else if (upperType === "CUSTOMER CARE" || upperType === "CUSTOMER_CARE") {
        conditions.push(`(
          f.STAFF_TYPE IN ('CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER SUPPORT', 'CC', 'CCA', 'CCM')
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) IN ('CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER SUPPORT', 'CC', 'CCA', 'CCM')
        )`);
      } else {
        conditions.push(`(
          f.STAFF_TYPE = UPPER(TRIM(@staffTypeParam))
          OR UPPER(TRIM(s.STAFF_JOB_ROLE)) = UPPER(TRIM(@staffTypeParam))
        )`);
        queryParams.staffTypeParam = cleanStaffType;
      }
    }
  }

  // 6. STAFF NAME FILTER (Matches Added By staff name)
  const targetStaff = staffName || staff || staffQuery;
  if (targetStaff && String(targetStaff).trim().length > 0) {
    const cleanStaffName = String(targetStaff).trim();
    if (
      cleanStaffName.toLowerCase() !== "all" &&
      cleanStaffName.toLowerCase() !== "staff" &&
      cleanStaffName.toLowerCase() !== "null" &&
      cleanStaffName.toLowerCase() !== "undefined"
    ) {
      conditions.push(`LOWER(TRIM(f.STAFF_NAME)) = LOWER(TRIM(@staffNameParam))`);
      queryParams.staffNameParam = cleanStaffName;
    }
  }

  // 7. SEARCH TEXT / FULL TEXT SEARCH
  const searchParam = searchText || queryText || searchTerm;
  if (searchParam && String(searchParam).trim().length > 0) {
    const cleanSearch = String(searchParam).trim().toLowerCase();
    if (cleanSearch !== "null" && cleanSearch !== "undefined") {
      conditions.push(`(
        SEARCH(f.raw_data, @queryText) OR
        f.CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', @queryPattern, '%') OR
        f.CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
        f.PHONE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        f.WHATSAPP_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        f.CUSTOMER_ID = @queryText OR
        f.CUSTOMER_CODE = @queryText OR
        f.ROUTE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        LOWER(f.REGION) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(f.STAFF_NAME) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(f.BUILDING_NAME) LIKE CONCAT('%', @queryPattern, '%')
      )`);
      queryParams.queryText = String(searchParam).trim();
      queryParams.queryPattern = cleanSearch;
    }
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const paginationClause = isPaginated ? "LIMIT @limit OFFSET @offset" : "";

  // Single-pass window query with COUNT(1) OVER() and LEFT JOIN with staff_optimized
  const query = `
    SELECT 
      f.document_id,
      f.raw_data,
      f.added_millis,
      COALESCE(NULLIF(f.STAFF_TYPE, ''), UPPER(TRIM(s.STAFF_JOB_ROLE)), '') AS effective_staff_type,
      COUNT(1) OVER() AS total_count
    FROM ${tableName} f
    LEFT JOIN \`${BQ_PROJECT}.STAFF_DETAILS.staff_optimized\` s
      ON LOWER(TRIM(f.STAFF_NAME)) = LOWER(TRIM(s.STAFF_NAME))
    ${dynamicWhere}
    ORDER BY f.added_millis DESC
    ${paginationClause}
  `;

  console.log(`Executing Optimized BigQuery query for ${reqType} FOC Request Report...`);
  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await dataJob.getQueryResults();

  // Diagnostics & Stats Logging
  const [metadata] = await dataJob.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const totalBytesProcessed_KB = (dataBytesProcessed / 1024).toFixed(2);
  const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
  const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
  const isCacheHit = Boolean(queryStats.cacheHit || dataBytesProcessed === 0);

  console.log("\n=================== BIGQUERY MB STATS ===================");
  console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_KB} KB (${dataBytesProcessed} bytes)`);
  console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
  console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
  console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
  console.log(`⏱️ Execution Time       : ${Date.now() - startTime} ms`);
  console.log("=========================================================\n");

  let totalCount = 0;
  const resultList = [];

  for (const row of rows) {
    if (totalCount === 0 && row.total_count) {
      totalCount = Number(row.total_count) || 0;
    }
    if (!row.raw_data) continue;
    try {
      const dataObj = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data;
      dataObj.id = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
      dataObj.ID = dataObj.id;

      // Populate effective STAFF_TYPE
      if (row.effective_staff_type && (!dataObj.STAFF_TYPE || dataObj.STAFF_TYPE === "")) {
        dataObj.STAFF_TYPE = row.effective_staff_type;
      }

      // Normalize CUSTOMER_CODE and CUSTOMER_ID
      const rawCode = dataObj.CUSTOMER_CODE ? String(dataObj.CUSTOMER_CODE).trim() : "";
      const rawId = dataObj.CUSTOMER_ID ? String(dataObj.CUSTOMER_ID).trim() : "";
      dataObj.CUSTOMER_CODE = (rawCode && rawCode !== "null") ? rawCode : (rawId || dataObj.id || "");
      dataObj.CUSTOMER_ID = (rawId && rawId !== "null") ? rawId : dataObj.CUSTOMER_CODE;

      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing FOC request row JSON: ", e);
    }
  }

  const effectivePageSize = limit;
  const totalPages = Math.ceil(totalCount / effectivePageSize) || 1;

  const result = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: effectivePageSize,
    count: resultList.length,
  };

  if (!isExport) {
    setFocRequestCache(cacheKey, result);
  }

  return result;
}

module.exports = { fetchFocRequestReportBigQuery, clearFocRequestCache };
module.exports.fetchFocRequestReportBigQuery = fetchFocRequestReportBigQuery;
module.exports.clearFocRequestCache = clearFocRequestCache;
module.exports.default = fetchFocRequestReportBigQuery;
