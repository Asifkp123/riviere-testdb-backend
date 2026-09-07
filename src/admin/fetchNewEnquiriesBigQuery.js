const { bigquery: defaultBigQuery } = require("../bigquery");

const T_ENQUIRIES = "`riviere-a1ff4.ENQUIRIES.ENQUIRIES_raw_changelog`";

async function fetchNewEnquiriesBigQuery(arg1, arg2) {
  let bigquery = defaultBigQuery;
  let filters = {};

  if (arg1 && typeof arg1.query === 'function') {
    bigquery = arg1;
    filters = arg2 || {};
  } else if (arg1 && typeof arg1 === 'object') {
    filters = arg1;
    if (arg2 && typeof arg2.query === 'function') {
      bigquery = arg2;
    }
  }

  const {
    limit = 50,
    currentPage = 1,
    fromDate,
    toDate,
    startDate,
    endDate,
    rQuery,
    routeQuery,
    routeNumber,
    route,
    sName,
    staffName,
    salesExecutiveQuery,
    regionQuery,
    region,
    foc,
    mFoc,
    customerTypeQuery,
    customerType,
    staffType,
    fromPetBottle,
    isPetBottleCustomer,
    fromPetBottleFoc,
    isPetBottleFoc,
    petBottleFocQty,
    oneTimeCustomer,
    enquiryStatus,
    status,
    statusQuery,
    customerName,
    customerNameQuery,
    buildingName,
    buildingNameQuery,
    buildingNumber,
    buildingNumberQuery,
    locationQuery,
    location,
    queryText,
    addedByType,
    isExport = false,
  } = filters;

  const effectiveFromDate = fromDate || startDate;
  const effectiveToDate = toDate || endDate;
  const effectiveRegion = regionQuery || region;
  const effectiveRoute = rQuery || routeQuery || routeNumber || route;
  const effectiveCustomerType = customerTypeQuery || customerType;
  const effectiveStaffName = sName || staffName || salesExecutiveQuery;
  const effectiveLocation = locationQuery || location;
  const effectiveCustomerName = customerName || customerNameQuery;
  const effectiveStatus = enquiryStatus || status || statusQuery;
  const effectivePetBottle = fromPetBottle || isPetBottleCustomer;
  const effectivePetBottleFoc = fromPetBottleFoc || isPetBottleFoc;
  const effectiveBuildingName = buildingName || buildingNameQuery;
  const effectiveBuildingNumber = buildingNumber || buildingNumberQuery;
  const effectiveStaffType = staffType || addedByType;

  console.log("========== fetchNewEnquiriesBigQuery ==========");
  console.log("Filters received:", JSON.stringify(filters));

  const offset = (currentPage - 1) * limit;
  const timestampLimit = "2024-01-01 00:00:00 UTC";

  let dynamicFilters = "";
  const queryParams = {
    limit: limit,
    offset: offset,
  };

  // 1. DATE RANGE
  if (effectiveFromDate && effectiveToDate) {
    const startObj = new Date(effectiveFromDate);
    const endObj = new Date(effectiveToDate);
    if (!isNaN(startObj.getTime()) && !isNaN(endObj.getTime())) {
      startObj.setHours(0, 0, 0, 0);
      endObj.setHours(23, 59, 59, 999);
      const startMs = startObj.getTime();
      const endMs = endObj.getTime();

      queryParams.startTimestampMs = startMs;
      queryParams.endTimestampMs = endMs;
      queryParams.startTimestampSeconds = Math.floor(startMs / 1000);
      queryParams.endTimestampSeconds = Math.floor(endMs / 1000);

      dynamicFilters += ` AND (
        (SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64) >= @startTimestampMs AND 
         SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64) <= @endTimestampMs) OR
        (SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64) <= @endTimestampSeconds) OR
        (SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startTimestampMs AND 
         SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endTimestampMs) OR
        (SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) >= @startTimestampMs AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) <= @endTimestampMs) OR
        (JSON_VALUE(data, '$.ENQUIRY_DATE') IS NULL AND JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') IS NULL AND
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) >= @startTimestampSeconds AND 
         SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) <= @endTimestampSeconds)
      )`;
    }
  }

  // 2. REGION
  if (effectiveRegion && effectiveRegion !== "Region" && effectiveRegion !== "All" && effectiveRegion.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.REGION')) = LOWER(@regionQuery) OR
      LOWER(JSON_VALUE(data, '$.region')) = LOWER(@regionQuery)
    )`;
    queryParams.regionQuery = effectiveRegion.trim();
  }

  // 3. ROUTE
  if (effectiveRoute && effectiveRoute !== "Route" && effectiveRoute !== "All" && effectiveRoute.trim().length > 0) {
    dynamicFilters += ` AND (
      JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
      JSON_VALUE(data, '$.ROUTE') = @routeQuery OR
      JSON_VALUE(data, '$.route') = @routeQuery
    )`;
    queryParams.routeQuery = effectiveRoute.trim();
  }

  // 4. CUSTOMER TYPE / CATEGORY
  if (effectiveCustomerType && effectiveCustomerType !== "Customer Type" && effectiveCustomerType !== "All" && effectiveCustomerType.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerTypeQuery) OR
      LOWER(JSON_VALUE(data, '$.customerType')) = LOWER(@customerTypeQuery)
    )`;
    queryParams.customerTypeQuery = effectiveCustomerType.trim();
  }

  // 5. STAFF TYPE
  if (effectiveStaffType && effectiveStaffType !== "Staff Type" && effectiveStaffType !== "All" && effectiveStaffType.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = LOWER(@staffType) OR
      LOWER(JSON_VALUE(data, '$.staff')) = LOWER(@staffType) OR
      EXISTS(
        SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ADDED_ADMIN_TYPE')) AS st
        WHERE LOWER(TRIM(CAST(st AS STRING), '"')) = LOWER(@staffType)
      )
    )`;
    queryParams.staffType = effectiveStaffType.trim();
  }

  // 6. STAFF NAME / SALES EXECUTIVE
  if (effectiveStaffName && effectiveStaffName !== "Staff Name" && effectiveStaffName !== "All" && effectiveStaffName.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.salesExecutive')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.STAFF_NAME')) = LOWER(@staffName) OR
      LOWER(JSON_VALUE(data, '$.staffName')) = LOWER(@staffName)
    )`;
    queryParams.staffName = effectiveStaffName.trim();
  }

  // 7. LOCATION
  if (effectiveLocation && effectiveLocation !== "All" && effectiveLocation.trim().length > 0) {
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.LOCATION')) = LOWER(@locationQuery) OR
      LOWER(JSON_VALUE(data, '$.BUILDING_LOCATION')) = LOWER(@locationQuery)
    )`;
    queryParams.locationQuery = effectiveLocation.trim();
  }

  // 8. CUSTOMER NAME
  if (effectiveCustomerName && effectiveCustomerName !== "All" && effectiveCustomerName.trim().length > 0) {
    dynamicFilters += ` AND LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @customerNamePattern`;
    queryParams.customerNamePattern = `%${effectiveCustomerName.trim().toLowerCase()}%`;
  }

  // 9. BUILDING NAME
  if (effectiveBuildingName && effectiveBuildingName !== "All" && effectiveBuildingName.trim().length > 0) {
    dynamicFilters += ` AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) = LOWER(@buildingName)`;
    queryParams.buildingName = effectiveBuildingName.trim();
  }

  // 10. BUILDING NUMBER
  if (effectiveBuildingNumber && effectiveBuildingNumber !== "All" && effectiveBuildingNumber.trim().length > 0) {
    dynamicFilters += ` AND LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) = LOWER(@buildingNumber)`;
    queryParams.buildingNumber = effectiveBuildingNumber.trim();
  }

  // 11. ENQUIRY STATUS
  if (effectiveStatus && effectiveStatus !== "All" && effectiveStatus.trim().length > 0) {
    const normStatus = effectiveStatus.trim().toUpperCase();
    if (normStatus === "SALED" || normStatus === "SALE") {
      dynamicFilters += ` AND (UPPER(TRIM(JSON_VALUE(data, '$.ENQUIRY_STATUS'))) = 'SALE' OR UPPER(TRIM(JSON_VALUE(data, '$.ENQUIRY_STATUS'))) = 'SALED')`;
    } else {
      dynamicFilters += ` AND UPPER(TRIM(JSON_VALUE(data, '$.ENQUIRY_STATUS'))) = @enquiryStatus`;
      queryParams.enquiryStatus = normStatus;
    }
  }

  // 12. ONE TIME CUSTOMER
  if (oneTimeCustomer === "Yes" || oneTimeCustomer === "YES" || oneTimeCustomer === true || oneTimeCustomer === "true") {
    dynamicFilters += ` AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ONE_TIME_CUSTOMER'), ''))) = 'YES'`;
  }

  // 13. PET BOTTLE CUSTOMER
  if (effectivePetBottle === "Yes" || effectivePetBottle === "YES" || effectivePetBottle === true || effectivePetBottle === "true") {
    dynamicFilters += ` AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), ''))) = 'YES'`;
  }

  // 14. PET BOTTLE FOC
  if (petBottleFocQty && petBottleFocQty !== "" && petBottleFocQty !== "All") {
    dynamicFilters += ` AND (
      COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS')))) AS k
        WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
          AND (
            COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
            OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].FOC), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
          )
      ) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_QUERY_ARRAY(data, '$.PRODUCTS')) AS p
        WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
          AND (
            COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
            OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
          )
      )
    )`;
    queryParams.petBottleFocQty = String(petBottleFocQty);
  } else if (effectivePetBottleFoc === "Yes" || effectivePetBottleFoc === "YES" || effectivePetBottleFoc === true || effectivePetBottleFoc === "true" || effectivePetBottleFoc === "All") {
    dynamicFilters += ` AND (
      COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) > 0 OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS')))) AS k
        WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
          AND (
            COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) > 0
            OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(data, '$.PRODUCTS'))[k].FOC), 0) > 0
          )
      ) OR
      EXISTS (
        SELECT 1 
        FROM UNNEST(JSON_QUERY_ARRAY(data, '$.PRODUCTS')) AS p
        WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
          AND (
            COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) > 0
            OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) > 0
          )
      )
    )`;
  }

  // 15. FOC
  if (foc && foc !== "FOC") {
    if (foc === "All" || foc === "true" || foc === true) {
      dynamicFilters += ` AND COALESCE(SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS INT64), 0) > 0`;
    } else {
      dynamicFilters += ` AND (
        JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') = @focVal OR
        SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS INT64) = SAFE_CAST(@focVal AS INT64)
      )`;
      queryParams.focVal = String(foc);
    }
  }

  // 16. MFOC
  if (mFoc && mFoc !== "MFOC") {
    if (mFoc === "All" || mFoc === "true" || mFoc === true) {
      dynamicFilters += ` AND COALESCE(SAFE_CAST(JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES') AS INT64), 0) > 0`;
    } else {
      dynamicFilters += ` AND (
        JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES') = @mFocVal OR
        SAFE_CAST(JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES') AS INT64) = SAFE_CAST(@mFocVal AS INT64)
      )`;
      queryParams.mFocVal = String(mFoc);
    }
  }

  // 17. SEARCH / QUERY TEXT
  if (queryText && queryText.trim().length > 0) {
    const q = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @searchPattern OR
      LOWER(JSON_VALUE(data, '$.ENQUIRY_ID')) LIKE @searchPattern OR
      LOWER(document_name) LIKE @searchPattern
    )`;
    queryParams.searchPattern = `%${q}%`;
  }

  const paginationClause = isExport
    ? ""
    : "LIMIT @limit OFFSET @offset";

  const query = `
    WITH LatestEnquiries AS (
      SELECT
        document_name,
        ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)] AS document_id,
        ARRAY_AGG(
          STRUCT(data, operation, timestamp)
          ORDER BY timestamp DESC
          LIMIT 1
        )[OFFSET(0)] as latest
      FROM ${T_ENQUIRIES}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
      GROUP BY document_name
    ),
    Base AS (
      SELECT
        document_id,
        latest.data as data,
        latest.operation as operation
      FROM LatestEnquiries    
    ),
    Filtered AS (
      SELECT
        document_id,
        data
      FROM Base
      WHERE operation != 'DELETE'
        ${dynamicFilters}
    ),
    TotalCount AS (
      SELECT COUNT(1) AS total_count FROM Filtered
    )
    SELECT
      F.document_id,
      F.data,
      T.total_count
    FROM Filtered F
    CROSS JOIN TotalCount T
    ORDER BY COALESCE(
      SAFE_CAST(JSON_VALUE(F.data, '$.ENQUIRY_DATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(F.data, '$.ENQUIRY_DATE._seconds') AS INT64) * 1000,
      SAFE_CAST(JSON_VALUE(F.data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(F.data, '$.CREATED_AT_MILLIS') AS INT64),
      SAFE_CAST(JSON_VALUE(F.data, '$.CREATED_AT._seconds') AS INT64) * 1000,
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
      console.error("Error parsing enquiry row JSON: ", e);
    }
  }

  if (rows.length === 0 && !isExport) {
    const countQuery = `
      SELECT COUNT(1) AS total_count
      FROM (
        SELECT 1
        FROM ${T_ENQUIRIES}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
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
    totalCount: totalCount,
    totalPages: totalPages,
    currentPage: currentPage,
    pageSize: limit,
  };
}

module.exports = fetchNewEnquiriesBigQuery;
module.exports.fetchNewEnquiriesBigQuery = fetchNewEnquiriesBigQuery;
