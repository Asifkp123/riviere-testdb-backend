const { bigquery } = require("../bigquery");

const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customers_search_live`";

// In-memory cache for identical search payloads (TTL: 60 seconds)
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
 * Controller: Customers Advanced Search via BigQuery
 * Route: POST /api/customers-advanced-search
 * Route: POST /api/salesman/customers-advanced-search
 */
async function customersAdvancedSearch(req, res) {
  const startTime = Date.now();
  
  console.log(" 🔍 [customersAdvancedSearch] INCOMING REQUESTPayload (req.body):", JSON.stringify(req.body, null, 2));
  

  const cacheKey = JSON.stringify(req.body || {});
  const cachedResult = getSearchCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [customersAdvancedSearch] Served from In-Memory Cache [CACHE HIT]");
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      region,
      regionQuery,
      routeNumber,
      route,
      routeQuery,
      routes,
      routeList,
      buildingName,
      building,
      buildingNumber,
      customerLocation,
      location,
      floor,
      floorNumber,
      room,
      roomNumber,
      serviceDay,
      serviceDayQuery,
      fromWhere,
      page = 0,
      pageSize = 50,
    } = req.body || {};

    const rawRegion = region || regionQuery || "";
    const rawRoute = routeNumber || route || routeQuery || "";
    const rawBuilding = buildingName || building || "";
    const rawBuildingNumber = buildingNumber || "";
    const rawLocation = customerLocation || location || "";
    const rawFloor = floor || floorNumber || "";
    const rawRoom = room || roomNumber || "";
    const rawServiceDay = serviceDay || serviceDayQuery || "";

    const rawRoutes = Array.isArray(routes) && routes.length > 0
      ? routes.filter(r => r && String(r).trim() !== "" && String(r).trim() !== "All" && String(r).trim() !== "Route")
      : (Array.isArray(routeList) && routeList.length > 0
        ? routeList.filter(r => r && String(r).trim() !== "" && String(r).trim() !== "All" && String(r).trim() !== "Route")
        : null);

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 50);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // 1. Region (Range Bucket Partitioning optimization)
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    // 2. Route filter (single route or array of routes for Sales Executive)
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    } else if (rawRoutes && rawRoutes.length > 0) {
      conditions.push(`ROUTE_NUMBER IN UNNEST(@routeList)`);
      params.routeList = rawRoutes.map(r => String(r).trim());
    }

    // 3. Location filter (exact match or substring match)
    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
      conditions.push(`(LOCATION_LOWERCASE = LOWER(@customerLocation) OR LOCATION_LOWERCASE LIKE CONCAT('%', LOWER(@customerLocation), '%'))`);
      params.customerLocation = String(rawLocation).trim();
    }

    // 4. Building Name filter
    if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
      conditions.push(`(BUILDING_NAME_LOWERCASE = LOWER(@buildingName) OR BUILDING_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@buildingName), '%'))`);
      params.buildingName = String(rawBuilding).trim();
    }

    // 5. Building Number filter
    if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(rawBuildingNumber).trim();
    }

    // 6. Floor filter
    if (rawFloor && String(rawFloor).trim() !== "") {
      conditions.push(`LOWER(FLOOR) = LOWER(@floor)`);
      params.floor = String(rawFloor).trim();
    }

    // 7. Room Number filter
    if (rawRoom && String(rawRoom).trim() !== "") {
      conditions.push(`LOWER(ROOM_NUMBER) = LOWER(@room)`);
      params.room = String(rawRoom).trim();
    }

    // 8. Service Day (Delivery Day array contains)
    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const dataSql = `
      SELECT 
        CUSTOMER_ID,
        CUSTOMER_CODE,
        CUSTOMER_NAME,
        CUSTOMER_NAME_LOWERCASE,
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
        ROUTE_NUMBER AS ROUTE,
        CUSTOMER_CATEGORY,
        CUSTOMER_STATUS,
        VACATION_STATUS,
        DND_STATUS,
        ENQUIRY_STATUS,
        FOLLOWUP_STATUS,
        DELIVERY_DAY,
        DELIVERY_DAY AS SERVICE_DAY,
        CUSTOMER_PRICE,
        CUSTOMER_TAX_CATEGORY,
        VAT_AMOUNT,
        REQUIRED_BOTTLES,
        DSR_BOTTLES,
        EMAIL_ID,
        EMAIL_ID AS EMAIL,
        STREET_NAME,
        STREET_NAME AS STREET,
        MAIN_ROAD,
        MAIN_ROAD AS ROAD,
        LAND_MARK,
        LAND_MARK AS LANDMARK,
        REMARKS,
        REMARKS AS REMARK,
        SECTION,
        PET_BOTTLE_CUSTOMER,
        ONE_TIME_CUSTOMER,
        CREDIT_CUSTOMER,
        APPROVED_FOC_BOTTLES,
        APPROVED_MARKETING_FOC_BOTTLES,
        CUSTOMER_JOINED_DATE,
        CURRENT_WEEKLY_CONSUMPTION,
        ADDED_BY_DATE,
        ADDED_BY_DATE_MILLIS,
        CUSTOMER_PHONE_NUMBERS,
        LATITUDE,
        LONGITUDE,
        ADDED_ADMIN_TYPE,
        ADDED_BY_NAME,
        ADDED_BY,
        SALES_MAN,
        SALES_EXECUTIVE,
        ADDED_DATE_MILLIS,
        ADDED_DATE_MILLIS AS ENQUIRY_DATE,
        COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
      FROM ${VIEW_REF}
      ${whereClause}
      ORDER BY COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) DESC
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

    const queryOptions = {
      query: dataSql,
      params,
      useQueryCache: true,
    };

    const [job] = await bigquery.createQueryJob(queryOptions);
    const [rows] = await job.getQueryResults();

    let totalCount = 0;
    if (rows.length > 0 && rows[0].TOTAL_RECORDS_COUNT !== undefined) {
      totalCount = parseInt(rows[0].TOTAL_RECORDS_COUNT, 10) || 0;
    }

    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [customersAdvancedSearch] ${duration}ms | Total: ${totalCount} | Rows: ${rows.length} | Pages: ${totalPages}`);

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
    console.error("❌ [customersAdvancedSearch] BigQuery Error:", error);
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
  customersAdvancedSearch,
};
