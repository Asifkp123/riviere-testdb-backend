const { bigquery, bqTable } = require("../bigquery");
const { db } = require("../firebase");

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

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegionName(regionId, fallbackRegionName) {
  if (fallbackRegionName && fallbackRegionName !== "All" && fallbackRegionName !== "all" && fallbackRegionName.trim().length > 0) {
    return fallbackRegionName.trim();
  }
  if (!regionId || regionId === "All" || regionId === "all") {
    return "";
  }
  if (regionCache.has(regionId)) {
    return regionCache.get(regionId);
  }

  try {
    const doc = await db.collection("REGIONS").doc(regionId).get();
    if (doc.exists) {
      const data = doc.data() || {};
      const name = data.REGION_NAME || data.NAME || data.REGION || "";
      if (name) {
        regionCache.set(regionId, name);
        return name;
      }
    }
  } catch (err) {
    console.warn("⚠️ [fetchCustomersBigQueryBM] Region lookup failed for ID:", regionId, err.message);
  }

  return "";
}

/**
 * Controller: Fetch Customers for Branch Manager via BigQuery
 * Route: POST /api/branch-manager/customers-bigquery
 */
async function fetchCustomersBigQueryBM(req, res) {
  const startTime = Date.now();
  const payload = req.body || {};

  const cacheKey = JSON.stringify(payload);
  const cachedResult = getSearchCache(cacheKey);
  if (cachedResult) {
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      queryText = "",
      searchTerm,
      query,
      region,
      regionQuery,
      regionName,
      regionId,
      routeNumber,
      route,
      routeQuery,
      customerCategory,
      customerCategoryQuery,
      customerStatus,
      status,
      statusQuery,
      startDate,
      fromDate,
      endDate,
      toDate,
      page = 0,
      pageSize = 50,
      limit,
    } = payload;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawRoute = routeNumber || route || routeQuery || "";
    const rawCategory = customerCategory || customerCategoryQuery || "";
    const rawStatus = customerStatus || status || statusQuery || "";
    const rawRegionName = region || regionName || regionQuery || "";
    const rawStart = startDate || fromDate || null;
    const rawEnd = endDate || toDate || null;

    const resolvedRegion = await resolveRegionName(regionId, rawRegionName);

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(limit || pageSize, 10) || 50);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // 1. Text Search across key customer identifier fields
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
        `LOWER(EMAIL_ID) LIKE @searchPattern`,
        `BUILDING_NAME_LOWERCASE LIKE @searchPattern`,
        `LOCATION_LOWERCASE LIKE @searchPattern`
      ];

      conditions.push(`(${searchClauses.join(" OR ")})`);
    }

    // 2. Region Filter (Dynamic Partition Bucket)
    if (resolvedRegion && resolvedRegion !== "All" && resolvedRegion !== "all" && resolvedRegion.trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = resolvedRegion.trim();
    }

    // 3. Route Filter
    if (rawRoute && rawRoute !== "All" && rawRoute !== "all" && rawRoute !== "Route" && rawRoute !== "Select Route" && rawRoute !== "All Routes" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    // 4. Customer Category Filter
    if (rawCategory && rawCategory !== "All" && rawCategory !== "all" && rawCategory !== "Customer Category" && rawCategory !== "Category" && rawCategory !== "All Categories" && String(rawCategory).trim() !== "") {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerCategory), '%')
      )`);
      params.customerCategory = String(rawCategory).trim();
    }

    // 5. Date Range Filter
    if (rawStart || rawEnd) {
      let startMillis = 0;
      let endMillis = 0;
      try {
        if (rawStart) {
          const s = new Date(rawStart);
          startMillis = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 0, 0, 0, 0)).getTime();
        }
        if (rawEnd) {
          const e = new Date(rawEnd);
          endMillis = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59, 999)).getTime();
        }
      } catch (err) {
        if (!isNaN(Number(rawStart))) startMillis = Number(rawStart);
        if (!isNaN(Number(rawEnd))) endMillis = Number(rawEnd);
      }
      if (startMillis && endMillis) {
        conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @startMillis AND COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @endMillis`);
        params.startMillis = startMillis;
        params.endMillis = endMillis;
      } else if (startMillis) {
        conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @startMillis`);
        params.startMillis = startMillis;
      } else if (endMillis) {
        conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @endMillis`);
        params.endMillis = endMillis;
      }
    }

    // 6. Customer Status Filter
    let normalizedStatus = "";
    if (rawStatus && rawStatus !== "All" && rawStatus !== "all" && rawStatus !== "Status" && rawStatus !== "Selected Status" && rawStatus !== "Select Status") {
      const upper = String(rawStatus).toUpperCase().trim();
      if (upper === "ACTIVE CUSTOMERS" || upper === "ACTIVE") {
        normalizedStatus = "ACTIVE";
      } else if (upper === "INACTIVE CUSTOMERS" || upper === "INACTIVE") {
        normalizedStatus = "INACTIVE";
      } else if (upper === "ON VACATION" || upper === "VACATION") {
        normalizedStatus = "VACATION";
      } else {
        normalizedStatus = upper;
      }
    }

    if (normalizedStatus) {
      conditions.push(`UPPER(CUSTOMER_STATUS) = @customerStatus`);
      params.customerStatus = normalizedStatus;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // 6. Primary Customer Query with exactly requested fields
    const dataSql = `
      SELECT 
        CUSTOMER_ID,
        CUSTOMER_CODE,
        COALESCE(NULLIF(CUSTOMER_CODE, ''), CUSTOMER_ID) AS CUSTOMER_DISPLAY_CODE,
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        EMAIL_ID,
        LOCATION,
        BUILDING_NAME,
        BUILDING_NUMBER,
        FLOOR,
        ROOM_NUMBER,
        DELIVERY_DAY,
        COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '') AS ADDED_BY_NAME,
        CUSTOMER_JOINED_DATE,
        '' AS INACTIVE_DATE,
        CUSTOMER_STATUS,
        REGION,
        ROUTE_NUMBER,
        CUSTOMER_CATEGORY,
        WHATSAPP_NUMBER,
        BUILDING_ID,
        BUILDING_LOCATION,
        DSR_BOTTLES,
        CUSTOMER_PRICE,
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

    // 7. Status Counts Query (for ACTIVE, INACTIVE, VACATION badges)
    const countConditions = [];
    const countParams = {};
    if (resolvedRegion && resolvedRegion !== "All" && resolvedRegion !== "all" && resolvedRegion.trim() !== "") {
      countConditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@countRegion)))), 100)`);
      countConditions.push(`(REGION = @countRegion OR REGION_LOWERCASE = LOWER(@countRegion))`);
      countParams.countRegion = resolvedRegion.trim();
    }
    if (rawRoute && rawRoute !== "All" && rawRoute !== "all" && rawRoute !== "Route" && rawRoute !== "Select Route" && rawRoute !== "All Routes" && String(rawRoute).trim() !== "") {
      countConditions.push(`ROUTE_NUMBER = @countRouteNumber`);
      countParams.countRouteNumber = String(rawRoute).trim();
    }
    if (rawCategory && rawCategory !== "All" && rawCategory !== "all" && rawCategory !== "Customer Category" && rawCategory !== "Category" && rawCategory !== "All Categories" && String(rawCategory).trim() !== "") {
      countConditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@countCategory)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@countCategory), '%')
      )`);
      countParams.countCategory = String(rawCategory).trim();
    }
    if (params.startMillis && params.endMillis) {
      countConditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @countStartMillis AND COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @countEndMillis`);
      countParams.countStartMillis = params.startMillis;
      countParams.countEndMillis = params.endMillis;
    } else if (params.startMillis) {
      countConditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @countStartMillis`);
      countParams.countStartMillis = params.startMillis;
    } else if (params.endMillis) {
      countConditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @countEndMillis`);
      countParams.countEndMillis = params.endMillis;
    }
    const countWhereClause = countConditions.length > 0 ? `WHERE ${countConditions.join(" AND ")}` : "";

    const countSql = `
      SELECT 
        UPPER(CUSTOMER_STATUS) AS status,
        COUNT(1) AS count
      FROM ${VIEW_REF}
      ${countWhereClause}
      GROUP BY status
    `;

    const [[rows], [countRows]] = await Promise.all([
      bigquery.query({ query: dataSql, params }),
      bigquery.query({ query: countSql, params: countParams }),
    ]);

    const totalCount = rows.length > 0 ? Number(rows[0].TOTAL_RECORDS_COUNT || 0) : 0;

    for (const r of rows) {
      if (r.CUSTOMER_JOINED_DATE) {
        if (typeof r.CUSTOMER_JOINED_DATE === "object" && r.CUSTOMER_JOINED_DATE.value) {
          r.CUSTOMER_JOINED_DATE = r.CUSTOMER_JOINED_DATE.value;
        }
        const str = String(r.CUSTOMER_JOINED_DATE).trim();
        const num = Number(str);
        if (!isNaN(num) && num > 1000000000) {
          const millis = num < 10000000000 ? num * 1000 : num;
          try {
            r.CUSTOMER_JOINED_DATE = new Date(millis).toISOString().split("T")[0];
          } catch (e) {
            r.CUSTOMER_JOINED_DATE = str.split(" ")[0].split("T")[0];
          }
        } else {
          r.CUSTOMER_JOINED_DATE = str.split(" ")[0].split("T")[0];
        }
      }
    }

    const counts = {
      ACTIVE: 0,
      INACTIVE: 0,
      VACATION: 0,
    };
    for (const r of countRows) {
      const st = String(r.status || "").toUpperCase();
      if (counts.hasOwnProperty(st)) {
        counts[st] = Number(r.count || 0);
      }
    }

    const duration = Date.now() - startTime;

    const result = {
      success: true,
      data: rows,
      customers: rows,
      totalCount,
      counts,
      page: pageInt,
      pageSize: limitInt,
      durationMs: duration,
    };

    setSearchCache(cacheKey, result);
    return res.status(200).json(result);
  } catch (error) {
    console.error("❌ [fetchCustomersBigQueryBM] Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch customers from BigQuery",
    });
  }
}

module.exports = { fetchCustomersBigQueryBM };
module.exports.fetchCustomersBigQueryBM = fetchCustomersBigQueryBM;
module.exports.default = fetchCustomersBigQueryBM;
