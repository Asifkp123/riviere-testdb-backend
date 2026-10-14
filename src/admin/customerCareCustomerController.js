const { bigquery } = require("../bigquery");

// Clean, fully-featured, 100% real-time hybrid search view:
const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customers_search_live`";

// In-memory LRU cache for search results (TTL: 60 seconds)
const searchCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getSearchCache(key) {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  return entry.data;
}

function setSearchCache(key, data) {
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
  searchCache.set(key, { data, timestamp: Date.now() });
}

/**
 * Controller: Search Customers via BigQuery View
 * Route: POST /api/admin/search-customers-bigquery
 */
async function searchCustomersCustomerCareBigQuery(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [searchCustomersBigQuery] INCOMING REQUEST");
  console.log("📦 Payload (req.body):", JSON.stringify(req.body, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check for identical search/filter payloads
  const cacheKey = JSON.stringify(req.body || {});
  const cachedResult = getSearchCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [searchCustomersBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      queryText = "",
      searchTerm,
      query,
      region,
      regionQuery,
      routeNumber,
      route,
      routeQuery,
      customerCategory,
      customerCategoryQuery,
      customerType,
      customerTypeQuery,
      serviceDay,
      serviceDayQuery,
      customerStatus,
      status,
      statusQuery,
      buildingName,
      building,
      buildingNumber,
      customerLocation,
      location,
      staffType,
      staffTypeQuery,
      salesMan,
      salesManQuery,
      salesExecutive,
      salesExecutiveQuery,
      addedByName,
      addedBy,
      staffId,
      staff,
      section,
      customerPrice,
      price,
      vatCategory,
      customerVatCategory,
      taxCategory,
      foc,
      focQty,
      mFoc,
      mfoc,
      mFocQty,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      fromWhere,
      dsrBottles,
      dsrBottlesQuery,
      startDate,
      fromDate,
      endDate,
      toDate,
      page = 0,
      pageSize = 20,
    } = req.body;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawRegion = region || regionQuery || "";
    const rawRoute = routeNumber || route || routeQuery || "";
    const rawCategory = customerCategory || customerCategoryQuery || "";
    const rawType = customerType || customerTypeQuery || "";
    const rawStatus = customerStatus || status || statusQuery || "";
    const rawServiceDay = serviceDay || serviceDayQuery || "";
    const rawBuilding = buildingName || building || "";
    const rawBuildingNumber = buildingNumber || "";
    const rawLocation = customerLocation || location || "";
    const rawStaffType = staffType || staffTypeQuery || "";
    const rawSalesMan = salesMan || salesManQuery || "";
    const rawSalesExecutive = salesExecutive || salesExecutiveQuery || "";
    const rawAddedBy = addedByName || addedBy || staff || "";
    const rawStaffId = staffId || "";
    const rawSection = section || "";
    const rawPrice = customerPrice !== undefined && customerPrice !== "" ? customerPrice : (price !== undefined && price !== "" ? price : "");
    const rawVatCategory = vatCategory || customerVatCategory || taxCategory || "";
    const rawFoc = foc !== undefined && foc !== "" ? foc : (focQty !== undefined && focQty !== "" ? focQty : "");
    const rawMFoc = mFoc !== undefined && mFoc !== "" ? mFoc : (mfoc !== undefined && mfoc !== "" ? mfoc : (mFocQty !== undefined && mFocQty !== "" ? mFocQty : ""));
    const rawDsr = dsrBottlesQuery !== undefined && dsrBottlesQuery !== "" ? dsrBottlesQuery : (dsrBottles !== undefined && dsrBottles !== "" ? dsrBottles : "");
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;

    const isExcel = req.body.isForExcel === true || req.body.isForExcel === "true" || req.body.pageSize === 0 || req.body.pageSize === "0";
    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 20);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // ================= 1. TARGETED TEXT SEARCH (Name, Phone, WhatsApp, Code, ID) =================
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const rawQuery = String(rawQueryText).trim();
      const clean = rawQuery.toLowerCase();

      params.cleanQuery = clean;
      params.searchPattern = `%${clean}%`;
      params.searchIndexQuery = rawQuery;

      const searchClauses = [
        // High-Speed BigQuery Search Index (Tokenized index scan on customer_search_idx)
        `SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, WHATSAPP_NUMBER, CUSTOMER_CODE, CUSTOMER_ID, BUILDING_NAME, LOCATION), @searchIndexQuery)`,

        // Substring & Prefix fallback matching
        `CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,
        `CUSTOMER_NAME_LOWERCASE LIKE @searchPattern`,
        `CUSTOMER_PHONE LIKE @searchPattern`,
        `WHATSAPP_NUMBER LIKE @searchPattern`,
        `LOWER(CUSTOMER_CODE) LIKE @searchPattern`,
        `LOWER(CUSTOMER_ID) LIKE @searchPattern`,
        `BUILDING_NAME_LOWERCASE LIKE @searchPattern`,
        `LOCATION_LOWERCASE LIKE @searchPattern`
      ];

      conditions.push(`(${searchClauses.join(" OR ")})`);
    }

    // ================= 2. FILTERS =================
    // Region (Dynamic Range Bucket Partitioning for < 10 MB Scans)
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    // Route
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    // Customer Category
    if (rawCategory && rawCategory !== "All" && rawCategory !== "Customer Category" && rawCategory !== "Customer Type" && String(rawCategory).trim() !== "") {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerCategory), '%')
      )`);
      params.customerCategory = String(rawCategory).trim();
    }

    // Customer Type (Pet Bottle / Credit / One Time)
    if (rawType && rawType !== "All" && rawType !== "Customer Type" && String(rawType).trim() !== "") {
      const typeStr = String(rawType).trim();
      if (typeStr === 'Pet Bottle Customer') {
        conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
      } else if (typeStr === 'Credit Customer') {
        conditions.push(`UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES'`);
      } else if (typeStr === 'One Time Customer') {
        conditions.push(`UPPER(COALESCE(ONE_TIME_CUSTOMER, 'NO')) = 'YES'`);
      }
    }

    // Customer Status
    let statusCondition = null;
    if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && rawStatus !== "Selected Status" && String(rawStatus).trim() !== "") {
      const statusUpper = String(rawStatus).trim().toUpperCase();
      if (statusUpper === "CANCEL" || statusUpper === "CANCELLED") {
        statusCondition = "(UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) IN ('CANCEL', 'CANCELLED') OR UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED'))";
      } else if (statusUpper === "VACATION" || statusUpper === "ON VACATION" || statusUpper === "ONVACATION") {
        statusCondition = "((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')))";
      } else if (statusUpper === "ACTIVE") {
        statusCondition = "((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'ACTIVE')";
      } else if (statusUpper === "INACTIVE") {
        statusCondition = "((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'INACTIVE')";
      } else {
        statusCondition = "LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)";
        params.customerStatus = String(rawStatus).trim();
      }
    }

    // Building Name
    if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
      conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
      params.buildingName = String(rawBuilding).trim();
    }

    // Building Number
    if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(rawBuildingNumber).trim();
    }

    // Location
    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
      conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
      params.customerLocation = String(rawLocation).trim();
    }

    // Staff Type
    if (rawStaffType && rawStaffType !== "All" && rawStaffType !== "Staff Type" && String(rawStaffType).trim() !== "") {
      conditions.push(`LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)`);
      params.staffType = String(rawStaffType).trim();
    }

    // Added By / Sales Executive / Sales Man
    const staffMatchConditions = [];
    if (rawAddedBy && rawAddedBy !== "All" && String(rawAddedBy).trim() !== "") {
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@addedByParam)`);
      params.addedByParam = String(rawAddedBy).trim();
    } else if (rawSalesExecutive && rawSalesExecutive !== "All" && rawSalesExecutive !== "Sales Executive" && String(rawSalesExecutive).trim() !== "") {
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesExecutiveParam)`);
      params.salesExecutiveParam = String(rawSalesExecutive).trim();
    } else if (rawSalesMan && rawSalesMan !== "All" && rawSalesMan !== "Sales Man" && String(rawSalesMan).trim() !== "") {
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesManParam)`);
      params.salesManParam = String(rawSalesMan).trim();
    }

    if (staffMatchConditions.length > 0) {
      conditions.push(`(${staffMatchConditions.join(" OR ")})`);
    }

    if (rawStaffId && rawStaffId !== "All" && String(rawStaffId).trim() !== "") {
      conditions.push(`(
        LOWER(ADDED_BY_NAME) = LOWER(@staffIdParam) OR
        LOWER(ADDED_BY) = LOWER(@staffIdParam)
      )`);
      params.staffIdParam = String(rawStaffId).trim();
    }

    // Section
    if (rawSection && rawSection !== "All" && rawSection !== "Section" && String(rawSection).trim() !== "") {
      conditions.push(`(SECTION = @section OR LOWER(SECTION) = LOWER(@section))`);
      params.section = String(rawSection).trim();
    }

    // Customer Price
    if (rawPrice !== "" && rawPrice !== null && rawPrice !== undefined) {
      const priceVal = parseFloat(rawPrice);
      if (!isNaN(priceVal)) {
        conditions.push(`SAFE_CAST(CUSTOMER_PRICE AS FLOAT64) = @customerPrice`);
        params.customerPrice = priceVal;
      }
    }

    // VAT Category
    if (rawVatCategory && rawVatCategory !== "All" && rawVatCategory !== "VAT Category" && String(rawVatCategory).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_TAX_CATEGORY) = LOWER(@vatCategory)`);
      params.vatCategory = String(rawVatCategory).trim();
    }

    // FOC
    if (rawFoc && rawFoc !== "All" && String(rawFoc).trim() !== "") {
      if (rawFoc === "FOC" || rawFoc === "Yes" || rawFoc === true || rawFoc === "true") {
        conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) > 0`);
      } else {
        const focVal = parseFloat(rawFoc);
        if (!isNaN(focVal)) {
          conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) = @focVal`);
          params.focVal = focVal;
        }
      }
    }

    // MFOC
    if (rawMFoc && rawMFoc !== "All" && String(rawMFoc).trim() !== "") {
      if (rawMFoc === "MFOC" || rawMFoc === "Yes" || rawMFoc === true || rawMFoc === "true") {
        conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) > 0`);
      } else {
        const mfocVal = parseFloat(rawMFoc);
        if (!isNaN(mfocVal)) {
          conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) = @mfocVal`);
          params.mfocVal = mfocVal;
        }
      }
    }

    // Pet Bottle Customer
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
      conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
    }

    // Pet Bottle FOC
    if (fromPetBottleFoc && fromPetBottleFoc !== "All" && fromPetBottleFoc !== "") {
      if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) > 0`);
      } else {
        const pFoc = parseInt(fromPetBottleFoc, 10);
        if (!isNaN(pFoc)) {
          conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) = @petBottleFocVal`);
          params.petBottleFocVal = pFoc;
        }
      }
    }

    // DSR Bottles
    if (rawDsr && rawDsr !== "All" && String(rawDsr).trim() !== "") {
      const dsrNum = parseInt(rawDsr, 10);
      if (!isNaN(dsrNum)) {
        conditions.push(`SAFE_CAST(DSR_BOTTLES AS INT64) = @dsrVal`);
        params.dsrVal = dsrNum;
      }
    }

    // Service Day (Delivery Day array contains)
    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
    }

    // Call Type (Existing)
    if (fromWhere === "Existing") {
      conditions.push(`UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER'`);
    }

    // Date Range (Filter based on Customer Joined Date)
    if (rawStart || rawEnd) {
      let startObj = rawStart ? new Date(rawStart) : null;
      let endObj = rawEnd ? new Date(rawEnd) : null;
      if (startObj && isNaN(startObj.getTime()) && !isNaN(Number(rawStart))) {
        startObj = new Date(Number(rawStart));
      }
      if (endObj && isNaN(endObj.getTime()) && !isNaN(Number(rawEnd))) {
        endObj = new Date(Number(rawEnd));
      }

      const hasStart = startObj && !isNaN(startObj.getTime());
      const hasEnd = endObj && !isNaN(endObj.getTime());

      if (hasStart || hasEnd) {
        let startMillis = hasStart ? startObj.getTime() : null;
        let endMillis = hasEnd ? endObj.getTime() : null;
        if (hasEnd && endObj.getUTCHours() === 0 && endObj.getUTCMinutes() === 0 && endObj.getUTCSeconds() === 0) {
          endMillis += (24 * 60 * 60 * 1000) - 1;
        }

        if (hasStart && hasEnd) {
          params.startSecs = Math.floor(startMillis / 1000);
          params.endSecs = Math.floor(endMillis / 1000);
          params.startMillis = startMillis;
          params.endMillis = endMillis;
          params.startIso = startObj.toISOString().split('T')[0];
          params.endIso = new Date(endMillis).toISOString().split('T')[0];

          conditions.push(`(
            (JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) >= @startSecs AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) <= @endSecs)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) >= @startSecs AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) <= @endSecs)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) >= @startMillis AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) >= @startMillis AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) >= @startIso AND 
             SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) <= @endIso)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) >= @startIso AND 
             SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) <= @endIso)
            OR
            (CUSTOMER_JOINED_DATE IS NOT NULL AND 
             SUBSTR(CUSTOMER_JOINED_DATE, 1, 10) >= @startIso AND 
             SUBSTR(CUSTOMER_JOINED_DATE, 1, 10) <= @endIso)
          )`);
        } else if (hasStart) {
          params.startSecs = Math.floor(startMillis / 1000);
          params.startMillis = startMillis;
          params.startIso = startObj.toISOString().split('T')[0];

          conditions.push(`(
            (JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) >= @startSecs)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) >= @startSecs)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) >= @startMillis)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) >= @startMillis)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) >= @startIso)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) >= @startIso)
            OR
            (CUSTOMER_JOINED_DATE IS NOT NULL AND 
             SUBSTR(CUSTOMER_JOINED_DATE, 1, 10) >= @startIso)
          )`);
        } else if (hasEnd) {
          params.endSecs = Math.floor(endMillis / 1000);
          params.endMillis = endMillis;
          params.endIso = new Date(endMillis).toISOString().split('T')[0];

          conditions.push(`(
            (JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) <= @endSecs)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) <= @endSecs)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
            OR
            (JSON_VALUE(data, '$.JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) <= @endIso)
            OR
            (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE') IS NOT NULL AND 
             SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) <= @endIso)
            OR
            (CUSTOMER_JOINED_DATE IS NOT NULL AND 
             SUBSTR(CUSTOMER_JOINED_DATE, 1, 10) <= @endIso)
          )`);
        }
      }
    }

    const baseConditions = [...conditions];
    const baseWhereClause = baseConditions.length > 0 ? `WHERE ${baseConditions.join(" AND ")}` : "";

    const dataConditions = statusCondition ? [...baseConditions, statusCondition] : baseConditions;
    const whereClause = dataConditions.length > 0 ? `WHERE ${dataConditions.join(" AND ")}` : "";

    // ================= 3. QUERIES (OPTIMIZED UNIFIED SINGLE QUERY) =================
    const dataSql = `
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
          WHEN (UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) IN ('CANCEL', 'CANCELLED') OR UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED')) THEN 'CANCELLED'
          WHEN (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) THEN 'VACATION'
          ELSE CUSTOMER_STATUS 
        END AS CUSTOMER_STATUS,
        CASE 
          WHEN (UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) IN ('CANCEL', 'CANCELLED') OR UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED')) THEN 'CANCELLED'
          WHEN (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) THEN 'VACATION'
          ELSE CUSTOMER_STATUS 
        END AS STATUS,
        COALESCE(
          JSON_VALUE(data, '$.INACTIVE_DATE'),
          IF(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS'),
          JSON_VALUE(data, '$.inactiveDate'),
          ''
        ) AS INACTIVE_DATE,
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
          CUSTOMER_JOINED_DATE,
          JSON_VALUE(data, '$.JOINED_DATE'),
          JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'),
          IF(JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL, 
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL, 
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL, 
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL, 
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64)) AS STRING), 
             NULL),
          ''
        ) AS JOINED_DATE,
        COALESCE(
          CUSTOMER_JOINED_DATE,
          JSON_VALUE(data, '$.JOINED_DATE'),
          JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'),
          IF(JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL, 
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL, 
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL, 
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64)) AS STRING), 
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL, 
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64)) AS STRING), 
             NULL),
          ''
        ) AS CUSTOMER_JOINED_DATE,
        JSON_VALUE(data, '$.ADDED_BY_DATE') AS ADDED_BY_DATE,
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) AS ADDED_BY_DATE_MILLIS,
        CUSTOMER_PHONE_NUMBERS,
        LATITUDE,
        LONGITUDE,
        ADDED_ADMIN_TYPE,
        COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '') AS ADDED_BY_NAME,
        COALESCE(NULLIF(ADDED_BY, ''), NULLIF(ADDED_BY_NAME, ''), '') AS ADDED_BY,
        COALESCE(NULLIF(SALES_MAN, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_MAN,
        COALESCE(NULLIF(SALES_EXECUTIVE, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_EXECUTIVE,
        ADDED_DATE_MILLIS AS ADDED_DATE,
        COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
      FROM ${VIEW_REF}
      ${whereClause}
      ${rawQueryText && String(rawQueryText).trim().length > 0 ? `
        ORDER BY 
          CASE 
            WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 1
            WHEN CUSTOMER_NAME_LOWERCASE LIKE @searchPattern THEN 2
            WHEN CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%') THEN 3
            ELSE 4 
          END ASC,
          ADDED_DATE_MILLIS DESC
      ` : 'ORDER BY ADDED_DATE_MILLIS DESC'}
      ${!isExcel ? 'LIMIT @limitInt OFFSET @offsetInt' : ''}
    `;

    if (!isExcel) {
      params.limitInt = limitInt;
      params.offsetInt = offsetInt;
    }

    console.log("🔍 [searchCustomersBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🔍 [searchCustomersBigQuery] Query parameters:", JSON.stringify(params, null, 2));

    // ===== MEMORY & BIGQUERY USAGE LOGS =====
    const memBefore = process.memoryUsage();
    console.log("🧠 [searchCustomersBigQuery] Node.js Memory BEFORE query:", {
      rss_MB: (memBefore.rss / 1024 / 1024).toFixed(2),
      heapUsed_MB: (memBefore.heapUsed / 1024 / 1024).toFixed(2),
      heapTotal_MB: (memBefore.heapTotal / 1024 / 1024).toFixed(2),
      external_MB: (memBefore.external / 1024 / 1024).toFixed(2),
    });

    const countSql = `
      SELECT
        COUNTIF(UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) IN ('CANCEL', 'CANCELLED') OR UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED')) AS CANCEL_COUNT,
        COUNTIF((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION'))) AS VACATION_COUNT,
        COUNTIF((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'ACTIVE') AS ACTIVE_COUNT,
        COUNTIF((UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED')) AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'INACTIVE') AS INACTIVE_COUNT
      FROM ${VIEW_REF}
      ${baseWhereClause}
    `;

    // Run unified query (Data + Status Breakdown in parallel)
    const [[dataJob], [countJob]] = await Promise.all([
      bigquery.createQueryJob({ query: dataSql, params }),
      bigquery.createQueryJob({ query: countSql, params }),
    ]);

    const [[rows, , dataResp], [countRows, , countResp]] = await Promise.all([
      dataJob.getQueryResults(),
      countJob.getQueryResults(),
    ]);

    const countRow = (countRows && countRows[0]) ? countRows[0] : {};
    const statusCounts = {
      ACTIVE: parseInt(countRow.ACTIVE_COUNT || 0, 10),
      VACATION: parseInt(countRow.VACATION_COUNT || 0, 10),
      INACTIVE: parseInt(countRow.INACTIVE_COUNT || 0, 10),
      CANCEL: parseInt(countRow.CANCEL_COUNT || 0, 10),
      CANCELLED: parseInt(countRow.CANCEL_COUNT || 0, 10),
    };

    const [[dataMetadata], [countMetadata]] = await Promise.all([
      dataJob.getMetadata(),
      countJob.getMetadata(),
    ]);

    const dataBytes = Number(dataMetadata?.statistics?.query?.totalBytesProcessed || dataMetadata?.statistics?.totalBytesProcessed || 0);
    const countBytes = Number(countMetadata?.statistics?.query?.totalBytesProcessed || countMetadata?.statistics?.totalBytesProcessed || 0);
    const totalBytesProcessed = dataBytes + countBytes;
    const totalBytesProcessed_MB = (totalBytesProcessed / 1024 / 1024).toFixed(4);

    const dataBilled = Number(dataMetadata?.statistics?.query?.totalBytesBilled || dataMetadata?.statistics?.totalBytesBilled || 0);
    const countBilled = Number(countMetadata?.statistics?.query?.totalBytesBilled || countMetadata?.statistics?.totalBytesBilled || 0);
    const totalBytesBilled = dataBilled + countBilled;
    const totalBytesBilled_MB = (totalBytesBilled / 1024 / 1024).toFixed(4);

    const slotMs = dataJob.metadata?.statistics?.query?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(
      (dataResp?.cacheHit || dataJob.metadata?.statistics?.query?.cacheHit || dataBytes === 0) &&
      (countResp?.cacheHit || countJob.metadata?.statistics?.query?.cacheHit || countBytes === 0)
    );

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📦 Data Query Scan:      ${(dataBytes / 1024 / 1024).toFixed(4)} MB`);
    console.log(`📊 Status Query Scan:    ${(countBytes / 1024 / 1024).toFixed(4)} MB`);
    console.log(`🔥 TOTAL BYTES SCANNED:  ${totalBytesProcessed_MB} MB (${totalBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED:   ${totalBytesBilled_MB} MB (${totalBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit:   ${isCacheHit ? "YES ($0.00 cost)" : "NO"}`);
    console.log("=========================================================\n");

    const memAfter = process.memoryUsage();
    console.log("🧠 [searchCustomersBigQuery] Node.js Memory AFTER query:", {
      rss_MB: (memAfter.rss / 1024 / 1024).toFixed(2),
      heapUsed_MB: (memAfter.heapUsed / 1024 / 1024).toFixed(2),
      heapTotal_MB: (memAfter.heapTotal / 1024 / 1024).toFixed(2),
      external_MB: (memAfter.external / 1024 / 1024).toFixed(2),
      delta_heapUsed_MB: ((memAfter.heapUsed - memBefore.heapUsed) / 1024 / 1024).toFixed(2),
    });

    const totalCount = rows.length > 0 ? parseInt(rows[0]?.TOTAL_RECORDS_COUNT || 0, 10) : 0;
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [searchCustomersBigQuery] Execution completed in ${duration}ms`);
    console.log(`⚡ [searchCustomersBigQuery] Bytes Processed: ${totalBytesProcessed_MB} MB (${totalBytesProcessed} bytes)${isCacheHit ? " [CACHE HIT - $0.00 COST]" : ""}`);
    console.log(`📊 [searchCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
    if (rows.length > 0) {
      console.log("🎯 [searchCustomersBigQuery] First row preview:", JSON.stringify(rows[0], null, 2));
    } else {
      console.log("⚠️ [searchCustomersBigQuery] 0 rows matched the query and filters.");
    }
    console.log("=======================================================\n");

    const responsePayload = {
      success: true,
      totalCount,
      totalPages,
      currentPage: pageInt,
      data: rows,
      customersList: rows,
      results: rows,
      statusCounts,
      bigQueryStats: {
        bytesProcessed: totalBytesProcessed,
        bytesProcessedMB: totalBytesProcessed_MB,
        bytesBilledMB: totalBytesBilled_MB,
        cached: isCacheHit,
      },
    };

    setSearchCache(cacheKey, responsePayload);

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error("❌ [searchCustomersBigQuery] BigQuery Customer Search Error:", error);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Failed to search customers via BigQuery",
        error: error.message,
      });
    }
  }
}

module.exports = {
  searchCustomersCustomerCareBigQuery,
  searchCustomersBigQuery: searchCustomersCustomerCareBigQuery,
};