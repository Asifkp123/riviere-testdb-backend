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

function clearNewCustomersBigQueryBMCache() {
  searchCache.clear();
  console.log("🧹 [fetchNewCustomersBigQueryBM] searchCache invalidated.");
}

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegion(regionId, regionName) {
  let effId = (regionId || "").trim();
  let effName = (regionName || "").trim();

  if (effId && effId !== "all" && effId !== "All") {
    if (regionCache.has(effId)) {
      effName = regionCache.get(effId);
    } else {
      try {
        const snap = await db.collection("REGIONS").doc(effId).get();
        if (snap.exists) {
          const d = snap.data() || {};
          const nm = d.REGION_NAME || d.NAME || d.REGION || "";
          if (nm) {
            regionCache.set(effId, nm);
            effName = nm;
          }
        }
      } catch (_) {}
    }
  }

  return { regionId: effId, regionName: effName };
}

function resolveStaffTypeRoles(staffType) {
  if (!staffType || staffType === "All" || staffType === "Select Added Type") {
    return [];
  }
  const clean = String(staffType).trim().toLowerCase();
  if (clean === "salesman" || clean === "sales man") {
    return ["salesman", "sales man", "sales_man"];
  }
  if (clean === "sales executive" || clean === "salesexecutive") {
    return ["sales executive", "sales_executive", "salesexecutive"];
  }
  if (clean === "driver") {
    return ["driver"];
  }
  if (clean === "sales manager") {
    return ["sales manager", "salesmanager", "sales_manager"];
  }
  return [clean];
}

/**
 * Controller: Fetch New Customers for Branch Manager via BigQuery
 * Route: ALL /api/branch-manager/new-customers-bigquery
 */
