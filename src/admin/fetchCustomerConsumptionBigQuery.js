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

const BQ_PROJECT = "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live view
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

// In-memory LRU cache for Customer Consumption / Bills report results (TTL: 60 seconds)
const consumptionCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getConsumptionCache(key) {
    const entry = consumptionCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        consumptionCache.delete(key);
        return null;
    }
    return entry.data;
}

function setConsumptionCache(key, data) {
    if (consumptionCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = consumptionCache.keys().next().value;
        consumptionCache.delete(oldestKey);
    }
    consumptionCache.set(key, { data, timestamp: Date.now() });
}

function clearConsumptionCache() {
    consumptionCache.clear();
}

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string|Date} [params.createdStartDate]
 * @param {string|Date} [params.createdEndDate]
 * @param {string|Date} [params.purchaseStartDate]
 * @param {string|Date} [params.purchaseEndDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerCategoryQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDay]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string|boolean} [params.consumptionStatus]
 * @param {string|number} [params.consumptionBottle]
 * @param {string|number} [params.dsrBottles]
 * @param {string|number} [params.price]
 * @param {string} [params.fromPetBottle]
 * @param {string} [params.fromPetBottleFoc]
 * @param {string|number} [params.petBottleFocQty]
 * @param {string} [params.foc]
 * @param {string|number} [params.focQty]
 * @param {string} [params.mFoc]
 * @param {string|number} [params.mFocQty]
 * @param {string} [params.productCategory]
 * @param {string} [params.productName]
 * @param {string} [params.location]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 * @param {boolean} [params.isIndividual]
 * @param {boolean} [params.exactMatch]
 */
