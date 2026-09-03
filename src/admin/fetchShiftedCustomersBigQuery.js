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

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS =
  process.env.BIGQUERY_LOGS_TABLE ||
  `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.shiftedRegionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.shiftedRouteQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchShiftedCustomersBigQuery({
  startDate,
  endDate,
  regionQuery,
  shiftedRegionQuery,
  routeQuery,
  shiftedRouteQuery,
  customerTypeQuery,
  staffType,
  staffName,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
}) {
  console.log("========== fetchShiftedCustomersBigQuery ==========");

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(pageSize, 50));
  const offset = currentPage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  let timestampLimit = "2020-01-01 00:00:00 UTC";

  // 1. DATE RANGE (CREATED_AT)
  if (startDate && endDate) {
    const start = toDateObj(startDate);
    const end = toDateObj(endDate);
    if (start && end) {
      const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
      const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

      const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
      const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

      const startTimestampSeconds = Math.floor(startMillis / 1000);
      const endTimestampSeconds = Math.floor(endMillis / 1000);

      const limitDateObj = new Date(start.getTime() - 2 * 24 * 60 * 60 * 1000);
      timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

      queryParams.startOfDay = startOfDay;
      queryParams.endOfDay = endOfDay;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
      queryParams.startTimestampSeconds = startTimestampSeconds;
      queryParams.endTimestampSeconds = endTimestampSeconds;

      dynamicFilters += ` AND (
        (JSON_VALUE(data, '$.CREATED_AT_MILLIS') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) >= @startMillis AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.CREATED_AT') IS NOT NULL AND 
         JSON_VALUE(data, '$.CREATED_AT') >= @startOfDay AND 
         JSON_VALUE(data, '$.CREATED_AT') <= @endOfDay)
        OR 
        (JSON_VALUE(data, '$.CREATED_AT._seconds') IS NOT NULL AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) <= @endTimestampSeconds)
      )`;
    }
  }

  // 2. REGION (PREVIOUS REGION)
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.REGION')) = LOWER(@regionQuery) OR
      LOWER(JSON_VALUE(data, '$.region')) = LOWER(@regionQuery)
    )`;
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. SHIFTED REGION
  if (shiftedRegionQuery && shiftedRegionQuery !== "Region" && shiftedRegionQuery !== "All" && shiftedRegionQuery !== "Shifted Region" && shiftedRegionQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.SHIFTED_REGION')) = LOWER(@shiftedRegionQuery) OR
      LOWER(JSON_VALUE(data, '$.shiftedRegion')) = LOWER(@shiftedRegionQuery)
    )`;
    queryParams.shiftedRegionQuery = shiftedRegionQuery.trim();
  }

  // 4. ROUTE (PREVIOUS ROUTE)
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.ROUTE') = @routeQuery OR
      JSON_VALUE(data, '$.route') = @routeQuery
    )`;
    queryParams.routeQuery = routeQuery.trim();
  }

  // 5. SHIFTED ROUTE
  if (shiftedRouteQuery && shiftedRouteQuery !== "Route" && shiftedRouteQuery !== "All" && shiftedRouteQuery !== "Shifted Route" && shiftedRouteQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.SHIFTED_ROUTE') = @shiftedRouteQuery OR
      JSON_VALUE(data, '$.shiftedRoute') = @shiftedRouteQuery
    )`;
    queryParams.shiftedRouteQuery = shiftedRouteQuery.trim();
  }

  // 6. CUSTOMER TYPE / CATEGORY
  if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerTypeQuery) OR
      LOWER(JSON_VALUE(data, '$.customerType')) = LOWER(@customerTypeQuery)
    )`;
    queryParams.customerTypeQuery = customerTypeQuery.trim();
  }

  // 7. STAFF TYPE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = LOWER(@staffType) OR
      LOWER(JSON_VALUE(data, '$.staff')) = LOWER(@staffType) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ADDED_ADMIN_TYPE')) AS st
        WHERE LOWER(TRIM(CAST(st AS STRING), '"')) = LOWER(@staffType)
      )
    )`;
    queryParams.staffType = staffType.trim();
  }

  // 8. STAFF NAME / SALES EXECUTIVE
  if (staffName && staffName !== "Staff Name" && staffName !== "All" && staffName.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.salesExecutive')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.STAFF_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.staffName')) = LOWER(@staffName)
    )`;
    queryParams.staffName = staffName.trim();
  }

  // 9. QUERY TEXT / SEARCH
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SHIFTED_BUILDING_NAME'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SHIFTING_LOCATION'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SHIFTED_REGION'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE'), '')) LIKE @queryPattern OR
      LOWER(COALESCE(JSON_VALUE(data, '$.SHIFTED_ROUTE'), '')) LIKE @queryPattern
    )`;
    queryParams.queryPattern = `%${cleanQuery}%`;
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestLogs AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_LOGS}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'SHIFT_LOCATION'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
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
      SAFE_CAST(JSON_VALUE(L.data, '$.TIME_MILLIS') AS INT64),
      0
    ) DESC
    ${paginationClause}
  `;

  const bqOptions = {
    query: query,
    params: queryParams,
  };

  const [rows] = await bigquery.query(bqOptions);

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
      console.error("Error parsing shifted customer row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_LOGS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'SHIFT_LOCATION'
          AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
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

  const totalPages = Math.ceil(totalCount / limit);

  return {
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
  };
}

module.exports = fetchShiftedCustomersBigQuery;