async function fetchNewCustomersBigQueryBM(req, res) {
  const startTime = Date.now();
  const payload = { ...(req.query || {}), ...(req.body || {}) };

  // Fast In-Memory Cache Check for identical search/filter payloads
  const cacheKey = JSON.stringify(payload);
  const cachedResult = getSearchCache(cacheKey);
  if (cachedResult) {
    console.log(`[Page: fetchNewCustomersBigQueryBM] [Collection: CUSTOMERS] Total Memory Used: 0 MB [CACHE HIT]`);
    return res.status(200).json(cachedResult);
  }

  try {
    const {
      regionId,
      region,
      regionName,
      route,
      routeNumber,
      routeNo,
      staffType,
      addedAdminType,
      startDate,
      fromDate,
      endDate,
      toDate,
      page = 0,
      pageSize = 50,
      limit,
    } = payload;

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(limit || pageSize, 10) || 50);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {
      limit: limitInt,
      offset: offsetInt,
    };

    // 1. Region Filter
    const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(
      regionId,
      region || regionName
    );

    const effRegion = resolvedRegionName || region || regionName || "";
    if (effRegion && effRegion !== "all" && effRegion !== "All" && effRegion !== "Region" && effRegion !== "All Regions" && effRegion.trim() !== "") {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = effRegion.trim();
    }

    // 2. Route Filter
    const effRoute = (route || routeNumber || routeNo || "").trim();
    if (effRoute && effRoute !== "All" && effRoute !== "all" && effRoute !== "Route" && effRoute !== "Select Route" && effRoute !== "All Routes") {
      conditions.push(`ROUTE_NUMBER = @route`);
      params.route = effRoute;
    }

    // 3. Added Admin Type / Staff Type Filter
    const effStaffType = staffType || addedAdminType;
    const roles = resolveStaffTypeRoles(effStaffType);
    if (roles.length > 0) {
      conditions.push(`LOWER(COALESCE(ADDED_ADMIN_TYPE, '')) IN UNNEST(@roles)`);
      params.roles = roles;
    }

    // 4. Date Range Filter
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;
    let startMillis = null;
    let endMillis = null;
    if (rawStart) {
      const s = new Date(rawStart);
      if (!isNaN(s.getTime())) {
        startMillis = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 0, 0, 0, 0)).getTime();
      }
    }
    if (rawEnd) {
      const e = new Date(rawEnd);
      if (!isNaN(e.getTime())) {
        endMillis = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59, 999)).getTime();
      }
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

    // Week boundaries for weekly bottle consumption (Sunday - Saturday)
    const now = new Date();
    const dayOfWeek = now.getUTCDay(); // 0 is Sunday
    const thisWeekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek, 0, 0, 0, 0));
    const thisWeekEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek + 6, 23, 59, 59, 999));
    const lastWeekStart = new Date(thisWeekStart.getTime() - 7 * 86400000);
    const lastWeekEnd = new Date(thisWeekEnd.getTime() - 7 * 86400000);
    const secondLastWeekStart = new Date(lastWeekStart.getTime() - 7 * 86400000);
    const secondLastWeekEnd = new Date(lastWeekEnd.getTime() - 7 * 86400000);

    params.thisWeekStart = thisWeekStart.getTime();
    params.thisWeekEnd = thisWeekEnd.getTime();
    params.lastWeekStart = lastWeekStart.getTime();
    params.lastWeekEnd = lastWeekEnd.getTime();
    params.secondLastWeekStart = secondLastWeekStart.getTime();
    params.secondLastWeekEnd = secondLastWeekEnd.getTime();

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const query = `
      WITH filtered_customers AS (
        SELECT 
          CUSTOMER_ID,
          COALESCE(CUSTOMER_CODE, '') AS CUSTOMER_CODE,
          COALESCE(CUSTOMER_NAME, '-') AS CUSTOMER_NAME,
          COALESCE(REGION, '-') AS REGION,
          COALESCE(ROUTE_NUMBER, '-') AS ROUTE_NUMBER,
          COALESCE(CUSTOMER_CATEGORY, '-') AS CUSTOMER_CATEGORY,
          '-' AS CUSTOMER_TYPE,
          COALESCE(ADDED_ADMIN_TYPE, '-') AS ADDED_ADMIN_TYPE,
          COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '-') AS ADDED_BY_STAFF,
          COALESCE(
            NULLIF(CUSTOMER_JOINED_DATE, ''),
            NULLIF(ADDED_BY_DATE, ''),
            NULLIF(CAST(NULLIF(ADDED_BY_DATE_MILLIS, 0) AS STRING), ''),
            NULLIF(CAST(NULLIF(ADDED_DATE_MILLIS, 0) AS STRING), ''),
            '-'
          ) AS JOIN_DATE,
          COALESCE(REQUIRED_BOTTLES, 0) AS INITIAL_BOTTLES,
          COALESCE(DSR_BOTTLES, 0) AS DSR_BOTTLES,
          COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
        FROM ${VIEW_REF}
        ${whereClause}
        ORDER BY JOIN_DATE DESC
        LIMIT @limit OFFSET @offset
      )
      SELECT 
        c.*,
        COALESCE(b.THIS_WEEK, 0) AS THIS_WEEK,
        COALESCE(b.LAST_WEEK, 0) AS LAST_WEEK,
        COALESCE(b.SECOND_LAST_WEEK, 0) AS SECOND_LAST_WEEK
      FROM filtered_customers c
      LEFT JOIN (
        SELECT 
          CUSTOMER_ID,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @thisWeekStart AND ADDED_BY_DATE_MILLIS <= @thisWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS THIS_WEEK,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @lastWeekStart AND ADDED_BY_DATE_MILLIS <= @lastWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS LAST_WEEK,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @secondLastWeekStart AND ADDED_BY_DATE_MILLIS <= @secondLastWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS SECOND_LAST_WEEK
        FROM ${bqTable("BILLS", "bills_search_live")}
        WHERE ADDED_BY_DATE_MILLIS >= @secondLastWeekStart
          AND ADDED_BY_DATE_MILLIS <= @thisWeekEnd
        GROUP BY CUSTOMER_ID
      ) b ON c.CUSTOMER_ID = b.CUSTOMER_ID
      ORDER BY c.JOIN_DATE DESC
    `;

    // Run unified query (Count + Data in 1 single scan)
    const [dataJob] = await bigquery.createQueryJob({ query, params });
    const [rows] = await dataJob.getQueryResults();

    // Fetch fresh completed job metadata to get actual scanned bytes
    const [metadata] = await dataJob.getMetadata();
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);

    console.log(`[Page: fetchNewCustomersBigQueryBM] [Collection: CUSTOMERS] Total Memory Used: ${totalBytesProcessed_MB} MB`);

    const totalCount = rows.length > 0 ? parseInt(rows[0]?.TOTAL_RECORDS_COUNT || 0, 10) : 0;
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    const data = rows.map((r, index) => {
      let formattedJoinDate = r.JOIN_DATE || "-";
      if (formattedJoinDate !== "-") {
        const cleanStr = String(formattedJoinDate).trim();
        const parts = cleanStr.split(" ")[0].split("T")[0].split(/[/-]/);
        if (parts.length === 3) {
          if (parts[0].length === 4) {
            formattedJoinDate = `${parts[2].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[0]}`;
          } else {
            formattedJoinDate = `${parts[0].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[2]}`;
          }
        }
      }

      return {
        slNo: offsetInt + index + 1,
        customerID: r.CUSTOMER_ID || "",
        customerCode: r.CUSTOMER_CODE || "",
        name: r.CUSTOMER_NAME ? String(r.CUSTOMER_NAME).trim() : "-",
        route: r.ROUTE_NUMBER || "-",
        region: r.REGION || "-",
        joinDate: r.JOIN_DATE || "",
        formattedJoinDate: formattedJoinDate,
        customerCategory: r.CUSTOMER_CATEGORY || "-",
        customerType: r.CUSTOMER_TYPE || "-",
        addedByType: r.ADDED_ADMIN_TYPE || "-",
        addedByStaff: r.ADDED_BY_STAFF || "-",
        initialBottles: Number(r.INITIAL_BOTTLES || 0),
        dsrBottles: Number(r.DSR_BOTTLES || 0),
        thisWeek: String(r.THIS_WEEK ?? 0),
        lastWeek: String(r.LAST_WEEK ?? 0),
        secondLastWeek: String(r.SECOND_LAST_WEEK ?? 0),
      };
    });

    const responsePayload = {
      success: true,
      totalCount,
      total: totalCount,
      totalPages,
      currentPage: pageInt,
      page: pageInt,
      pageSize: limitInt,
      data,
      customers: data,
      durationMs: duration,
    };

    setSearchCache(cacheKey, responsePayload);

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error("❌ [fetchNewCustomersBigQueryBM] BigQuery Customer Search Error:", error);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch new customers from BigQuery",
        error: error.message,
      });
    }
  }
}

module.exports = {
  fetchNewCustomersBigQueryBM,
  clearNewCustomersBigQueryBMCache,
};
module.exports.fetchNewCustomersBigQueryBM = fetchNewCustomersBigQueryBM;
module.exports.default = fetchNewCustomersBigQueryBM;