async function fetchCustomerConsumptionBigQuery({
    startDate,
    endDate,
    createdStartDate,
    createdEndDate,
    purchaseStartDate,
    purchaseEndDate,
    regionQuery,
    routeQuery,
    customerCategoryQuery,
    customerTypeQuery,
    serviceDay,
    staffType,
    staffName,
    addedByStaffType,
    addedByStaff,
    consumptionStatus,
    consumptionBottle,
    dsrBottles,
    price,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    foc,
    focQty,
    mFoc,
    mFocQty,
    productCategory,
    productName,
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
    console.log("🔍 [fetchCustomerConsumptionBigQuery] INCOMING REQUEST");
    console.log("📦 Query Params:", JSON.stringify({
        startDate,
        endDate,
        createdStartDate,
        createdEndDate,
        purchaseStartDate,
        purchaseEndDate,
        regionQuery,
        routeQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDay,
        staffType,
        staffName,
        addedByStaffType,
        addedByStaff,
        consumptionStatus,
        consumptionBottle,
        dsrBottles,
        price,
        fromPetBottle,
        fromPetBottleFoc,
        petBottleFocQty,
        foc,
        focQty,
        mFoc,
        mFocQty,
        productCategory,
        productName,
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

    // Fast In-Memory LRU Cache Check (0 MB / 0ms)
    const cacheKey = JSON.stringify({
        startDate,
        endDate,
        createdStartDate,
        createdEndDate,
        purchaseStartDate,
        purchaseEndDate,
        regionQuery,
        routeQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDay,
        staffType,
        staffName,
        addedByStaffType,
        addedByStaff,
        consumptionStatus,
        consumptionBottle,
        dsrBottles,
        price,
        fromPetBottle,
        fromPetBottleFoc,
        petBottleFocQty,
        foc,
        focQty,
        mFoc,
        mFocQty,
        productCategory,
        productName,
        location,
        buildingName,
        buildingNumber,
        queryText,
        page,
        pageSize,
        isExport,
        isIndividual,
        exactMatch,
    });

    const cachedResult = getConsumptionCache(cacheKey);
    if (cachedResult) {
        console.log("⚡ [fetchCustomerConsumptionBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
        return cachedResult;
    }

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
    const offset = isExport ? 0 : currentPage * limit;

    // Safety Guard: When individual exact search mode is enabled but no search text is typed yet, return empty immediately (0 MB / 0ms)
    if ((isIndividual || exactMatch) && (!queryText || queryText.trim().length === 0)) {
        console.log("ℹ️ [fetchCustomerConsumptionBigQuery] Individual exact mode active with empty search text. Returning empty result (0 MB / 0ms).");
        return {
            success: true,
            data: [],
            totalCount: 0,
            totalPages: 1,
            currentPage: 0,
            pageSize: limit,
            bigQueryStats: {
                bytesProcessed: 0,
                bytesProcessedMB: "0.0000",
                bytesBilledMB: "0.0000",
                cached: true,
                durationMs: 0,
            },
        };
    }

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // 1. DATE RANGE (BILL / CONSUMPTION DATE) - PARTITION PRUNING & TIMEZONE-PROOF BOUNDARY
    if (startDate && endDate) {
        const startStr = typeof startDate === "string" && startDate.length >= 10 ? startDate.slice(0, 10) : (() => {
            const s = toDateObj(startDate);
            return s ? `${s.getFullYear()}-${pad2(s.getMonth() + 1)}-${pad2(s.getDate())}` : "";
        })();
        const endStr = typeof endDate === "string" && endDate.length >= 10 ? endDate.slice(0, 10) : (() => {
            const e = toDateObj(endDate);
            return e ? `${e.getFullYear()}-${pad2(e.getMonth() + 1)}-${pad2(e.getDate())}` : "";
        })();

        if (startStr && endStr) {
            const startOfDay = `${startStr} 00:00:00`;
            const endOfDay = `${endStr} 23:59:59`;
            const startMillis = new Date(`${startStr}T00:00:00Z`).getTime() - (4 * 3600 * 1000);
            const endMillis = new Date(`${endStr}T23:59:59.999Z`).getTime() + (4 * 3600 * 1000);

            queryParams.startStr = startStr;
            queryParams.endStr = endStr;
            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;

            dynamicFilters += ` AND bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startStr), INTERVAL 1 DAY) 
                                              AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endStr), INTERVAL 1 DAY)
                                AND (
                                  (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
                                  OR (ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
                                )`;
        }
    }

    // 2. CREATED DATE RANGE
    if (createdStartDate && createdEndDate) {
        const cStart = toDateObj(createdStartDate);
        const cEnd = toDateObj(createdEndDate);
        if (cStart && cEnd) {
            const cStartMillis = new Date(cStart.getFullYear(), cStart.getMonth(), cStart.getDate(), 0, 0, 0, 0).getTime();
            const cEndMillis = new Date(cEnd.getFullYear(), cEnd.getMonth(), cEnd.getDate(), 23, 59, 59, 999).getTime();
            queryParams.cStartMillis = cStartMillis;
            queryParams.cEndMillis = cEndMillis;

            dynamicFilters += ` AND JOINED_DATE_MILLIS >= @cStartMillis AND JOINED_DATE_MILLIS <= @cEndMillis`;
        }
    }

    // 3. PURCHASE DATE RANGE
    if (purchaseStartDate && purchaseEndDate) {
        const pStart = toDateObj(purchaseStartDate);
        const pEnd = toDateObj(purchaseEndDate);
        if (pStart && pEnd) {
            const pStartMillis = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate(), 0, 0, 0, 0).getTime();
            const pEndMillis = new Date(pEnd.getFullYear(), pEnd.getMonth(), pEnd.getDate(), 23, 59, 59, 999).getTime();
            queryParams.pStartMillis = pStartMillis;
            queryParams.pEndMillis = pEndMillis;

            dynamicFilters += ` AND PURCHASE_DATE_MILLIS >= @pStartMillis AND PURCHASE_DATE_MILLIS <= @pEndMillis`;
        }
    }

    // 4. ROUTE (CLUSTERED COLUMN)
    if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
        dynamicFilters += " AND ROUTE_NUMBER = @routeQuery";
        queryParams.routeQuery = routeQuery.trim();
    }

    // 5. REGION (CLUSTERED COLUMN)
    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND REGION = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    // 6a. CUSTOMER CATEGORY
    if (customerCategoryQuery && customerCategoryQuery !== "Customer Category" && customerCategoryQuery !== "All" && customerCategoryQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategoryQuery)";
        queryParams.customerCategoryQuery = customerCategoryQuery.trim();
    }

    // 6b. CUSTOMER TYPE
    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
        const ct = customerTypeQuery.trim().toLowerCase();
        if (ct === "credit customer") {
            dynamicFilters += " AND (UPPER(COALESCE(JSON_VALUE(raw_data, '$.CREDIT_CUSTOMER'), 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%credit%')";
        } else if (ct === "pet bottle customer") {
            dynamicFilters += " AND (PET_BOTTLE_CUSTOMER = 'YES' OR UPPER(COALESCE(JSON_VALUE(raw_data, '$.PET_BOTTLE_CUSTOMER'), 'NO')) = 'YES')";
        } else if (ct === "one time customer" || ct === "one - time customer" || ct.includes("one time") || ct.includes("one - time")) {
            dynamicFilters += " AND (UPPER(COALESCE(JSON_VALUE(raw_data, '$.ONE_TIME_CUSTOMER'), 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%one%time%')";
        } else if (!customerCategoryQuery) {
            dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)";
            queryParams.customerTypeQuery = customerTypeQuery.trim();
        }
    }

    // 7. STAFF TYPE
    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        dynamicFilters += " AND ADDED_ADMIN_TYPE = @staffType";
        queryParams.staffType = staffType.trim();
    }

    // 8. SELECT STAFF
    if (staffName && staffName.trim().length > 0) {
        dynamicFilters += " AND (ADDED_BY_NAME = @staffName OR CUSTOMER_NAME = @staffName)";
        queryParams.staffName = staffName.trim();
    }

    // 8b. ADDED BY STAFF NAME (REFERRAL BY NAME / ADDED BY NAME)
    if (addedByStaff && addedByStaff !== "Select Staff" && addedByStaff !== "All" && addedByStaff.trim().length > 0) {
        dynamicFilters += " AND (LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_NAME'), JSON_VALUE(raw_data, '$.referalByName'), JSON_VALUE(raw_data, '$.REFERRAL_BY_NAME'), JSON_VALUE(raw_data, '$.ADDED_BY_NAME'), '')) = LOWER(@addedByStaff))";
        queryParams.addedByStaff = addedByStaff.trim();
    }

    // 8c. ADDED BY STAFF TYPE (REFERRAL BY STAFF TYPE / ADDED ADMIN TYPE)
    if (addedByStaffType && addedByStaffType !== "Staff Type" && addedByStaffType !== "All" && addedByStaffType.trim().length > 0) {
        dynamicFilters += " AND (LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_STAFF_TYPE'), JSON_VALUE(raw_data, '$.referalByStaffType'), JSON_VALUE(raw_data, '$.REFERRAL_BY_STAFF_TYPE'), JSON_VALUE(raw_data, '$.ADDED_ADMIN_TYPE'), '')) = LOWER(@addedByStaffType))";
        queryParams.addedByStaffType = addedByStaffType.trim();
    }

    // 9. SERVICE DAY
    if (serviceDay && serviceDay !== "Service Day" && serviceDay.trim().length > 0) {
        dynamicFilters += " AND @serviceDay IN UNNEST(DELIVERY_DAY)";
        queryParams.serviceDay = serviceDay.trim();
    }

    // 10. LOCATION
    if (location && location.trim().length > 0) {
        dynamicFilters += " AND (LOWER(LOCATION) LIKE @locationPattern OR LOWER(STREET_NAME) LIKE @locationPattern)";
        queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
    }

    // 11. BUILDING NAME
    if (buildingName && buildingName.trim().length > 0) {
        dynamicFilters += " AND LOWER(BUILDING_NAME) LIKE @buildingNamePattern";
        queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
    }

    // 12. BUILDING NUMBER
    if (buildingNumber && buildingNumber.trim().length > 0) {
        dynamicFilters += " AND BUILDING_NUMBER = @buildingNumber";
        queryParams.buildingNumber = buildingNumber.trim();
    }

    // 13. CONSUMPTION STATUS
    if (consumptionStatus === true || consumptionStatus === "true" || consumptionStatus === "LOW") {
        dynamicFilters += " AND CONSUMPTION_STATUS = 'LOW'";
    }

    // 14. CONSUMPTION BOTTLE
    if (consumptionBottle && String(consumptionBottle).trim().length > 0) {
        const cBottleVal = parseInt(consumptionBottle, 10);
        if (!isNaN(cBottleVal)) {
            dynamicFilters += " AND (FILLED_FIVE_GALLON_BOTTLE = @cBottleVal OR FIVE_GALLON_TOTAL_COUNT = @cBottleVal)";
            queryParams.cBottleVal = cBottleVal;
        }
    }

    // 15. DSR BOTTLES
    if (dsrBottles && String(dsrBottles).trim().length > 0) {
        const dsrVal = parseInt(dsrBottles, 10);
        if (!isNaN(dsrVal)) {
            dynamicFilters += " AND DSR_BOTTLES = @dsrVal";
            queryParams.dsrVal = dsrVal;
        }
    }

    // 16. PRICE
    if (price && String(price).trim().length > 0) {
        const priceVal = parseFloat(price);
        if (!isNaN(priceVal)) {
            dynamicFilters += " AND GRAND_TOTAL = @priceVal";
            queryParams.priceVal = priceVal;
        }
    }

    // 17. PET BOTTLE CUSTOMER
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
        dynamicFilters += " AND PET_BOTTLE_CUSTOMER = 'YES'";
    }

    // 18. PET BOTTLE FOC
    if (petBottleFocQty && String(petBottleFocQty).trim().length > 0 && !isNaN(parseInt(petBottleFocQty, 10))) {
        dynamicFilters += " AND PET_BOTTLE_FOC_COUNT = @petFocQty";
        queryParams.petFocQty = parseInt(petBottleFocQty, 10);
    } else if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        dynamicFilters += " AND PET_BOTTLE_FOC_COUNT > 0";
    }

    // 19. FOC & FOC QTY
    if (focQty && String(focQty).trim().length > 0 && !isNaN(parseInt(focQty, 10))) {
        dynamicFilters += " AND FOC_BOTTLES = @focQtyVal";
        queryParams.focQtyVal = parseInt(focQty, 10);
    } else if (foc === "FOC" || foc === true || foc === "true") {
        dynamicFilters += " AND FOC_BOTTLES > 0";
    } else if (foc && foc !== "FOC" && foc !== "All" && !isNaN(parseInt(foc, 10))) {
        dynamicFilters += " AND FOC_BOTTLES = @focVal";
        queryParams.focVal = parseInt(foc, 10);
    }

    // 20. MFOC & MFOC QTY
    if (mFocQty && String(mFocQty).trim().length > 0 && !isNaN(parseInt(mFocQty, 10))) {
        dynamicFilters += " AND M_FOC_BOTTLES = @mFocQtyVal";
        queryParams.mFocQtyVal = parseInt(mFocQty, 10);
    } else if (mFoc === "MFOC" || mFoc === true || mFoc === "true") {
        dynamicFilters += " AND M_FOC_BOTTLES > 0";
    } else if (mFoc && mFoc !== "MFOC" && mFoc !== "All" && !isNaN(parseInt(mFoc, 10))) {
        dynamicFilters += " AND M_FOC_BOTTLES = @mFocVal";
        queryParams.mFocVal = parseInt(mFoc, 10);
    }

    // 21. PRODUCT CATEGORY & PRODUCT NAME (Facility & Sale)
    if (productCategory && productCategory !== "Product" && productCategory !== "All") {
        if (productCategory === "Coupon") {
            dynamicFilters += " AND COUPON_COUNT > 0";
        } else if (productCategory.toLowerCase().includes("facility")) {
            dynamicFilters += " AND (AGREEMENT_TYPE = 'FACILITY' OR SERVICE_AGREEMENT_TYPE = 'Facility')";
        } else if (productCategory.toLowerCase().includes("sale") || productCategory.toLowerCase().includes("deposit")) {
            dynamicFilters += " AND (AGREEMENT_TYPE = 'DEPOSIT' OR SERVICE_AGREEMENT_TYPE = 'Sale' OR SERVICE_AGREEMENT_TYPE = 'Deposit')";
        } else {
            dynamicFilters += " AND @productCategory IN UNNEST(PRODUCT_CATEGORIES)";
            queryParams.productCategory = productCategory.trim();
        }
    }

    if (productName && productName.trim().length > 0) {
        dynamicFilters += ` AND (
            @productName IN UNNEST(PRODUCT_IDS) OR
            LOWER(PRODUCTS) LIKE CONCAT('%', LOWER(@productName), '%')
        )`;
        queryParams.productName = productName.trim();
    }

    // 22. TEXT SEARCH / INDIVIDUAL EXACT SEARCH (BigQuery SEARCH INDEX + Substring)
    if (queryText && queryText.trim().length > 0) {
        const cleanQuery = queryText.trim().toLowerCase();
        if (isIndividual || exactMatch) {
            dynamicFilters += ` AND (
                LOWER(CUSTOMER_ID) = @exactQuery OR
                LOWER(CUSTOMER_CODE) = @exactQuery OR
                LOWER(CUSTOMER_NAME) = @exactQuery OR
                LOWER(CUSTOMER_PHONE) = @exactQuery OR
                LOWER(PHONE_NUMBER) = @exactQuery OR
                LOWER(BILL_ID) = @exactQuery OR
                LOWER(BILL_NUMBER) = @exactQuery OR
                document_id = @exactQuery
            )`;
            queryParams.exactQuery = cleanQuery;
        } else {
            dynamicFilters += ` AND (
                SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, BILL_ID, BILL_NUMBER, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
                OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
                OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
                OR LOWER(BUILDING_NAME) LIKE CONCAT('%', @cleanQuery, '%')
                OR LOWER(BUILDING_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
                OR LOWER(CUSTOMER_PHONE) LIKE CONCAT('%', @cleanQuery, '%')
                OR LOWER(PHONE_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
                OR document_id = @rawQuery
            )`;
            queryParams.searchIndexQuery = queryText.trim();
            queryParams.cleanQuery = cleanQuery;
            queryParams.rawQuery = queryText.trim();
        }
    }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";
