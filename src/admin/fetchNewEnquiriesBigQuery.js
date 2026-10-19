const { bigquery: defaultBigQuery } = require("../bigquery");

function pad2(n) {
  return n.toString().padStart(2, "0");
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live view
const T_ENQUIRIES = `\`${BQ_PROJECT}.ENQUIRIES.enquiries_search_live\``;

// In-memory LRU cache for New Enquiries report results (TTL: 60 seconds)
const enquiryCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getEnquiryCache(key) {
  const entry = enquiryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    enquiryCache.delete(key);
    return null;
  }
  return entry.data;
}

function setEnquiryCache(key, data) {
  if (enquiryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = enquiryCache.keys().next().value;
    enquiryCache.delete(oldestKey);
  }
  enquiryCache.set(key, { data, timestamp: Date.now() });
}

function clearEnquiryCache() {
  enquiryCache.clear();
}

/**
 * High-performance BigQuery fetch for New Enquiries Report
 * Supports dual invocation signature:
 *  - fetchNewEnquiriesBigQuery(filters)
 *  - fetchNewEnquiriesBigQuery(bigqueryInstance, filters)
 */
async function fetchNewEnquiriesBigQuery(arg1, arg2) {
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

  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchNewEnquiriesBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params:", JSON.stringify(filters, null, 2));
  console.log("=======================================================");

  const {
    limit = 50,
    currentPage = 1,
    fromDate,
    toDate,
    startDate,
    endDate,
    rQuery,
    routeQuery,
    routeNumber,
    route,
    sName,
    staffName,
    salesExecutiveQuery,
    regionQuery,
    region,
    foc,
    mFoc,
    customerTypeQuery,
    customerType,
    staffType,
    fromPetBottle,
    isPetBottleCustomer,
    fromPetBottleFoc,
    isPetBottleFoc,
    petBottleFocQty,
    oneTimeCustomer,
    enquiryStatus,
    status,
    statusQuery,
    customerName,
    customerNameQuery,
    buildingName,
    buildingNameQuery,
    buildingNumber,
    buildingNumberQuery,
    locationQuery,
    location,
    queryText,
    addedByType,
    isExport = false,
  } = filters;

  const parsedLimit = toInt(limit, 50);
  const parsedPage = toInt(currentPage, 1);
  const offset = Math.max(0, (parsedPage - 1) * parsedLimit);

  // Check LRU Cache on read-only queries (non-export)
  const cacheKey = JSON.stringify({
    parsedPage,
    parsedLimit,
    fromDate,
    toDate,
    startDate,
    endDate,
    rQuery,
    routeQuery,
    routeNumber,
    route,
    sName,
    staffName,
    salesExecutiveQuery,
    regionQuery,
    region,
    foc,
    mFoc,
    customerTypeQuery,
    customerType,
    staffType,
    fromPetBottle,
    isPetBottleCustomer,
    fromPetBottleFoc,
    isPetBottleFoc,
    petBottleFocQty,
    oneTimeCustomer,
    enquiryStatus,
    status,
    statusQuery,
    customerName,
    customerNameQuery,
    buildingName,
    buildingNameQuery,
    buildingNumber,
    buildingNumberQuery,
    locationQuery,
    location,
    queryText,
    addedByType,
    isExport,
  });

  if (!isExport) {
    const cachedResult = getEnquiryCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchNewEnquiriesBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = rQuery || routeQuery || routeNumber || route;
  const effectiveCustomerType = customerTypeQuery || customerType;
  const effectiveStaffName = sName || staffName || salesExecutiveQuery;
  const effectiveLocation = locationQuery || location;
  const effectiveCustomerName = customerName || customerNameQuery;
  const effectiveStatus = enquiryStatus || status || statusQuery;
  const effectivePetBottle = fromPetBottle || isPetBottleCustomer;
  const effectivePetBottleFoc = fromPetBottleFoc || isPetBottleFoc;
  const effectiveBuildingName = buildingName || buildingNameQuery;
  const effectiveBuildingNumber = buildingNumber || buildingNumberQuery;
  const effectiveStaffType = staffType || addedByType;

  const conditions = [];
  const queryParams = {
    limit: parsedLimit,
    offset: offset,
  };

  // 1. DATE RANGE (with Partition Pruning & Millisecond Bounds)
  if (effectiveFromDate && effectiveToDate) {
    const startObj = new Date(effectiveFromDate);
    const endObj = new Date(effectiveToDate);
    if (!isNaN(startObj.getTime()) && !isNaN(endObj.getTime())) {
      startObj.setHours(0, 0, 0, 0);
      endObj.setHours(23, 59, 59, 999);
      const startMs = startObj.getTime();
      const endMs = endObj.getTime();

      const startStr = `${startObj.getFullYear()}-${pad2(startObj.getMonth() + 1)}-${pad2(startObj.getDate())}`;
      const endStr = `${endObj.getFullYear()}-${pad2(endObj.getMonth() + 1)}-${pad2(endObj.getDate())}`;

      queryParams.startDateStr = startStr;
      queryParams.endDateStr = endStr;
      queryParams.startTimestampMs = startMs;
      queryParams.endTimestampMs = endMs;

      // Partition Pruning on enquiry_date with 1-day safety window for timezones
      conditions.push(`enquiry_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                                    AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
      // Exact Millisecond Match
      conditions.push(`(enquiry_date_millis >= @startTimestampMs AND enquiry_date_millis <= @endTimestampMs)`);
    }
  }

  // 2. REGION (Clustered)
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    conditions.push(`LOWER(REGION) = LOWER(@regionQuery)`);
    queryParams.regionQuery = effectiveRegion.trim();
  }

  // 3. ROUTE (Clustered)
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All" && effectiveRoute.trim().length > 0) {
    conditions.push(`ROUTE_NUMBER = @routeQuery`);
    queryParams.routeQuery = effectiveRoute.trim();
  }

  // 4. CUSTOMER TYPE / CATEGORY (Clustered)
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All" && effectiveCustomerType.trim().length > 0) {
    conditions.push(`LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)`);
    queryParams.customerTypeQuery = effectiveCustomerType.trim();
  }

  // 5. STAFF TYPE
  if (effectiveStaffType && effectiveStaffType !== "Staff Type" && effectiveStaffType !== "All" && effectiveStaffType.trim().length > 0) {
    conditions.push(`(
      LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(raw_data, '$.ADDED_ADMIN_TYPE')) AS st
        WHERE LOWER(TRIM(CAST(st AS STRING), '"')) = LOWER(@staffType)
      )
    )`);
    queryParams.staffType = effectiveStaffType.trim();
  }

  // 6. STAFF NAME / SALES EXECUTIVE
  if (effectiveStaffName && effectiveStaffName !== "Staff Name" && effectiveStaffName !== "All" && effectiveStaffName.trim().length > 0) {
    conditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@staffName)`);
    queryParams.staffName = effectiveStaffName.trim();
  }

  // 7. LOCATION
  if (effectiveLocation && effectiveLocation !== "All" && effectiveLocation.trim().length > 0) {
    conditions.push(`LOWER(LOCATION) = LOWER(@locationQuery)`);
    queryParams.locationQuery = effectiveLocation.trim();
  }

  // 8. CUSTOMER NAME
  if (effectiveCustomerName && effectiveCustomerName !== "All" && effectiveCustomerName.trim().length > 0) {
    conditions.push(`CUSTOMER_NAME_LOWERCASE LIKE @customerNamePattern`);
    queryParams.customerNamePattern = `%${effectiveCustomerName.trim().toLowerCase()}%`;
  }

  // 9. BUILDING NAME
  if (effectiveBuildingName && effectiveBuildingName !== "All" && effectiveBuildingName.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NAME) = LOWER(@buildingName)`);
    queryParams.buildingName = effectiveBuildingName.trim();
  }

  // 10. BUILDING NUMBER
  if (effectiveBuildingNumber && effectiveBuildingNumber !== "All" && effectiveBuildingNumber.trim().length > 0) {
    conditions.push(`LOWER(BUILDING_NUMBER) = LOWER(@buildingNumber)`);
    queryParams.buildingNumber = effectiveBuildingNumber.trim();
  }

  // 11. ENQUIRY STATUS (Clustered)
  if (effectiveStatus && effectiveStatus !== "All" && effectiveStatus.trim().length > 0) {
    const normStatus = effectiveStatus.trim().toUpperCase();
    if (normStatus === "SALED" || normStatus === "SALE") {
      conditions.push(`(ENQUIRY_STATUS = 'SALE' OR ENQUIRY_STATUS = 'SALED')`);
    } else {
      conditions.push(`ENQUIRY_STATUS = @enquiryStatus`);
      queryParams.enquiryStatus = normStatus;
    }
  }

  // 12. ONE TIME CUSTOMER
  if (oneTimeCustomer === "Yes" || oneTimeCustomer === "YES" || oneTimeCustomer === true || oneTimeCustomer === "true") {
    conditions.push(`ONE_TIME_CUSTOMER = 'YES'`);
  }

  // 13. PET BOTTLE CUSTOMER
  if (effectivePetBottle === "Yes" || effectivePetBottle === "YES" || effectivePetBottle === true || effectivePetBottle === "true") {
    conditions.push(`PET_BOTTLE_CUSTOMER = 'YES'`);
  }

  // 14. PET BOTTLE FOC
  if (petBottleFocQty && petBottleFocQty !== "" && petBottleFocQty !== "All") {
    conditions.push(`(
      PET_BOTTLE_FOC_COUNT = SAFE_CAST(@petBottleFocQty AS INT64) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS')))) AS k
        WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
          AND (
            COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
            OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
          )
      ) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_QUERY_ARRAY(raw_data, '$.PRODUCTS')) AS p
        WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
          AND (
            COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
            OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
          )
      )
    )`);
    queryParams.petBottleFocQty = String(petBottleFocQty);
  } else if (effectivePetBottleFoc === "Yes" || effectivePetBottleFoc === "YES" || effectivePetBottleFoc === true || effectivePetBottleFoc === "true" || effectivePetBottleFoc === "All") {
    conditions.push(`(
      PET_BOTTLE_FOC_COUNT > 0 OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS')))) AS k
        WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
          AND (
            COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) > 0
            OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC), 0) > 0
          )
      ) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_QUERY_ARRAY(raw_data, '$.PRODUCTS')) AS p
        WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
          AND (
            COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) > 0
            OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) > 0
          )
      )
    )`);
  }

  // 15. FOC
  if (foc && foc !== "FOC") {
    if (foc === "All" || foc === "true" || foc === true) {
      conditions.push(`EXTRA_APPROVED_FOC_COUNT > 0`);
    } else {
      conditions.push(`EXTRA_APPROVED_FOC_COUNT = SAFE_CAST(@focVal AS INT64)`);
      queryParams.focVal = String(foc);
    }
  }

  // 16. MFOC
  if (mFoc && mFoc !== "MFOC") {
    if (mFoc === "All" || mFoc === "true" || mFoc === true) {
      conditions.push(`NUMBER_OF_MARKETING_FOC_BOTTLES > 0`);
    } else {
      conditions.push(`NUMBER_OF_MARKETING_FOC_BOTTLES = SAFE_CAST(@mFocVal AS INT64)`);
      queryParams.mFocVal = String(mFoc);
    }
  }

  // 17. SEARCH INDEX / QUERY TEXT
  if (queryText && queryText.trim().length > 0) {
    const q = queryText.trim();
    conditions.push(`(
      SEARCH(raw_data, @queryText) OR
      CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
      CUSTOMER_ID = @queryText OR
      ENQUIRY_ID = @queryText OR
      document_id = @queryText OR
      CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@queryText), '%')
    )`);
    queryParams.queryText = q;
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  console.log("🔍 [fetchNewEnquiriesBigQuery] Generated dynamicFilters:\n", dynamicWhere || "(No dynamic filters)");

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // High-performance single-pass query with COUNT(1) OVER()
  const query = `
    SELECT
      document_id,
      raw_data,
      enquiry_date_millis,
      COUNT(1) OVER() AS total_count
    FROM ${T_ENQUIRIES}
    ${dynamicWhere}
    ORDER BY enquiry_date_millis DESC
    ${paginationClause}
  `;

  const [job] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await job.getQueryResults();

  // Diagnostics and Stats Logging
  const [metadata] = await job.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const bytesProcessedMB = (dataBytesProcessed / (1024 * 1024)).toFixed(4);
  const bytesBilledMB = (dataBytesBilled / (1024 * 1024)).toFixed(4);
  const slotMillis = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || 0;
  const isCacheHit = Boolean(queryStats.cacheHit || dataBytesProcessed === 0);

  console.log("\n=================== BIGQUERY MB STATS ===================");
  console.log(`🔥 TOTAL BYTES SCANNED : ${bytesProcessedMB} MB (${dataBytesProcessed} bytes)`);
  console.log(`💳 TOTAL BYTES BILLED  : ${bytesBilledMB} MB (${dataBytesBilled} bytes)`);
  console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES (0 MB - Free)" : "NO (Live Scanned from BigQuery Storage)"}`);
  console.log(`⏱️ Total Slot Millis    : ${slotMillis}`);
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
      console.error("Error parsing enquiry row JSON: ", e);
    }
  }

  const totalPages = parsedLimit > 0 ? Math.ceil(totalCount / parsedLimit) : 1;
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchNewEnquiriesBigQuery] Execution completed in ${duration}ms`);
  console.log(`📊 [fetchNewEnquiriesBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);

  if (resultList.length > 0) {
    console.log("🎯 [fetchNewEnquiriesBigQuery] First row preview:", {
      id: resultList[0].id,
      CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
      REGION: resultList[0].REGION,
      ROUTE_NUMBER: resultList[0].ROUTE_NUMBER,
      ENQUIRY_STATUS: resultList[0].ENQUIRY_STATUS,
    });
  } else {
    console.log("⚠️ [fetchNewEnquiriesBigQuery] 0 rows matched the query and filters.");
  }

  const finalResponse = {
    data: resultList,
    totalCount: totalCount,
    totalPages: totalPages,
    currentPage: parsedPage,
    pageSize: parsedLimit,
  };

  // Cache response in memory for 60 seconds
  if (!isExport) {
    setEnquiryCache(cacheKey, finalResponse);
  }

  return finalResponse;
}

module.exports = fetchNewEnquiriesBigQuery;
module.exports.fetchNewEnquiriesBigQuery = fetchNewEnquiriesBigQuery;
module.exports.clearEnquiryCache = clearEnquiryCache;
