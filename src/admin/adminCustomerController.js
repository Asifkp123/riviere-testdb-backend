const { bigquery } = require("../bigquery");

//-------------------------------old-----------------------------------------///

// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.CUSTOMERS_FLAT_VIEW`";
// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customer_realtime_raw_latest`";
// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customer_realtime_hybrid_live`";
// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customer_realtime_optimized`";

//-------------------------------old-----------------------------------------///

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

function clearCustomerSearchCache() {
  searchCache.clear();
  console.log("🧹 [adminCustomerController] searchCache invalidated.");
}

/**
 * Controller: Search Customers via BigQuery View
 * Route: POST /api/admin/search-customers-bigquery
 */
async function searchCustomersBigQuery(req, res) {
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
          floor,
      floorNumber,
      room,
      roomNumber,
      streetName,
      street,
      mainRoad,
      landmark,
      landMark,
      email,
      emailId,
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

    const rawFloor = floor || floorNumber || "";
    const rawRoom = room || roomNumber || "";
    const rawStreet = streetName || street || "";
    const rawMainRoad = mainRoad || "";
    const rawLandmark = landmark || landMark || "";
    const rawEmail = email || emailId || "";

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
        `SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, WHATSAPP_NUMBER, CUSTOMER_CODE, CUSTOMER_ID), @searchIndexQuery)`,
        `CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,
        `CUSTOMER_NAME_LOWERCASE LIKE @searchPattern`,
        `CUSTOMER_PHONE LIKE @searchPattern`,
        `WHATSAPP_NUMBER LIKE @searchPattern`,
        `LOWER(CUSTOMER_CODE) LIKE @searchPattern`,
        `LOWER(CUSTOMER_ID) LIKE @searchPattern`,
        `LOWER(EMAIL_ID) LIKE @searchPattern` // 👈 ADD THIS LINE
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
    if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && String(rawStatus).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)`);
      params.customerStatus = String(rawStatus).trim();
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

     if (rawFloor && String(rawFloor).trim() !== "") {
      conditions.push(`LOWER(FLOOR) = LOWER(@floor)`);
      params.floor = String(rawFloor).trim();
    }
    // Room Number
    if (rawRoom && String(rawRoom).trim() !== "") {
      conditions.push(`LOWER(ROOM_NUMBER) = LOWER(@room)`);
      params.room = String(rawRoom).trim();
    }
    // Street Name (Substring match)
    if (rawStreet && String(rawStreet).trim() !== "") {
      conditions.push(`LOWER(STREET_NAME) LIKE CONCAT('%', LOWER(@street), '%')`);
      params.street = String(rawStreet).trim();
    }
    // Main Road (Substring match)
    if (rawMainRoad && String(rawMainRoad).trim() !== "") {
      conditions.push(`LOWER(MAIN_ROAD) LIKE CONCAT('%', LOWER(@mainRoad), '%')`);
      params.mainRoad = String(rawMainRoad).trim();
    }
    // Landmark (Substring match)
    if (rawLandmark && String(rawLandmark).trim() !== "") {
      conditions.push(`LOWER(LAND_MARK) LIKE CONCAT('%', LOWER(@landmark), '%')`);
      params.landmark = String(rawLandmark).trim();
    }
    // Email ID
    if (rawEmail && String(rawEmail).trim() !== "") {
      conditions.push(`LOWER(EMAIL_ID) = LOWER(@email)`);
      params.email = String(rawEmail).trim();
    }

    // Date Range (Filter based purely on CUSTOMER_JOINED_DATE, the BigQuery column for JOINED_DATE; do not use any other dates)
    if (rawStart || rawEnd) {
      const parseDateInput = (val) => {
        if (val === undefined || val === null) return null;
        const trimmed = String(val).trim();
        if (!trimmed) return null;
        let parsed = new Date(typeof val === "number" ? val : trimmed);
        if (isNaN(parsed.getTime()) && !isNaN(Number(trimmed))) {
          parsed = new Date(Number(trimmed));
        }
        return isNaN(parsed.getTime()) ? null : parsed;
      };

      const startObj = parseDateInput(rawStart);
      const endObj = parseDateInput(rawEnd);

      if (startObj || endObj) {
        const joinedDateTimestampExpr = `COALESCE(
          SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S%Ez', CUSTOMER_JOINED_DATE),
          SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', CUSTOMER_JOINED_DATE),
          SAFE.TIMESTAMP(CUSTOMER_JOINED_DATE),
          IF(
            SAFE_CAST(CUSTOMER_JOINED_DATE AS INT64) IS NOT NULL AND SAFE_CAST(CUSTOMER_JOINED_DATE AS INT64) > 0,
            TIMESTAMP_MILLIS(
              IF(
                SAFE_CAST(CUSTOMER_JOINED_DATE AS INT64) < 100000000000,
                SAFE_CAST(CUSTOMER_JOINED_DATE AS INT64) * 1000,
                SAFE_CAST(CUSTOMER_JOINED_DATE AS INT64)
              )
            ),
            NULL
          )
        )`;

        const rangeClauses = [
          `CUSTOMER_JOINED_DATE IS NOT NULL`,
          `CUSTOMER_JOINED_DATE != ''`,
        ];

        if (startObj) {
          params.startUtc = startObj.toISOString();
          rangeClauses.push(`${joinedDateTimestampExpr} >= TIMESTAMP(@startUtc)`);
        }

        if (endObj) {
          let endMillis = endObj.getTime();
          if (
            endObj.getUTCHours() === 0 &&
            endObj.getUTCMinutes() === 0 &&
            endObj.getUTCSeconds() === 0 &&
            endObj.getUTCMilliseconds() === 0
          ) {
            endMillis += (24 * 60 * 60 * 1000) - 1;
          }
          params.endUtc = new Date(endMillis).toISOString();
          rangeClauses.push(`${joinedDateTimestampExpr} <= TIMESTAMP(@endUtc)`);
        }

        conditions.push(`(\n          ${rangeClauses.join("\n          AND ")}\n        )`);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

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
        CUSTOMER_STATUS,
        COALESCE(INACTIVE_DATE, '') AS INACTIVE_DATE,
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
        COALESCE(CUSTOMER_JOINED_DATE, '') AS JOINED_DATE,
        COALESCE(CUSTOMER_JOINED_DATE, '') AS CUSTOMER_JOINED_DATE,
        COALESCE(ADDED_BY_DATE, '') AS ADDED_BY_DATE,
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
      ${rawQueryText && String(rawQueryText).trim().length > 0 ? `
        ORDER BY 
          CASE 
            WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 1
            WHEN CUSTOMER_NAME_LOWERCASE LIKE @searchPattern THEN 2
            WHEN CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%') THEN 3
            ELSE 4 
          END ASC,
          COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) DESC
      ` : 'ORDER BY COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) DESC'}
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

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

    // Run unified query (Count + Data in 1 single scan)
    const [dataJob] = await bigquery.createQueryJob({ query: dataSql, params });
    const [rows, , dataResp] = await dataJob.getQueryResults();

    // Fetch fresh completed job metadata to get actual scanned bytes and statistics
    const [metadata] = await dataJob.getMetadata();
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit);

    console.log("📊 [searchCustomersBigQuery] BigQuery MB stats:", {
      totalBytesProcessed: dataBytesProcessed,
      totalBytesProcessed_MB: `${totalBytesProcessed_MB} MB`,
      totalBytesBilled: dataBytesBilled,
      totalBytesBilled_MB: `${totalBytesBilled_MB} MB`,
      slotMs,
      cached: isCacheHit ? "YES (Served from BigQuery Cache at $0 cost)" : "NO (Live Scanned from BigQuery Storage)"
    });
    console.log("📊 [searchCustomersBigQuery] TOTAL BigQuery MB:", {
      totalBytesProcessed_MB,
      totalBytesBilled_MB,
    });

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
    console.log(`⚡ [searchCustomersBigQuery] Bytes Processed: ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)${isCacheHit ? " [CACHE HIT - $0.00 COST]" : ""}`);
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
  searchCustomersBigQuery,
  clearCustomerSearchCache,
};