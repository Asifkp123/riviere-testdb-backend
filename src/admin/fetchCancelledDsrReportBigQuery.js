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
const T_CANCELLED_DSR = `\`${BQ_PROJECT}.CANCELLED_DSR.CANCELLED_DSR_raw_changelog\``;

/**
 * Fetch Cancelled DSR Report from BigQuery with full filtering, search, and pagination.
 *
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string|Date} [params.fromDate]
 * @param {string|Date} [params.toDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.region]
 * @param {string} [params.routeQuery]
 * @param {string} [params.route]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.customerType]
 * @param {string} [params.customerCategory]
 * @param {string} [params.serviceDayQuery]
 * @param {string} [params.serviceDay]
 * @param {string} [params.staffType]
 * @param {string} [params.staffTypeQuery]
 * @param {string} [params.staff]
 * @param {string} [params.staffName]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {number|string} [params.limit]
 * @param {boolean} [params.isExport]
 */
async function fetchCancelledDsrReportBigQuery(params = {}) {
  console.log("========== fetchCancelledDsrReportBigQuery ==========");

  const {
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeQuery,
    route,
    customerTypeQuery,
    customerType,
    customerCategory,
    serviceDayQuery,
    serviceDay,
    staffType,
    staffTypeQuery,
    staff,
    staffName,
    cancelType,
    cancelReason,
    cancelledReason,
    queryText,
    page = 0,
    pageSize = 50,
    limit: customLimit,
    isExport = false,
  } = params;

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(customLimit || pageSize, 50));
  const offset = currentPage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

