const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_CANCELLED_DSR = `\`${BQ_PROJECT}.CANCELLED_DSR.cancelled_dsr_search_live\``;

// In-memory LRU cache for Cancelled DSR Report results (TTL: 60 seconds)
const cancelledDsrCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getCancelledDsrCache(key) {
  const entry = cancelledDsrCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    cancelledDsrCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCancelledDsrCache(key, data) {
  if (cancelledDsrCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cancelledDsrCache.keys().next().value;
    cancelledDsrCache.delete(oldestKey);
  }
  cancelledDsrCache.set(key, { data, timestamp: Date.now() });
}

function clearCancelledDsrCache() {
  cancelledDsrCache.clear();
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

function extractDateStr(input) {
  if (!input) return null;
  if (typeof input === "string") {
    const m = input.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const d = toDateObj(input);
  if (d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return null;
}

/**
 * Optimized Cancelled DSR Report BigQuery Fetch
 */
async function fetchCancelledDsrReportBigQuery(params = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchCancelledDsrReportBigQuery] REQUEST");
  console.log("Query Params:", JSON.stringify(params));
  console.log("=======================================================");

  const {
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeQuery,
    route,
    customerTypeQuery,
    customerType,
    customerCategory,
    serviceDayQuery,
    serviceDay,
    staffType,
    staffTypeQuery,
    staff,
    staffName,
    cancelType,
    cancelReason,
    cancelledReason,
    queryText,
    page = 0,
    pageSize = 50,
    limit: customLimit,
    isExport = false,
  } = params;

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(customLimit || pageSize, 50));
  const offset = currentPage * limit;

  // Check LRU Cache for repeat queries (non-export)
  const cacheKey = JSON.stringify({
    currentPage,
    limit,
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeQuery,
    route,
    customerTypeQuery,
    customerType,
    customerCategory,
    serviceDayQuery,
    serviceDay,
    staffType,
    staffTypeQuery,
    staff,
    staffName,
    cancelType,
    cancelReason,
    cancelledReason,
    queryText,
    isExport,
  });

  if (!isExport) {
    const cachedResult = getCancelledDsrCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchCancelledDsrReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const conditions = [];
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (Partition Pruning on cancelled_date)
  const effectiveStart = startDate || fromDate;
  const effectiveEnd = endDate || toDate;

  if (effectiveStart && effectiveEnd) {
    const startDateStr = extractDateStr(effectiveStart);
    const endDateStr = extractDateStr(effectiveEnd);
    if (startDateStr && endDateStr) {
      conditions.push(`cancelled_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
      conditions.push(`cancelled_date BETWEEN DATE(@startDateStr) AND DATE(@endDateStr)`);
      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
    }
  }

  // 2. REGION
  const effectiveRegion = (regionQuery || region || "").trim();
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All") {
    conditions.push("LOWER(TRIM(REGION)) = LOWER(TRIM(@regionQuery))");
    queryParams.regionQuery = effectiveRegion;
  }

  // 3. ROUTE
  const effectiveRoute = (routeQuery || route || "").trim();
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All") {
    conditions.push("LOWER(TRIM(ROUTE)) = LOWER(TRIM(@routeQuery))");
    queryParams.routeQuery = effectiveRoute;
  }

  // 4. CUSTOMER TYPE / CATEGORY
  const effectiveCustomerType = (customerTypeQuery || customerType || customerCategory || "").trim();
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All") {
    conditions.push(`(
      CUSTOMER_CATEGORY = @customerTypeQuery OR 
      CUSTOMER_TYPE = @customerTypeQuery
    )`);
    queryParams.customerTypeQuery = effectiveCustomerType;
  }

  // 5. SERVICE DAY
  const effectiveServiceDay = (serviceDayQuery || serviceDay || "").trim();
  if (effectiveServiceDay && effectiveServiceDay !== "Service Day" && effectiveServiceDay !== "All") {
    conditions.push(`(
      SERVICE_DAY = @serviceDayQuery
      OR (
        SERVICE_DAY_RAW IS NOT NULL AND
        EXISTS (
          SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(SERVICE_DAY_RAW)) AS s
          WHERE JSON_VALUE(s) = @serviceDayQuery
        )
      )
    )`);
    queryParams.serviceDayQuery = effectiveServiceDay;
  }

  // 6. STAFF TYPE
  const effectiveStaffType = (staffType || staffTypeQuery || "").trim();
  if (effectiveStaffType && effectiveStaffType !== "Staff Type" && effectiveStaffType !== "All") {
    conditions.push(`CANCELLED_STAFF_TYPE = @staffType`);
    queryParams.staffType = effectiveStaffType;
  }

  // 7. STAFF NAME
  const effectiveStaff = (staff || staffName || "").trim();
  if (effectiveStaff && effectiveStaff !== "Select Staff" && effectiveStaff !== "All") {
    conditions.push("LOWER(TRIM(CANCELLED_STAFF)) = LOWER(TRIM(@staff))");
    queryParams.staff = effectiveStaff;
  }

  // 8. CANCEL TYPE / CANCELLED REASON
  const effectiveCancelType = (params.cancellationType || params.cancelledType || cancelType || params.cancel_type || "").trim();
  const effectiveReason = (cancelReason || cancelledReason || params.CANCELLED_REASON || params.cancelled_reason || "").trim();

  let hasTypeFilter = false;
  if (effectiveCancelType && effectiveCancelType !== "Cancel Type" && effectiveCancelType !== "All") {
    const lowerType = effectiveCancelType.toLowerCase();
    if (lowerType.includes("unavailable")) {
      conditions.push(`(
        LOWER(COALESCE(JSON_VALUE(raw_data, '$.CANCELLED_TYPE'), JSON_VALUE(raw_data, '$.CANCELLATION_TYPE'), '')) LIKE '%unavailable%'
        OR (
          JSON_VALUE(raw_data, '$.CANCELLED_TYPE') IS NULL 
          AND LOWER(CANCELLED_REASON) IN ('call is not answered', 'switch off', 'door closed', 'gated community', 'building with no access', 'shift location', 'not available', 'wrong number', 'bottle loss')
        )
      )`);
      hasTypeFilter = true;
    } else if (lowerType.includes("cancel")) {
      conditions.push(`(
        LOWER(COALESCE(JSON_VALUE(raw_data, '$.CANCELLED_TYPE'), JSON_VALUE(raw_data, '$.CANCELLATION_TYPE'), '')) LIKE '%cancel%'
        OR (
          JSON_VALUE(raw_data, '$.CANCELLED_TYPE') IS NULL 
          AND (CANCELLED_REASON IS NULL OR LOWER(CANCELLED_REASON) NOT IN ('call is not answered', 'switch off', 'door closed', 'gated community', 'building with no access', 'shift location', 'not available', 'wrong number', 'bottle loss'))
        )
      )`);
      hasTypeFilter = true;
    } else if (!effectiveReason) {
      conditions.push("LOWER(TRIM(CANCELLED_REASON)) = LOWER(@cancelType)");
      queryParams.cancelType = effectiveCancelType;
    }
  }

  if (effectiveReason && effectiveReason !== "Cancel Type" && effectiveReason !== "All") {
    const lowerReason = effectiveReason.toLowerCase();
    if (!hasTypeFilter || (!lowerReason.includes("unavailable") && !lowerReason.includes("cancel"))) {
      conditions.push("LOWER(TRIM(CANCELLED_REASON)) = LOWER(@cancelReasonParam)");
      queryParams.cancelReasonParam = effectiveReason;
    }
  }

  // 9. TEXT SEARCH (Across Customer Name, Code, ID, Phone, Location, Building Name, Cancelled Staff, Follow Up Staff)
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    conditions.push(`(
      SEARCH(raw_data, @queryText) OR
      CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', @queryPattern, '%') OR
      CUSTOMER_CODE LIKE CONCAT('%', @queryPattern, '%') OR
      CUSTOMER_ID LIKE CONCAT('%', @queryPattern, '%') OR
      CUSTOMER_PHONE LIKE CONCAT('%', @queryPattern, '%') OR
      LOWER(LOCATION) LIKE CONCAT('%', @queryPattern, '%') OR
      LOWER(BUILDING_NAME) LIKE CONCAT('%', @queryPattern, '%') OR
      LOWER(CANCELLED_STAFF) LIKE CONCAT('%', @queryPattern, '%') OR
      LOWER(FOLLOWUP_STAFF) LIKE CONCAT('%', @queryPattern, '%')
    )`);
    queryParams.queryText = queryText.trim();
    queryParams.queryPattern = cleanQuery;
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // Single-pass window query with COUNT(1) OVER()
  const query = `
    SELECT 
      document_id,
      raw_data,
      cancelled_millis,
      COUNT(1) OVER() AS total_count
    FROM ${T_CANCELLED_DSR}
    ${dynamicWhere}
    ORDER BY cancelled_millis DESC
    ${paginationClause}
  `;

  console.log("Executing Optimized BigQuery query for Cancelled DSR Report...");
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
      dataObj.id = row.document_id;

      // Customer Code Fallback: If CUSTOMER_CODE is null or empty, display CUSTOMER_ID
      const customerId = (dataObj.CUSTOMER_ID && String(dataObj.CUSTOMER_ID).trim() !== "" && String(dataObj.CUSTOMER_ID).toLowerCase() !== "null" && String(dataObj.CUSTOMER_ID).toLowerCase() !== "undefined" && String(dataObj.CUSTOMER_ID).trim() !== "-")
        ? String(dataObj.CUSTOMER_ID).trim()
        : (dataObj.customerId && String(dataObj.customerId).trim() !== "" && String(dataObj.customerId).toLowerCase() !== "null" && String(dataObj.customerId).toLowerCase() !== "undefined" && String(dataObj.customerId).trim() !== "-")
        ? String(dataObj.customerId).trim()
        : (dataObj.id && String(dataObj.id).trim() !== "" && String(dataObj.id).toLowerCase() !== "null" && String(dataObj.id).toLowerCase() !== "undefined" && String(dataObj.id).trim() !== "-")
        ? String(dataObj.id).trim()
        : "";
      const customerCode = (dataObj.CUSTOMER_CODE && String(dataObj.CUSTOMER_CODE).trim() !== "" && String(dataObj.CUSTOMER_CODE).toLowerCase() !== "null" && String(dataObj.CUSTOMER_CODE).toLowerCase() !== "undefined" && String(dataObj.CUSTOMER_CODE).trim() !== "-")
        ? String(dataObj.CUSTOMER_CODE).trim()
        : (dataObj.customerCode && String(dataObj.customerCode).trim() !== "" && String(dataObj.customerCode).toLowerCase() !== "null" && String(dataObj.customerCode).toLowerCase() !== "undefined" && String(dataObj.customerCode).trim() !== "-")
        ? String(dataObj.customerCode).trim()
        : "";

      dataObj.CUSTOMER_CODE = customerCode || customerId || "-";
      dataObj.CUSTOMER_ID = customerCode || customerId || "-";

      // Convert timestamp to ISO string for seamless client parsing
      if (dataObj.CANCELLED_DATE && typeof dataObj.CANCELLED_DATE._seconds === "number") {
        dataObj.CANCELLED_DATE = new Date(dataObj.CANCELLED_DATE._seconds * 1000).toISOString();
      } else if (dataObj.CANCELLED_DATE_MILLIS) {
        dataObj.CANCELLED_DATE = new Date(Number(dataObj.CANCELLED_DATE_MILLIS)).toISOString();
      }

      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing cancelled DSR row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit) || 1;

  const result = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
  };

  if (!isExport) {
    setCancelledDsrCache(cacheKey, result);
  }

  return result;
}

module.exports = fetchCancelledDsrReportBigQuery;
module.exports.fetchCancelledDsrReportBigQuery = fetchCancelledDsrReportBigQuery;
module.exports.clearCancelledDsrCache = clearCancelledDsrCache;
module.exports.default = fetchCancelledDsrReportBigQuery;
