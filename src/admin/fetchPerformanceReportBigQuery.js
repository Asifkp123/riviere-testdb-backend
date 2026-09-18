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
 * Fetch and aggregate Performance Report from BigQuery directly in SQL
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

  console.log("========== fetchPerformanceReportBigQuery (SQL Aggregated) ==========");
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

  // 2. REGION FILTER
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '')) = LOWER(@region)
    )`;
    queryParams.region = effectiveRegion.trim();
  }

  // 3. ROUTE FILTER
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

  // 4. STAFF TYPE FILTER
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

  // 5. STAFF NAME / ID FILTER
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

  // 6. SEARCH QUERY FILTER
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

  queryParams.pageSize = effectivePageSize;
  queryParams.offset = offset;

  const query = `
    CREATE TEMP FUNCTION aggregateProducts(
      products_arr ARRAY<STRING>,
      pet_arr ARRAY<STRING>,
      one_time_arr ARRAY<STRING>,
      coupon_arr ARRAY<STRING>
    )
    RETURNS STRUCT<
      pet_products STRING,
      one_time_products STRING,
      coupon_categories STRING,
      accessories_products STRING,
      extra_facility INT64,
      extra_deposit INT64
    >
    LANGUAGE js AS """
      var res = {
        pet_products: {},
        one_time_products: {},
        coupon_categories: {},
        accessories_products: {},
        extra_facility: 0,
        extra_deposit: 0
      };

      function register(item, defaultCategory) {
        if (!item || typeof item !== "object") return;
        var name = (item.NAME || item.PRODUCT_NAME || item.name || item.productName || "").toString().trim();
        if (!name) return;

        var rawQty = (item.QUANTITY !== undefined && item.QUANTITY !== null) ? item.QUANTITY :
                     (item.QTY !== undefined && item.QTY !== null) ? item.QTY :
                     (item.quantity !== undefined && item.quantity !== null) ? item.quantity :
                     (item.qty !== undefined && item.qty !== null) ? item.qty :
                     (item.SALE_QUANTITY !== undefined && item.SALE_QUANTITY !== null) ? item.SALE_QUANTITY : 1;
        var quantity = Math.floor(Number(rawQty) || 0);
        if (quantity <= 0) return;

        var category = (item.CATEGORY || item.PRODUCT_CATEGORY || item.category || item.productCategory || defaultCategory || "").toString().trim().toLowerCase();
        var plan = (item.PLAN || item.plan || "").toString().trim().toLowerCase();
        var nameLower = name.toLowerCase();

        if (category.indexOf("pet") !== -1 || nameLower.indexOf("pet bottle") !== -1 || nameLower.indexOf("pet ") !== -1 || defaultCategory === "Pet Bottles") {
          res.pet_products[name] = (res.pet_products[name] || 0) + quantity;
        } else if (category.indexOf("one time") !== -1 || plan.indexOf("one time") !== -1 || nameLower.indexOf("one time") !== -1) {
          res.one_time_products[name] = (res.one_time_products[name] || 0) + quantity;
        } else if (category.indexOf("coupon") !== -1 || nameLower.indexOf("coupon") !== -1 || nameLower.indexOf("leaf") !== -1) {
          res.coupon_categories[name] = (res.coupon_categories[name] || 0) + quantity;
        } else if (nameLower.indexOf("5 gallon") !== -1 || nameLower.indexOf("five gallon") !== -1) {
          if (category.indexOf("facility") !== -1 || plan.indexOf("facility") !== -1) {
            res.extra_facility += quantity;
          } else {
            res.extra_deposit += quantity;
          }
        } else {
          res.accessories_products[name] = (res.accessories_products[name] || 0) + quantity;
        }
      }

      if (products_arr) {
        for (var i = 0; i < products_arr.length; i++) {
          var pStr = products_arr[i];
          if (!pStr) continue;
          try {
            var pObj = JSON.parse(pStr);
            if (pObj && typeof pObj === "object") {
              for (var key in pObj) {
                if (Object.prototype.hasOwnProperty.call(pObj, key)) {
                  register(pObj[key]);
                }
              }
            }
          } catch (e) {}
        }
      }

      if (pet_arr) {
        for (var i = 0; i < pet_arr.length; i++) {
          var pStr = pet_arr[i];
          if (!pStr) continue;
          try {
            var pObj = JSON.parse(pStr);
            if (pObj && typeof pObj === "object") {
              for (var key in pObj) {
                if (Object.prototype.hasOwnProperty.call(pObj, key)) {
                  register(pObj[key], "Pet Bottles");
                }
              }
            }
          } catch (e) {}
        }
      }

      if (one_time_arr) {
        for (var i = 0; i < one_time_arr.length; i++) {
          var pStr = one_time_arr[i];
          if (!pStr) continue;
          try {
            var pObj = JSON.parse(pStr);
            if (pObj && typeof pObj === "object") {
              for (var key in pObj) {
                if (Object.prototype.hasOwnProperty.call(pObj, key)) {
                  register(pObj[key], "One Time Sale");
                }
              }
            }
          } catch (e) {}
        }
      }

      if (coupon_arr) {
        for (var i = 0; i < coupon_arr.length; i++) {
          var pStr = coupon_arr[i];
          if (!pStr) continue;
          try {
            var pObj = JSON.parse(pStr);
            if (pObj && typeof pObj === "object") {
              for (var k in pObj) {
                if (Object.prototype.hasOwnProperty.call(pObj, k)) {
                  var v = pObj[k];
                  if (v && typeof v === "object") {
                    var cName = (v.COUPON_NAME || v.NAME || v.CATEGORY || v.COUPON_CATEGORY || k).toString().trim();
                    var rawCQty = (v.BOOK_COUNT !== undefined && v.BOOK_COUNT !== null) ? v.BOOK_COUNT :
                                  (v.QUANTITY !== undefined && v.QUANTITY !== null) ? v.QUANTITY :
                                  (v.NUMBER_OF_COUPONS !== undefined && v.NUMBER_OF_COUPONS !== null) ? v.NUMBER_OF_COUPONS :
                                  (v.count !== undefined && v.count !== null) ? v.count : 1;
                    var q = Math.floor(Number(rawCQty) || 0);
                    if (cName.length > 0 && q > 0) {
                      res.coupon_categories[cName] = (res.coupon_categories[cName] || 0) + q;
                    }
                  }
                }
              }
            }
          } catch (e) {}
        }
      }

      return {
        pet_products: JSON.stringify(res.pet_products),
        one_time_products: JSON.stringify(res.one_time_products),
        coupon_categories: JSON.stringify(res.coupon_categories),
        accessories_products: JSON.stringify(res.accessories_products),
        extra_facility: res.extra_facility,
        extra_deposit: res.extra_deposit
      };
    """;

    WITH LatestDocs AS (
      SELECT 
        document_name,
        data
      FROM ${T_SERVICE}
      WHERE timestamp >= TIMESTAMP(@timestampLowerBound)
        AND timestamp <= TIMESTAMP(@timestampUpperBound)
        AND operation != 'DELETE'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), ''))) = 'NEW'
        ${dynamicFilters}
      QUALIFY ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) = 1
    ),
    ParsedAgreements AS (
      SELECT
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
      FROM LatestDocs
      WHERE (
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
        )
    ),
    FilteredAgreements AS (
      SELECT * FROM ParsedAgreements
      WHERE date_str >= @startDateStr AND date_str <= @endDateStr
        AND (COALESCE(staff_name, '') != '' OR COALESCE(staff_id, '') != '')
    ),
    GroupedData AS (
      SELECT
        date_str AS dateString,
        LOWER(COALESCE(staff_name, staff_id)) AS staffKey,
        MAX(staff_name) AS staffName,
        MAX(staff_id) AS staffId,
        MAX(staff_type) AS staffType,
        MAX(region) AS region,
        ARRAY_TO_STRING(ARRAY_AGG(DISTINCT route IGNORE NULLS ORDER BY route), ', ') AS route,
        COUNT(1) AS totalNewCustomerCount,
        COUNTIF(is_coupon = 1) AS couponCustomerCount,
        SUM(facility_count) AS baseFacilityCount,
        SUM(deposit_count) AS baseDepositCount,
        aggregateProducts(
          ARRAY_AGG(products_json IGNORE NULLS),
          ARRAY_AGG(pet_json IGNORE NULLS),
          ARRAY_AGG(one_time_json IGNORE NULLS),
          ARRAY_AGG(coupon_json IGNORE NULLS)
        ) AS agg
      FROM FilteredAgreements
      GROUP BY date_str, staffKey
    )
    SELECT
      dateString,
      COALESCE(staffName, staffId) AS staffName,
      staffId,
      COALESCE(staffName, staffId) AS addedByStaffOrReference,
      COALESCE(staffType, '-') AS staffType,
      COALESCE(region, '-') AS region,
      COALESCE(route, '-') AS route,
      totalNewCustomerCount,
      couponCustomerCount,
      baseFacilityCount + agg.extra_facility AS fiveGallonFacilityCount,
      baseDepositCount + agg.extra_deposit AS fiveGallonDepositCount,
      agg.pet_products AS petProductsJson,
      agg.one_time_products AS oneTimeSaleProductsJson,
      agg.coupon_categories AS couponCategoriesJson,
      agg.accessories_products AS accessoriesProductsJson,
      COUNT(*) OVER() AS totalGroupCount
    FROM GroupedData
    ORDER BY dateString DESC, staffName ASC
    LIMIT @pageSize OFFSET @offset
  `;

  console.log("Executing Optimized BigQuery query for Performance Report...");
  const [rows] = await bigquery.query({
    query,
    params: queryParams,
  });

  const totalCount = rows.length > 0 ? Number(rows[0].totalGroupCount || rows.length) : 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / effectivePageSize));

  const data = rows.map((row) => {
    let petProducts = {};
    let oneTimeSaleProducts = {};
    let couponCategories = {};
    let accessoriesProducts = {};

    try {
      if (row.petProductsJson) petProducts = JSON.parse(row.petProductsJson);
    } catch (e) { }
    try {
      if (row.oneTimeSaleProductsJson) oneTimeSaleProducts = JSON.parse(row.oneTimeSaleProductsJson);
    } catch (e) { }
    try {
      if (row.couponCategoriesJson) couponCategories = JSON.parse(row.couponCategoriesJson);
    } catch (e) { }
    try {
      if (row.accessoriesProductsJson) accessoriesProducts = JSON.parse(row.accessoriesProductsJson);
    } catch (e) { }

    let dateObj = null;
    if (row.dateString) {
      const parts = row.dateString.split("-");
      if (parts.length === 3) {
        dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }

    return {
      date: dateObj ? dateObj.toISOString() : null,
      dateString: row.dateString || "",
      region: row.region || "-",
      route: row.route || "-",
      staffType: row.staffType || "-",
      staffName: row.staffName || "-",
      staffId: row.staffId || "",
      addedByStaffOrReference: row.addedByStaffOrReference || "-",
      totalNewCustomerCount: Number(row.totalNewCustomerCount || 0),
      couponCustomerCount: Number(row.couponCustomerCount || 0),
      fiveGallonFacilityCount: Number(row.fiveGallonFacilityCount || 0),
      fiveGallonDepositCount: Number(row.fiveGallonDepositCount || 0),
      petProducts,
      oneTimeSaleProducts,
      couponCategories,
      accessoriesProducts,
    };
  });

  console.log(`Fetched ${data.length} aggregated rows (Total: ${totalCount}) from BigQuery.`);

  return {
    success: true,
    data,
    totalCount,
    totalPages,
    currentPage: effectivePage,
    pageSize: effectivePageSize,
  };
}

module.exports = fetchPerformanceReportBigQuery;
