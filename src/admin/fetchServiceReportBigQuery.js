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
const T_SERVICE_REQUEST = `\`${BQ_PROJECT}.SERVICE_REQUEST.service_request_search_live\``;

// In-memory LRU cache for Service Report results (TTL: 60 seconds)
const serviceCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getServiceCache(key) {
  const entry = serviceCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    serviceCache.delete(key);
    return null;
  }
  return entry.data;
}

function setServiceCache(key, data) {
  if (serviceCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = serviceCache.keys().next().value;
    serviceCache.delete(oldestKey);
  }
  serviceCache.set(key, { data, timestamp: Date.now() });
}

function clearServiceCache() {
  serviceCache.clear();
}

/**
 * High-performance BigQuery fetch for Service Requests Report
 * @param {Object} params
 */
async function fetchServiceReportBigQuery({
  startDate,
  endDate,
  regionQuery,
  routeQuery,
  customerTypeQuery,
  staffType,
  staffName,
  technicianName,
  complaintType,
  serviceStatus,
  coolerCategory,
  standbyStatus,
  productName,
  productCategory,
  location,
  buildingName,
  buildingNumber,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
  isIndividual = false,
  exactMatch = false,
} = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchServiceReportBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params:", JSON.stringify({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    staffType,
    staffName,
    technicianName,
    complaintType,
    serviceStatus,
    coolerCategory,
    standbyStatus,
    productName,
    productCategory,
    location,
    buildingName,
    buildingNumber,
    queryText,
    page,
    pageSize,
    isExport,
    isIndividual,
    exactMatch,
  }, null, 2));
  console.log("=======================================================");

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(pageSize, 50));
  const offset = currentPage * limit;

  // Check LRU Cache for repeat queries (non-export)
  const cacheKey = JSON.stringify({
    currentPage,
    limit,
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    staffType,
    staffName,
    technicianName,
    complaintType,
    serviceStatus,
    coolerCategory,
    standbyStatus,
    productName,
    productCategory,
    location,
    buildingName,
    buildingNumber,
    queryText,
    isExport,
    isIndividual,
    exactMatch,
  });

  if (!isExport) {
    const cachedResult = getServiceCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchServiceReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const conditions = [];
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (Partition Pruning + Millisecond Bounds)
  if (startDate && endDate) {
    const start = toDateObj(startDate);
    const end = toDateObj(endDate);
    if (start && end) {
      const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
      const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;

      // Partition Pruning on service_date
      conditions.push(`service_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                                   AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
      // Exact Millisecond Match
      conditions.push(`(service_date_millis >= @startMillis AND service_date_millis <= @endMillis)`);
    }
  }

  // 2. REGION (Clustered)
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    conditions.push(`LOWER(REGION) = LOWER(@regionQuery)`);
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. ROUTE (Clustered)
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    conditions.push(`ROUTE_NUMBER = @routeQuery`);
    queryParams.routeQuery = routeQuery.trim();
  }

  // 4. CUSTOMER TYPE
  if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
    conditions.push(`LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)`);
    queryParams.customerTypeQuery = customerTypeQuery.trim();
  }

  // 5. STAFF TYPE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    conditions.push(`ADDED_ADMIN_TYPE = @staffType`);
    queryParams.staffType = staffType.trim().toUpperCase();
  }

  // 6. STAFF NAME / SALESMAN
  if (staffName && staffName !== "Staff" && staffName !== "All" && staffName.trim().length > 0) {
    conditions.push(`STAFF_NAME = @staffName`);
    queryParams.staffName = staffName.trim();
  }

  // 7. TECHNICIAN NAME
  if (technicianName && technicianName !== "Technician" && technicianName !== "All" && technicianName.trim().length > 0) {
    conditions.push(`TECHNICIAN_NAME = @technicianName`);
    queryParams.technicianName = technicianName.trim();
  }

  // 8. COMPLAINT / ISSUE TYPE (Clustered)
  if (complaintType && complaintType !== "Complaint Type" && complaintType !== "Complaint" && complaintType !== "All" && complaintType.trim().length > 0) {
    conditions.push(`(COMPLAINT_TYPE = @complaintType OR LOWER(COMPLAINT_BRIEF) LIKE @complaintTypePattern)`);
    queryParams.complaintType = complaintType.trim();
    queryParams.complaintTypePattern = `%${complaintType.trim().toLowerCase()}%`;
  }

  // 9. SERVICE STATUS (Clustered)
  if (serviceStatus && serviceStatus !== "Service Status" && serviceStatus !== "Status" && serviceStatus !== "All" && serviceStatus.trim().length > 0) {
    conditions.push(`SERVICE_STATUS = @serviceStatus`);
    queryParams.serviceStatus = serviceStatus.trim().toUpperCase();
  }

  // 10. COOLER CATEGORY / PRODUCT CATEGORY
  const cat = coolerCategory || productCategory;
  if (cat && cat !== "Category" && cat !== "Cooler Category" && cat !== "All" && cat.trim().length > 0) {
    conditions.push(`COOLER_CATEGORY = @coolerCategory`);
    queryParams.coolerCategory = cat.trim();
  }

  // 11. STANDBY STATUS
  if (standbyStatus && standbyStatus !== "Standby Status" && standbyStatus !== "All" && standbyStatus.trim().length > 0) {
    const cleanStandby = standbyStatus.trim();
    if (cleanStandby.toLowerCase() === "yes" || cleanStandby.toLowerCase() === "standby provided" || cleanStandby.toLowerCase() === "standby") {
      conditions.push(`(STANDBY_STATUS IS NOT NULL AND STANDBY_STATUS != '' AND UPPER(STANDBY_STATUS) != 'NO')`);
    } else if (cleanStandby.toLowerCase() === "no" || cleanStandby.toLowerCase() === "no standby") {
      conditions.push(`(STANDBY_STATUS IS NULL OR STANDBY_STATUS = '' OR UPPER(STANDBY_STATUS) = 'NO')`);
    } else {
      conditions.push(`UPPER(STANDBY_STATUS) = @standbyStatus`);
      queryParams.standbyStatus = cleanStandby.toUpperCase();
    }
  }

  // 12. PRODUCT NAME
  if (productName && productName !== "Product" && productName !== "All" && productName.trim().length > 0) {
    conditions.push(`PRODUCT_NAME = @productName`);
    queryParams.productName = productName.trim();
  }

  // 13. LOCATION
  if (location && location.trim().length > 0) {
    conditions.push(`LOWER(LOCATION) LIKE @locationPattern`);
    queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
  }

  // 14. BUILDING NAME
  if (buildingName && buildingName.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NAME) LIKE @buildingNamePattern`);
    queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
  }

  // 15. BUILDING NUMBER
  if (buildingNumber && buildingNumber.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NUMBER) LIKE @buildingNumberPattern`);
    queryParams.buildingNumberPattern = `%${buildingNumber.trim().toLowerCase()}%`;
  }

  // 16. SEARCH QUERY / INDIVIDUAL
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      conditions.push(`(
        LOWER(CUSTOMER_ID) = @exactQuery OR
        LOWER(CUSTOMER_CODE) = @exactQuery OR
        CUSTOMER_NAME_LOWERCASE = @exactQuery OR
        CUSTOMER_PHONE = @exactQuery OR
        PHONE_NUMBER = @exactQuery OR
        LOWER(SERIAL_NUMBER) = @exactQuery OR
        LOWER(SERVICE_REQUEST_ID) = @exactQuery OR
        LOWER(ORDER_NUMBER) = @exactQuery
      )`);
      queryParams.exactQuery = cleanQuery;
    } else {
      conditions.push(`(
        SEARCH(raw_data, @queryText) OR
        CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
        PHONE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        CUSTOMER_ID = @queryText OR
        CUSTOMER_CODE = @queryText OR
        LOWER(SERIAL_NUMBER) LIKE CONCAT('%', LOWER(@queryText), '%') OR
        SERVICE_REQUEST_ID = @queryText OR
        ORDER_NUMBER = @queryText OR
        CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@queryText), '%')
      )`);
      queryParams.queryText = queryText.trim();
    }
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  console.log("🔍 [fetchServiceReportBigQuery] Generated dynamicFilters:\n", dynamicWhere || "(No dynamic filters)");

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // High-performance single-pass query with COUNT(1) OVER()
  const query = `
    SELECT 
      document_id,
      raw_data,
      service_date_millis,
      COUNT(1) OVER() AS total_count
    FROM ${T_SERVICE_REQUEST}
    ${dynamicWhere}
    ORDER BY service_date_millis DESC
    ${paginationClause}
  `;

  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await dataJob.getQueryResults();

  // Diagnostics and Stats Logging
  const [metadata] = await dataJob.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
  const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
  const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
  const isCacheHit = Boolean(queryStats.cacheHit || dataBytesProcessed === 0);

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
    if (!row.raw_data) continue;
    try {
      const dataObj = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data;
      dataObj.id = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing service request row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit);
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchServiceReportBigQuery] Execution completed in ${duration}ms`);
  console.log(`📊 [fetchServiceReportBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);

  if (resultList.length > 0) {
    console.log("🎯 [fetchServiceReportBigQuery] First row preview:", {
      id: resultList[0].id,
      CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
      REGION: resultList[0].REGION,
      ROUTE_NUMBER: resultList[0].ROUTE_NUMBER,
      MAIN_ISSUE: resultList[0].MAIN_ISSUE,
      STATUS: resultList[0].REQUEST_STATUS || resultList[0].STATUS,
    });
  } else {
    console.log("⚠️ [fetchServiceReportBigQuery] 0 rows matched the query and filters.");
  }

  const finalResponse = {
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
  };

  // Cache response in memory for 60 seconds
  if (!isExport) {
    setServiceCache(cacheKey, finalResponse);
  }

  return finalResponse;
}

module.exports = fetchServiceReportBigQuery;
module.exports.fetchServiceReportBigQuery = fetchServiceReportBigQuery;
module.exports.clearServiceCache = clearServiceCache;