// export: no window count, no ORDER BY in BigQuery (sorted in JS below)
const countColumn = isExport ? "" : ", COUNT(1) OVER() AS total_count";
const orderClause = isExport ? "" : "ORDER BY ADDED_BY_DATE_MILLIS DESC";

const query = `
  SELECT 
    document_id,
    raw_data AS data
    ${countColumn}
  FROM ${T_BILLS}
  WHERE STATUS = 'COMPLETED'
    AND (
      TYPE IS NULL OR 
      TYPE NOT IN ('EXCESS_TRANSFER', 'TRANSFER', 'CASH_DEPOSIT')
    )
    AND (
      CUSTOMER_NAME != '' OR 
      CUSTOMER_ID != ''
    )
    ${dynamicFilters}
  ${orderClause}
  ${paginationClause}
`;

    console.log("🔍 [fetchCustomerConsumptionBigQuery] Generated dynamicFilters:", dynamicFilters || "(No dynamic filters)");

    // Run query with BigQuery MB statistics tracking
console.log(`🚀 [CONSUMPTION] START isExport=${isExport} start=${startDate} end=${endDate}`);
const t0 = Date.now();
let dataJob;
let dataResp = null;
const rows = [];
try {
    [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
    console.log(`✅ [CONSUMPTION] job created id=${dataJob.id} (+${Date.now() - t0}ms)`);

    let pageToken;
    let pageNo = 0;
    do {
        const [batch, nextQuery, resp] = await dataJob.getQueryResults({
            autoPaginate: false,
            maxResults: 20000,
            pageToken,
        });
        dataResp = resp;
        for (const r of batch) rows.push(r);
        pageNo++;
        console.log(`📦 [CONSUMPTION] page ${pageNo} got=${batch.length} total=${rows.length} (+${Date.now() - t0}ms) heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        pageToken = nextQuery ? nextQuery.pageToken : undefined;
    } while (pageToken);

    console.log(`✅ [CONSUMPTION] ALL rows fetched=${rows.length} (+${Date.now() - t0}ms)`);
} catch (err) {
    console.error("❌ [CONSUMPTION] BigQuery FAILED:", err.message, JSON.stringify(err.errors || []), err.stack);
    throw err;
}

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

    let totalCount = 0;
    const resultList = [];

    for (const row of rows) {
        if (totalCount === 0 && row.total_count) {
            totalCount = Number(row.total_count) || 0;
        }
        if (!row.data) continue;
        try {
            const dataObj = JSON.parse(row.data);
            dataObj.id = row.document_id;

            const normalSold = Number(dataObj.FILLED_FIVE_GALLON_BOTTLE ?? dataObj.FIVE_GALLON_TOTAL_COUNT ?? dataObj.FIVE_GALLON_BOTTLE?.TOTAL_COUNT ?? 0) || 0;
            const focSold = Number(dataObj.FOC_BOTTLES ?? dataObj.FOC_COUNT ?? dataObj.FOC_BOTTLE ?? dataObj.FOC ?? 0) || 0;
            const mfocSold = Number(dataObj.M_FOC_BOTTLES ?? dataObj.MFOC_BOTTLES ?? dataObj.M_FOC ?? dataObj.MFOC ?? 0) || 0;
            const totalConsumption = normalSold + focSold + mfocSold;

            dataObj.FILLED_FIVE_GALLON_BOTTLE = normalSold;
            dataObj.FOC_BOTTLES = focSold;
            dataObj.M_FOC_BOTTLES = mfocSold;
            dataObj.TOTAL_CONSUMPTION = totalConsumption;
            dataObj.totalConsumption = totalConsumption;

            if (!dataObj.CUSTOMER_TYPE || dataObj.CUSTOMER_TYPE === "-") {
                const types = [];
                if (String(dataObj.CREDIT_CUSTOMER || "").trim().toUpperCase() === "YES") types.push("Credit Customer");
                if (String(dataObj.PET_BOTTLE_CUSTOMER || "").trim().toUpperCase() === "YES") types.push("Pet Bottle Customer");
                if (String(dataObj.ONE_TIME_CUSTOMER || "").trim().toUpperCase() === "YES") types.push("One - time Customer");
                if (types.length > 0) {
                    dataObj.CUSTOMER_TYPE = types.join(", ");
                } else {
                    const cat = String(dataObj.CUSTOMER_CATEGORY || "").trim().toLowerCase();
                    if (cat.includes("one time") || cat.includes("one - time")) dataObj.CUSTOMER_TYPE = "One - time Customer";
                    else if (cat.includes("credit")) dataObj.CUSTOMER_TYPE = "Credit Customer";
                    else if (cat.includes("pet bottle")) dataObj.CUSTOMER_TYPE = "Pet Bottle Customer";
                }
            }

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing bill row JSON: ", e);
        }
    }
if (isExport) {
    const hasDateFilter = Boolean(
        (startDate && String(startDate).trim()) ||
        (endDate && String(endDate).trim()) ||
        (createdStartDate && String(createdStartDate).trim()) ||
        (createdEndDate && String(createdEndDate).trim()) ||
        (purchaseStartDate && String(purchaseStartDate).trim()) ||
        (purchaseEndDate && String(purchaseEndDate).trim())
    );

    const getBillMillis = (c) => {
        if (!c) return 0;
        const m = Number(c.ADDED_BY_DATE_MILLIS);
        if (Number.isFinite(m) && m > 0) return m;
        const raw = c.ADDED_BY_DATE || c.activeDate;
        if (raw) {
            if (typeof raw === "object") {
                if (typeof raw.toDate === "function") return raw.toDate().getTime();
                if (raw._seconds !== undefined) return Number(raw._seconds) * 1000;
                if (raw.seconds !== undefined) return Number(raw.seconds) * 1000;
                if (raw._nanoseconds !== undefined) return Math.floor(Number(raw._nanoseconds) / 1000000);
            }
            if (typeof raw === "number") return raw < 10000000000 ? raw * 1000 : raw;
            if (typeof raw === "string" && /^\d+$/.test(raw)) {
                const num = Number(raw);
                return num < 10000000000 ? num * 1000 : num;
            }
            const parsed = new Date(raw).getTime();
            if (Number.isFinite(parsed) && !isNaN(parsed)) return parsed;
        }
        return 0;
    };

    if (hasDateFilter) {
        // When date filter is applied, sort customer-code wise (e.g. A1 -> B1),
        // and within each customer sort date ascending (01-Nov, 02-Nov, 03-Nov)
        resultList.sort((a, b) => {
            const codeA = String(a.CUSTOMER_CODE || a.customerCode || a.CUSTOMER_ID || a.customerID || a.objectID || "").trim();
            const codeB = String(b.CUSTOMER_CODE || b.customerCode || b.CUSTOMER_ID || b.customerID || b.objectID || "").trim();
            if (codeA !== codeB) {
                if (!codeA) return 1;
                if (!codeB) return -1;
                return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
            }

            const nameA = String(a.CUSTOMER_NAME || a.customerName || "").trim();
            const nameB = String(b.CUSTOMER_NAME || b.customerName || "").trim();
            if (nameA !== nameB) {
                if (!nameA) return 1;
                if (!nameB) return -1;
                return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: "base" });
            }

            const dateA = getBillMillis(a);
            const dateB = getBillMillis(b);
            if (dateA !== dateB) {
                return dateA - dateB;
            }

            const billA = String(a.BILL_ID || a.billId || a.id || "");
            const billB = String(b.BILL_ID || b.billId || b.id || "");
            return billA.localeCompare(billB, undefined, { numeric: true, sensitivity: "base" });
        });
    } else {
        // Default export ordering (newest date first) when no date filter is applied
        resultList.sort((a, b) => (Number(b.ADDED_BY_DATE_MILLIS) || 0) - (Number(a.ADDED_BY_DATE_MILLIS) || 0));
    }
    totalCount = resultList.length;
    console.log(`📊 [CONSUMPTION] export parsed rows=${resultList.length} (hasDateFilter=${hasDateFilter}) (+${Date.now() - t0}ms)`);
}
    const totalPages = Math.ceil(totalCount / limit) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [fetchCustomerConsumptionBigQuery] Execution completed in ${duration}ms`);
    console.log(`📊 [fetchCustomerConsumptionBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);
    if (resultList.length > 0) {
        console.log("🎯 [fetchCustomerConsumptionBigQuery] First row preview:", {
            id: resultList[0].id,
            CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
            BILL_ID: resultList[0].BILL_ID,
            REGION: resultList[0].REGION,
            ROUTE: resultList[0].ROUTE_NUMBER,
            ADDED_BY_DATE: resultList[0].ADDED_BY_DATE
        });
    } else {
        console.log("⚠️ [fetchCustomerConsumptionBigQuery] 0 rows matched the query and filters.");
    }
    console.log("=======================================================\n");

    const resultPayload = {
        success: true,
        data: resultList,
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

   if (!isExport) {
    setConsumptionCache(cacheKey, resultPayload);
}

    return resultPayload;
}

module.exports = fetchCustomerConsumptionBigQuery;
module.exports.clearConsumptionCache = clearConsumptionCache;
