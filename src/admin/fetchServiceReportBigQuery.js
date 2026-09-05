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
const T_SERVICE_REQUEST = `\`${BQ_PROJECT}.SERVICE_REQUEST.SERVICE_REQUEST_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.technicianName]
 * @param {string} [params.complaintType]
 * @param {string} [params.serviceStatus]
 * @param {string} [params.coolerCategory]
 * @param {string} [params.standbyStatus]
 * @param {string} [params.productName]
 * @param {string} [params.productCategory]
 * @param {string} [params.location]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 * @param {boolean} [params.isIndividual]
 * @param {boolean} [params.exactMatch]
 */
async function fetchServiceReportBigQuery({
  startDate,
  endDate,
  regionQuery,
  routeQuery,
  customerTypeQuery,
  staffType,
  staffName,
  technicianName,
  complaintType,
  serviceStatus,
  coolerCategory,
  standbyStatus,
  productName,
  productCategory,
  location,
  buildingName,
  buildingNumber,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
  isIndividual = false,
  exactMatch = false,
}) {
  const currentPage = Math.max(0, toInt(page, 0));
  const limit = Math.max(1, toInt(pageSize, 50));
  const offset = currentPage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  const timestampLimit = "2020-01-01 00:00:00 UTC";

  // 1. DATE RANGE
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

      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      dynamicFilters += ` AND (
        (JSON_VALUE(data, '$.CREATED_DATE_MILLIS') IS NOT NULL AND 
         CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) >= @startMillis AND 
         CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) <= @endMillis)
        OR
        (JSON_VALUE(data, '$.CREATED_AT._seconds') IS NOT NULL AND 
         CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) >= @startTimestampSeconds AND 
         CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) <= @endTimestampSeconds)
        OR 
        (JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') IS NOT NULL AND 
         CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64) >= @startTimestampSeconds AND 
         CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64) <= @endTimestampSeconds)
        OR
        (JSON_VALUE(data, '$.DATE') IS NOT NULL AND 
         JSON_VALUE(data, '$.DATE') >= @startDateStr AND 
         JSON_VALUE(data, '$.DATE') <= @endDateStr)
      )`;

      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
      queryParams.startTimestampSeconds = startTimestampSeconds;
      queryParams.endTimestampSeconds = endTimestampSeconds;
      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
    }
  }

  // 2. REGION
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.REGION') = @regionQuery OR JSON_VALUE(data, '$.CUSTOMER_REGION') = @regionQuery)";
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. ROUTE
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR JSON_VALUE(data, '$.ROUTE') = @routeQuery)";
    queryParams.routeQuery = routeQuery.trim();
  }

  // 4. CUSTOMER TYPE
  if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.CUSTOMER_TYPE') = @customerTypeQuery OR JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = @customerTypeQuery)";
    queryParams.customerTypeQuery = customerTypeQuery.trim();
  }

  // 5. STAFF TYPE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    dynamicFilters += " AND (UPPER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = @staffType OR UPPER(JSON_VALUE(data, '$.ROLE')) = @staffType)";
    queryParams.staffType = staffType.trim().toUpperCase();
  }

  // 6. STAFF NAME / SALESMAN
  if (staffName && staffName !== "Staff" && staffName !== "All" && staffName.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.PICKED_UP_BY') = @staffName OR JSON_VALUE(data, '$.ADDED_ADMIN_NAME') = @staffName OR JSON_VALUE(data, '$.SALES_MAN') = @staffName)";
    queryParams.staffName = staffName.trim();
  }

  // 7. TECHNICIAN NAME
  if (technicianName && technicianName !== "Technician" && technicianName !== "All" && technicianName.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.SERVICED_USER_NAME') = @technicianName OR JSON_VALUE(data, '$.IN_PROGRESS_USER_NAME') = @technicianName)";
    queryParams.technicianName = technicianName.trim();
  }

  // 8. COMPLAINT / ISSUE TYPE
  if (complaintType && complaintType !== "Complaint Type" && complaintType !== "Complaint" && complaintType !== "All" && complaintType.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.MAIN_ISSUE') = @complaintType OR JSON_VALUE(data, '$.COMPLAINT_TITLE') = @complaintType OR LOWER(JSON_VALUE(data, '$.COMPLAINT_BRIEF')) LIKE @complaintTypePattern)";
    queryParams.complaintType = complaintType.trim();
    queryParams.complaintTypePattern = `%${complaintType.trim().toLowerCase()}%`;
  }

  // 9. SERVICE STATUS
  if (serviceStatus && serviceStatus !== "Service Status" && serviceStatus !== "Status" && serviceStatus !== "All" && serviceStatus.trim().length > 0) {
    dynamicFilters += " AND (UPPER(JSON_VALUE(data, '$.REQUEST_STATUS')) = @serviceStatus OR UPPER(JSON_VALUE(data, '$.STATUS')) = @serviceStatus OR UPPER(JSON_VALUE(data, '$.CALL_TYPE_STATUS')) = @serviceStatus)";
    queryParams.serviceStatus = serviceStatus.trim().toUpperCase();
  }

  // 10. COOLER CATEGORY / PRODUCT CATEGORY
  const cat = coolerCategory || productCategory;
  if (cat && cat !== "Category" && cat !== "Cooler Category" && cat !== "All" && cat.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.PRODUCTS.PRODUCT_CATEGORY_NAME') = @coolerCategory OR JSON_VALUE(data, '$.PRODUCT_CATEGORY_NAME') = @coolerCategory OR JSON_VALUE(data, '$.PRODUCTS.CATEGORY') = @coolerCategory OR JSON_VALUE(data, '$.PRODUCTS.SALE_TYPE') = @coolerCategory OR JSON_VALUE(data, '$.PRODUCTS.PRODUCT_NAME') = @coolerCategory)";
    queryParams.coolerCategory = cat.trim();
  }

  // 11. STANDBY STATUS
  if (standbyStatus && standbyStatus !== "Standby Status" && standbyStatus !== "All" && standbyStatus.trim().length > 0) {
    const cleanStandby = standbyStatus.trim();
    if (cleanStandby.toLowerCase() === "yes" || cleanStandby.toLowerCase() === "standby provided" || cleanStandby.toLowerCase() === "standby") {
      dynamicFilters += " AND (JSON_VALUE(data, '$.OUT_SIDE_COOLER_STATUS') IS NOT NULL OR UPPER(JSON_VALUE(data, '$.REQUEST_STATUS')) LIKE '%STANDBY%' OR UPPER(JSON_VALUE(data, '$.OUT_SIDE_COOLER')) = 'YES')";
    } else if (cleanStandby.toLowerCase() === "no" || cleanStandby.toLowerCase() === "no standby") {
      dynamicFilters += " AND (JSON_VALUE(data, '$.OUT_SIDE_COOLER_STATUS') IS NULL AND (UPPER(JSON_VALUE(data, '$.REQUEST_STATUS')) NOT LIKE '%STANDBY%' OR JSON_VALUE(data, '$.REQUEST_STATUS') IS NULL))";
    } else {
      dynamicFilters += " AND (UPPER(JSON_VALUE(data, '$.OUT_SIDE_COOLER_STATUS')) = @standbyStatus OR UPPER(JSON_VALUE(data, '$.REQUEST_STATUS')) = @standbyStatus OR UPPER(JSON_VALUE(data, '$.OUT_SIDE_COOLER')) = @standbyStatus)";
      queryParams.standbyStatus = cleanStandby.toUpperCase();
    }
  }

  // 12. PRODUCT NAME
  if (productName && productName !== "Product" && productName !== "All" && productName.trim().length > 0) {
    dynamicFilters += " AND (JSON_VALUE(data, '$.PRODUCTS.PRODUCT_NAME') = @productName OR JSON_VALUE(data, '$.PRODUCT_NAME') = @productName)";
    queryParams.productName = productName.trim();
  }

  // 13. LOCATION
  if (location && location.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @locationPattern";
    queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
  }

  // 14. BUILDING NAME
  if (buildingName && buildingName.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @buildingNamePattern";
    queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
  }

  // 15. BUILDING NUMBER
  if (buildingNumber && buildingNumber.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @buildingNumberPattern";
    queryParams.buildingNumberPattern = `%${buildingNumber.trim().toLowerCase()}%`;
  }

  // 16. SEARCH QUERY / INDIVIDUAL
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    if (isIndividual || exactMatch) {
      dynamicFilters += ` AND (
        LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.SERIAL_NUMBER')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.PRODUCTS.SERIAL_NUMBER')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.SERVICE_REQUEST_ID')) = @exactQuery OR
        LOWER(JSON_VALUE(data, '$.ORDER_NUMBER')) = @exactQuery
      )`;
      queryParams.exactQuery = cleanQuery;
    } else {
      dynamicFilters += ` AND (
        LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.SERIAL_NUMBER')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.PRODUCTS.SERIAL_NUMBER')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.PRODUCTS.PRODUCT_NAME')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.SERVICE_REQUEST_ID')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.ORDER_NUMBER')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.MAIN_ISSUE')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.COMPLAINT_BRIEF')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
        LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern OR
        EXISTS(
          SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SEARCHABLE_FIELD')) AS sf
          WHERE LOWER(JSON_VALUE(sf)) LIKE @queryPattern
        )
      )`;
      queryParams.queryPattern = `%${cleanQuery}%`;
    }
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestServiceRequests AS (
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_SERVICE_REQUEST}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND (
          JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
          JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL OR
          JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL OR
          JSON_VALUE(data, '$.SERVICE_REQUEST_ID') IS NOT NULL
        )
        ${dynamicFilters}
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    ),
    TotalCount AS (
      SELECT COUNT(1) AS total_count FROM LatestServiceRequests
    )
    SELECT 
      L.document_id,
      L.data,
      T.total_count
    FROM LatestServiceRequests L
    CROSS JOIN TotalCount T
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_DATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_AT._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(L.data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64) * 1000,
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
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing service request row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport && offset > 0) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_SERVICE_REQUEST}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND (
            JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
            JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL OR
            JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL OR
            JSON_VALUE(data, '$.SERVICE_REQUEST_ID') IS NOT NULL
          )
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

module.exports = fetchServiceReportBigQuery;
