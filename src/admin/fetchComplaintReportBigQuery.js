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
const T_COMPLAINTS = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.complaints_search_live\``;

// In-memory LRU cache for Complaints Report results (TTL: 60 seconds)
const complaintCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getComplaintCache(key) {
  const entry = complaintCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    complaintCache.delete(key);
    return null;
  }
  return entry.data;
}

function setComplaintCache(key, data) {
  if (complaintCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = complaintCache.keys().next().value;
    complaintCache.delete(oldestKey);
  }
  complaintCache.set(key, { data, timestamp: Date.now() });
}

function clearComplaintCache() {
  complaintCache.clear();
}

/**
 * High-performance BigQuery fetch for Complaints Report
 * @param {Object} params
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
} = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchComplaintReportBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params:", JSON.stringify({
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
    complaintType,
    staffType,
    staffName,
    status,
    serviceStatus,
    location,
    buildingName,
    buildingNumber,
    queryText,
    isExport,
    isIndividual,
    exactMatch,
  });

  if (!isExport) {
    const cachedResult = getComplaintCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchComplaintReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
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

      // Match either DATE field (log_date) OR CREATED_AT timestamp (created_date / created_millis)
      // exactly matching the legacy query logic so NO complaints are ever missed
      conditions.push(`(
        (log_date IS NOT NULL AND log_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND log_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
        OR
        (created_date IS NOT NULL AND created_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND created_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
        OR
        (created_millis IS NOT NULL AND created_millis >= @startMillis AND created_millis <= @endMillis)
        OR
        (complaint_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND complaint_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
      )`);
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

  // 5. COMPLAINT TYPE / CATEGORY (Clustered)
  if (complaintType && complaintType !== "Complaint Type" && complaintType !== "Complaint" && complaintType !== "All" && complaintType.trim().length > 0) {
    conditions.push(`(
      LOWER(MAIN_ISSUE) LIKE @complaintTypePattern OR
      LOWER(COMPLAINT_BRIEF) LIKE @complaintTypePattern OR
      LOWER(CALL_TYPE) LIKE @complaintTypePattern
    )`);
    queryParams.complaintTypePattern = `%${complaintType.trim().toLowerCase()}%`;
  }

  // 6. STAFF TYPE / ASSIGNED STAFF ROLE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    conditions.push(`(
      ADDED_ADMIN_TYPE = @staffType OR
      UPPER(ASSIGNED_TO) = @staffType OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(raw_data, '$.ADDED_ADMIN_TYPE')) AS st
        WHERE UPPER(TRIM(CAST(st AS STRING), '"')) = @staffType
      )
    )`);
    queryParams.staffType = staffType.trim().toUpperCase();
  }

  // 7. STAFF NAME / SALES EXECUTIVE
  if (staffName && staffName !== "Staff" && staffName !== "Staff Name" && staffName !== "All" && staffName.trim().length > 0) {
    conditions.push(`(
      LOWER(STAFF_NAME) = LOWER(@staffName) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(raw_data, '$.ASSIGNED_STAFF_NAME')) AS asn
        WHERE LOWER(TRIM(CAST(asn AS STRING), '"')) = LOWER(@staffName)
      )
    )`);
    queryParams.staffName = staffName.trim();
  }

  // 8. STATUS / CALL TYPE STATUS / COMPLAINT STATUS (Clustered)
  const effectiveStatus = status || serviceStatus;
  if (effectiveStatus && effectiveStatus !== "Status" && effectiveStatus !== "Service Status" && effectiveStatus !== "All" && effectiveStatus.trim().length > 0) {
    conditions.push(`(STATUS = @status OR CALL_TYPE_STATUS = @status)`);
    queryParams.status = effectiveStatus.trim().toUpperCase();
  }

  // 9. LOCATION
  if (location && location.trim().length > 0) {
    conditions.push(`LOWER(LOCATION) LIKE @locationPattern`);
    queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
  }

  // 10. BUILDING NAME
  if (buildingName && buildingName.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NAME) LIKE @buildingNamePattern`);
    queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
  }

  // 11. BUILDING NUMBER
  if (buildingNumber && buildingNumber.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NUMBER) LIKE @buildingNumberPattern`);
    queryParams.buildingNumberPattern = `%${buildingNumber.trim().toLowerCase()}%`;
  }

  // 12. SEARCH QUERY / INDIVIDUAL
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      conditions.push(`(
        LOWER(CUSTOMER_ID) = @exactQuery OR
        LOWER(CUSTOMER_CODE) = @exactQuery OR
        CUSTOMER_NAME_LOWERCASE = @exactQuery OR
        CUSTOMER_PHONE = @exactQuery OR
        PHONE_NUMBER = @exactQuery OR
        LOWER(TICKET_ID) = @exactQuery OR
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
        TICKET_ID = @queryText OR
        ORDER_NUMBER = @queryText OR
        CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@queryText), '%')
      )`);
      queryParams.queryText = queryText.trim();
    }
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  console.log("🔍 [fetchComplaintReportBigQuery] Generated dynamicFilters:\n", dynamicWhere || "(No dynamic filters)");

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // High-performance single-pass query with COUNT(1) OVER()
  const query = `
    SELECT 
      document_id,
      raw_data,
      COALESCE(created_millis, complaint_date_millis, 0) AS complaint_date_millis,
      COUNT(1) OVER() AS total_count
    FROM ${T_COMPLAINTS}
    ${dynamicWhere}
    ORDER BY COALESCE(created_millis, complaint_date_millis, 0) DESC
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
      dataObj.objectID = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing complaint report row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit);
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchComplaintReportBigQuery] Execution completed in ${duration}ms`);
  console.log(`📊 [fetchComplaintReportBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);

  if (resultList.length > 0) {
    console.log("🎯 [fetchComplaintReportBigQuery] First row preview:", {
      id: resultList[0].id,
      CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
      REGION: resultList[0].REGION,
      ROUTE_NUMBER: resultList[0].ROUTE_NUMBER,
      MAIN_ISSUE: resultList[0].MAIN_ISSUE,
      STATUS: resultList[0].CALL_TYPE_STATUS || resultList[0].STATUS,
    });
  } else {
    console.log("⚠️ [fetchComplaintReportBigQuery] 0 rows matched the query and filters.");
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
    setComplaintCache(cacheKey, finalResponse);
  }

  return finalResponse;
}

module.exports = fetchComplaintReportBigQuery;
module.exports.fetchComplaintReportBigQuery = fetchComplaintReportBigQuery;
module.exports.clearComplaintCache = clearComplaintCache;
