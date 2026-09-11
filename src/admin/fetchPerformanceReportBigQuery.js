const { bigquery: defaultBigQuery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.SERVICE_AGREEMENTS_raw_changelog\``;

function pad2(n) {
  return n.toString().padStart(2, "0");
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Extracts YYYY-MM-DD from string or Date in Asia/Dubai time
 */
function parseDateStringToYMD(input) {
  if (!input) return null;
  if (typeof input === "string") {
    const trimmed = input.trim();
    const m = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (m) {
      return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
    }
  }
  const d = new Date(input);
  if (!isNaN(d.getTime())) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Dubai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  }
  return null;
}

/**
 * 00:00:00 in UAE (UTC+4) expressed in UTC millis
 */
function getUaeMidnightMillis(ymd) {
  if (!ymd) return null;
  const parts = ymd.split("-");
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  return Date.UTC(y, m, d, 0, 0, 0, 0) - 4 * 60 * 60 * 1000;
}

/**
 * 23:59:59.999 in UAE (UTC+4) expressed in UTC millis
 */
function getUaeEndOfDayMillis(ymd) {
  if (!ymd) return null;
  const parts = ymd.split("-");
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  return Date.UTC(y, m, d, 23, 59, 59, 999) - 4 * 60 * 60 * 1000;
}

/**
 * Fetch and aggregate Performance Report from BigQuery
 */
async function fetchPerformanceReportBigQuery(arg1, arg2) {
  let bigquery = defaultBigQuery;
  let filters = {};

  if (arg1 && typeof arg1.query === "function") {
    bigquery = arg1;
    filters = arg2 || {};
  } else if (arg1 && typeof arg1 === "object") {
    filters = arg1;
    if (arg2 && typeof arg2.query === "function") {
      bigquery = arg2;
    }
  }

  const {
    limit = 50,
    pageSize,
    page = 0,
    currentPage,
    fromDate,
    toDate,
    startDate,
    endDate,
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    route,
    staffType,
    staffTypeQuery,
    staff,
    staffName,
    staffId,
    staffNumber,
    queryText,
    isExport = false,
  } = filters;

  const effectivePageSize = isExport ? 1000000 : Math.max(1, toInt(pageSize || limit, 50));
  const effectivePage = Math.max(0, toInt(page !== undefined ? page : (currentPage ? currentPage - 1 : 0), 0));
  const offset = isExport ? 0 : effectivePage * effectivePageSize;

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = routeNumber || routeQuery || route;
  const effectiveStaffType = staffType || staffTypeQuery;
  const effectiveStaff = staff || staffName;
  const effectiveSearch = (queryText || "").trim();

  console.log("========== fetchPerformanceReportBigQuery (Optimized) ==========");
  console.log("Filters received:", JSON.stringify(filters));

  let dynamicFilters = "";
  const queryParams = {};

  // 1. DATE RANGE (UAE Asia/Dubai Timezone)
  const todayUaeStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const startDateStr = parseDateStringToYMD(effectiveFromDate) || todayUaeStr;
  const endDateStr = parseDateStringToYMD(effectiveToDate) || todayUaeStr;

  const startMillis = getUaeMidnightMillis(startDateStr);
  const endMillis = getUaeEndOfDayMillis(endDateStr);
  const startTimestampSeconds = Math.floor(startMillis / 1000);
  const endTimestampSeconds = Math.floor(endMillis / 1000);

  // Partition timestamp pruning with 6 hours buffer
  const lowerBoundDate = new Date(startMillis - 6 * 60 * 60 * 1000);
  const upperBoundDate = new Date(endMillis + 6 * 60 * 60 * 1000);

  const timestampLowerBound = `${lowerBoundDate.getUTCFullYear()}-${pad2(lowerBoundDate.getUTCMonth() + 1)}-${pad2(lowerBoundDate.getUTCDate())} ${pad2(lowerBoundDate.getUTCHours())}:${pad2(lowerBoundDate.getUTCMinutes())}:00 UTC`;
  const timestampUpperBound = `${upperBoundDate.getUTCFullYear()}-${pad2(upperBoundDate.getUTCMonth() + 1)}-${pad2(upperBoundDate.getUTCDate())} ${pad2(upperBoundDate.getUTCHours())}:${pad2(upperBoundDate.getUTCMinutes())}:59 UTC`;

  queryParams.startDateStr = startDateStr;
  queryParams.endDateStr = endDateStr;
  queryParams.startMillis = startMillis;
  queryParams.endMillis = endMillis;
  queryParams.startTimestampSeconds = startTimestampSeconds;
  queryParams.endTimestampSeconds = endTimestampSeconds;
  queryParams.timestampLowerBound = timestampLowerBound;
  queryParams.timestampUpperBound = timestampUpperBound;

  dynamicFilters += ` AND (
    (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
     SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10) >= @startDateStr AND 
     SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10) <= @endDateStr)
    OR
    (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
     SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
     SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
    OR 
    (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
     SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
     SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
  )`;

  // 2. REGION
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '')) = LOWER(@region)
    )`;
    queryParams.region = effectiveRegion.trim();
  }

  // 3. ROUTE
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All" && effectiveRoute.trim().length > 0) {
    const cleanRoute = effectiveRoute.trim().replace(/^Route\s*/i, "");
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE'), '')) = LOWER(@route) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) = LOWER(@route) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE'), '')) = LOWER(@cleanRoute) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) = LOWER(@cleanRoute)
    )`;
    queryParams.route = effectiveRoute.trim();
    queryParams.cleanRoute = cleanRoute;
  }

  // 4. STAFF TYPE
  if (effectiveStaffType && effectiveStaffType !== "Staff Type" && effectiveStaffType !== "All" && effectiveStaffType !== "All Staff Types" && effectiveStaffType.trim().length > 0) {
    const cleanStaffType = effectiveStaffType.trim().toLowerCase().replace(/[\s_-]+/g, "");
    dynamicFilters += ` AND (
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_DESIGNATION'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.DESIGNATION'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.USER_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType
    )`;
    queryParams.cleanStaffType = cleanStaffType;
  }

  // 5. STAFF NAME / ID FILTER (Dropdown selection)
  if (effectiveStaff && effectiveStaff !== "Select Staff" && effectiveStaff !== "All Staff" && effectiveStaff !== "All" && effectiveStaff.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SALESMAN_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SALES_EXECUTIVE_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CREATED_BY_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.USER_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_ID'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.USER_ID'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CREATED_BY_ID'), '')) = LOWER(@staff)
    )`;
    queryParams.staff = effectiveStaff.trim();
  }

  // 6. SEARCH QUERY (Staff Name and Staff Number / ID)
  if (effectiveSearch.length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SALESMAN_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SALES_EXECUTIVE_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CREATED_BY_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.USER_NAME'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_ID'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.USER_ID'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CREATED_BY_ID'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NUMBER'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_PHONE'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_PHONE'), '')) LIKE @searchPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '')) LIKE @searchPattern
    )`;
    queryParams.searchPattern = `%${effectiveSearch.toLowerCase()}%`;
  }

  // Optimized query extracting ONLY the necessary scalar fields and compact JSON fields:
  const query = `
    WITH LatestAgreements AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        COALESCE(
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_NAME')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_NAME')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.SALESMAN_NAME')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.SALES_EXECUTIVE_NAME')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.CREATED_BY_NAME')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.USER_NAME')), '')
        ) AS staff_name,
        COALESCE(
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_DESIGNATION')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_TYPE')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_TYPE')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.DESIGNATION')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.USER_TYPE')), '')
        ) AS staff_type,
        COALESCE(
          NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_ID')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_ID')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.USER_ID')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.CREATED_BY_ID')), ''),
          NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_NUMBER')), '')
        ) AS staff_id,
        COALESCE(NULLIF(TRIM(JSON_VALUE(data, '$.REGION')), ''), NULLIF(TRIM(JSON_VALUE(data, '$.REGION_NAME')), '')) AS region,
        COALESCE(NULLIF(TRIM(JSON_VALUE(data, '$.ROUTE_NUMBER')), ''), NULLIF(TRIM(JSON_VALUE(data, '$.ROUTE')), '')) AS route,
        COALESCE(
          SUBSTR(NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_DATE')), ''), 1, 10),
          CAST(DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64)), 'Asia/Dubai') AS STRING)
        ) AS date_str,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          0
        ) AS added_millis,
        CASE 
          WHEN UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.COUPON_BOOK'), ''))) = 'YES' THEN 1
          WHEN SAFE_CAST(JSON_VALUE(data, '$.COUPON_COUNT') AS INT64) > 0 THEN 1
          WHEN SAFE_CAST(JSON_VALUE(data, '$.NUMBER_OF_COUPONS') AS INT64) > 0 THEN 1
          WHEN SAFE_CAST(JSON_VALUE(data, '$.COUPON') AS INT64) > 0 THEN 1
          ELSE 0
        END AS is_coupon,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.FACILITY') AS INT64), SAFE_CAST(JSON_VALUE(data, '$.FACILITY_QUANTITY') AS INT64), 0) AS facility_count,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.DEPOSIT') AS INT64), SAFE_CAST(JSON_VALUE(data, '$.BOTTLE_DEPOSIT_QUANTITY') AS INT64), SAFE_CAST(JSON_VALUE(data, '$.DEPOSIT_QUANTITY') AS INT64), SAFE_CAST(JSON_VALUE(data, '$.DEPOSIT') AS INT64), 0) AS deposit_count,
        JSON_EXTRACT(data, '$.PRODUCTS') AS products_json,
        JSON_EXTRACT(data, '$.PET_BOTTLE_PRODUCTS') AS pet_json,
        JSON_EXTRACT(data, '$.ONE_TIME_SALE') AS one_time_json,
        JSON_EXTRACT(data, '$.COUPON_DATA') AS coupon_json
      FROM ${T_SERVICE}
      WHERE timestamp >= TIMESTAMP(@timestampLowerBound)
        AND timestamp <= TIMESTAMP(@timestampUpperBound)
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), ''))) = 'NEW'
        ${dynamicFilters}
      QUALIFY ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) = 1
        AND operation != 'DELETE'
    )
    SELECT * FROM LatestAgreements
  `;

  console.log("Executing BigQuery query for Performance Report...");
  const [rows] = await bigquery.query({
    query,
    params: queryParams,
  });

  console.log(`Fetched ${rows.length} matching agreement documents from BigQuery. Aggregating...`);

  // ================= AGGREGATION & GROUPING LOGIC =================
  const groups = {};

  for (const row of rows) {
    const rowDateStr = (row.date_str || "").trim();

    // Strict date range boundary guard in UAE time
    if (startDateStr && rowDateStr < startDateStr) continue;
    if (endDateStr && rowDateStr > endDateStr) continue;

    const staffName = (row.staff_name || "").trim();
    const staffId = (row.staff_id || "").trim();

    // Skip records without valid staff attached
    const hasName = staffName.length > 0 && staffName !== "-" && staffName !== "null";
    const hasId = staffId.length > 0 && staffId !== "-" && staffId !== "null";
    if (!hasName && !hasId) continue;

    // Search query filter guard
    if (effectiveSearch.length > 0) {
      const qLower = effectiveSearch.toLowerCase();
      const matchName = staffName.toLowerCase().includes(qLower);
      const matchId = staffId.toLowerCase().includes(qLower);
      if (!matchName && !matchId) continue;
    }

    const staffKey = staffName ? staffName.toLowerCase() : staffId.toLowerCase();
    const groupKey = `${rowDateStr}___${staffKey}`;

    if (!groups[groupKey]) {
      // Parse Date object
      let dateObj = null;
      if (row.added_millis && row.added_millis > 0) {
        dateObj = new Date(row.added_millis);
      } else if (rowDateStr) {
        const parts = rowDateStr.split("-");
        if (parts.length === 3) {
          dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        }
      }

      groups[groupKey] = {
        date: dateObj ? dateObj.toISOString() : null,
        dateString: rowDateStr,
        region: (row.region || "").trim(),
        routes: new Set(row.route ? [row.route.trim()] : []),
        staffType: (row.staff_type || "").trim(),
        staffName: staffName || staffId,
        staffId: staffId,
        addedByStaffOrReference: staffName || staffId,
        totalNewCustomerCount: 0,
        couponCustomerCount: 0,
        fiveGallonFacilityCount: 0,
        fiveGallonDepositCount: 0,
        petProducts: {},
        oneTimeSaleProducts: {},
        couponCategories: {},
        accessoriesProducts: {},
      };
    }

    const g = groups[groupKey];
    g.totalNewCustomerCount += 1;
    if (row.is_coupon) {
      g.couponCustomerCount += 1;
    }
    g.fiveGallonFacilityCount += Number(row.facility_count || 0);
    g.fiveGallonDepositCount += Number(row.deposit_count || 0);

    if (row.route && row.route.trim().length > 0 && row.route.trim() !== "-") {
      g.routes.add(row.route.trim());
    }
    if ((!g.region || g.region === "-") && row.region && row.region.trim().length > 0) {
      g.region = row.region.trim();
    }
    if ((!g.staffType || g.staffType === "-") && row.staff_type && row.staff_type.trim().length > 0) {
      g.staffType = row.staff_type.trim();
    }

    function registerProduct(item, defaultCategory) {
      if (!item || typeof item !== "object") return;
      const name = (item.NAME || item.PRODUCT_NAME || item.name || item.productName || "").toString().trim();
      if (!name) return;

      const qty = Number(item.QUANTITY ?? item.QTY ?? item.quantity ?? item.qty ?? item.SALE_QUANTITY ?? 1);
      const quantity = Math.floor(qty);
      if (quantity <= 0) return;

      const category = (item.CATEGORY || item.PRODUCT_CATEGORY || item.category || item.productCategory || defaultCategory || "").toString().trim().toLowerCase();
      const plan = (item.PLAN || item.plan || "").toString().trim().toLowerCase();
      const nameLower = name.toLowerCase();

      if (category.includes("pet") || nameLower.includes("pet bottle") || nameLower.includes("pet ") || defaultCategory === "Pet Bottles") {
        g.petProducts[name] = (g.petProducts[name] || 0) + quantity;
      } else if (category.includes("one time") || plan.includes("one time") || nameLower.includes("one time")) {
        g.oneTimeSaleProducts[name] = (g.oneTimeSaleProducts[name] || 0) + quantity;
      } else if (category.includes("coupon") || nameLower.includes("coupon") || nameLower.includes("leaf")) {
        g.couponCategories[name] = (g.couponCategories[name] || 0) + quantity;
      } else if (nameLower.includes("5 gallon") || nameLower.includes("five gallon")) {
        if (category.includes("facility") || plan.includes("facility")) {
          g.fiveGallonFacilityCount += quantity;
        } else {
          g.fiveGallonDepositCount += quantity;
        }
      } else {
        g.accessoriesProducts[name] = (g.accessoriesProducts[name] || 0) + quantity;
      }
    }

    if (row.products_json) {
      try {
        const pObj = JSON.parse(row.products_json);
        if (pObj && typeof pObj === "object") {
          Object.values(pObj).forEach(v => registerProduct(v));
        }
      } catch (_) {}
    }
    if (row.pet_json) {
      try {
        const pObj = JSON.parse(row.pet_json);
        if (pObj && typeof pObj === "object") {
          Object.values(pObj).forEach(v => registerProduct(v, "Pet Bottles"));
        }
      } catch (_) {}
    }
    if (row.one_time_json) {
      try {
        const pObj = JSON.parse(row.one_time_json);
        if (pObj && typeof pObj === "object") {
          Object.values(pObj).forEach(v => registerProduct(v, "One Time Sale"));
        }
      } catch (_) {}
    }
    if (row.coupon_json) {
      try {
        const pObj = JSON.parse(row.coupon_json);
        if (pObj && typeof pObj === "object") {
          Object.entries(pObj).forEach(([k, v]) => {
            if (v && typeof v === "object") {
              const cName = (v.COUPON_NAME || v.NAME || v.CATEGORY || v.COUPON_CATEGORY || k).toString().trim();
              const cQty = Number(v.BOOK_COUNT ?? v.QUANTITY ?? v.NUMBER_OF_COUPONS ?? v.count ?? 1);
              const q = Math.floor(cQty);
              if (cName.length > 0 && q > 0) {
                g.couponCategories[cName] = (g.couponCategories[cName] || 0) + q;
              }
            }
          });
        }
      } catch (_) {}
    }
  }

  // Convert routes set to comma-separated string & sort list
  const sortedList = Object.values(groups)
    .map(g => {
      const routeList = Array.from(g.routes).filter(Boolean);
      routeList.sort();
      const { routes, ...rest } = g;
      return {
        ...rest,
        route: routeList.join(", "),
      };
    })
    .sort((a, b) => {
      if (a.dateString !== b.dateString) {
        return a.dateString < b.dateString ? 1 : -1;
      }
      return (a.staffName || "").localeCompare(b.staffName || "");
    });

  const totalCount = sortedList.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / effectivePageSize));
  const pageData = isExport ? sortedList : sortedList.slice(offset, offset + effectivePageSize);

  return {
    success: true,
    data: pageData,
    totalCount,
    totalPages,
    currentPage: effectivePage,
    pageSize: effectivePageSize,
  };
}

module.exports = fetchPerformanceReportBigQuery;
