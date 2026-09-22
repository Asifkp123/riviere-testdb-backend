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
 * Fetch GM Price Request Report from BigQuery following the Admin BigQuery architecture.
 *
 * Types:
 *  - 'WATER_PRICE' -> WATER_PRICE_DISCOUNT_APPROVALS
 *  - 'PET_BOTTLE' (or 'PETBOTTLE_PRICE') -> PETBOTTLE_PRICE_DISCOUNT_APPROVALS
 *
 * Statuses: 'ALL' (null filter), 'PENDING', 'APPROVED', 'REJECTED'
 * Region: 'All' / 'Region' (null filter)
 * Route: 'All' / 'Route' (null filter)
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
 * @param {string} [params.staffType]
 * @param {string} [params.staffTypeQuery]
 * @param {string} [params.staffName]
 * @param {string} [params.staff]
 * @param {string} [params.staffQuery]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchPriceRequestReportBigQueryGM(params = {}) {
    const {
        type = "WATER_PRICE",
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
        "all", "null", "undefined", "route", "routes", "region", "staff type", "staff", ""
    ]);

    const reqType = String(type || "WATER_PRICE").trim().toUpperCase().replace(/\s+/g, "_");
    const isWater = reqType === "WATER_PRICE" || reqType === "WATER";
    const isPaginated = !isExport && (page !== undefined || pageSize !== undefined);
    const currentPage = isPaginated ? Math.max(0, toInt(page, 0)) : 0;
    const limit = isPaginated ? Math.max(1, toInt(pageSize, 50)) : 1000000;
    const offset = isPaginated ? currentPage * limit : 0;

    // 1. Table name based on exact collection
    const tableName = isWater
        ? `\`${BQ_PROJECT}.WATER_PRICE_DISCOUNT_APPROVALS.WATER_PRICE_DISCOUNT_APPROVALS_raw_changelog\``
        : `\`${BQ_PROJECT}.PETBOTTLE_PRICE_DISCOUNT_APPROVALS.PETBOTTLE_PRICE_DISCOUNT_APPROVALS_raw_changelog\``;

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
              (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              OR
              (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
            )`;
        }
    }

    // 3. Status Filter (for WATER_PRICE, apply directly in SQL; for PET_BOTTLE, handle in products unpacking)
    const reqStatus = String(status || "").trim().toUpperCase();
    if (
        isWater &&
        reqStatus &&
        reqStatus !== "ALL" &&
        reqStatus !== "NULL" &&
        reqStatus !== "UNDEFINED"
    ) {
        if (reqStatus === "PENDING") {
            dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), 'PENDING'))) = 'PENDING'";
        } else if (reqStatus === "APPROVED") {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.APPROVAL_STATUS'))) = 'APPROVED'";
        } else if (reqStatus === "REJECTED" || reqStatus === "REJECT") {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.APPROVAL_STATUS'))) IN ('REJECTED', 'REJECT')";
        } else {
            dynamicFilters += " AND UPPER(TRIM(JSON_VALUE(data, '$.APPROVAL_STATUS'))) = @statusParam";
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
                LOWER(TRIM(JSON_VALUE(data, '$.ROUTE'))) = @routeQueryLower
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
            const staffTypeExpr = `UPPER(TRIM(COALESCE(
                JSON_VALUE(data, '$.STAFF_TYPE'),
                JSON_VALUE(data, '$.DED_ADMIN_TYPE'),
                JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'),
                JSON_VALUE(data, '$.ADDED_BY_JOBROLE'),
                JSON_VALUE(data, '$.ADDED_BY_ROLE'),
                JSON_VALUE(data, '$.JOB_ROLE'),
                JSON_VALUE(data, '$.ROLE')
            )))`;

            let typeCondition = "";
            if (upperType === "SALES MAN" || upperType === "SALESMAN" || upperType === "SALES_MAN") {
                typeCondition = `${staffTypeExpr} IN ('SALES MAN', 'SALESMAN', 'SALES_MAN')`;
            } else if (upperType === "SALES EXECUTIVE" || upperType === "SALES_EXECUTIVE" || upperType === "SALESEXECUTIVE") {
                typeCondition = `${staffTypeExpr} IN ('SALES EXECUTIVE', 'SALES_EXECUTIVE', 'SALESEXECUTIVE')`;
            } else if (upperType === "SALES MANAGER" || upperType === "SALESMANAGER" || upperType === "SALES_MANAGER") {
                typeCondition = `${staffTypeExpr} IN ('SALES MANAGER', 'SALESMANAGER', 'SALES_MANAGER')`;
            } else if (upperType === "DRIVER") {
                typeCondition = `${staffTypeExpr} IN ('DRIVER')`;
            } else if (upperType === "CUSTOMER CARE" || upperType === "CUSTOMER_CARE") {
                typeCondition = `${staffTypeExpr} IN ('CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER_CARE')`;
            } else {
                typeCondition = `${staffTypeExpr} = UPPER(TRIM(@staffTypeParam))`;
                queryParams.staffTypeParam = cleanStaffType;
            }

            dynamicFilters += ` AND (${typeCondition})`;
        }
    }

    // 7. Staff Name Filter (Filters based on ADDED_BY_NAME, STAFF_NAME, ADDED_BY, ADDED_STAFF_NAME)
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
                LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), ''))) = LOWER(TRIM(@staffNameParam)) OR
                LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_NAME'), ''))) = LOWER(TRIM(@staffNameParam)) OR
                LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_BY'), ''))) = LOWER(TRIM(@staffNameParam)) OR
                LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_STAFF_NAME'), ''))) = LOWER(TRIM(@staffNameParam))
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
                LOWER(JSON_VALUE(data, '$.REGION_NAME')) LIKE @queryPattern
            )`;
            queryParams.queryPattern = `%${cleanSearch}%`;
        }
    }

    // For WATER_PRICE, paginate in SQL. For PET_BOTTLE, unpack products first before paginating.
    const paginationClause = (isWater && isPaginated) ? "LIMIT @limit OFFSET @offset" : "";

    const query = `
      WITH LatestDocs AS (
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
        SELECT COUNT(1) AS total_count FROM LatestDocs
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestDocs L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
        0
      ) DESC
      ${paginationClause}
    `;

    console.log('[fetchPriceRequestReportBigQueryGM] executing GM Price Request Report...');
    const bqOptions = {
        query: query,
        params: queryParams,
    };

    const [rows] = await bigquery.query(bqOptions);

    let totalCount = 0;
    let resultList = [];

    function normalizeDates(dataObj) {
        if (dataObj.ADDED_BY_DATE && typeof dataObj.ADDED_BY_DATE === 'object' && dataObj.ADDED_BY_DATE._seconds) {
            dataObj.ADDED_BY_DATE = new Date(dataObj.ADDED_BY_DATE._seconds * 1000).toISOString();
        } else if (dataObj.ADDED_BY_DATE_MILLIS) {
            dataObj.ADDED_BY_DATE = new Date(Number(dataObj.ADDED_BY_DATE_MILLIS)).toISOString();
        } else if (dataObj.ADDED_DATE && typeof dataObj.ADDED_DATE === 'object' && dataObj.ADDED_DATE._seconds) {
            dataObj.ADDED_BY_DATE = new Date(dataObj.ADDED_DATE._seconds * 1000).toISOString();
        } else if (dataObj.ADDED_DATE_MILLIS) {
            dataObj.ADDED_BY_DATE = new Date(Number(dataObj.ADDED_DATE_MILLIS)).toISOString();
        }

        if (dataObj.APPROVED_DATE && typeof dataObj.APPROVED_DATE === 'object' && dataObj.APPROVED_DATE._seconds) {
            dataObj.APPROVED_DATE = new Date(dataObj.APPROVED_DATE._seconds * 1000).toISOString();
        }
        if (dataObj.APPROVED_TIME && typeof dataObj.APPROVED_TIME === 'object' && dataObj.APPROVED_TIME._seconds) {
            dataObj.APPROVED_TIME = new Date(dataObj.APPROVED_TIME._seconds * 1000).toISOString();
        }
        if (dataObj.APPROVED_REJECTED_DATE && typeof dataObj.APPROVED_REJECTED_DATE === 'object' && dataObj.APPROVED_REJECTED_DATE._seconds) {
            dataObj.APPROVED_REJECTED_DATE = new Date(dataObj.APPROVED_REJECTED_DATE._seconds * 1000).toISOString();
        } else if (dataObj.APPROVED_REJECTED_DATE_MILLIS) {
            dataObj.APPROVED_REJECTED_DATE = new Date(Number(dataObj.APPROVED_REJECTED_DATE_MILLIS)).toISOString();
        }
        if (dataObj.REJECTED_DATE && typeof dataObj.REJECTED_DATE === 'object' && dataObj.REJECTED_DATE._seconds) {
            dataObj.REJECTED_DATE = new Date(dataObj.REJECTED_DATE._seconds * 1000).toISOString();
        }
        if (dataObj.REJECTED_TIME && typeof dataObj.REJECTED_TIME === 'object' && dataObj.REJECTED_TIME._seconds) {
            dataObj.REJECTED_TIME = new Date(dataObj.REJECTED_TIME._seconds * 1000).toISOString();
        }
    }

    if (isWater) {
        for (const row of rows) {
            if (totalCount === 0 && row.total_count) {
                totalCount = Number(row.total_count) || 0;
            }
            if (!row.data) continue;
            try {
                const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
                dataObj.id = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
                dataObj.ID = dataObj.id;

                // Customer code handling: if CUSTOMER_CODE exists, display it; fallback to CUSTOMER_ID
                const rawCode = dataObj.CUSTOMER_CODE ? String(dataObj.CUSTOMER_CODE).trim() : "";
                const rawId = dataObj.CUSTOMER_ID ? String(dataObj.CUSTOMER_ID).trim() : "";
                dataObj.CUSTOMER_CODE = (rawCode && rawCode !== "null") ? rawCode : (rawId || dataObj.id || "");
                dataObj.CUSTOMER_ID = (rawId && rawId !== "null") ? rawId : dataObj.CUSTOMER_CODE;

                normalizeDates(dataObj);

                resultList.push(dataObj);
            } catch (e) {
                console.error("Error parsing Water Price Request row JSON: ", e);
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
                console.error("Error counting Water Price records: ", err);
            }
        }
    } else {
        // PET BOTTLE requests: unpack PRODUCTS map
        const unpackedItems = [];
        const searchLower = (searchText || queryText || searchTerm || "").trim().toLowerCase();

        for (const row of rows) {
            if (!row.data) continue;
            try {
                const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
                const docId = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
                dataObj.id = docId;
                dataObj.ID = docId;

                const rawCode = dataObj.CUSTOMER_CODE ? String(dataObj.CUSTOMER_CODE).trim() : "";
                const rawId = dataObj.CUSTOMER_ID ? String(dataObj.CUSTOMER_ID).trim() : "";
                dataObj.CUSTOMER_CODE = (rawCode && rawCode !== "null") ? rawCode : (rawId || dataObj.id || "");
                dataObj.CUSTOMER_ID = (rawId && rawId !== "null") ? rawId : dataObj.CUSTOMER_CODE;

                normalizeDates(dataObj);

                const productsMap = dataObj.PRODUCTS || dataObj.products || {};
                const productKeys = Object.keys(productsMap);

                if (productKeys.length > 0) {
                    for (const productKey of productKeys) {
                        const productData = productsMap[productKey] || {};
                        const itemStatus = (
                            productData.APPROVAL_STATUS ||
                            dataObj.APPROVAL_STATUS ||
                            "PENDING"
                        ).toUpperCase();

                        if (reqStatus && reqStatus !== "ALL" && reqStatus !== "NULL" && reqStatus !== "UNDEFINED") {
                            if (reqStatus === "PENDING" && itemStatus !== "PENDING") continue;
                            if (reqStatus === "APPROVED" && itemStatus !== "APPROVED") continue;
                            if ((reqStatus === "REJECTED" || reqStatus === "REJECT") && (itemStatus !== "REJECTED" && itemStatus !== "REJECT")) continue;
                            if (reqStatus !== "PENDING" && reqStatus !== "APPROVED" && reqStatus !== "REJECTED" && reqStatus !== "REJECT" && itemStatus !== reqStatus) continue;
                        }

                        const productName = String(
                            productData.PRODUCT_NAME ||
                            productData.NAME ||
                            dataObj.PRODUCT_NAME ||
                            productKey ||
                            "—"
                        );

                        if (searchLower && searchLower !== "null" && searchLower !== "undefined") {
                            const cName = String(dataObj.CUSTOMER_NAME || "").toLowerCase();
                            const cCode = String(dataObj.CUSTOMER_CODE || "").toLowerCase();
                            const cId = String(dataObj.CUSTOMER_ID || "").toLowerCase();
                            const addedName = String(dataObj.ADDED_BY_NAME || "").toLowerCase();
                            const pName = productName.toLowerCase();
                            if (
                                !cName.includes(searchLower) &&
                                !cCode.includes(searchLower) &&
                                !cId.includes(searchLower) &&
                                !addedName.includes(searchLower) &&
                                !pName.includes(searchLower)
                            ) {
                                continue;
                            }
                        }

                        const reqPrice = Number(
                            productData.REQUESTED_PRICE ||
                            productData.PRODUCT_PRICE ||
                            productData.PRICE ||
                            dataObj.PRODUCT_PRICE ||
                            dataObj.CUSTOMER_PRICE ||
                            0.0
                        );

                        let appPrice = 0.0;
                        if (productData.APPROVED_PRICE && Number(productData.APPROVED_PRICE) > 0) {
                            appPrice = Number(productData.APPROVED_PRICE);
                        } else if (dataObj.APPROVED_PRICE && Number(dataObj.APPROVED_PRICE) > 0) {
                            appPrice = Number(dataObj.APPROVED_PRICE);
                        } else if (itemStatus === "APPROVED") {
                            appPrice = reqPrice;
                        }

                        let appDate = productData.APPROVED_DATE || productData.APPROVED_TIME || dataObj.APPROVED_DATE || dataObj.APPROVED_TIME;
                        if (appDate && typeof appDate === "object" && appDate._seconds) {
                            appDate = new Date(appDate._seconds * 1000).toISOString();
                        }

                        const appByName = productData.APPROVED_BY_NAME ||
                            productData.APPROVED_REJECTED_BY_NAME ||
                            productData.APPROVED_BY ||
                            productData.AUTHORITY_NAME ||
                            dataObj.APPROVED_BY_NAME ||
                            dataObj.APPROVED_REJECTED_BY_NAME ||
                            dataObj.AUTHORITY_NAME ||
                            dataObj.APPROVED_BY ||
                            dataObj.REJECTED_BY_NAME ||
                            dataObj.REJECTED_BY ||
                            "—";

                        const itemDoc = {
                            ...dataObj,
                            id: `${docId}_${productKey}`,
                            docId: docId,
                            productKey: productKey,
                            productName: productName,
                            PRODUCT_NAME: productName,
                            REQUESTED_PRICE: reqPrice,
                            requestedPrice: reqPrice,
                            APPROVED_PRICE: appPrice,
                            approvedPrice: appPrice,
                            APPROVAL_STATUS: itemStatus,
                            approvalStatus: itemStatus,
                            APPROVED_BY_NAME: appByName,
                            approvedByName: appByName,
                            APPROVED_DATE: appDate,
                            approvedDate: appDate,
                            PRODUCTS: {
                                [productKey]: {
                                    ...productData,
                                    PRODUCT_NAME: productName,
                                    REQUESTED_PRICE: reqPrice,
                                    APPROVED_PRICE: appPrice,
                                    APPROVAL_STATUS: itemStatus,
                                    APPROVED_BY_NAME: appByName,
                                    APPROVED_DATE: appDate,
                                }
                            }
                        };
                        unpackedItems.push(itemDoc);
                    }
                }
            } catch (e) {
                console.error("Error parsing Pet Bottle Price Request row JSON: ", e);
            }
        }

        totalCount = unpackedItems.length;
        if (isPaginated) {
            resultList = unpackedItems.slice(offset, offset + limit);
        } else {
            resultList = unpackedItems;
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
        count: resultList.length,
    };
}

module.exports = { fetchPriceRequestReportBigQueryGM };
module.exports.fetchPriceRequestReportBigQueryGM = fetchPriceRequestReportBigQueryGM;
module.exports.default = fetchPriceRequestReportBigQueryGM;