function extractDateStr(input) {
  if (!input) return null;
  if (typeof input === "string") {
    const m = input.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const d = toDateObj(input);
  if (d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return null;
}

  let timestampLimit = "2020-01-01 00:00:00 UTC";
  let timestampUpperClause = "";

  // 1. DATE RANGE (CANCELLED_DATE)
  const effectiveStart = startDate || fromDate;
  const effectiveEnd = endDate || toDate;

  if (effectiveStart && effectiveEnd) {
    const startDateStr = extractDateStr(effectiveStart);
    const endDateStr = extractDateStr(effectiveEnd);
    if (startDateStr && endDateStr) {
      // 2 days safety buffer for partition pruning in UTC
      const startObj = new Date(`${startDateStr}T00:00:00Z`);
      const limitDateObj = new Date(startObj.getTime() - (2 * 24 * 60 * 60 * 1000));
      timestampLimit = `${limitDateObj.getUTCFullYear()}-${pad2(limitDateObj.getUTCMonth() + 1)}-${pad2(limitDateObj.getUTCDate())} 00:00:00 UTC`;

      const endObj = new Date(`${endDateStr}T23:59:59Z`);
      const upperDateObj = new Date(endObj.getTime() + (2 * 24 * 60 * 60 * 1000));
      const timestampUpperLimit = `${upperDateObj.getUTCFullYear()}-${pad2(upperDateObj.getUTCMonth() + 1)}-${pad2(upperDateObj.getUTCDate())} 23:59:59 UTC`;
      timestampUpperClause = `AND timestamp <= TIMESTAMP('${timestampUpperLimit}')`;

      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;

      dynamicFilters += ` AND DATE(COALESCE(
        TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE._seconds') AS INT64)),
        TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE_MILLIS') AS INT64)),
        SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(data, '$.CANCELLED_DATE')),
        SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.CANCELLED_DATE'))
      ), 'Asia/Dubai') BETWEEN DATE(@startDateStr) AND DATE(@endDateStr)`;
    }
  }

  // 2. REGION
  const effectiveRegion = (regionQuery || region || "").trim();
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All") {
    dynamicFilters += " AND JSON_VALUE(data, '$.REGION') = @regionQuery";
    queryParams.regionQuery = effectiveRegion;
  }

  // 3. ROUTE
  const effectiveRoute = (routeQuery || route || "").trim();
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All") {
    dynamicFilters += " AND JSON_VALUE(data, '$.ROUTE') = @routeQuery";
    queryParams.routeQuery = effectiveRoute;
  }

  // 4. CUSTOMER TYPE
  const effectiveCustomerType = (customerTypeQuery || customerType || customerCategory || "").trim();
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All") {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = @customerTypeQuery OR 
      JSON_VALUE(data, '$.CUSTOMER_TYPE') = @customerTypeQuery
    )`;
    queryParams.customerTypeQuery = effectiveCustomerType;
  }

  // 5. SERVICE DAY
  const effectiveServiceDay = (serviceDayQuery || serviceDay || "").trim();
  if (effectiveServiceDay && effectiveServiceDay !== "Service Day" && effectiveServiceDay !== "All") {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.SERVICE_DAY') = @serviceDayQuery
      OR EXISTS (
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SERVICE_DAY')) AS s
        WHERE JSON_VALUE(s) = @serviceDayQuery
      )
    )`;
    queryParams.serviceDayQuery = effectiveServiceDay;
  }

  // 6. STAFF TYPE
  const effectiveStaffType = (staffType || staffTypeQuery || "").trim();
  if (effectiveStaffType && effectiveStaffType !== "Staff Type" && effectiveStaffType !== "All") {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.CANCELLED_STAFF_TYPE') = @staffType OR
      JSON_VALUE(data, '$.CANCELLED_STAFF_ROLE') = @staffType
    )`;
    queryParams.staffType = effectiveStaffType;
  }

  // 7. STAFF NAME
  const effectiveStaff = (staff || staffName || "").trim();
  if (effectiveStaff && effectiveStaff !== "Select Staff" && effectiveStaff !== "All") {
    dynamicFilters += " AND JSON_VALUE(data, '$.CANCELLED_STAFF') = @staff";
    queryParams.staff = effectiveStaff;
  }

  // 8. CANCEL TYPE / CANCELLED REASON
  const effectiveCancelType = (cancelType || cancelReason || cancelledReason || params.CANCELLED_REASON || params.cancel_type || "").trim();
  if (effectiveCancelType && effectiveCancelType !== "Cancel Type" && effectiveCancelType !== "All") {
    dynamicFilters += " AND LOWER(TRIM(JSON_VALUE(data, '$.CANCELLED_REASON'))) = LOWER(@cancelType)";
    queryParams.cancelType = effectiveCancelType;
  }

  // 9. TEXT SEARCH (Across Customer Name, Code, ID, Phone, Location, Building Name, Cancelled Staff, Follow Up Staff)
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.CANCELLED_STAFF')) LIKE @queryPattern OR
      LOWER(JSON_VALUE(data, '$.FOLLOWUP_STAFF')) LIKE @queryPattern
    )`;
    queryParams.queryPattern = `%${cleanQuery}%`;
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestCancelledDSR AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_CANCELLED_DSR}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        ${timestampUpperClause}
        ${dynamicFilters}
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    ),
    TotalCount AS (
      SELECT COUNT(1) AS total_count FROM LatestCancelledDSR
    )
    SELECT 
      L.document_id,
      L.data,
      T.total_count
    FROM LatestCancelledDSR L
    CROSS JOIN TotalCount T
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(L.data, '$.CANCELLED_DATE._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(L.data, '$.CANCELLED_DATE_MILLIS') AS INT64),
      0
    ) DESC
    ${paginationClause}
  `;

  const bqOptions = {
    query,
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

      // Customer Code Fallback: If CUSTOMER_CODE is null or empty, display CUSTOMER_ID
      const customerId = (dataObj.CUSTOMER_ID && String(dataObj.CUSTOMER_ID).trim() !== "" && String(dataObj.CUSTOMER_ID).toLowerCase() !== "null" && String(dataObj.CUSTOMER_ID).toLowerCase() !== "undefined" && String(dataObj.CUSTOMER_ID).trim() !== "-")
        ? String(dataObj.CUSTOMER_ID).trim()
        : (dataObj.customerId && String(dataObj.customerId).trim() !== "" && String(dataObj.customerId).toLowerCase() !== "null" && String(dataObj.customerId).toLowerCase() !== "undefined" && String(dataObj.customerId).trim() !== "-")
        ? String(dataObj.customerId).trim()
        : (dataObj.id && String(dataObj.id).trim() !== "" && String(dataObj.id).toLowerCase() !== "null" && String(dataObj.id).toLowerCase() !== "undefined" && String(dataObj.id).trim() !== "-")
        ? String(dataObj.id).trim()
        : "";
      const customerCode = (dataObj.CUSTOMER_CODE && String(dataObj.CUSTOMER_CODE).trim() !== "" && String(dataObj.CUSTOMER_CODE).toLowerCase() !== "null" && String(dataObj.CUSTOMER_CODE).toLowerCase() !== "undefined" && String(dataObj.CUSTOMER_CODE).trim() !== "-")
        ? String(dataObj.CUSTOMER_CODE).trim()
        : (dataObj.customerCode && String(dataObj.customerCode).trim() !== "" && String(dataObj.customerCode).toLowerCase() !== "null" && String(dataObj.customerCode).toLowerCase() !== "undefined" && String(dataObj.customerCode).trim() !== "-")
        ? String(dataObj.customerCode).trim()
        : "";

      dataObj.CUSTOMER_CODE = customerCode || customerId || "-";
      dataObj.CUSTOMER_ID = customerCode || customerId || "-";

      // Convert timestamp to ISO string for seamless client parsing
      if (dataObj.CANCELLED_DATE && typeof dataObj.CANCELLED_DATE._seconds === "number") {
        dataObj.CANCELLED_DATE = new Date(dataObj.CANCELLED_DATE._seconds * 1000).toISOString();
      } else if (dataObj.CANCELLED_DATE_MILLIS) {
        dataObj.CANCELLED_DATE = new Date(Number(dataObj.CANCELLED_DATE_MILLIS)).toISOString();
      }

      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing cancelled DSR row JSON: ", e);
    }
  }

  // If page returned 0 records (e.g. beyond total, or 0 total hits), get exact total count
  if (rows.length === 0 && !isExport) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_CANCELLED_DSR}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          ${timestampUpperClause}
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
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
  };
}

module.exports = fetchCancelledDsrReportBigQuery;
