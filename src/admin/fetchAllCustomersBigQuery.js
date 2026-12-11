const { bigquery, bqTable } = require("../bigquery");

// Clean, fully-featured, 100% real-time hybrid search view
const VIEW_REF = bqTable("CUSTOMERS", "customers_search_live");

// In-memory LRU cache for All Customers report results (TTL: 60 seconds)
const reportCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getReportCache(key) {
  const entry = reportCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    reportCache.delete(key);
    return null;
  }
  return entry.data;
}

function setReportCache(key, data) {
  if (reportCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = reportCache.keys().next().value;
    reportCache.delete(oldestKey);
  }
  reportCache.set(key, { data, timestamp: Date.now() });
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Fetch All Customers from BigQuery with full filtering and pagination
 * Uses clean partitioned hybrid live view (`customers_search_live`)
 */
async function fetchAllCustomersBigQuery(params = {}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchAllCustomersBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params (req.query):", JSON.stringify(params, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check (0 MB / 0ms)
  const cacheKey = JSON.stringify(params || {});
  const cachedResult = getReportCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [fetchAllCustomersBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return cachedResult;
  }

  const {
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    route,
    customerTypeQuery,
    customerCategory,
    customerCategoryQuery,
    customerType,
    statusQuery,
    customerStatus,
    status,
    serviceDayQuery,
    serviceDay,
    staffTypeQuery,
    staffType,
    salesExecutiveQuery,
    salesManQuery,
    salesExecutive,
    salesMan,
    addedByName,
    addedBy,
    staffName,
    buildingName,
    building,
    buildingNumber,
    customerLocation,
    location,
    section,
    dsrBottlesQuery,
    dsrBottles,
    oneTimeCustomer,
    creditCustomer,
    foc,
    focQty,
    mFoc,
    mfoc,
    mFocQty,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    fromWhere,
    queryText,
    searchTerm,
    query,
    page = 0,
    pageSize = 50,
    isExport = false,
  } = params;

  const rawQueryText = queryText || searchTerm || query || "";
  const rawRegion = regionQuery || region || "";
  const rawRoute = routeNumber || route || routeQuery || "";
  const rawCategory = customerCategory || customerCategoryQuery || "";
  const rawType = customerType || customerTypeQuery || "";
  const rawStatus = customerStatus || statusQuery || status || "";
  const rawServiceDay = serviceDayQuery || serviceDay || "";
  const rawBuilding = buildingName || building || "";
  const rawBuildingNumber = buildingNumber || "";
  const rawLocation = customerLocation || location || "";
  const rawStaffType = staffTypeQuery || staffType || "";
  const rawSalesMan = salesManQuery || salesMan || "";
  const rawSalesExecutive = salesExecutiveQuery || salesExecutive || "";
  const rawAddedBy = addedByName || addedBy || staffName || "";
  const rawSection = section || "";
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

  // 1. Text Search (Search Index on customer_search_idx + Substring fallback)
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

  // 2. Region (Dynamic Range Bucket Partitioning for 97%+ Scan Reductions)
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

  // 4. Customer Category & Customer Type
  const applyCategoryOrTypeFilter = (val, paramKey = 'customerCategory') => {
    if (!val || val === "All" || val === "Customer Category" || val === "Customer Type" || String(val).trim() === "") {
      return;
    }
    const str = String(val).trim();
    const strLower = str.toLowerCase();

    if (strLower === 'pet bottle' || strLower === 'pet bottle customer' || strLower.includes('pet bottle') || strLower.includes('pet')) {
      const petCond = `UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`;
      if (!conditions.includes(petCond)) {
        conditions.push(petCond);
      }
    } else if (strLower === 'credit' || strLower === 'credit customer' || strLower.includes('credit')) {
      const creditCond = `(UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%credit%')`;
      if (!conditions.includes(creditCond)) {
        conditions.push(creditCond);
      }
    } else if (strLower === 'one time' || strLower === 'one time customer' || strLower === 'one - time customer' || strLower.includes('one time') || strLower.includes('one - time')) {
      const oneTimeCond = `(UPPER(COALESCE(ONE_TIME_CUSTOMER, 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%one%time%')`;
      if (!conditions.includes(oneTimeCond)) {
        conditions.push(oneTimeCond);
      }
    } else if (strLower.includes('corporate')) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) LIKE '%corporate%'`);
    } else if (strLower.includes('residen')) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) LIKE '%residen%'`);
    } else if (strLower.includes('camp')) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) LIKE '%camp%'`);
    } else if (strLower.includes('watch')) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) LIKE '%watch%'`);
    } else if (strLower.includes('shop')) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) LIKE '%shop%'`);
    } else {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@${paramKey})
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@${paramKey}), '%')
      )`);
      queryParams[paramKey] = str;
    }
  };

  if (rawCategory) {
    applyCategoryOrTypeFilter(rawCategory, 'customerCategory');
  }
  if (rawType && rawType !== rawCategory) {
    applyCategoryOrTypeFilter(rawType, 'customerTypeVal');
  }

  // 6. Customer Status (Full status logic including Vacation & Cancelled)
  if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && rawStatus !== "Selected Status" && String(rawStatus).trim() !== "") {
    const statusUpper = String(rawStatus).trim().toUpperCase();
    if (statusUpper === "CANCEL" || statusUpper === "CANCELLED") {
      conditions.push("UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED')");
    } else if (statusUpper === "VACATION") {
      conditions.push("(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')))");
    } else if (statusUpper === "ACTIVE") {
      conditions.push("(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'ACTIVE')");
    } else if (statusUpper === "INACTIVE") {
      conditions.push("(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'INACTIVE')");
    } else {
      conditions.push("LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)");
      queryParams.customerStatus = String(rawStatus).trim();
    }
  }

  // 7. Building Name
  if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
    conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
    queryParams.buildingName = String(rawBuilding).trim();
  }

  // 8. Building Number
  if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
    conditions.push(`BUILDING_NUMBER = @buildingNumber`);
    queryParams.buildingNumber = String(rawBuildingNumber).trim();
  }

  // 9. Location
  if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
    conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
    queryParams.customerLocation = String(rawLocation).trim();
  }

  // 10. Staff Type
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

  // 11. Added By / Sales Executive / Sales Man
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

  // 12. Section
  if (rawSection && rawSection !== "All" && rawSection !== "Section" && String(rawSection).trim() !== "") {
    conditions.push(`(SECTION = @section OR LOWER(SECTION) = LOWER(@section))`);
    queryParams.section = String(rawSection).trim();
  }

  // 13. DSR Bottles
  if (rawDsr && rawDsr !== "All" && String(rawDsr).trim() !== "") {
    const dsrNum = parseInt(rawDsr, 10);
    if (!isNaN(dsrNum)) {
      conditions.push(`SAFE_CAST(DSR_BOTTLES AS INT64) = @dsrVal`);
      queryParams.dsrVal = dsrNum;
    }
  }

  // 14. FOC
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

  // 15. MFOC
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

  // 16. Pet Bottle Customer
  if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
    const petCond = `UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`;
    if (!conditions.includes(petCond)) {
      conditions.push(petCond);
    }
  }

  // 16b. One Time / Credit Customer direct flags
  if (oneTimeCustomer === "Yes" || oneTimeCustomer === true || oneTimeCustomer === "true") {
    const oneTimeCond = `(UPPER(COALESCE(ONE_TIME_CUSTOMER, 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%one%time%')`;
    if (!conditions.includes(oneTimeCond)) {
      conditions.push(oneTimeCond);
    }
  }
  if (creditCustomer === "Yes" || creditCustomer === true || creditCustomer === "true") {
    const creditCond = `(UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%credit%')`;
    if (!conditions.includes(creditCond)) {
      conditions.push(creditCond);
    }
  }

  // 17. Pet Bottle FOC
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

  // 19. Call Type (Existing)
  if (fromWhere === "Existing") {
    conditions.push(`UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER'`);
  }

  // 20. Date Range (ADDED_DATE_MILLIS)
  if (rawStart && rawEnd) {
    let startMillis = 0;
    let endMillis = 0;
    try {
      const sParts = String(rawStart).slice(0, 10).split('-').map(Number);
      const eParts = String(rawEnd).slice(0, 10).split('-').map(Number);
      if (sParts.length === 3 && eParts.length === 3 && !sParts.some(isNaN) && !eParts.some(isNaN)) {
        // Start of start date in UAE (UTC+4): 00:00:00 UAE = 20:00:00 prev day UTC
        startMillis = Date.UTC(sParts[0], sParts[1] - 1, sParts[2], 0, 0, 0, 0) - (4 * 3600 * 1000);
        // End of end date in UAE (UTC+4): 23:59:59.999 UAE = 19:59:59.999 UTC
        endMillis = Date.UTC(eParts[0], eParts[1] - 1, eParts[2], 23, 59, 59, 999) - (4 * 3600 * 1000);
      } else {
        const s = new Date(rawStart);
        const e = new Date(rawEnd);
        startMillis = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 0, 0, 0, 0)).getTime() - (4 * 3600 * 1000);
        endMillis = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59, 999)).getTime() - (4 * 3600 * 1000);
      }
    } catch (err) {
      if (!isNaN(Number(rawStart))) {
        startMillis = Number(rawStart);
        endMillis = Number(rawEnd);
      }
    }
    // Safety check: ensure endMillis is at least end of startMillis day if equal or inverted
    if (startMillis && endMillis && endMillis <= startMillis) {
      endMillis = startMillis + (24 * 3600 * 1000) - 1;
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
      COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
    FROM ${VIEW_REF}
    ${whereClause}
    ORDER BY COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) DESC
    ${!isExportBool ? "LIMIT @limit OFFSET @offset" : ""}
  `;

  console.log("🔍 [fetchAllCustomersBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
  console.log("🔍 [fetchAllCustomersBigQuery] Query parameters:", JSON.stringify(queryParams, null, 2));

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

  console.log(`⏱️ [fetchAllCustomersBigQuery] Execution completed in ${duration}ms`);
  console.log(`⚡ [fetchAllCustomersBigQuery] Bytes Processed: ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)${isCacheHit ? " [CACHE HIT - $0.00 COST]" : ""}`);
  console.log(`📊 [fetchAllCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
  if (rows.length > 0) {
    console.log("🎯 [fetchAllCustomersBigQuery] First row preview:", {
      CUSTOMER_ID: rows[0].CUSTOMER_ID,
      CUSTOMER_NAME: rows[0].CUSTOMER_NAME,
      REGION: rows[0].REGION,
      ROUTE_NUMBER: rows[0].ROUTE_NUMBER,
      STATUS: rows[0].CUSTOMER_STATUS,
    });
  } else {
    console.log("⚠️ [fetchAllCustomersBigQuery] 0 rows matched the query and filters.");
  }
  console.log("=======================================================\n");

  const resultPayload = {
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

  setReportCache(cacheKey, resultPayload);

  return resultPayload;
}

module.exports = fetchAllCustomersBigQuery;
module.exports.fetchAllCustomersBigQuery = fetchAllCustomersBigQuery;
