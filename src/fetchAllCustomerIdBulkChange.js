const { bigquery, bqTable } = require("./bigquery");

// Pointed to clean real-time hybrid search view
const VIEW_REF = bqTable("CUSTOMERS", "customers_search_live");

// In-memory LRU cache for bulk customer IDs (TTL: 60 seconds)
const bulkSelectCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getBulkSelectCache(key) {
  const entry = bulkSelectCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    bulkSelectCache.delete(key);
    return null;
  }
  return entry.data;
}

function setBulkSelectCache(key, data) {
  if (bulkSelectCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = bulkSelectCache.keys().next().value;
    bulkSelectCache.delete(oldestKey);
  }
  bulkSelectCache.set(key, { data, timestamp: Date.now() });
}

module.exports = async function selectAllCustomersId(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [selectAllCustomersId] INCOMING REQUEST");
  console.log("📦 Payload (req.body):", JSON.stringify(req.body, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check (0ms / 0 MB)
  const cacheKey = JSON.stringify(req.body || {});
  const cachedResult = getBulkSelectCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [selectAllCustomersId] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      fromWhere,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      queryText,
      searchTerm,
      query,
      region,
      regionQuery,
      salesExecutiveQuery,
      salesExecutive,
      customerTypeQuery,
      customerCategory,
      customerCategoryQuery,
      customerType,
      serviceDayQuery,
      serviceDay,
      statusQuery,
      customerStatus,
      status,
      routeNumber,
      route,
      routeQuery,
      dsrBottlesQuery,
      dsrBottles,
      building,
      buildingName,
      buildingNumber,
      location,
      customerLocation,
      customerBuildingName,
      customerBuildingNumber,
      salesManQuery,
      salesMan,
      addedByName,
      addedBy,
      staffId,
      staff,
      fromDate,
      toDate,
      startDate,
      endDate,
      foc,
      focQty,
      mFoc,
      mfoc,
      mFocQty,
      productQuery,
      customerPrice,
      price,
      customerVatCategory,
      vatCategory,
      taxCategory,
      staffTypeQuery,
      staffType,
      section,
    } = req.body;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawRegion = regionQuery || region || "";
    const rawRoute = routeNumber || route || routeQuery || "";
    const rawCategory = customerCategory || customerCategoryQuery || "";
    const rawType = customerType || customerTypeQuery || "";
    const rawStatus = customerStatus || statusQuery || status || "";
    const rawServiceDay = serviceDayQuery || serviceDay || "";
    const rawBuilding = building || buildingName || customerBuildingName || "";
    const rawBuildingNumber = buildingNumber || customerBuildingNumber || "";
    const rawLocation = location || customerLocation || "";
    const rawStaffType = staffTypeQuery || staffType || "";
    const rawSalesMan = salesManQuery || salesMan || "";
    const rawSalesExecutive = salesExecutiveQuery || salesExecutive || "";
    const rawAddedBy = addedByName || addedBy || staff || "";
    const rawStaffId = staffId || "";
    const rawSection = section || "";
    const rawPrice = customerPrice !== undefined && customerPrice !== "" ? customerPrice : (price !== undefined && price !== "" ? price : "");
    const rawVatCategory = customerVatCategory || vatCategory || taxCategory || "";
    const rawFoc = foc !== undefined && foc !== "" ? foc : (focQty !== undefined && focQty !== "" ? focQty : "");
    const rawMFoc = mFoc !== undefined && mFoc !== "" ? mFoc : (mfoc !== undefined && mfoc !== "" ? mfoc : (mFocQty !== undefined && mFocQty !== "" ? mFocQty : ""));
    const rawDsr = dsrBottlesQuery !== undefined && dsrBottlesQuery !== "" ? dsrBottlesQuery : (dsrBottles !== undefined && dsrBottles !== "" ? dsrBottles : "");
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;

    const conditions = [];
    const params = {};

    // 1. Text Search (Search Index + Substring fallback)
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const rawQuery = String(rawQueryText).trim();
      const clean = rawQuery.toLowerCase();
      params.cleanQuery = clean;
      params.searchPattern = `%${clean}%`;
      params.searchIndexQuery = rawQuery;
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

    // 2. Region (Dynamic Range Bucket Partitioning for < 10 MB Scans)
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    // 3. Route
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    // 4. Customer Category
    if (rawCategory && rawCategory !== "All" && rawCategory !== "Customer Category" && rawCategory !== "Customer Type" && String(rawCategory).trim() !== "") {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerCategory), '%')
      )`);
      params.customerCategory = String(rawCategory).trim();
    }

    // 5. Customer Type (Pet Bottle / Credit / One Time)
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
        params.customerStatus = String(rawStatus).trim();
      }
    }

    // 7. Building Name
    if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
      conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
      params.buildingName = String(rawBuilding).trim();
    }

    // 8. Building Number
    if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(rawBuildingNumber).trim();
    }

    // 9. Location
    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
      conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
      params.customerLocation = String(rawLocation).trim();
    }

    // 10. Staff Type
    if (rawStaffType && rawStaffType !== "All" && rawStaffType !== "Staff Type" && String(rawStaffType).trim() !== "") {
      conditions.push(`LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)`);
      params.staffType = String(rawStaffType).trim();
    }

    // 11. Added By / Sales Executive / Sales Man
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

    // 12. Section
    if (rawSection && rawSection !== "All" && rawSection !== "Section" && String(rawSection).trim() !== "") {
      conditions.push(`(SECTION = @section OR LOWER(SECTION) = LOWER(@section))`);
      params.section = String(rawSection).trim();
    }

    // 13. Customer Price
    if (rawPrice !== "" && rawPrice !== null && rawPrice !== undefined) {
      const priceVal = parseFloat(rawPrice);
      if (!isNaN(priceVal)) {
        conditions.push(`SAFE_CAST(CUSTOMER_PRICE AS FLOAT64) = @customerPrice`);
        params.customerPrice = priceVal;
      }
    }

    // 14. VAT Category
    if (rawVatCategory && rawVatCategory !== "All" && rawVatCategory !== "VAT Category" && String(rawVatCategory).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_TAX_CATEGORY) = LOWER(@vatCategory)`);
      params.vatCategory = String(rawVatCategory).trim();
    }

    // 15. FOC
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

    // 16. MFOC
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

    // 17. Pet Bottle Customer
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
      conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
    }

    // 18. Pet Bottle FOC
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

    // 19. DSR Bottles
    if (rawDsr && rawDsr !== "All" && String(rawDsr).trim() !== "") {
      const dsrNum = parseInt(rawDsr, 10);
      if (!isNaN(dsrNum)) {
        conditions.push(`SAFE_CAST(DSR_BOTTLES AS INT64) = @dsrVal`);
        params.dsrVal = dsrNum;
      }
    }

    // 20. Service Day
    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
    }

    // 21. Call Type (Existing)
    if (fromWhere === "Existing") {
      conditions.push(`UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER'`);
    }

    // 22. Date Range
    if (rawStart && rawEnd) {
      let startMillis = 0;
      let endMillis = 0;
      try {
        const sParts = String(rawStart).slice(0, 10).split('-').map(Number);
        const eParts = String(rawEnd).slice(0, 10).split('-').map(Number);
        if (sParts.length === 3 && eParts.length === 3 && !sParts.some(isNaN) && !eParts.some(isNaN)) {
          startMillis = Date.UTC(sParts[0], sParts[1] - 1, sParts[2], 0, 0, 0, 0) - (4 * 3600 * 1000);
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
      if (startMillis && endMillis && endMillis <= startMillis) {
        endMillis = startMillis + (24 * 3600 * 1000) - 1;
      }
      if (startMillis && endMillis) {
        conditions.push(`ADDED_DATE_MILLIS >= @startMillis AND ADDED_DATE_MILLIS <= @endMillis`);
        params.startMillis = startMillis;
        params.endMillis = endMillis;
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const sql = `
      SELECT CUSTOMER_ID
      FROM ${VIEW_REF}
      ${whereClause}
      ORDER BY ADDED_DATE_MILLIS DESC
    `;

    console.log("🔍 [selectAllCustomersId] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🔍 [selectAllCustomersId] Query parameters:", JSON.stringify(params, null, 2));

    const [job] = await bigquery.createQueryJob({ query: sql, params });
    const [rows] = await job.getQueryResults();
    const [metadata] = await job.getMetadata();

    const stats = metadata.statistics ? metadata.statistics.query : {};
    const bytesProcessed = parseInt(stats.totalBytesProcessed || 0, 10);
    const mbProcessed = (bytesProcessed / (1024 * 1024)).toFixed(2);
    const bytesBilled = parseInt(stats.totalBytesBilled || 0, 10);
    const mbBilled = (bytesBilled / (1024 * 1024)).toFixed(2);

    const selectedBulkCustomerListIndex = rows.map((r) => r.CUSTOMER_ID).filter(Boolean);
    const totalPossibleDocCount = selectedBulkCustomerListIndex.length;

    // Calculate response payload size
    const payloadJson = JSON.stringify({
      success: true,
      totalPossibleDocCount,
      selectedBulkCustomerListIndex,
    });
    const payloadBytes = Buffer.byteLength(payloadJson, 'utf8');
    const payloadKB = (payloadBytes / 1024).toFixed(2);
    const payloadMB = (payloadBytes / (1024 * 1024)).toFixed(2);


    const duration = Date.now() - startTime;

    console.log(`⏱️ [selectAllCustomersId] Execution completed in ${duration}ms (${bytesProcessed} bytes, ${mbProcessed} MB scanned, total: ${totalPossibleDocCount} IDs)`);

    const responsePayload = {
      success: true,
      totalPossibleDocCount,
      selectedBulkCustomerListIndex,
      stats: {
        firestoreReads: 0,
        bigQueryBytesScanned: bytesProcessed,
        bigQueryMBScanned: parseFloat(mbProcessed),
        payloadSizeKB: parseFloat(payloadKB),
        payloadSizeMB: parseFloat(payloadMB),
        durationMs: duration,
      },
    };

    setBulkSelectCache(cacheKey, responsePayload);

    return res.status(200).json(responsePayload);
  } catch (e) {
    console.error("❌ [selectAllCustomersId] Error:", e);
    return res.status(500).json({
      success: false,
      error: e.message,
    });
  }
};
