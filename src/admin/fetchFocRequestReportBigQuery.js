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

/**
 * Fetch FOC Request Report from BigQuery following the Customer Consumption BigQuery pattern.
 *
 * Types / Collections:
 *  - 'FOC' -> FOC_REQUESTS
 *  - 'MARKETING_FOC' (or 'MFOC') -> MARKETING_FOC_REQUESTS
 *  - 'PET_BOTTLE_FOC' (or 'PETBOTTLE_FOC') -> PETBOTTLE_FOC_REQUESTS
 *
 * Statuses: 'ALL' (null filter), 'PENDING', 'APPROVED', 'REJECTED'
 * Region: 'All' (null filter)
 * Route: 'All' (null filter)
 * CUSTOMER_CODE is null -> fallback to CUSTOMER_ID
 *
 * @param {Object} params
 * @param {string} [params.type]
 * @param {string} [params.status]
 * @param {string} [params.region]
 * @param {string} [params.regionQuery]
 * @param {string} [params.regionId]
 * @param {string} [params.route]
 * @param {string} [params.routeQuery]
 * @param {string} [params.routeNumber]
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.fromDate]
 * @param {string|Date} [params.endDate]
 * @param {string|Date} [params.toDate]
 * @param {string} [params.searchText]
 * @param {string} [params.queryText]
 * @param {string} [params.searchTerm]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchFocRequestReportBigQuery(params = {}) {
    const {
        type = "FOC",
        status = "ALL",
        region,
        regionQuery,
        regionId,
        route,
        routeQuery,
        routeNumber,
        startDate,
        fromDate,
        endDate,
        toDate,
        searchText,
        queryText,
        searchTerm,
        staffType,
        staffTypeQuery,
        staffName,
        staff,
        staffQuery,
        page,
        pageSize,
        isExport = false,
    } = params;

    const defaultIgnore = new Set([
        "all", "null", "undefined", "route", "routes", "region", "staff type", ""
    ]);

    const selectedFilters = {};
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) continue;
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (!trimmed || defaultIgnore.has(trimmed.toLowerCase())) continue;
            selectedFilters[key] = trimmed;
        } else if (typeof value === "boolean") {
            if (value) selectedFilters[key] = value;
        } else if (typeof value === "number") {
            selectedFilters[key] = value;
        } else {
            selectedFilters[key] = value;
        }
    }

    // console.log("========== fetchFocRequestReportBigQuery ==========");
    // console.log("Selected Filters:", selectedFilters);

    const reqType = String(type || "FOC").trim().toUpperCase().replace(/\s+/g, "_");
    const isPaginated = !isExport && (page !== undefined || pageSize !== undefined);
    const currentPage = isPaginated ? Math.max(0, toInt(page, 0)) : 0;
    const limit = isPaginated ? Math.max(1, toInt(pageSize, 50)) : 1000000;
    const offset = isPaginated ? currentPage * limit : 0;

    // 1. Resolve Table Name by Type
    let tableName = `\`${BQ_PROJECT}.FOC_REQUESTS.FOC_REQUESTS_raw_changelog\``;
    if (
        reqType === "MARKETING_FOC" ||
        reqType === "MFOC" ||
        reqType === "MARKETING_FOC_REQUESTS"
    ) {
        tableName = `\`${BQ_PROJECT}.MARKETING_FOC_REQUESTS.MARKETING_FOC_REQUESTS_raw_changelog\``;
    } else if (
        reqType === "PET_BOTTLE_FOC" ||
        reqType === "PETBOTTLE_FOC" ||
        reqType === "PETBOTTLE_FOC_REQUESTS" ||
        reqType === "PETBOTTLE_MFOC"
    ) {
        tableName = `\`${BQ_PROJECT}.PETBOTTLE_FOC_REQUESTS.PETBOTTLE_FOC_REQUESTS_raw_changelog\``;
    }

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    let timestampLimit = "2020-01-01 00:00:00 UTC";

    // 2. Date Range Filter
    const effectiveStart = startDate || fromDate;
    const effectiveEnd = endDate || toDate;

    if (effectiveStart && effectiveEnd) {
        const start = toDateObj(effectiveStart);
        const end = toDateObj(effectiveEnd);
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
              (JSON_VALUE(data, '$.ADDED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE_MILLI') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay AND 
               JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay)
              OR
              (JSON_VALUE(data, '$.REQUESTED_TIME._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.REQUESTED_TIME') IS NOT NULL AND 
               JSON_VALUE(data, '$.REQUESTED_TIME') >= @startOfDay AND 
               JSON_VALUE(data, '$.REQUESTED_TIME') <= @endOfDay)
              OR
              (JSON_VALUE(data, '$.CREATED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.CREATED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
            )`;
        }
    }

    // 3. Status Filter (All/empty = null filter; 'PENDING', 'APPROVED', 'REJECTED')
    const reqStatus = String(status || "").trim().toUpperCase();
    if (
        reqStatus &&
        reqStatus !== "ALL" &&
        reqStatus !== "NULL" &&
        reqStatus !== "UNDEFINED"
    ) {
        if (reqStatus === "PENDING") {
            dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STATUS'), 'PENDING'))) = 'PENDING'";
        } else if (reqStatus === "APPROVED") {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.STATUS'))) = 'APPROVED'";
        } else if (reqStatus === "REJECTED" || reqStatus === "REJECT") {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.STATUS'))) IN ('REJECTED', 'REJECT')";
        } else {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.STATUS'))) = @statusParam";
            queryParams.statusParam = reqStatus;
        }
    }

    // 4. Region Filter (All/Region = null filter)
    const targetRegion = region || regionQuery || regionId;
    if (targetRegion && String(targetRegion).trim().length > 0) {
        const regStr = String(targetRegion).trim();
        const regLower = regStr.toLowerCase();
        if (
            regLower !== "all" &&
            regLower !== "region" &&
            regLower !== "null" &&
            regLower !== "undefined"
        ) {
            dynamicFilters += ` AND (
                LOWER(TRIM(JSON_VALUE(data, '$.REGION'))) = @regionQueryLower OR
                LOWER(TRIM(JSON_VALUE(data, '$.REGION_NAME'))) = @regionQueryLower OR
                LOWER(TRIM(JSON_VALUE(data, '$.REGION_ID'))) = @regionQueryLower
            )`;
            queryParams.regionQueryLower = regLower;
        }
    }

    // 5. Route Filter (All/Route = null filter)
    const targetRoute = route || routeQuery || routeNumber;
    if (targetRoute && String(targetRoute).trim().length > 0) {
        const rtStr = String(targetRoute).trim();
        const rtLower = rtStr.toLowerCase();
        if (
            rtLower !== "all" &&
            rtLower !== "route" &&
            rtLower !== "routes" &&
            rtLower !== "null" &&
            rtLower !== "undefined"
        ) {
            dynamicFilters += ` AND (
                LOWER(TRIM(JSON_VALUE(data, '$.ROUTE_NUMBER'))) = @routeQueryLower OR
                LOWER(TRIM(JSON_VALUE(data, '$.ROUTE'))) = @routeQueryLower OR
                EXISTS(
                    SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                    WHERE LOWER(TRIM(JSON_VALUE(r))) = @routeQueryLower
                )
            )`;
            queryParams.routeQueryLower = rtLower;
        }
    }

    // 6. Staff Type Filter
    const targetStaffType = staffType || staffTypeQuery;
    if (targetStaffType && String(targetStaffType).trim().length > 0) {
        const cleanStaffType = String(targetStaffType).trim();
        if (
            cleanStaffType.toLowerCase() !== "all" &&
            cleanStaffType.toLowerCase() !== "staff type" &&
            cleanStaffType.toLowerCase() !== "null" &&
            cleanStaffType.toLowerCase() !== "undefined"
        ) {
            const upperType = cleanStaffType.toUpperCase();
            let typeCondition = "";
            const staffTypeExpr = `COALESCE(
                NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_TYPE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_JOBROLE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.DED_ADMIN_TYPE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_DESIGNATION')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.ROLE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_ROLE')), ''),
                NULLIF(TRIM(JSON_VALUE(data, '$.DESIGNATION')), '')
            )`;

            if (upperType === "SALES MAN" || upperType === "SALESMAN") {
                typeCondition = `UPPER(${staffTypeExpr}) IN ('SALES MAN', 'SALESMAN')`;
            } else if (upperType === "SALES EXECUTIVE" || upperType === "SALESEXECUTIVE") {
                typeCondition = `UPPER(${staffTypeExpr}) IN ('SALES EXECUTIVE', 'SALESEXECUTIVE', 'SALES EXEC', 'SE')`;
            } else if (upperType === "DRIVER") {
                typeCondition = `UPPER(${staffTypeExpr}) = 'DRIVER'`;
            } else if (upperType === "CUSTOMER CARE") {
                typeCondition = `UPPER(${staffTypeExpr}) IN ('CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER SUPPORT', 'CC', 'CCA', 'CCM')`;
            } else {
                typeCondition = `UPPER(${staffTypeExpr}) = UPPER(TRIM(@staffTypeParam))`;
                queryParams.staffTypeParam = cleanStaffType;
            }

            dynamicFilters += ` AND (${typeCondition})`;
        }
    }

    // 7. Staff Name Filter (Filters strictly based on table's "Added By" column: ADDED_BY_NAME)
    const targetStaff = staffName || staff || staffQuery;
    if (targetStaff && String(targetStaff).trim().length > 0) {
        const cleanStaffName = String(targetStaff).trim();
        if (
            cleanStaffName.toLowerCase() !== "all" &&
            cleanStaffName.toLowerCase() !== "staff" &&
            cleanStaffName.toLowerCase() !== "null" &&
            cleanStaffName.toLowerCase() !== "undefined"
        ) {
            dynamicFilters += ` AND (
                LOWER(TRIM(COALESCE(
                    NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_NAME')), ''),
                    NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_NAME')), ''),
                    NULLIF(TRIM(JSON_VALUE(data, '$.STAFF')), ''),
                    NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY')), ''),
                    NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_STAFF_NAME')), ''),
                    NULLIF(TRIM(JSON_VALUE(data, '$.addedByName')), '')
                ))) = LOWER(TRIM(@staffNameParam))
            )`;
            queryParams.staffNameParam = cleanStaffName;
        }
    }

    // 8. Search Text / Query
    const searchParam = searchText || queryText || searchTerm;
    if (searchParam && String(searchParam).trim().length > 0) {
        const cleanSearch = String(searchParam).trim().toLowerCase();
        if (cleanSearch !== "null" && cleanSearch !== "undefined") {
            dynamicFilters += ` AND (
                LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.WHATSAPP_NUMBER')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.ROUTE_NUMBER')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.ROUTE')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.REGION')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.REGION_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
                LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern
            )`;
            queryParams.queryPattern = `%${cleanSearch}%`;
        }
    }

    const paginationClause = isPaginated ? "LIMIT @limit OFFSET @offset" : "";

    const query = `
      WITH LatestFoc AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${tableName}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestFoc
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestFoc L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLI') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.REQUESTED_TIME._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.CREATED_DATE_MILLIS') AS INT64),
        0
      ) DESC
      ${paginationClause}
    `;

    console.log('[fetchFocRequestReportBigQuery] executing Admin FOC Request Report...');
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
            const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
            dataObj.id = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
            dataObj.ID = dataObj.id;

            // CUSTOMER_CODE is null -> show/fallback to CUSTOMER_ID
            if (!dataObj.CUSTOMER_CODE || String(dataObj.CUSTOMER_CODE).trim() === "" || dataObj.CUSTOMER_CODE === "null") {
                dataObj.CUSTOMER_CODE = dataObj.CUSTOMER_ID || dataObj.id || "";
            }
            if (!dataObj.CUSTOMER_ID || String(dataObj.CUSTOMER_ID).trim() === "" || dataObj.CUSTOMER_ID === "null") {
                dataObj.CUSTOMER_ID = dataObj.CUSTOMER_CODE || dataObj.id || "";
            }

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing FOC request row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT 1
            FROM ${tableName}
            WHERE timestamp >= TIMESTAMP('${timestampLimit}')
              ${dynamicFilters}
            GROUP BY document_name
            HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
          )
        `;
        try {
            const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
            if (countRows.length > 0) {
                totalCount = Number(countRows[0].total_count) || 0;
            }
        } catch (err) {
            console.error("Error counting FOC records: ", err);
        }
    }

    const totalPages = Math.ceil(totalCount / limit);

    //console.log(`fetchFocRequestReportBigQuery returning ${resultList.length} items (total: ${totalCount}).`);

    return {
        success: true,
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
        count: resultList.length,
    };
}

module.exports = { fetchFocRequestReportBigQuery };
module.exports.fetchFocRequestReportBigQuery = fetchFocRequestReportBigQuery;
module.exports.default = fetchFocRequestReportBigQuery;
