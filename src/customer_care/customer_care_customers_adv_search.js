const { bigquery, bqTable } = require("../bigquery");

// Clean, fully-featured, 100% real-time hybrid search view:
const VIEW_REF = bqTable("CUSTOMERS", "customers_search_live");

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

function clearCustomerCareAdvSearchCache() {
  searchCache.clear();
  console.log("🧹 [customer_care_customers_adv_search] searchCache invalidated.");
}

/**
 * Controller: Customer Care Customers Advanced Search via BigQuery
 * Route: POST /api/customer-care/customers-adv-search-bigquery
 */
async function searchCustomerCareAdvBigQuery(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [customer_care_customers_adv_search] INCOMING REQUEST");
  console.log("📦 Payload (req.body):", JSON.stringify(req.body, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check for identical search/filter payloads
  const cacheKey = JSON.stringify(req.body || {});
  const cachedResult = getSearchCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [customer_care_customers_adv_search] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      queryText = "",
      searchTerm,
      query,
      customerName,
      name,
      customerPhone,
      phone,
      phoneNumber,
      whatsappNumber,
      whatsapp,
      customerId,
      customerCode,
      email,
      emailId,
      region,
      regionQuery,
      emirates,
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
    } = req.body;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawCustomerName = customerName || name || "";
    const rawPhone = customerPhone || phone || phoneNumber || "";
    const rawWhatsapp = whatsappNumber || whatsapp || "";
    const rawCustomerId = customerId || customerCode || "";
    const rawEmail = email || emailId || "";

    const rawRegion = region || regionQuery || emirates || "";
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
        `LOWER(EMAIL_ID) LIKE @searchPattern`
      ];

      conditions.push(`(${searchClauses.join(" OR ")})`);
    } else {
      // Specific Customer Name
      if (rawCustomerName && String(rawCustomerName).trim() !== "") {
        const cleanName = String(rawCustomerName).trim().toLowerCase();
        params.customerNamePattern = `%${cleanName}%`;
        params.cleanCustomerName = cleanName;
        params.customerNameIndex = String(rawCustomerName).trim();
        conditions.push(`(SEARCH(CUSTOMER_NAME, @customerNameIndex) OR CUSTOMER_NAME_LOWERCASE LIKE @customerNamePattern)`);
      }

      // Specific Customer Phone
      if (rawPhone && String(rawPhone).trim() !== "") {
        params.phonePattern = `%${String(rawPhone).trim()}%`;
        params.phoneIndex = String(rawPhone).trim();
        conditions.push(`(SEARCH(CUSTOMER_PHONE, @phoneIndex) OR CUSTOMER_PHONE LIKE @phonePattern)`);
      }

      // Specific WhatsApp
      if (rawWhatsapp && String(rawWhatsapp).trim() !== "") {
        params.whatsappPattern = `%${String(rawWhatsapp).trim()}%`;
        params.whatsappIndex = String(rawWhatsapp).trim();
        conditions.push(`(SEARCH(WHATSAPP_NUMBER, @whatsappIndex) OR WHATSAPP_NUMBER LIKE @whatsappPattern)`);
      }

      // Specific Customer ID / Code
      if (rawCustomerId && String(rawCustomerId).trim() !== "") {
        const cId = String(rawCustomerId).trim().toLowerCase();
        params.customerIdParam = cId;
        params.customerIdPattern = `%${cId}%`;
        conditions.push(`(
          LOWER(CUSTOMER_ID) = @customerIdParam OR
          LOWER(CUSTOMER_CODE) = @customerIdParam OR
          LOWER(CUSTOMER_ID) LIKE @customerIdPattern OR
          LOWER(CUSTOMER_CODE) LIKE @customerIdPattern
        )`);
      }

      // Specific Email
      if (rawEmail && String(rawEmail).trim() !== "") {
        params.emailParam = String(rawEmail).trim().toLowerCase();
        conditions.push(`LOWER(EMAIL_ID) LIKE CONCAT('%', @emailParam, '%')`);
      }
    }

    // ================= 2. LOCATION & ADDRESS FILTERS =================
    // Region (Dynamic Range Bucket Partitioning for < 10 MB Scans)
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && rawRegion !== "Select Region" && String(rawRegion).trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    // Route
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && rawRoute !== "Select Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    // Building Name
    if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && rawBuilding !== "Select Building" && String(rawBuilding).trim() !== "") {
      params.buildingNameIndex = String(rawBuilding).trim();
      params.buildingName = String(rawBuilding).trim();
      conditions.push(`(SEARCH(BUILDING_NAME, @buildingNameIndex) OR BUILDING_NAME_LOWERCASE = LOWER(@buildingName) OR BUILDING_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@buildingName), '%'))`);
    }

    // Building Number
    if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && rawBuildingNumber !== "Select Building Number" && String(rawBuildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(rawBuildingNumber).trim();
    }

    // Location
    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && rawLocation !== "Select Location" && String(rawLocation).trim() !== "") {
      params.customerLocationIndex = String(rawLocation).trim();
      params.customerLocation = String(rawLocation).trim();
      conditions.push(`(SEARCH(LOCATION, @customerLocationIndex) OR LOCATION_LOWERCASE = LOWER(@customerLocation) OR LOCATION_LOWERCASE LIKE CONCAT('%', LOWER(@customerLocation), '%'))`);
    }

    // Floor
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

    // ================= 3. CLASSIFICATION & SERVICE FILTERS =================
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
    if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && rawStatus !== "Selected Status" && String(rawStatus).trim() !== "") {
      const statusUpper = String(rawStatus).trim().toUpperCase();
      if (statusUpper === "CANCEL" || statusUpper === "CANCELLED") {
        conditions.push(`UPPER(COALESCE(CUSTOMER_STATUS, '')) IN ('CANCEL', 'CANCELLED')`);
      } else if (statusUpper === "VACATION" || statusUpper === "ON VACATION" || statusUpper === "ONVACATION") {
        conditions.push(`(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) )`);
      } else if (statusUpper === "ACTIVE") {
        conditions.push(`(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'ACTIVE')`);
      } else if (statusUpper === "INACTIVE") {
        conditions.push(`(UPPER(COALESCE(CUSTOMER_STATUS, '')) NOT IN ('CANCEL', 'CANCELLED') AND NOT (UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'VACATION' OR UPPER(COALESCE(VACATION_STATUS, '')) IN ('VACATION', 'YES', 'ON VACATION', 'ON_VACATION')) AND UPPER(COALESCE(CUSTOMER_STATUS, '')) = 'INACTIVE')`);
      } else {
        conditions.push(`LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)`);
        params.customerStatus = String(rawStatus).trim();
      }
    }

    // Service Day (Delivery Day array contains)
    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && rawServiceDay !== "Delivery Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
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

    // Call Type (Existing)
    if (fromWhere === "Existing") {
      conditions.push(`UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER'`);
    }

    // Date Range (uses ADDED_DATE_MILLIS)
    if (rawStart && rawEnd) {
      let startMillis = 0;
      let endMillis = 0;
      try {
        const s = new Date(rawStart);
        const e = new Date(rawEnd);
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
        params.startMillis = startMillis;
        params.endMillis = endMillis;
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // ================= 4. QUERIES (OPTIMIZED UNIFIED SINGLE QUERY) =================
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
        ADDED_DATE_MILLIS AS ADDED_DATE,
        COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
      FROM ${VIEW_REF}
      ${whereClause}
      ${params.cleanQuery ? `
        ORDER BY 
          CASE 
            WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 1
            WHEN CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%') THEN 2
            WHEN CUSTOMER_NAME_LOWERCASE LIKE @searchPattern THEN 3
            ELSE 4 
          END ASC,
          ADDED_DATE_MILLIS DESC
      ` : (params.customerNamePattern ? `
        ORDER BY 
          CASE 
            WHEN CUSTOMER_NAME_LOWERCASE = @cleanCustomerName THEN 1
            WHEN CUSTOMER_NAME_LOWERCASE LIKE @customerNamePattern THEN 2
            ELSE 3 
          END ASC,
          ADDED_DATE_MILLIS DESC
      ` : 'ORDER BY ADDED_DATE_MILLIS DESC')}
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

    console.log("🔍 [customer_care_customers_adv_search] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🔍 [customer_care_customers_adv_search] Query parameters:", JSON.stringify(params, null, 2));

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

    console.log("📊 [customer_care_customers_adv_search] BigQuery MB stats:", {
      totalBytesProcessed: dataBytesProcessed,
      totalBytesProcessed_MB: `${totalBytesProcessed_MB} MB`,
      totalBytesBilled: dataBytesBilled,
      totalBytesBilled_MB: `${totalBytesBilled_MB} MB`,
      slotMs,
      cached: isCacheHit ? "YES (Served from BigQuery Cache at $0 cost)" : "NO (Live Scanned from BigQuery Storage)"
    });

    const totalCount = rows.length > 0 ? parseInt(rows[0]?.TOTAL_RECORDS_COUNT || 0, 10) : 0;
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [customer_care_customers_adv_search] Execution completed in ${duration}ms`);
    console.log(`⚡ [customer_care_customers_adv_search] Bytes Processed: ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)${isCacheHit ? " [CACHE HIT - $0.00 COST]" : ""}`);
    console.log(`📊 [customer_care_customers_adv_search] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);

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
    console.error("❌ [customer_care_customers_adv_search] BigQuery Customer Search Error:", error);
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
  searchCustomerCareAdvBigQuery,
  clearCustomerCareAdvSearchCache,
};
