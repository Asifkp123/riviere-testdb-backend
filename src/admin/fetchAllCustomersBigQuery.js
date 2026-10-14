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
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.CUSTOMERS_raw_changelog\``;

/**
 * Fetch All Customers from BigQuery with full filtering and pagination
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string|Date} [params.fromDate]
 * @param {string|Date} [params.toDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.region]
 * @param {string} [params.routeNumber]
 * @param {string} [params.routeQuery]
 * @param {string} [params.route]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.customerCategory]
 * @param {string} [params.customerType]
 * @param {string} [params.statusQuery]
 * @param {string} [params.status]
 * @param {string|Array} [params.serviceDayQuery]
 * @param {string|Array} [params.serviceDay]
 * @param {string} [params.staffTypeQuery]
 * @param {string} [params.staffType]
 * @param {string} [params.salesExecutiveQuery]
 * @param {string} [params.staffName]
 * @param {string|number} [params.dsrBottlesQuery]
 * @param {string|number} [params.dsrBottles]
 * @param {string|number} [params.foc]
 * @param {string|number} [params.focQty]
 * @param {string|number} [params.mFoc]
 * @param {string|number} [params.mFocQty]
 * @param {string} [params.fromPetBottle]
 * @param {string} [params.fromPetBottleFoc]
 * @param {string|number} [params.petBottleFocQty]
 * @param {string} [params.fromWhere]
 * @param {string} [params.queryText]
 * @param {string} [params.searchTerm]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchAllCustomersBigQuery({
    startDate,
    endDate,
    fromDate,
    toDate,
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    route,
    customerTypeQuery,
    customerCategory,
    customerType,
    statusQuery,
    status,
    serviceDayQuery,
    serviceDay,
    staffTypeQuery,
    staffType,
    salesExecutiveQuery,
    staffName,
    dsrBottlesQuery,
    dsrBottles,
    foc,
    focQty,
    mFoc,
    mFocQty,
    fromPetBottle,
    fromPetBottleFoc,
    petBottleFocQty,
    fromWhere,
    queryText,
    searchTerm,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    console.log("========== fetchAllCustomersBigQuery (BigQuery) ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // 1. DATE RANGE (CUSTOMER JOINED DATE)
    const effectiveStart = startDate || fromDate;
    const effectiveEnd = endDate || toDate;

    if (effectiveStart && effectiveEnd) {
        const start = toDateObj(effectiveStart);
        const end = toDateObj(effectiveEnd);
        if (start && end) {
            const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
            const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;
            const startIso = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
            const endIso = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            const startTimestampSeconds = Math.floor(startMillis / 1000);
            const endTimestampSeconds = Math.floor(endMillis / 1000);

            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startIso = startIso;
            queryParams.endIso = endIso;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;
            queryParams.startTimestampSeconds = startTimestampSeconds;
            queryParams.endTimestampSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.JOINED_DATE') IS NOT NULL AND 
               SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) >= @startIso AND 
               SUBSTR(JSON_VALUE(data, '$.JOINED_DATE'), 1, 10) <= @endIso)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE') IS NOT NULL AND 
               SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) >= @startIso AND 
               SUBSTR(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), 1, 10) <= @endIso)
            )`;
        }
    }

    // 2. REGION
    const reg = regionQuery || region;
    if (reg && reg !== "Region" && reg !== "All" && reg.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.REGION')) = @regionQueryLower OR
            LOWER(JSON_VALUE(data, '$.REGION_LOWERCASE')) = @regionQueryLower
        )`;
        queryParams.regionQueryLower = reg.trim().toLowerCase();
    }

    // 3. ROUTE NUMBER
    const rNo = routeNumber || routeQuery || route;
    if (rNo && rNo !== "Route" && rNo !== "All" && String(rNo).trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                WHERE JSON_VALUE(r) = @routeQuery
            )
        )`;
        queryParams.routeQuery = String(rNo).trim();
    }

    // 4. CUSTOMER TYPE / CATEGORY
    const cType = customerTypeQuery || customerCategory || customerType;
    if (cType && cType !== "Customer Type" && cType !== "All" && cType.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = @custTypeLower OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY_LOWERCASE')) = @custTypeLower
        )`;
        queryParams.custTypeLower = cType.trim().toLowerCase();
    }

    // 5. STATUS
    const stat = statusQuery || status;
    if (stat && stat !== "All" && stat.trim().length > 0) {
        const upper = stat.trim().toUpperCase();
        if (upper === 'ACTIVE') {
            dynamicFilters += ` AND (
                (UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED'))
                AND (UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) != 'VACATION' AND UPPER(COALESCE(JSON_VALUE(data, '$.VACATION_STATUS'), '')) NOT IN ('YES', 'VACATION', 'ON VACATION', 'ON_VACATION'))
                AND UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), 'ACTIVE')) = 'ACTIVE'
            )`;
        } else if (upper === 'INACTIVE') {
            dynamicFilters += ` AND (
                (UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED'))
                AND (UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) != 'VACATION' AND UPPER(COALESCE(JSON_VALUE(data, '$.VACATION_STATUS'), '')) NOT IN ('YES', 'VACATION', 'ON VACATION', 'ON_VACATION'))
                AND UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) = 'INACTIVE'
            )`;
        } else if (upper === 'VACATION' || upper === 'ONVACATION' || upper === 'ON VACATION') {
            dynamicFilters += ` AND (
                (UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED') AND UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) NOT IN ('CANCEL', 'CANCELLED'))
                AND (UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) = 'VACATION' OR UPPER(COALESCE(JSON_VALUE(data, '$.VACATION_STATUS'), '')) IN ('YES', 'VACATION', 'ON VACATION', 'ON_VACATION'))
            )`;
        } else if (upper === 'CANCEL' || upper === 'CANCELLED') {
            dynamicFilters += ` AND (
                UPPER(COALESCE(JSON_VALUE(data, '$.STATUS'), '')) IN ('CANCEL', 'CANCELLED')
                OR UPPER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_STATUS'), '')) IN ('CANCEL', 'CANCELLED')
            )`;
        }
    }

    // 6. SERVICE DAY
    const sDay = serviceDayQuery || serviceDay;
    if (sDay && sDay !== "Service Day" && sDay !== "All" && String(sDay).trim().length > 0) {
        const days = (Array.isArray(sDay) ? sDay : String(sDay).split(','))
            .map(d => String(d).trim().toLowerCase())
            .filter(d => d && d !== 'all' && d !== 'service day');
        if (days.length === 1) {
            dynamicFilters += ` AND (
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
                    WHERE LOWER(JSON_VALUE(day)) = @serviceDayVal
                ) OR
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY_LOWERCASE')) AS day 
                    WHERE LOWER(JSON_VALUE(day)) = @serviceDayVal
                ) OR
                LOWER(JSON_VALUE(data, '$.DELIVERY_DAY')) = @serviceDayVal
            )`;
            queryParams.serviceDayVal = days[0];
        } else if (days.length > 1) {
            dynamicFilters += ` AND (
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
                    WHERE LOWER(JSON_VALUE(day)) IN UNNEST(@serviceDaysArray)
                ) OR
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY_LOWERCASE')) AS day 
                    WHERE LOWER(JSON_VALUE(day)) IN UNNEST(@serviceDaysArray)
                ) OR
                LOWER(JSON_VALUE(data, '$.DELIVERY_DAY')) IN UNNEST(@serviceDaysArray)
            )`;
            queryParams.serviceDaysArray = days;
        }
    }

    // 7. STAFF TYPE
    const stType = staffTypeQuery || staffType;
    if (stType && stType !== "Staff Type" && stType !== "All" && String(stType).trim().length > 0) {
        dynamicFilters += ` AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = @staffTypeLower`;
        queryParams.staffTypeLower = String(stType).trim().toLowerCase();
    }

    // 8. SALES EXECUTIVE / STAFF NAME
    const staff = salesExecutiveQuery || staffName;
    if (staff && staff !== "Sales Executive" && staff !== "Staff" && staff !== "All" && String(staff).trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = @staffNameLower OR
            LOWER(JSON_VALUE(data, '$.SALES_EXECUTIVE')) = @staffNameLower
        )`;
        queryParams.staffNameLower = String(staff).trim().toLowerCase();
    }

    // 9. DSR BOTTLES
    const dsrVal = dsrBottlesQuery ?? dsrBottles;
    if (dsrVal !== undefined && dsrVal !== null && dsrVal !== "All" && String(dsrVal).trim().length > 0) {
        const n = parseInt(dsrVal, 10);
        if (!isNaN(n)) {
            dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.DSR_BOTTLES'), '0') AS INT64) = @dsrBottlesVal";
            queryParams.dsrBottlesVal = n;
        }
    }

    // 10. FOC & FOC QTY
    if (focQty && String(focQty).trim().length > 0 && !isNaN(parseInt(focQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_FOC_BOTTLES'), JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT'), '0') AS INT64) = @focQtyVal";
        queryParams.focQtyVal = parseInt(focQty, 10);
    } else if (foc === "Yes" || foc === "FOC" || foc === true || foc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_FOC_BOTTLES'), JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT'), '0') AS INT64) > 0";
    } else if (foc && foc !== "All" && !isNaN(parseInt(foc, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_FOC_BOTTLES'), JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT'), '0') AS INT64) = @focVal";
        queryParams.focVal = parseInt(foc, 10);
    }

    // 11. MFOC & MFOC QTY
    if (mFocQty && String(mFocQty).trim().length > 0 && !isNaN(parseInt(mFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_MARKETING_FOC_BOTTLES'), JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES'), '0') AS INT64) = @mFocQtyVal";
        queryParams.mFocQtyVal = parseInt(mFocQty, 10);
    } else if (mFoc === "Yes" || mFoc === "MFOC" || mFoc === true || mFoc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_MARKETING_FOC_BOTTLES'), JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES'), '0') AS INT64) > 0";
    } else if (mFoc && mFoc !== "All" && !isNaN(parseInt(mFoc, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.APPROVED_MARKETING_FOC_BOTTLES'), JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES'), '0') AS INT64) = @mFocVal";
        queryParams.mFocVal = parseInt(mFoc, 10);
    }

    // 12. PET BOTTLE CUSTOMER & PET BOTTLE FOC
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
        dynamicFilters += " AND UPPER(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO')) = 'YES'";
    }

    if (petBottleFocQty && String(petBottleFocQty).trim().length > 0 && !isNaN(parseInt(petBottleFocQty, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) = @petFocQty";
        queryParams.petFocQty = parseInt(petBottleFocQty, 10);
    } else if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) > 0";
    } else if (fromPetBottleFoc && fromPetBottleFoc !== "All" && !isNaN(parseInt(fromPetBottleFoc, 10))) {
        dynamicFilters += " AND SAFE_CAST(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT'), '0') AS INT64) = @petFocVal";
        queryParams.petFocVal = parseInt(fromPetBottleFoc, 10);
    }

    // 13. FROM WHERE (EXISTING / NEW)
    if (fromWhere === 'Existing') {
        dynamicFilters += " AND UPPER(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), '')) = 'EXISTING CUSTOMER'";
    }

    // 14. TEXT SEARCH
    const qText = queryText || searchTerm;
    if (qText && String(qText).trim().length > 0) {
        const cleanQuery = String(qText).trim().toLowerCase();
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME_LOWERCASE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.ROOM_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.FLOOR')) LIKE @queryPattern OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.CUSTOMER_PHONE_NUMBERS')) AS p 
                WHERE LOWER(JSON_VALUE(p)) LIKE @queryPattern
            )
        )`;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      WITH LatestCustomers AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${T_CUSTOMERS}
        WHERE (
            JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
            JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL
          )
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestCustomers
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestCustomers L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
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
            dataObj.CUSTOMER_ID = dataObj.CUSTOMER_ID || row.document_id;
            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing customer row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT 1
            FROM ${T_CUSTOMERS}
            WHERE (
                JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
                JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL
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

    const totalPages = Math.ceil(totalCount / limit) || 1;

    return {
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
    };
}

module.exports = fetchAllCustomersBigQuery;
module.exports.fetchAllCustomersBigQuery = fetchAllCustomersBigQuery;
