const { bigquery: defaultBigQuery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_LOGS = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog\``;

function pad2(n) {
  return n.toString().padStart(2, "0");
}

function toDateObj(input) {
  if (!input) return null;
  if (input instanceof Date) return input;
  if (typeof input.toDate === "function") return input.toDate();
  if (typeof input === "number") {
    return new Date(input > 1e11 ? input : input * 1000);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      return new Date(num > 1e11 ? num : num * 1000);
    }
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(input);
  return isNaN(d.getTime()) ? null : d;
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Fetch Lost Adjustment Report from BigQuery with full filtering and pagination.
 */
async function fetchLostAdjustmentReportBigQuery(arg1, arg2) {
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
    customerTypeQuery,
    customerType,
    customerCategory,
    deliveryDay,
    serviceDay,
    serviceDays,
    staff,
    staffName,
    customerName,
    staffType,
    product,
    productQuery,
    selectedProduct,
    queryText,
    isExport = false,
    isIndividual = false,
    exactMatch = false,
  } = filters;

  const effectivePageSize = isExport ? 1000000 : Math.max(1, toInt(pageSize || limit, 50));
  const effectivePage = Math.max(0, toInt(page !== undefined ? page : (currentPage ? currentPage - 1 : 0), 0));
  const offset = isExport ? 0 : effectivePage * effectivePageSize;

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = routeNumber || routeQuery || route;
  const effectiveCustomerType = customerTypeQuery || customerType || customerCategory;
  const effectiveServiceDay = deliveryDay || serviceDay || (Array.isArray(serviceDays) ? serviceDays.join(',') : serviceDays);
  const effectiveStaff = staff || staffName || customerName;
  const effectiveProduct = product || productQuery || selectedProduct;

  console.log("========== fetchLostAdjustmentReportBigQuery ==========");
  console.log("Filters received:", JSON.stringify(filters));

  const timestampLimit = "2020-01-01 00:00:00 UTC";

  let dynamicFilters = "";
  const queryParams = {
    limit: effectivePageSize,
    offset: offset,
  };

  // 1. DATE RANGE (CREATED_AT / TIME_MILLIS / DATE)
  if (effectiveFromDate && effectiveToDate) {
    const startObj = toDateObj(effectiveFromDate);
    const endObj = toDateObj(effectiveToDate);
    if (startObj && endObj) {
      const start = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate(), 0, 0, 0, 0);
      const end = new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate(), 23, 59, 59, 999);

      const startMillis = start.getTime();
      const endMillis = end.getTime();
      const startTimestampSeconds = Math.floor(startMillis / 1000);
      const endTimestampSeconds = Math.floor(endMillis / 1000);
      const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
      const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;
      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      dynamicFilters += ` AND (
        (JSON_VALUE(data, '$.CREATED_AT_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.TIME_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.CREATED_AT._seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) <= @endTimestampSeconds)
        OR
        (JSON_VALUE(data, '$.CREATED_AT.seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64) <= @endTimestampSeconds)
        OR
        (JSON_VALUE(data, '$.ADDED_DATE_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        OR
        (JSON_VALUE(data, '$.ADDED_DATE.seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64) <= @endTimestampSeconds)
        OR 
        (JSON_VALUE(data, '$.CREATED_AT') IS NOT NULL AND 
         JSON_VALUE(data, '$.CREATED_AT') >= @startOfDay AND 
         JSON_VALUE(data, '$.CREATED_AT') <= @endOfDay)
        OR
        (JSON_VALUE(data, '$.DATE') IS NOT NULL AND 
         JSON_VALUE(data, '$.DATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.DATE') <= @endDateStr)
        OR
        (JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL AND 
         JSON_VALUE(data, '$.ADDED_DATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.ADDED_DATE') <= @endDateStr)
      )`;

      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
      queryParams.startTimestampSeconds = startTimestampSeconds;
      queryParams.endTimestampSeconds = endTimestampSeconds;
      queryParams.startOfDay = startOfDay;
      queryParams.endOfDay = endOfDay;
      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
    }
  }

  // 2. REGION
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) = LOWER(@region) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.REGION_NAME'), '')) = LOWER(@region)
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
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) = LOWER(@cleanRoute) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r
        WHERE LOWER(TRIM(CAST(r AS STRING), '"')) = LOWER(@route)
           OR LOWER(TRIM(CAST(r AS STRING), '"')) = LOWER(@cleanRoute)
      )
    )`;
    queryParams.route = effectiveRoute.trim();
    queryParams.cleanRoute = cleanRoute;
  }

  // 4. CUSTOMER CATEGORY / TYPE
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All" && effectiveCustomerType.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '')) = LOWER(@customerType) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), '')) = LOWER(@customerType)
    )`;
    queryParams.customerType = effectiveCustomerType.trim();
  }

  // 5. DELIVERY DAY / SERVICE DAY (handles arrays, scalars, comma-separated, substring LIKE)
  if (effectiveServiceDay && effectiveServiceDay !== "Service Day" && effectiveServiceDay !== "All" && effectiveServiceDay.trim().length > 0) {
    const days = effectiveServiceDay.split(',').map(s => s.trim()).filter(Boolean);
    if (days.length > 0) {
      const dayConditions = days.map((_, i) => `(
        LOWER(COALESCE(JSON_QUERY(data, '$.DELIVERY_DAY'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(data, '$.DELIVERY_DAYS'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(data, '$.SERVICE_DAY'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_QUERY(data, '$.SERVICE_DAYS'), '')) LIKE @dayPattern${i} OR
        LOWER(COALESCE(JSON_VALUE(data, '$.DELIVERY_DAY'), '')) = LOWER(@dayVal${i}) OR
        LOWER(COALESCE(JSON_VALUE(data, '$.DELIVERY_DAYS'), '')) = LOWER(@dayVal${i}) OR
        LOWER(COALESCE(JSON_VALUE(data, '$.SERVICE_DAY'), '')) = LOWER(@dayVal${i}) OR
        LOWER(COALESCE(JSON_VALUE(data, '$.SERVICE_DAYS'), '')) = LOWER(@dayVal${i})
      )`).join(' OR ');

      dynamicFilters += ` AND (${dayConditions})`;
      days.forEach((d, i) => {
        queryParams[`dayPattern${i}`] = `%${d.toLowerCase()}%`;
        queryParams[`dayVal${i}`] = d.toLowerCase();
      });
    }
  }

  // 6. STAFF TYPE (handles whitespace, underscores, case insensitive)
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    const cleanStaffType = staffType.trim().toLowerCase().replace(/[\s_-]+/g, "");
    dynamicFilters += ` AND (
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType OR
      REGEXP_REPLACE(LOWER(COALESCE(JSON_VALUE(data, '$.USER_TYPE'), '')), r'[\\s_-]+', '') = @cleanStaffType
    )`;
    queryParams.cleanStaffType = cleanStaffType;
  }

  // 7. STAFF NAME (handles ADDED_BY_NAME, SALES_EXECUTIVE, STAFF_NAME, ADDED_BY)
  if (effectiveStaff && effectiveStaff !== "Staff" && effectiveStaff !== "Staff Name" && effectiveStaff !== "customer name" && effectiveStaff !== "All" && effectiveStaff.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SALES_EXECUTIVE'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NAME'), '')) = LOWER(@staff) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY'), '')) = LOWER(@staff)
    )`;
    queryParams.staff = effectiveStaff.trim();
  }

  // 8. PRODUCT FILTER (with "Filled " normalization so "Filled Five Gallon Bottle" matches "Five Gallon Bottle")
  if (effectiveProduct && effectiveProduct !== "Product" && effectiveProduct !== "All" && effectiveProduct.trim().length > 0) {
    const cleanProduct = effectiveProduct.trim().toLowerCase();
    const withoutFilled = cleanProduct.replace(/^filled\s+/i, "");

    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN'), '')) LIKE @productPattern OR
      LOWER(COALESCE(JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN'), '')) LIKE @withoutFilledPattern OR
      LOWER(COALESCE(JSON_QUERY(data, '$.LOST_PRODUCTS'), '')) LIKE @productPattern OR
      LOWER(COALESCE(JSON_QUERY(data, '$.LOST_PRODUCTS'), '')) LIKE @withoutFilledPattern OR
      LOWER(COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '')) LIKE @productPattern OR
      LOWER(COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '')) LIKE @withoutFilledPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.PRODUCT_NAME'), '')) = LOWER(@product) OR
      LOWER(COALESCE(JSON_VALUE(data, '$.PRODUCT_NAME'), '')) = LOWER(@withoutFilled)
    )`;
    queryParams.product = effectiveProduct.trim();
    queryParams.withoutFilled = withoutFilled;
    queryParams.productPattern = `%${cleanProduct}%`;
    queryParams.withoutFilledPattern = `%${withoutFilled}%`;
  }

  // 9. SEARCH QUERY / FULL TEXT SEARCH
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      dynamicFilters += ` AND (
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) = @exactQuery OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '')) = @exactQuery OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) = @exactQuery OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '')) = @exactQuery OR
        LOWER(COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '')) = @exactQuery
      )`;
      queryParams.exactQuery = cleanQuery;
    } else {
      dynamicFilters += ` AND (
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) LIKE @queryPattern OR
        LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '')) LIKE @queryPattern
      )`;
      queryParams.queryPattern = `%${cleanQuery}%`;
    }
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestLogs AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_LOGS}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.FROM'), ''))) = 'LOST_ADJUSTMENT'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'LOSTADJUSTMENT'
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') IS NOT NULL
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') != '{}'
        ${dynamicFilters}
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    ),
    TotalCount AS (
      SELECT COUNT(1) AS total_count FROM LatestLogs
    )
    SELECT 
      L.document_id,
      L.data,
      T.total_count
    FROM LatestLogs L
    CROSS JOIN TotalCount T
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT.seconds') AS INT64) * 1000,
      UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(L.data, '$.CREATED_AT'))),
      UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(L.data, '$.CREATED_AT'))),
      UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*S', JSON_VALUE(L.data, '$.CREATED_AT'))),
      SAFE_CAST(JSON_VALUE(L.data, '$.TIME_MILLIS') AS INT64),
      0
    ) DESC
    ${paginationClause}
  `;

  console.log("Executing BigQuery query for Lost Adjustment Report...");
  const [rows] = await bigquery.query({
    query,
    params: queryParams,
  });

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
      dataObj.objectID = row.document_id;
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing lost adjustment report row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport && offset > 0) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_LOGS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.FROM'), ''))) = 'LOST_ADJUSTMENT'
          AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
          AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'LOSTADJUSTMENT'
          AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') IS NOT NULL
          AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') != '{}'
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      )
    `;
    const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
    if (countRows.length > 0) {
      totalCount = Number(countRows[0].total_count) || 0;
    }
  }

  const totalPages = Math.ceil(totalCount / effectivePageSize) || 1;

  return {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage: effectivePage,
    pageSize: effectivePageSize,
  };
}

module.exports = fetchLostAdjustmentReportBigQuery;
