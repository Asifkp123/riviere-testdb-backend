const { bigquery } = require("../bigquery");
const { db } = require("../firebase");

// In-memory cache for fast repeat requests (TTL: 60s)
const cache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key, data) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, { data, timestamp: Date.now() });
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

  const cacheKey = JSON.stringify(payload);
  const cached = getCached(cacheKey);
  if (cached) {
    return res.status(200).json(cached);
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

    const conditions = ["JSON_VALUE(data, '$.RECENTLY_ADDED') = 'YES'"];
    const params = {
      limit: limitInt,
      offset: offsetInt,
    };

    // 1. Region Filter
    const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(
      regionId,
      region || regionName
    );

    if (resolvedRegionId && resolvedRegionId !== "all" && resolvedRegionId !== "All" && resolvedRegionName && resolvedRegionName !== "all" && resolvedRegionName !== "All" && resolvedRegionName !== "Region" && resolvedRegionName !== "All Regions") {
      conditions.push("(JSON_VALUE(data, '$.REGION_ID') = @regionId OR UPPER(JSON_VALUE(data, '$.REGION')) = UPPER(@region))");
      params.regionId = resolvedRegionId;
      params.region = resolvedRegionName;
    } else if (resolvedRegionId && resolvedRegionId !== "all" && resolvedRegionId !== "All") {
      conditions.push("JSON_VALUE(data, '$.REGION_ID') = @regionId");
      params.regionId = resolvedRegionId;
    } else if (resolvedRegionName && resolvedRegionName !== "all" && resolvedRegionName !== "All" && resolvedRegionName !== "Region" && resolvedRegionName !== "All Regions") {
      conditions.push("(UPPER(JSON_VALUE(data, '$.REGION')) = UPPER(@region) OR UPPER(JSON_VALUE(data, '$.REGION_NAME')) = UPPER(@region))");
      params.region = resolvedRegionName;
    }

    // 2. Route Filter
    const effRoute = (route || routeNumber || routeNo || "").trim();
    if (effRoute && effRoute !== "All" && effRoute !== "all" && effRoute !== "Route" && effRoute !== "Select Route" && effRoute !== "All Routes") {
      conditions.push("JSON_VALUE(data, '$.ROUTE_NUMBER') = @route");
      params.route = effRoute;
    }

    // 3. Added Admin Type / Staff Type Filter
    const effStaffType = staffType || addedAdminType;
    const roles = resolveStaffTypeRoles(effStaffType);
    if (roles.length > 0) {
      conditions.push("LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '')) IN UNNEST(@roles)");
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

    const dateFieldExpr = `
      COALESCE(
        IF(JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL,
           SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) * 1000, NULL),
        IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL,
           SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) * 1000, NULL),
        SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64),
        IF(JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL,
           SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000, NULL),
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
        UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 19))),
        UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 19))),
        UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 19))),
        UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 19))),
        0
      )
    `;

    if (startMillis && endMillis) {
      conditions.push(`(${dateFieldExpr} >= @startMillis AND ${dateFieldExpr} <= @endMillis)`);
      params.startMillis = startMillis;
      params.endMillis = endMillis;
    } else if (startMillis) {
      conditions.push(`(${dateFieldExpr} >= @startMillis)`);
      params.startMillis = startMillis;
    } else if (endMillis) {
      conditions.push(`(${dateFieldExpr} <= @endMillis)`);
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

    const whereClause = conditions.join(" AND ");

    const query = `
      WITH filtered_customers AS (
        SELECT 
          document_id AS CUSTOMER_ID,
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '-') AS CUSTOMER_NAME,
          COALESCE(JSON_VALUE(data, '$.REGION'), '-') AS REGION,
          COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '-') AS ROUTE_NUMBER,
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '-') AS CUSTOMER_CATEGORY,
          '-' AS CUSTOMER_TYPE,
          COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '-') AS ADDED_ADMIN_TYPE,
          COALESCE(NULLIF(JSON_VALUE(data, '$.ADDED_BY_NAME'), ''), '-') AS ADDED_BY_STAFF,
          COALESCE(
            IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL,
               CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64)) AS STRING),
               NULL),
            NULLIF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), ''),
            IF(JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL,
               CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64)) AS STRING),
               NULL),
            NULLIF(JSON_VALUE(data, '$.JOINED_DATE'), ''),
            '-'
          ) AS JOIN_DATE,
          COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.TOTAL_COUNT') AS INT64), 0) AS INITIAL_BOTTLES,
          COALESCE(SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
          COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
        FROM \`riviere-a1ff4.CUSTOMERS.CUSTOMERS_raw_latest\`
        WHERE ${whereClause}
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
        FROM \`riviere-a1ff4.BILLS.bills_search_live\`
        WHERE ADDED_BY_DATE_MILLIS >= @secondLastWeekStart
          AND ADDED_BY_DATE_MILLIS <= @thisWeekEnd
        GROUP BY CUSTOMER_ID
      ) b ON c.CUSTOMER_ID = b.CUSTOMER_ID
      ORDER BY c.JOIN_DATE DESC
    `;

    const [rows] = await bigquery.query({ query, params });
    const totalCount = rows.length > 0 ? Number(rows[0].TOTAL_RECORDS_COUNT || 0) : 0;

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

    const result = {
      success: true,
      data,
      customers: data,
      total: totalCount,
      totalCount,
      page: pageInt,
      pageSize: limitInt,
      durationMs: Date.now() - startTime,
    };

    setCached(cacheKey, result);
    return res.status(200).json(result);
  } catch (err) {
    console.error("❌ [fetchNewCustomersBigQueryBM] Error:", err);
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to fetch new customers from BigQuery",
    });
  }
}

module.exports = { fetchNewCustomersBigQueryBM };
module.exports.fetchNewCustomersBigQueryBM = fetchNewCustomersBigQueryBM;
module.exports.default = fetchNewCustomersBigQueryBM;
