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
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string|Date} [params.createdStartDate]
 * @param {string|Date} [params.createdEndDate]
 * @param {string|Date} [params.purchaseStartDate]
 * @param {string|Date} [params.purchaseEndDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDay]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string|boolean} [params.consumptionStatus]
 * @param {string|number} [params.consumptionBottle]
 * @param {string|number} [params.dsrBottles]
 * @param {string|number} [params.price]
 * @param {string} [params.fromPetBottle]
 * @param {string} [params.fromPetBottleFoc]
 * @param {string|number} [params.petBottleFocQty]
 * @param {string} [params.foc]
 * @param {string|number} [params.focQty]
 * @param {string} [params.mFoc]
 * @param {string|number} [params.mFocQty]
 * @param {string} [params.productCategory]
 * @param {string} [params.productName]
 * @param {string} [params.location]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchCustomerConsumptionBigQuery({
    startDate,
    endDate,
    createdStartDate,
    createdEndDate,
    purchaseStartDate,
    purchaseEndDate,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDay,
    staffType,
    staffName,
    consumptionStatus,
    consumptionBottle,
    dsrBottles,
    price,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    foc,
    focQty,
    mFoc,
    mFocQty,
    productCategory,
    productName,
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
    console.log("========== fetchCustomerConsumptionBigQuery (Complete Filters) ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    let timestampLimit = "2020-01-01 00:00:00 UTC";

    // 1. DATE RANGE (BILL / CONSUMPTION DATE)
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

            const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
            timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;
            queryParams.startTimestampSeconds = startTimestampSeconds;
            queryParams.endTimestampSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
              OR 
              (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
            )`;
        }
    }

    // 2. CREATED DATE RANGE
    if (createdStartDate && createdEndDate) {
        const cStart = toDateObj(createdStartDate);
        const cEnd = toDateObj(createdEndDate);
        if (cStart && cEnd) {
            const cStartMillis = new Date(cStart.getFullYear(), cStart.getMonth(), cStart.getDate(), 0, 0, 0, 0).getTime();
            const cEndMillis = new Date(cEnd.getFullYear(), cEnd.getMonth(), cEnd.getDate(), 23, 59, 59, 999).getTime();
            queryParams.cStartMillis = cStartMillis;
            queryParams.cEndMillis = cEndMillis;
            queryParams.cStartSecs = Math.floor(cStartMillis / 1000);
            queryParams.cEndSecs = Math.floor(cEndMillis / 1000);
            queryParams.cStartDay = `${cStart.getFullYear()}-${String(cStart.getMonth() + 1).padStart(2, "0")}-${String(cStart.getDate()).padStart(2, "0")} 00:00:00`;
            queryParams.cEndDay = `${cEnd.getFullYear()}-${String(cEnd.getMonth() + 1).padStart(2, "0")}-${String(cEnd.getDate()).padStart(2, "0")} 23:59:59`;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE_MILLIS') AS INT64) >= @cStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE_MILLIS') AS INT64) <= @cEndMillis)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE._seconds') AS INT64) >= @cStartSecs AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE._seconds') AS INT64) <= @cEndSecs)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE') >= @cStartDay AND 
               JSON_VALUE(data, '$.CUSTOMER_CREATED_DATE') <= @cEndDay)
              OR
              (JSON_VALUE(data, '$.CREATED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) >= @cStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) <= @cEndMillis)
              OR
              (JSON_VALUE(data, '$.CREATED_AT_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) >= @cStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64) <= @cEndMillis)
              OR
              (JSON_VALUE(data, '$.CREATED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) >= @cStartSecs AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) <= @cEndSecs)
            )`;
        }
    }

    // 3. PURCHASE DATE RANGE
    if (purchaseStartDate && purchaseEndDate) {
        const pStart = toDateObj(purchaseStartDate);
        const pEnd = toDateObj(purchaseEndDate);
        if (pStart && pEnd) {
            const pStartMillis = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate(), 0, 0, 0, 0).getTime();
            const pEndMillis = new Date(pEnd.getFullYear(), pEnd.getMonth(), pEnd.getDate(), 23, 59, 59, 999).getTime();
            queryParams.pStartMillis = pStartMillis;
            queryParams.pEndMillis = pEndMillis;
            queryParams.pStartSecs = Math.floor(pStartMillis / 1000);
            queryParams.pEndSecs = Math.floor(pEndMillis / 1000);

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.PURCHASE_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE_MILLIS') AS INT64) >= @pStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE_MILLIS') AS INT64) <= @pEndMillis)
              OR
              (JSON_VALUE(data, '$.PURCHASE_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE._seconds') AS INT64) >= @pStartSecs AND 
               SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE._seconds') AS INT64) <= @pEndSecs)
            )`;
        }
    }

    // 4. ROUTE
    if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                WHERE JSON_VALUE(r) = @routeQuery
            )
        )`;
        queryParams.routeQuery = routeQuery.trim();
    }

    // 5. REGION
    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.REGION') = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    // 6. CUSTOMER TYPE
    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = @customerTypeQuery";
        queryParams.customerTypeQuery = customerTypeQuery.trim();
    }

    // 7. STAFF TYPE
    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.ADDED_ADMIN_TYPE') = @staffType";
        queryParams.staffType = staffType.trim();
    }

    // 8. SELECT STAFF
    if (staffName && staffName.trim().length > 0) {
        dynamicFilters += " AND (JSON_VALUE(data, '$.ADDED_BY_NAME') = @staffName OR JSON_VALUE(data, '$.CUSTOMER_NAME') = @staffName)";
        queryParams.staffName = staffName.trim();
    }

    // 9. SERVICE DAY
    if (serviceDay && serviceDay !== "Service Day" && serviceDay.trim().length > 0) {
        dynamicFilters += ` AND EXISTS(
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
            WHERE JSON_VALUE(day) = @serviceDay
        )`;
        queryParams.serviceDay = serviceDay.trim();
    }

    // 10. LOCATION
    if (location && location.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.STREET_NAME')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.ADDRESS')) LIKE @locationPattern
        )`;
        queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
    }

    // 11. BUILDING NAME
    if (buildingName && buildingName.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @buildingNamePattern";
        queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
    }

    // 12. BUILDING NUMBER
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

    // 13. CONSUMPTION STATUS
    if (consumptionStatus === true || consumptionStatus === "true" || consumptionStatus === "LOW") {
        dynamicFilters += " AND JSON_VALUE(data, '$.CONSUMPTION_STATUS') = 'LOW'";
    }

    // 14. CONSUMPTION BOTTLE
    if (consumptionBottle && String(consumptionBottle).trim().length > 0) {
        const cBottleVal = parseInt(consumptionBottle, 10);
        if (!isNaN(cBottleVal)) {
            dynamicFilters += ` AND (
              SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS INT64) = @cBottleVal OR
              SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.TOTAL_COUNT') AS INT64) = @cBottleVal
            )`;
            queryParams.cBottleVal = cBottleVal;
        }
    }

    // 15. DSR BOTTLES
    if (dsrBottles && String(dsrBottles).trim().length > 0) {
        const dsrVal = parseInt(dsrBottles, 10);
        if (!isNaN(dsrVal)) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64) = @dsrVal";
            queryParams.dsrVal = dsrVal;
        }
    }

    // 16. PRICE
    if (price && String(price).trim().length > 0) {
        const priceVal = parseFloat(price);
        if (!isNaN(priceVal)) {
            dynamicFilters += " AND SAFE_CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64) = @priceVal";
            queryParams.priceVal = priceVal;
        }
    }

    // 17. PET BOTTLE CUSTOMER
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
        dynamicFilters += " AND JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER') = 'YES'";
    }

    // 18. PET BOTTLE FOC
    if (petBottleFocQty && String(petBottleFocQty).trim().length > 0 && !isNaN(parseInt(petBottleFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) = @petFocQty";
        queryParams.petFocQty = parseInt(petBottleFocQty, 10);
    } else if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) > 0";
    }

    // 19. FOC & FOC QTY
    if (focQty && String(focQty).trim().length > 0 && !isNaN(parseInt(focQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC_BOTTLES'), '0') AS INT64) = @focQtyVal";
        queryParams.focQtyVal = parseInt(focQty, 10);
    } else if (foc === "FOC" || foc === true || foc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC_BOTTLES'), '0') AS INT64) > 0";
    } else if (foc && foc !== "FOC" && foc !== "All" && !isNaN(parseInt(foc, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.FOC_BOTTLES'), '0') AS INT64) = @focVal";
        queryParams.focVal = parseInt(foc, 10);
    }

    // 20. MFOC & MFOC QTY
    if (mFocQty && String(mFocQty).trim().length > 0 && !isNaN(parseInt(mFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC_BOTTLES'), '0') AS INT64) = @mFocQtyVal";
        queryParams.mFocQtyVal = parseInt(mFocQty, 10);
    } else if (mFoc === "MFOC" || mFoc === true || mFoc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC_BOTTLES'), '0') AS INT64) > 0";
    } else if (mFoc && mFoc !== "MFOC" && mFoc !== "All" && !isNaN(parseInt(mFoc, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.M_FOC_BOTTLES'), '0') AS INT64) = @mFocVal";
        queryParams.mFocVal = parseInt(mFoc, 10);
    }

    // 21. PRODUCT CATEGORY & PRODUCT NAME (Facility & Sale)
    if (productCategory && productCategory !== "Product" && productCategory !== "All") {
        if (productCategory === "Coupon") {
            dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.COUPON_COUNT'), '0') AS INT64) > 0";
        } else if (productCategory.toLowerCase().includes("facility")) {
            dynamicFilters += " AND (JSON_VALUE(data, '$.AGREEMENT_TYPE') = 'FACILITY' OR JSON_VALUE(data, '$.SERVICE_AGREEMENT_TYPE') = 'Facility')";
        } else if (productCategory.toLowerCase().includes("sale") || productCategory.toLowerCase().includes("deposit")) {
            dynamicFilters += " AND (JSON_VALUE(data, '$.AGREEMENT_TYPE') = 'DEPOSIT' OR JSON_VALUE(data, '$.SERVICE_AGREEMENT_TYPE') = 'Sale' OR JSON_VALUE(data, '$.SERVICE_AGREEMENT_TYPE') = 'Deposit')";
        } else {
            dynamicFilters += ` AND EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCT_CATEGORIES')) AS cat 
                WHERE JSON_VALUE(cat) = @productCategory
            )`;
            queryParams.productCategory = productCategory.trim();
        }
    }

    if (productName && productName.trim().length > 0) {
        dynamicFilters += ` AND (
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCT_IDS')) AS p 
                WHERE JSON_VALUE(p) = @productName
            ) OR
            JSON_EXTRACT(data, CONCAT('$.PRODUCTS.', @productName)) IS NOT NULL OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCTS')) AS pr 
                WHERE LOWER(JSON_VALUE(pr, '$.name')) = LOWER(@productName)
            )
        )`;
        queryParams.productName = productName.trim();
    }

    // 22. TEXT SEARCH / INDIVIDUAL EXACT SEARCH (ID, Code, Name, Number, Phone, Bill)
    if (queryText && queryText.trim().length > 0) {
        const cleanQuery = queryText.trim().toLowerCase();
        if (isIndividual || exactMatch) {
            dynamicFilters += ` AND (
                LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) = @exactQuery OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) = @exactQuery OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) = @exactQuery OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) = @exactQuery OR
                LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) = @exactQuery
            )`;
            queryParams.exactQuery = cleanQuery;
        } else {
            dynamicFilters += ` AND (
                LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.BILL_NUMBER')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern
            )`;
            queryParams.queryPattern = `%${cleanQuery}%`;
        }
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      WITH LatestBills AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${T_BILLS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND JSON_VALUE(data, '$.STATUS') = 'COMPLETED'
          AND (
            JSON_VALUE(data, '$.TYPE') IS NULL OR 
            JSON_VALUE(data, '$.TYPE') NOT IN ('EXCESS_TRANSFER', 'TRANSFER', 'CASH_DEPOSIT')
          )
          AND (
            JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
            JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL
          )
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestBills
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestBills L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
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
            console.error("Error parsing bill row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT 1
            FROM ${T_BILLS}
            WHERE timestamp >= TIMESTAMP('${timestampLimit}')
              AND JSON_VALUE(data, '$.STATUS') = 'COMPLETED'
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

module.exports = fetchCustomerConsumptionBigQuery;
