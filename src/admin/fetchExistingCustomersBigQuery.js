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
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.CUSTOMERS_raw_latest\``;

/**
 * Fetch Existing Customers with BigQuery filtering, search, and pagination.
 *
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDay]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.salesExecutiveQuery]
 * @param {string|number} [params.dsrBottles]
 * @param {string|number} [params.price]
 * @param {string} [params.fromPetBottle]
 * @param {string} [params.fromPetBottleFoc]
 * @param {string|number} [params.petBottleFocQty]
 * @param {string} [params.foc]
 * @param {string|number} [params.focQty]
 * @param {string} [params.mFoc]
 * @param {string|number} [params.mFocQty]
 * @param {string} [params.productQuery]
 * @param {string} [params.location]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.statusQuery]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchExistingCustomersBigQuery({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDay,
    staffType,
    staffName,
    salesExecutiveQuery,
    dsrBottles,
    price,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    foc,
    focQty,
    mFoc,
    mFocQty,
    productQuery,
    location,
    buildingName,
    buildingNumber,
    statusQuery,
    queryText,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    console.log("========== fetchExistingCustomersBigQuery ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // 1. DATE RANGE (ADDED_DATE / CREATED_DATE)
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

            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;
            queryParams.startTimestampSeconds = startTimestampSeconds;
            queryParams.endTimestampSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.ADDED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay AND 
               JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay)
              OR 
              (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
            )`;
        }
    }

    // 2. REGION
    if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.REGION')) = LOWER(@regionQuery)";
        queryParams.regionQuery = regionQuery.trim();
    }

    // 3. ROUTE
    if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                WHERE JSON_VALUE(r) = @routeQuery
            )
        )`;
        queryParams.routeQuery = routeQuery.trim();
    }

    // 4. CUSTOMER TYPE
    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerTypeQuery)";
        queryParams.customerTypeQuery = customerTypeQuery.trim();
    }

    // 5. SERVICE DAY
    if (serviceDay && serviceDay !== "Service Day" && serviceDay !== "All" && serviceDay.trim().length > 0) {
        dynamicFilters += ` AND EXISTS(
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
            WHERE LOWER(JSON_VALUE(day)) = LOWER(@serviceDay)
        )`;
        queryParams.serviceDay = serviceDay.trim();
    }

    // 6. STAFF TYPE
    if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
        const lower = staffType.trim().toLowerCase();
        if (lower === "sales man" || lower === "salesman") {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('salesman', 'sales man')";
        } else if (lower === "sales executive" || lower === "salesexecutive") {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('salesexecutive', 'sales executive')";
        } else if (lower === "driver") {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = 'driver'";
        } else if (lower === "customer care" || lower === "customercare") {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('customer care', 'customercare')";
        } else {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = LOWER(@staffType)";
            queryParams.staffType = staffType.trim();
        }
    }

    // 7. STAFF NAME / SALES EXECUTIVE
    const effectiveStaff = staffName || salesExecutiveQuery;
    if (effectiveStaff && effectiveStaff !== "Staff" && effectiveStaff !== "All" && effectiveStaff.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = LOWER(@effectiveStaff) OR
            LOWER(JSON_VALUE(data, '$.SALES_EXECUTIVE')) = LOWER(@effectiveStaff) OR
            LOWER(JSON_VALUE(data, '$.SALESMAN')) = LOWER(@effectiveStaff)
        )`;
        queryParams.effectiveStaff = effectiveStaff.trim();
    }

    // 8. CUSTOMER STATUS (ACTIVE, INACTIVE, etc.)
    if (statusQuery && statusQuery !== "All" && statusQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.CUSTOMER_STATUS')) = LOWER(@statusQuery)";
        queryParams.statusQuery = statusQuery.trim();
    }

    // 9. DSR BOTTLES
    if (dsrBottles && String(dsrBottles).trim().length > 0) {
        const dsrVal = parseInt(dsrBottles, 10);
        if (!isNaN(dsrVal)) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64) = @dsrVal";
            queryParams.dsrVal = dsrVal;
        }
    }

    // 10. PRICE
    if (price && String(price).trim().length > 0) {
        const priceVal = parseFloat(price);
        if (!isNaN(priceVal)) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_PRICE') AS FLOAT64) = @priceVal";
            queryParams.priceVal = priceVal;
        }
    }

    // 11. LOCATION
    if (location && location.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.STREET_NAME')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.ADDRESS')) LIKE @locationPattern
        )`;
        queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
    }

    // 12. BUILDING NAME
    if (buildingName && buildingName.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @buildingNamePattern";
        queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
    }

    // 13. BUILDING NUMBER
    if (buildingNumber && buildingNumber.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.BUILDING_NUMBER') = @buildingNumber OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.BUILDING_NUMBER')) AS bn 
                WHERE JSON_VALUE(bn) = @buildingNumber
            )
        )`;
        queryParams.buildingNumber = buildingNumber.trim();
    }

    // 14. PET BOTTLE CUSTOMER
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
        dynamicFilters += " AND JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER') = 'YES'";
    }

    // 15. PET BOTTLE FOC
    if (petBottleFocQty && String(petBottleFocQty).trim().length > 0 && !isNaN(parseInt(petBottleFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) = @petFocQty";
        queryParams.petFocQty = parseInt(petBottleFocQty, 10);
    } else if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) > 0";
    }

    // 16. FOC & FOC QTY
    if (focQty && String(focQty).trim().length > 0 && !isNaN(parseInt(focQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC_BOTTLES'), '0') AS INT64) = @focQtyVal";
        queryParams.focQtyVal = parseInt(focQty, 10);
    } else if (foc === "FOC" || foc === true || foc === "true") {
        dynamicFilters += " AND (SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC_BOTTLES'), '0') AS INT64) > 0 OR SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC'), '0') AS INT64) > 0)";
    }

    // 17. MFOC & MFOC QTY
    if (mFocQty && String(mFocQty).trim().length > 0 && !isNaN(parseInt(mFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC_BOTTLES'), '0') AS INT64) = @mFocQtyVal";
        queryParams.mFocQtyVal = parseInt(mFocQty, 10);
    } else if (mFoc === "MFOC" || mFoc === true || mFoc === "true") {
        dynamicFilters += " AND (SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC_BOTTLES'), '0') AS INT64) > 0 OR SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC'), '0') AS INT64) > 0)";
    }

    // 18. PRODUCT FILTER (5 Gallon, Pet Bottle, Manual Pump, Hot & Cold Dispenser, Facility, Deposit)
    if (productQuery && productQuery !== "Product" && productQuery !== "All" && productQuery.trim().length > 0) {
        const prod = productQuery.trim().toLowerCase();
        if (prod.includes("5 gallon") || prod.includes("five gallon")) {
            dynamicFilters += ` AND (
                SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.TOTAL_COUNT') AS INT64) > 0 OR
                SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64) > 0
            )`;
        } else if (prod.includes("facility")) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.FACILITY') AS INT64) > 0";
        } else if (prod.includes("deposit")) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.DEPOSIT') AS INT64) > 0";
        } else if (prod.includes("pet bottle")) {
            dynamicFilters += ` AND (
                JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER') = 'YES' OR
                (JSON_EXTRACT(data, '$.PET_BOTTLE_PRODUCTS') IS NOT NULL AND JSON_EXTRACT(data, '$.PET_BOTTLE_PRODUCTS') != '{}')
            )`;
        } else if (prod.includes("dispenser") || prod.includes("hot & cool") || prod.includes("hot & cold")) {
            dynamicFilters += ` AND (
                SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.HOT_AND_COOL_DISPENSOR') AS INT64) > 0 OR
                SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.HOT_AND_COOL_DISPENSER') AS INT64) > 0
            )`;
        } else {
            dynamicFilters += ` AND (
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCT_NAMES')) AS pn 
                    WHERE LOWER(JSON_VALUE(pn)) LIKE @prodPattern
                ) OR
                JSON_EXTRACT(data, CONCAT('$.PRODUCTS.', @productQuery)) IS NOT NULL
            )`;
            queryParams.prodPattern = `%${prod}%`;
            queryParams.productQuery = productQuery.trim();
        }
    }

    // 19. TEXT SEARCH (Name, Phone, ID, Code, Building Name, Building Number, Location)
    if (queryText && queryText.trim().length > 0) {
        const cleanQuery = queryText.trim().toLowerCase();
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @queryPattern
        )`;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      WITH FilteredCustomers AS (
        SELECT 
          document_name,
          data
        FROM ${T_CUSTOMERS}
        WHERE (
            JSON_VALUE(data, '$.EXISTING_CUSTOMER') = 'YES' OR
            JSON_VALUE(data, '$.CUSTOMER_STATUS') = 'ACTIVE' OR
            JSON_VALUE(data, '$.CUSTOMER_STATUS') = 'INACTIVE'
          )
          ${dynamicFilters}
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM FilteredCustomers
      )
      SELECT 
        SPLIT(F.document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(F.document_name, '/')) - 1)] AS document_id,
        F.data,
        T.total_count
      FROM FilteredCustomers F
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(F.data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(F.data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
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
            console.error("Error parsing customer row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM ${T_CUSTOMERS}
          WHERE (
              JSON_VALUE(data, '$.EXISTING_CUSTOMER') = 'YES' OR
              JSON_VALUE(data, '$.CUSTOMER_STATUS') = 'ACTIVE' OR
              JSON_VALUE(data, '$.CUSTOMER_STATUS') = 'INACTIVE'
            )
            ${dynamicFilters}
        `;
        const [countRows] = await bigquery.query({
            query: countQuery,
            params: queryParams,
        });
        if (countRows.length > 0 && countRows[0].total_count) {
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

module.exports = { fetchExistingCustomersBigQuery };
