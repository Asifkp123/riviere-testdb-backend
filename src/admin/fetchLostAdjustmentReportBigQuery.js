const { bigquery: defaultBigQuery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
// Use the ultra-fast partitioned & clustered hybrid live view
const T_LOST_ADJUSTMENT = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.lost_adjustment_search_live\``;

// In-memory LRU cache for Lost Adjustment Report results (TTL: 60 seconds)
const lostAdjustmentCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getLostAdjustmentCache(key) {
  const entry = lostAdjustmentCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    lostAdjustmentCache.delete(key);
    return null;
  }
  return entry.data;
}

function setLostAdjustmentCache(key, data) {
  if (lostAdjustmentCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lostAdjustmentCache.keys().next().value;
    lostAdjustmentCache.delete(oldestKey);
  }
  lostAdjustmentCache.set(key, { data, timestamp: Date.now() });
}

function clearLostAdjustmentCache() {
  lostAdjustmentCache.clear();
}

function pad2(n) {
  return n.toString().padStart(2, "0");
}

function toDateObj(input) {
  if (!input) return null;
  if (input instanceof Date) return input;
  if (typeof input.toDate === "function") return input.toDate();
  if (typeof input === "number") {
    return new Date(input > 1e11 ? input : input * 1000);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      return new Date(num > 1e11 ? num : num * 1000);
    }
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(input);
  return isNaN(d.getTime()) ? null : d;
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Fetch Lost Adjustment Report from BigQuery with optimized hybrid live view.
 */
async function fetchLostAdjustmentReportBigQuery(arg1, arg2) {
  const startTime = Date.now();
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
    routeNumber,
    routeQuery,
    route,
    customerTypeQuery,
    customerType,
    customerCategory,
    deliveryDay,
    serviceDay,
    serviceDays,
    staff,
    staffName,
    customerName,
    staffType,
    product,
    productQuery,
    selectedProduct,
    queryText,
    isExport = false,
    isIndividual = false,
    exactMatch = false,
  } = filters;

  const effectivePageSize = isExport ? 1000000 : Math.max(1, toInt(pageSize || limit, 50));
  const effectivePage = Math.max(0, toInt(page !== undefined ? page : (currentPage ? currentPage - 1 : 0), 0));
  const offset = isExport ? 0 : effectivePage * effectivePageSize;

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = routeNumber || routeQuery || route;
  const effectiveCustomerType = customerTypeQuery || customerType || customerCategory;
  const effectiveServiceDay = deliveryDay || serviceDay || (Array.isArray(serviceDays) ? serviceDays.join(",") : serviceDays);
  const effectiveStaff = staff || staffName || customerName;
  const effectiveProduct = product || productQuery || selectedProduct;

  console.log("\n=======================================================");
  console.log("🔍 [fetchLostAdjustmentReportBigQuery] INCOMING REQUEST");
  console.log("Filters received:", JSON.stringify(filters));
  console.log("=======================================================");

  // Cache check for non-export queries
  const cacheKey = JSON.stringify({
    offset,
    effectivePageSize,
    effectiveFromDate,
    effectiveToDate,
    effectiveRegion,
    effectiveRoute,
    effectiveCustomerType,
    effectiveServiceDay,
    effectiveStaff,
    staffType,
    effectiveProduct,
    queryText,
    isExport,
    isIndividual,
    exactMatch,
  });

  if (!isExport) {
    const cachedResult = getLostAdjustmentCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchLostAdjustmentReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const conditions = [];
  const queryParams = {
    limit: effectivePageSize,
    offset: offset,
  };

  // 1. DATE RANGE (Partition Pruning + Millisecond Bounds)
  if (effectiveFromDate && effectiveToDate) {
    const startObj = toDateObj(effectiveFromDate);
    const endObj = toDateObj(effectiveToDate);
    if (startObj && endObj) {
      const start = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate(), 0, 0, 0, 0);
      const end = new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate(), 23, 59, 59, 999);

      const startMillis = start.getTime();
      const endMillis = end.getTime();
      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      conditions.push(`(
        (adjustment_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND adjustment_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
        OR
        (log_date IS NOT NULL AND log_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND log_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
        OR
        (adjustment_millis >= @startMillis AND adjustment_millis <= @endMillis)
      )`);

      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
    }
  }

  // 2. REGION (Clustered)
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    conditions.push(`LOWER(REGION) = LOWER(@region)`);
    queryParams.region = effectiveRegion.trim();
  }

  // 3. ROUTE (Clustered)
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All" && effectiveRoute.trim().length > 0) {
    const cleanRoute = effectiveRoute.trim().replace(/^Route\s*/i, "");
    conditions.push(`(
      ROUTE_NUMBER = @route OR
      ROUTE_NUMBER = @cleanRoute OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(raw_data, '$.ROUTE_NUMBER')) AS r
        WHERE LOWER(TRIM(CAST(r AS STRING), '"')) = LOWER(@route)
           OR LOWER(TRIM(CAST(r AS STRING), '"')) = LOWER(@cleanRoute)
      )
    )`);
    queryParams.route = effectiveRoute.trim();
    queryParams.cleanRoute = cleanRoute;
  }

  // 4. CUSTOMER CATEGORY / TYPE
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All" && effectiveCustomerType.trim().length > 0) {
    conditions.push(`(
      LOWER(CUSTOMER_CATEGORY) = LOWER(@customerType) OR
      LOWER(CUSTOMER_TYPE) = LOWER(@customerType)
    )`);
    queryParams.customerType = effectiveCustomerType.trim();
  }

  // 5. DELIVERY DAY / SERVICE DAY
  if (effectiveServiceDay && effectiveServiceDay !== "Service Day" && effectiveServiceDay !== "All" && effectiveServiceDay.trim().length > 0) {
    const days = effectiveServiceDay.split(",").map(s => s.trim()).filter(Boolean);
    if (days.length > 0) {
      const dayConditions = days.map((_, i) => `(
        LOWER(SERVICE_DAYS) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(raw_data, '$.DELIVERY_DAY'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(raw_data, '$.DELIVERY_DAYS'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(raw_data, '$.SERVICE_DAY'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(raw_data, '$.SERVICE_DAYS'), '')) LIKE @dayPattern${i}
      )`).join(" OR ");

      conditions.push(`(${dayConditions})`);
      days.forEach((d, i) => {
        queryParams[`dayPattern${i}`] = `%${d.toLowerCase()}%`;
      });
    }
  }

  // 6. STAFF TYPE (Clustered)
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    const cleanStaffType = staffType.trim().toLowerCase().replace(/[\s_-]+/g, "");
    conditions.push(`REGEXP_REPLACE(LOWER(STAFF_TYPE), r'[\\s_-]+', '') = @cleanStaffType`);
    queryParams.cleanStaffType = cleanStaffType;
  }

  // 7. STAFF NAME (Clustered)
  if (effectiveStaff && effectiveStaff !== "Staff" && effectiveStaff !== "Staff Name" && effectiveStaff !== "customer name" && effectiveStaff !== "All" && effectiveStaff.trim().length > 0) {
    conditions.push(`LOWER(STAFF_NAME) = LOWER(@staff)`);
    queryParams.staff = effectiveStaff.trim();
  }

  // 8. PRODUCT FILTER
  if (effectiveProduct && effectiveProduct !== "Product" && effectiveProduct !== "All" && effectiveProduct.trim().length > 0) {
    const cleanProduct = effectiveProduct.trim().toLowerCase();
    const withoutFilled = cleanProduct.replace(/^filled\s+/i, "");

    conditions.push(`(
      LOWER(LOST_PRODUCTS_NOT_GIVEN) LIKE @productPattern OR
      LOWER(LOST_PRODUCTS_NOT_GIVEN) LIKE @withoutFilledPattern OR
      LOWER(LOST_PRODUCTS) LIKE @productPattern OR
      LOWER(LOST_PRODUCTS) LIKE @withoutFilledPattern OR
      LOWER(PRODUCTS) LIKE @productPattern OR
      LOWER(PRODUCTS) LIKE @withoutFilledPattern OR
      LOWER(PRODUCT_NAME) = LOWER(@product) OR
      LOWER(PRODUCT_NAME) = LOWER(@withoutFilled)
    )`);
    queryParams.product = effectiveProduct.trim();
    queryParams.withoutFilled = withoutFilled;
    queryParams.productPattern = `%${cleanProduct}%`;
    queryParams.withoutFilledPattern = `%${withoutFilled}%`;
  }

  // 9. SEARCH QUERY / FULL TEXT SEARCH
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      conditions.push(`(
        LOWER(CUSTOMER_ID) = @exactQuery OR
        LOWER(CUSTOMER_CODE) = @exactQuery OR
        CUSTOMER_NAME_LOWERCASE = @exactQuery OR
        CUSTOMER_PHONE = @exactQuery OR
        PHONE_NUMBER = @exactQuery
      )`);
      queryParams.exactQuery = cleanQuery;
    } else {
      conditions.push(`(
        SEARCH(raw_data, @queryText) OR
        CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', @queryPattern, '%') OR
        CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
        PHONE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        CUSTOMER_ID = @queryText OR
        CUSTOMER_CODE = @queryText OR
        LOWER(BUILDING_NAME) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(BUILDING_NUMBER) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(REGION) LIKE CONCAT('%', @queryPattern, '%') OR
        ROUTE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        LOWER(STAFF_NAME) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(STAFF_TYPE) LIKE CONCAT('%', @queryPattern, '%')
      )`);
      queryParams.queryText = queryText.trim();
      queryParams.queryPattern = cleanQuery;
    }
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // Ultra-fast single-pass query with COUNT(1) OVER()
  const query = `
    SELECT 
      document_id,
      raw_data,
      adjustment_millis,
      COUNT(1) OVER() AS total_count
    FROM ${T_LOST_ADJUSTMENT}
    ${dynamicWhere}
    ORDER BY adjustment_millis DESC
    ${paginationClause}
  `;

  console.log("Executing Optimized BigQuery query for Lost Adjustment Report...");
  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await dataJob.getQueryResults();

  // Diagnostics and Stats Logging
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
      dataObj.objectID = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing lost adjustment report row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / effectivePageSize) || 1;

  const result = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage: effectivePage,
    pageSize: effectivePageSize,
  };

  // Cache store
  if (!isExport) {
    setLostAdjustmentCache(cacheKey, result);
  }

  return result;
}

module.exports = fetchLostAdjustmentReportBigQuery;
module.exports.clearLostAdjustmentCache = clearLostAdjustmentCache;
