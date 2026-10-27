const { bigquery } = require("../bigquery");

// Clean, fully-featured, 100% real-time hybrid search view
const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customers_search_live`";

// In-memory LRU cache for Existing Customers report results (TTL: 60 seconds)
const existingCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getExistingCache(key) {
  const entry = existingCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    existingCache.delete(key);
    return null;
  }
  return entry.data;
}

function setExistingCache(key, data) {
  if (existingCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = existingCache.keys().next().value;
    existingCache.delete(oldestKey);
  }
  existingCache.set(key, { data, timestamp: Date.now() });
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Fetch Existing Customers from BigQuery with full filtering and pagination
 * Uses clean partitioned hybrid live view (`customers_search_live`)
 */
async function fetchExistingCustomersBigQuery(params = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchExistingCustomersBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params (req.query):", JSON.stringify(params, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check (0 MB / 0ms)
  const cacheKey = JSON.stringify(params || {});
  const cachedResult = getExistingCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [fetchExistingCustomersBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return cachedResult;
  }

  const {
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeQuery,
    routeNumber,
    route,
    customerTypeQuery,
    customerCategory,
    customerCategoryQuery,
    customerType,
    serviceDay,
    serviceDayQuery,
    staffType,
    staffTypeQuery,
    staffName,
    salesExecutiveQuery,
    salesManQuery,
    salesExecutive,
    salesMan,
    addedByName,
    addedBy,
    dsrBottles,
    dsrBottlesQuery,
    price,
    priceQuery,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    foc,
    focQty,
    mFoc,
    mfoc,
    mFocQty,
    productQuery,
    location,
    customerLocation,
    buildingName,
    building,
    buildingNumber,
    statusQuery,
    customerStatus,
    status,
    queryText,
    searchTerm,
    query,
    page = 0,
    pageSize = 50,
    isExport = false,
  } = params;

  const rawQueryText = queryText || searchTerm || query || "";
  const rawRegion = regionQuery || region || "";
  const rawRoute = routeQuery || routeNumber || route || "";
  const rawCategory = customerCategory || customerCategoryQuery || "";
  const rawType = customerTypeQuery || customerType || "";
  const rawStatus = customerStatus || statusQuery || status || "";
  const rawServiceDay = serviceDayQuery || serviceDay || "";
  const rawBuilding = buildingName || building || "";
  const rawBuildingNumber = buildingNumber || "";
  const rawLocation = customerLocation || location || "";
  const rawStaffType = staffTypeQuery || staffType || "";
  const rawSalesMan = salesManQuery || salesMan || "";
  const rawSalesExecutive = salesExecutiveQuery || salesExecutive || "";
  const rawAddedBy = addedByName || addedBy || staffName || "";
  const rawPrice = priceQuery !== undefined && priceQuery !== "" ? priceQuery : (price !== undefined && price !== "" ? price : "");
  const rawDsr = dsrBottlesQuery !== undefined && dsrBottlesQuery !== "" ? dsrBottlesQuery : (dsrBottles !== undefined && dsrBottles !== "" ? dsrBottles : "");
  const rawFoc = foc !== undefined && foc !== "" ? foc : (focQty !== undefined && focQty !== "" ? focQty : "");
  const rawMFoc = mFoc !== undefined && mFoc !== "" ? mFoc : (mfoc !== undefined && mfoc !== "" ? mfoc : (mFocQty !== undefined && mFocQty !== "" ? mFocQty : ""));
  const rawStart = startDate || fromDate;
  const rawEnd = endDate || toDate;

  const isExportBool = isExport === true || isExport === "true" || pageSize === 0 || pageSize === "0";
  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(pageSize, 50));
  const offset = currentPage * limit;

  const conditions = [];
  const queryParams = {};

  // Base Condition: Only existing customers (EXISTING_CUSTOMER = 'YES' or CALL_TYPE = 'EXISTING CUSTOMER')
  conditions.push("(UPPER(COALESCE(EXISTING_CUSTOMER, '')) = 'YES' OR UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER')");
  conditions.push("UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')");

  // 1. Text Search (Search Index + Substring fallback)
  if (rawQueryText && String(rawQueryText).trim().length > 0) {
    const rawQuery = String(rawQueryText).trim();
    const clean = rawQuery.toLowerCase();
    queryParams.cleanQuery = clean;
    queryParams.searchPattern = `%${clean}%`;
    queryParams.searchIndexQuery = rawQuery;

    conditions.push(`(
      SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, WHATSAPP_NUMBER, CUSTOMER_CODE, CUSTOMER_ID, BUILDING_NAME, LOCATION), @searchIndexQuery)
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
      OR CUSTOMER_NAME_LOWERCASE LIKE @searchPattern
      OR CUSTOMER_PHONE LIKE @searchPattern
      OR WHATSAPP_NUMBER LIKE @searchPattern
      OR LOWER(CUSTOMER_CODE) LIKE @searchPattern
      OR LOWER(CUSTOMER_ID) LIKE @searchPattern
      OR BUILDING_NAME_LOWERCASE LIKE @searchPattern
      OR LOCATION_LOWERCASE LIKE @searchPattern
    )`);
  }

  // 2. Region (Dynamic Range Bucket Partitioning for 98%+ Scan Drop)
  if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
    conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
    conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
    queryParams.region = String(rawRegion).trim();
  }

  // 3. Route
  if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
    conditions.push(`ROUTE_NUMBER = @routeNumber`);
    queryParams.routeNumber = String(rawRoute).trim();
  }

  // 4a. Customer Category
  if (rawCategory && rawCategory !== "All" && rawCategory !== "Customer Category" && String(rawCategory).trim() !== "") {
    const catStr = String(rawCategory).trim();
    conditions.push(`(
      LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)
      OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerCategory), '%')
    )`);
    queryParams.customerCategory = catStr;
  }

  // 4b. Customer Type
  if (rawType && rawType !== "All" && rawType !== "Customer Type" && String(rawType).trim() !== "") {
    const typeStr = String(rawType).trim();
    if (typeStr === 'Pet Bottle Customer') {
      conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
    } else if (typeStr === 'Credit Customer') {
      conditions.push(`UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES'`);
    } else if (typeStr === 'One Time Customer' || typeStr === 'One - time Customer') {
      conditions.push(`UPPER(COALESCE(ONE_TIME_CUSTOMER, 'NO')) = 'YES'`);
    } else if (!rawCategory) {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@customerType)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerType), '%')
      )`);
      queryParams.customerType = typeStr;
    }
  }

  // 5. Customer Status (Filter specifically within existing customers)
  if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && rawStatus !== "Selected Status" && String(rawStatus).trim() !== "") {
    const statusUpper = String(rawStatus).trim().toUpperCase();
    if (statusUpper === "VACATION") {
      conditions.push("(UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES'))");
    } else if (statusUpper === "ACTIVE") {
      conditions.push("(NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'ACTIVE')");
    } else if (statusUpper === "INACTIVE") {
      conditions.push("(NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'INACTIVE')");
    } else {
      conditions.push("LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)");
      queryParams.customerStatus = String(rawStatus).trim();
    }
  }

  // 6. Building Name
  if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
    conditions.push(`BUILDING_NAME_LOWERCASE LIKE @buildingNamePattern`);
    queryParams.buildingNamePattern = `%${String(rawBuilding).trim().toLowerCase()}%`;
  }

  // 7. Building Number
  if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
    conditions.push(`BUILDING_NUMBER = @buildingNumber`);
    queryParams.buildingNumber = String(rawBuildingNumber).trim();
  }

  // 8. Location
  if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
    conditions.push(`(LOCATION_LOWERCASE LIKE @locationPattern OR LOWER(STREET_NAME) LIKE @locationPattern)`);
    queryParams.locationPattern = `%${String(rawLocation).trim().toLowerCase()}%`;
  }

  // 9. Staff Type
  if (rawStaffType && rawStaffType !== "All" && rawStaffType !== "Staff Type" && String(rawStaffType).trim() !== "") {
    const cleanStaffType = String(rawStaffType).replace(/[\s_-]+/g, "").toLowerCase();
    const staffTypeCondition = `(
      LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)
      OR LOWER(ADDED_ADMIN_TYPE) = LOWER(@cleanStaffType)
      OR REGEXP_REPLACE(LOWER(COALESCE(ADDED_ADMIN_TYPE, '')), r'[\\s_-]+', '') = @cleanStaffType
    )`;
    if (rawAddedBy && rawAddedBy !== "All" && String(rawAddedBy).trim() !== "") {
      conditions.push(`(${staffTypeCondition} OR ADDED_ADMIN_TYPE IS NULL OR TRIM(ADDED_ADMIN_TYPE) = '')`);
    } else {
      conditions.push(staffTypeCondition);
    }
    queryParams.staffType = String(rawStaffType).trim();
    queryParams.cleanStaffType = cleanStaffType;
  }

  // 10. Staff Name / Sales Executive / Sales Man
  const staffMatchConditions = [];
  if (rawAddedBy && rawAddedBy !== "All" && String(rawAddedBy).trim() !== "") {
    staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@addedByParam)`);
    staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@addedByParam)`);
    staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@addedByParam)`);
    staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@addedByParam)`);
    queryParams.addedByParam = String(rawAddedBy).trim();
  } else if (rawSalesExecutive && rawSalesExecutive !== "All" && rawSalesExecutive !== "Sales Executive" && String(rawSalesExecutive).trim() !== "") {
    staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesExecutiveParam)`);
    staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesExecutiveParam)`);
    staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesExecutiveParam)`);
    staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesExecutiveParam)`);
    queryParams.salesExecutiveParam = String(rawSalesExecutive).trim();
  } else if (rawSalesMan && rawSalesMan !== "All" && rawSalesMan !== "Sales Man" && String(rawSalesMan).trim() !== "") {
    staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesManParam)`);
    staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesManParam)`);
    staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesManParam)`);
    staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesManParam)`);
    queryParams.salesManParam = String(rawSalesMan).trim();
  }
  if (staffMatchConditions.length > 0) {
    conditions.push(`(${staffMatchConditions.join(" OR ")})`);
  }

  // 11. Customer Price
  if (rawPrice !== "" && rawPrice !== null && rawPrice !== undefined) {
    const priceVal = parseFloat(rawPrice);
    if (!isNaN(priceVal)) {
      conditions.push(`SAFE_CAST(CUSTOMER_PRICE AS FLOAT64) = @priceVal`);
      queryParams.priceVal = priceVal;
    }
  }

  // 12. DSR Bottles
  if (rawDsr && rawDsr !== "All" && String(rawDsr).trim() !== "") {
    const dsrNum = parseInt(rawDsr, 10);
    if (!isNaN(dsrNum)) {
      conditions.push(`SAFE_CAST(DSR_BOTTLES AS INT64) = @dsrVal`);
      queryParams.dsrVal = dsrNum;
    }
  }

  // 13. FOC
  if (rawFoc && rawFoc !== "All" && String(rawFoc).trim() !== "") {
    if (rawFoc === "FOC" || rawFoc === "Yes" || rawFoc === true || rawFoc === "true") {
      conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) > 0`);
    } else {
      const focVal = parseFloat(rawFoc);
      if (!isNaN(focVal)) {
        conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) = @focVal`);
        queryParams.focVal = focVal;
      }
    }
  }

  // 14. MFOC
  if (rawMFoc && rawMFoc !== "All" && String(rawMFoc).trim() !== "") {
    if (rawMFoc === "MFOC" || rawMFoc === "Yes" || rawMFoc === true || rawMFoc === "true") {
      conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) > 0`);
    } else {
      const mfocVal = parseFloat(rawMFoc);
      if (!isNaN(mfocVal)) {
        conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) = @mfocVal`);
        queryParams.mfocVal = mfocVal;
      }
    }
  }

  // 15. Pet Bottle Customer
  if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
    conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
  }

  // 16. Pet Bottle FOC
  if (fromPetBottleFoc && fromPetBottleFoc !== "All" && fromPetBottleFoc !== "") {
    if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
      conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) > 0`);
    } else {
      const pFoc = parseInt(fromPetBottleFoc, 10);
      if (!isNaN(pFoc)) {
        conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) = @petBottleFocVal`);
        queryParams.petBottleFocVal = pFoc;
      }
    }
  }

  // 17. Product Query
  if (productQuery && productQuery !== "Product" && productQuery !== "All" && String(productQuery).trim().length > 0) {
    const prod = String(productQuery).trim().toLowerCase();
    if (prod.includes("5 gallon") || prod.includes("five gallon")) {
      conditions.push(`(SAFE_CAST(REQUIRED_BOTTLES AS INT64) > 0 OR SAFE_CAST(DSR_BOTTLES AS INT64) > 0)`);
    } else if (prod.includes("pet bottle")) {
      conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
    }
  }

  // 18. Service Day (Delivery Day array contains)
  if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
    if (Array.isArray(rawServiceDay)) {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) IN UNNEST(@serviceDaysArray))`);
      queryParams.serviceDaysArray = rawServiceDay.map((s) => String(s).trim().toLowerCase());
    } else {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      queryParams.serviceDay = String(rawServiceDay).trim();
    }
  }

  // 19. Date Range (ADDED_DATE_MILLIS)
  if (rawStart && rawEnd) {
    let startMillis = 0;
    let endMillis = 0;
    try {
      const s = new Date(rawStart);
      const e = new Date(rawEnd);
      // Ensure UTC start of day 00:00:00.000 and end of day 23:59:59.999
      startMillis = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 0, 0, 0, 0)).getTime();
      endMillis = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59, 999)).getTime();
    } catch (err) {
      if (!isNaN(Number(rawStart))) {
        startMillis = Number(rawStart);
        endMillis = Number(rawEnd);
      }
    }
    if (startMillis && endMillis) {
      conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @startMillis AND COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @endMillis`);
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  if (!isExportBool) {
    queryParams.limit = limit;
    queryParams.offset = offset;
  }

  const sql = `
    SELECT 
      CUSTOMER_ID,
      CUSTOMER_CODE,
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      WHATSAPP_NUMBER,
      BUILDING_NAME,
      BUILDING_NUMBER,
      BUILDING_ID,
      BUILDING_LOCATION,
      LOCATION,
      ROOM_NUMBER,
      FLOOR,
      REGION,
      ROUTE_NUMBER,
      CUSTOMER_CATEGORY,
      CASE 
        WHEN UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED') THEN 'CANCELLED'
        WHEN (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')) THEN 'VACATION'
        ELSE CUSTOMER_STATUS 
      END AS CUSTOMER_STATUS,
      CUSTOMER_STATUS AS STATUS,
      '' AS INACTIVE_DATE,
      VACATION_STATUS,
      DND_STATUS,
      ENQUIRY_STATUS,
      FOLLOWUP_STATUS,
      DELIVERY_DAY,
      CUSTOMER_PRICE,
      CUSTOMER_TAX_CATEGORY,
      VAT_AMOUNT,
      REQUIRED_BOTTLES,
      DSR_BOTTLES,
      EMAIL_ID,
      STREET_NAME,
      MAIN_ROAD,
      LAND_MARK,
      REMARKS,
      SECTION,
      PET_BOTTLE_CUSTOMER,
      ONE_TIME_CUSTOMER,
      CREDIT_CUSTOMER,
      APPROVED_FOC_BOTTLES,
      APPROVED_MARKETING_FOC_BOTTLES,
      COALESCE(
        NULLIF(CUSTOMER_JOINED_DATE, ''),
        NULLIF(ADDED_BY_DATE, ''),
        NULLIF(CAST(NULLIF(ADDED_BY_DATE_MILLIS, 0) AS STRING), ''),
        NULLIF(CAST(NULLIF(ADDED_DATE_MILLIS, 0) AS STRING), ''),
        ''
      ) AS CUSTOMER_JOINED_DATE,
      ADDED_BY_DATE,
      ADDED_BY_DATE_MILLIS,
      CUSTOMER_PHONE_NUMBERS,
      LATITUDE,
      LONGITUDE,
      ADDED_ADMIN_TYPE,
      COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '') AS ADDED_BY_NAME,
      COALESCE(NULLIF(ADDED_BY, ''), NULLIF(ADDED_BY_NAME, ''), '') AS ADDED_BY,
      COALESCE(NULLIF(SALES_MAN, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_MAN,
      COALESCE(NULLIF(SALES_EXECUTIVE, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_EXECUTIVE,
      COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) AS ADDED_DATE,
      EXISTING_CUSTOMER,
      CALL_TYPE,
      COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
    FROM ${VIEW_REF}
    ${whereClause}
    ORDER BY COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) DESC
    ${!isExportBool ? "LIMIT @limit OFFSET @offset" : ""}
  `;

  console.log("🔍 [fetchExistingCustomersBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
  console.log("🔍 [fetchExistingCustomersBigQuery] Query parameters:", JSON.stringify(queryParams, null, 2));

  // Run unified query with BigQuery stats tracking
  const [dataJob] = await bigquery.createQueryJob({ query: sql, params: queryParams });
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

  const totalCount = rows.length > 0 ? parseInt(rows[0]?.TOTAL_RECORDS_COUNT || 0, 10) : 0;
  const totalPages = Math.ceil(totalCount / limit) || 1;
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchExistingCustomersBigQuery] Execution completed in ${duration}ms`);
  console.log(`⚡ [fetchExistingCustomersBigQuery] Bytes Processed: ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)${isCacheHit ? " [CACHE HIT - $0.00 COST]" : ""}`);
  console.log(`📊 [fetchExistingCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
  if (rows.length > 0) {
    console.log("🎯 [fetchExistingCustomersBigQuery] First row preview:", {
      CUSTOMER_ID: rows[0].CUSTOMER_ID,
      CUSTOMER_NAME: rows[0].CUSTOMER_NAME,
      REGION: rows[0].REGION,
      ROUTE_NUMBER: rows[0].ROUTE_NUMBER,
      STATUS: rows[0].CUSTOMER_STATUS,
    });
  } else {
    console.log("⚠️ [fetchExistingCustomersBigQuery] 0 rows matched the query and filters.");
  }
  console.log("=======================================================\n");

  const resultPayload = {
    success: true,
    data: rows,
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

  setExistingCache(cacheKey, resultPayload);

  return resultPayload;
}

module.exports = { fetchExistingCustomersBigQuery };
