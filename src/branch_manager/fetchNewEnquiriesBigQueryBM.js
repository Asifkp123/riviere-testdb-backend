const { bigquery: defaultBigQuery } = require("../bigquery");
const { db } = require("../firebase");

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

// In-memory LRU cache for New Enquiries BM report results (TTL: 60 seconds)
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

function clearEnquiryCacheBM() {
  enquiryCache.clear();
  console.log("🧹 [fetchNewEnquiriesBigQueryBM] enquiryCache invalidated.");
}

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegionName(regionId, fallbackRegionName) {
  const effName = (fallbackRegionName || "").trim();
  if (effName && effName !== "All" && effName !== "all" && effName !== "Region" && effName !== "All Regions") {
    return effName;
  }
  const effId = (regionId || "").trim();
  if (!effId || effId === "All" || effId === "all") {
    return "";
  }
  if (regionCache.has(effId)) {
    return regionCache.get(effId);
  }

  try {
    const doc = await db.collection("REGIONS").doc(effId).get();
    if (doc.exists) {
      const data = doc.data() || {};
      const name = data.REGION_NAME || data.NAME || data.REGION || "";
      if (name) {
        regionCache.set(effId, name);
        return name;
      }
    }
  } catch (err) {
    console.warn("⚠️ [fetchNewEnquiriesBigQueryBM] Region lookup failed for ID:", effId, err.message);
  }

  return "";
}

/**
 * Controller & Helper: Fetch New Enquiries for Branch Manager via BigQuery
 * Supports both:
 *  - Express route handler: fetchNewEnquiriesBigQueryBM(req, res)
 *  - Direct programmatic invocation: fetchNewEnquiriesBigQueryBM(filters)
 */
async function fetchNewEnquiriesBigQueryBM(arg1, arg2) {
  const isExpress = Boolean(arg1 && arg2 && typeof arg2.status === "function" && typeof arg2.json === "function");
  let req = isExpress ? arg1 : null;
  let res = isExpress ? arg2 : null;
  let filters = {};

  if (isExpress) {
    filters = { ...(req.query || {}), ...(req.body || {}) };
  } else if (arg1 && typeof arg1 === "object") {
    filters = arg1;
  }

  const startTime = Date.now();


  try {
    const {
      limit = 50,
      pageSize,
      currentPage = 1,
      page,
      fromDate,
      toDate,
      startDate,
      endDate,
      rQuery,
      routeQuery,
      routeNumber,
      routeNo,
      route,
      sName,
      staffName,
      salesExecutiveQuery,
      executiveId,
      staffId,
      regionQuery,
      regionName,
      region,
      regionId,
      foc,
      mFoc,
      customerTypeQuery,
      customerType,
      customerCategory,
      staffType,
      addedAdminType,
      addedByType,
      fromPetBottle,
      isPetBottleCustomer,
      fromPetBottleFoc,
      isPetBottleFoc,
      petBottleFocQty,
      oneTimeCustomer,
      enquiryStatus,
      status,
      statusQuery,
      enquiryType,
      customerName,
      customerNameQuery,
      buildingName,
      buildingNameQuery,
      buildingNumber,
      buildingNumberQuery,
      locationQuery,
      location,
      queryText,
      isExport = false,
    } = filters;

    const parsedLimit = toInt(limit || pageSize, 50);
    const parsedPage = toInt(currentPage || page, 1);
    const offset = Math.max(0, (parsedPage - 1) * parsedLimit);

    // Resolve Region
    const resolvedRegion = await resolveRegionName(
      regionId,
      regionName || region || regionQuery
    );

    const effectiveFromDate = fromDate || startDate;
    const effectiveToDate = toDate || endDate;
    const effectiveRegion = resolvedRegion || regionName || region || regionQuery;
    const effectiveRoute = (rQuery || routeQuery || routeNumber || routeNo || route || "").trim();
    const effectiveCustomerType = customerTypeQuery || customerType || customerCategory;
    const effectiveStaffName = sName || staffName || salesExecutiveQuery;
    const effectiveStaffId = executiveId || staffId;
    const effectiveLocation = locationQuery || location;
    const effectiveCustomerName = customerName || customerNameQuery;
    const effectiveStatus = enquiryStatus || status || statusQuery || enquiryType;
    const effectivePetBottle = fromPetBottle || isPetBottleCustomer;
    const effectivePetBottleFoc = fromPetBottleFoc || isPetBottleFoc;
    const effectiveBuildingName = buildingName || buildingNameQuery;
    const effectiveBuildingNumber = buildingNumber || buildingNumberQuery;
    const effectiveStaffType = staffType || addedAdminType || addedByType;

    // Cache key for non-export queries
    const cacheKey = JSON.stringify({
      parsedPage,
      parsedLimit,
      effectiveFromDate,
      effectiveToDate,
      effectiveRegion,
      effectiveRoute,
      effectiveCustomerType,
      effectiveStaffName,
      effectiveStaffId,
      effectiveLocation,
      effectiveCustomerName,
      effectiveStatus,
      effectivePetBottle,
      effectivePetBottleFoc,
      petBottleFocQty,
      oneTimeCustomer,
      effectiveBuildingName,
      effectiveBuildingNumber,
      effectiveStaffType,
      foc,
      mFoc,
      queryText,
      isExport,
    });

    if (!isExport) {
      const cachedResult = getEnquiryCache(cacheKey);
      if (cachedResult) {
        console.log(`[Page: fetchNewEnquiriesBigQueryBM] [Collection: ENQUIRIES] Total Memory Used: 0 MB [CACHE HIT]`);
        if (isExpress) {
          return res.status(200).json(cachedResult);
        }
        return cachedResult;
      }
    }

    const conditions = [];
    const queryParams = {
      limit: parsedLimit,
      offset: offset,
    };

    // 1. DATE RANGE (Partition Pruning + Millisecond Bounds)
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

        conditions.push(`enquiry_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                                      AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
        conditions.push(`(enquiry_date_millis >= @startTimestampMs AND enquiry_date_millis <= @endTimestampMs)`);
      }
    } else if (effectiveFromDate) {
      const startObj = new Date(effectiveFromDate);
      if (!isNaN(startObj.getTime())) {
        startObj.setHours(0, 0, 0, 0);
        const startMs = startObj.getTime();
        const startStr = `${startObj.getFullYear()}-${pad2(startObj.getMonth() + 1)}-${pad2(startObj.getDate())}`;
        queryParams.startDateStr = startStr;
        queryParams.startTimestampMs = startMs;

        conditions.push(`enquiry_date >= DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)`);
        conditions.push(`enquiry_date_millis >= @startTimestampMs`);
      }
    }

    // 2. REGION FILTER (Clustered)
    const effRegionName = (resolvedRegion || regionName || region || regionQuery || "").trim();
    const effRegionId = (regionId || "").trim();

    if (effRegionName && effRegionName !== "Region" && effRegionName !== "All" && effRegionName !== "All Regions") {
      if (effRegionId && effRegionId !== "All" && effRegionId !== "all") {
        conditions.push(`(LOWER(REGION) = LOWER(@regionQuery) OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionIdParam)`);
        queryParams.regionQuery = effRegionName;
        queryParams.regionIdParam = effRegionId;
      } else {
        conditions.push(`LOWER(REGION) = LOWER(@regionQuery)`);
        queryParams.regionQuery = effRegionName;
      }
    } else if (effRegionId && effRegionId !== "All" && effRegionId !== "all") {
      conditions.push(`JSON_VALUE(raw_data, '$.REGION_ID') = @regionIdParam`);
      queryParams.regionIdParam = effRegionId;
    }

    // 3. ROUTE FILTER (Clustered)
    if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All" && effectiveRoute !== "Select Route" && effectiveRoute !== "All Routes" && effectiveRoute.length > 0) {
      conditions.push(`(ROUTE_NUMBER = @routeQuery OR TRIM(ROUTE_NUMBER) = TRIM(@routeQuery) OR JSON_VALUE(raw_data, '$.ROUTE') = @routeQuery)`);
      queryParams.routeQuery = effectiveRoute;
    }

    // 4. CUSTOMER CATEGORY / TYPE (Clustered)
    if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All" && effectiveCustomerType.trim().length > 0) {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)`);
      queryParams.customerTypeQuery = effectiveCustomerType.trim();
    }

    // 5. STAFF TYPE / ADDED ADMIN TYPE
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

    // 6. STAFF NAME / EXECUTIVE
    if (effectiveStaffName && effectiveStaffName !== "Staff Name" && effectiveStaffName !== "All" && effectiveStaffName.trim().length > 0) {
      conditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@staffName)`);
      queryParams.staffName = effectiveStaffName.trim();
    }

    // 6.1 STAFF ID / EXECUTIVE ID
    if (effectiveStaffId && effectiveStaffId !== "All" && effectiveStaffId.trim().length > 0) {
      conditions.push(`(
        JSON_VALUE(raw_data, '$.ADDED_BY_ID') = @staffId OR
        EXISTS (
          SELECT 1 FROM UNNEST(JSON_QUERY_ARRAY(raw_data, '$.STAFF_DETAILS')) AS sd
          WHERE JSON_VALUE(sd, '$.STAFF_ID') = @staffId
        )
      )`);
      queryParams.staffId = effectiveStaffId.trim();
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
    if (effectiveStatus && effectiveStatus !== "All" && effectiveStatus !== "ALL" && effectiveStatus.trim().length > 0) {
      const normStatus = effectiveStatus.trim().toUpperCase();
      if (normStatus === "SALED" || normStatus === "SALE") {
        conditions.push(`(ENQUIRY_STATUS = 'SALE' OR ENQUIRY_STATUS = 'SALED')`);
      } else if (normStatus === "ENQ" || normStatus === "ENQUIRY") {
        conditions.push(`(ENQUIRY_STATUS IN ('SAVED', 'FOLLOW_UP') OR ENQUIRY_STATUS IS NULL OR ENQUIRY_STATUS = '')`);
      } else if (normStatus === "FOLLOWUP" || normStatus === "FOLLOW_UP") {
        conditions.push(`ENQUIRY_STATUS = 'FOLLOW_UP'`);
      } else if (normStatus === "SAVED") {
        conditions.push(`ENQUIRY_STATUS = 'SAVED'`);
      } else if (normStatus === "CANCELLED") {
        conditions.push(`ENQUIRY_STATUS = 'CANCELLED'`);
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

    // 17. SEARCH QUERY TEXT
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

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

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

    const [job] = await defaultBigQuery.createQueryJob({ query, params: queryParams });
    const [rows] = await job.getQueryResults();

    const [metadata] = await job.getMetadata();
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);

    console.log(`[Page: fetchNewEnquiriesBigQueryBM] [Collection: ENQUIRIES] Total Memory Used: ${totalBytesProcessed_MB} MB`);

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
        console.error("Error parsing BM enquiry row JSON: ", e);
      }
    }

    const totalPages = parsedLimit > 0 ? Math.ceil(totalCount / parsedLimit) : 1;

    const finalResponse = {
      success: true,
      data: resultList,
      totalCount: totalCount,
      totalPages: totalPages,
      currentPage: parsedPage,
      pageSize: parsedLimit,
    };

    if (!isExport) {
      setEnquiryCache(cacheKey, finalResponse);
    }

    if (isExpress) {
      return res.status(200).json(finalResponse);
    }

    return finalResponse;
  } catch (error) {
    console.error("❌ Error in fetchNewEnquiriesBigQueryBM:", error);
    if (isExpress && !res.headersSent) {
      return res.status(500).json({ success: false, message: error.message });
    }
    throw error;
  }
}

module.exports = fetchNewEnquiriesBigQueryBM;
module.exports.fetchNewEnquiriesBigQueryBM = fetchNewEnquiriesBigQueryBM;
module.exports.clearEnquiryCacheBM = clearEnquiryCacheBM;
