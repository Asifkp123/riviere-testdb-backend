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
// Use the high-performance partitioned & clustered hybrid live view
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

// In-memory LRU cache for Deposit Report results (TTL: 60 seconds)
const depositCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getDepositCache(key) {
    const entry = depositCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        depositCache.delete(key);
        return null;
    }
    return entry.data;
}

function setDepositCache(key, data) {
    if (depositCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = depositCache.keys().next().value;
        depositCache.delete(oldestKey);
    }
    depositCache.set(key, { data, timestamp: Date.now() });
}

function clearDepositCache() {
    depositCache.clear();
}

/**
 * Fetch Deposit Report data from BigQuery with server-side filters & pagination.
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
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.location]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchDepositReportBigQuery({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    customerCategoryQuery,
    customerTypeQuery,
    serviceDay,
    staffType,
    staffName,
    buildingName,
    buildingNumber,
    location,
    queryText,
    page = 0,
    pageSize = 50,
    isExport = false,
} = {}) {
    const startTime = Date.now();
    console.log("\n=======================================================");
    console.log("🔍 [fetchDepositReportBigQuery] INCOMING REQUEST");
    console.log("📦 Query Params:", JSON.stringify({
        startDate,
        endDate,
        regionQuery,
        routeQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDay,
        staffType,
        staffName,
        buildingName,
        buildingNumber,
        location,
        queryText,
        page,
        pageSize,
        isExport,
    }, null, 2));
    console.log("=======================================================");

    // Fast In-Memory LRU Cache Check (0 MB / 0ms)
    const cacheKey = JSON.stringify({
        startDate,
        endDate,
        regionQuery,
        routeQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDay,
        staffType,
        staffName,
        buildingName,
        buildingNumber,
        location,
        queryText,
        page,
        pageSize,
        isExport,
    });

    const cachedResult = getDepositCache(cacheKey);
    if (cachedResult) {
        console.log("⚡ [fetchDepositReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
        return cachedResult;
    }

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
    const offset = isExport ? 0 : currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // 1. DATE RANGE (BILL / ACTIVE DATE) - PARTITION PRUNING & TIMEZONE-PROOF BOUNDARY
    if (startDate && endDate) {
        const startStr = typeof startDate === "string" && startDate.length >= 10 ? startDate.slice(0, 10) : (() => {
            const s = toDateObj(startDate);
            return s ? `${s.getFullYear()}-${pad2(s.getMonth() + 1)}-${pad2(s.getDate())}` : "";
        })();
        const endStr = typeof endDate === "string" && endDate.length >= 10 ? endDate.slice(0, 10) : (() => {
            const e = toDateObj(endDate);
            return e ? `${e.getFullYear()}-${pad2(e.getMonth() + 1)}-${pad2(e.getDate())}` : "";
        })();

        if (startStr && endStr) {
            const startOfDay = `${startStr} 00:00:00`;
            const endOfDay = `${endStr} 23:59:59`;
            const startMillis = new Date(`${startStr}T00:00:00Z`).getTime() - (4 * 3600 * 1000);
            const endMillis = new Date(`${endStr}T23:59:59.999Z`).getTime() + (4 * 3600 * 1000);

            queryParams.startStr = startStr;
            queryParams.endStr = endStr;
            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;

            dynamicFilters += ` AND bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startStr), INTERVAL 1 DAY) 
                                              AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endStr), INTERVAL 1 DAY)
                                AND (
                                  (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
                                  OR (ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
                                )`;
        }
    }

    // 2. ROUTE (CLUSTERED COLUMN)
    if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
        dynamicFilters += " AND ROUTE_NUMBER = @routeQuery";
        queryParams.routeQuery = routeQuery.trim();
    }

    // 3. REGION (CLUSTERED COLUMN)
    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND REGION = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    // 4. CUSTOMER CATEGORY
    if (customerCategoryQuery && customerCategoryQuery !== "Customer Category" && customerCategoryQuery !== "All" && customerCategoryQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategoryQuery)";
        queryParams.customerCategoryQuery = customerCategoryQuery.trim();
    }

    // 4b. CUSTOMER TYPE
    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery !== "All" && customerTypeQuery.trim().length > 0) {
        const ct = customerTypeQuery.trim().toLowerCase();
        if (ct === "credit customer") {
            dynamicFilters += " AND (UPPER(COALESCE(JSON_VALUE(raw_data, '$.CREDIT_CUSTOMER'), 'NO')) = 'YES' OR LOWER(CUSTOMER_CATEGORY) LIKE '%credit%')";
        } else {
            dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)";
            queryParams.customerTypeQuery = customerTypeQuery.trim();
        }
    }

    // 5. STAFF TYPE
    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        const cleanType = staffType.trim().toLowerCase();
        if (cleanType === "salesman" || cleanType === "sales man") {
            dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) IN ('salesman', 'sales man')";
        } else if (cleanType === "salesexecutive" || cleanType === "sales executive") {
            dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) IN ('salesexecutive', 'sales executive')";
        } else if (cleanType === "driver") {
            dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) = 'driver'";
        } else if (cleanType === "customer care" || cleanType === "customercare") {
            dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) IN ('customer care', 'customercare')";
        } else {
            dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)";
            queryParams.staffType = staffType.trim();
        }
    }

    // 6. STAFF NAME
    if (staffName && staffName.trim().length > 0) {
        dynamicFilters += " AND (LOWER(TRIM(ADDED_BY_NAME)) = @staffNameLower OR LOWER(TRIM(CUSTOMER_NAME)) = @staffNameLower)";
        queryParams.staffNameLower = staffName.trim().toLowerCase();
    }

    // 7. SERVICE DAY
    if (serviceDay && serviceDay !== "Service Day" && serviceDay.trim().length > 0) {
        dynamicFilters += " AND @serviceDay IN UNNEST(DELIVERY_DAY)";
        queryParams.serviceDay = serviceDay.trim();
    }

    // 8. LOCATION
    if (location && location.trim().length > 0) {
        dynamicFilters += " AND (LOWER(LOCATION) LIKE @locationPattern OR LOWER(STREET_NAME) LIKE @locationPattern)";
        queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
    }

    // 9. BUILDING NAME
    if (buildingName && buildingName.trim().length > 0) {
        dynamicFilters += " AND LOWER(BUILDING_NAME) LIKE @buildingNamePattern";
        queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
    }

    // 10. BUILDING NUMBER
    if (buildingNumber && buildingNumber.trim().length > 0) {
        dynamicFilters += " AND BUILDING_NUMBER = @buildingNumber";
        queryParams.buildingNumber = buildingNumber.trim();
    }

    // 11. TEXT SEARCH (BigQuery SEARCH INDEX + Substring)
    if (queryText && queryText.trim().length > 0) {
        const cleanQuery = queryText.trim().toLowerCase();
        dynamicFilters += ` AND (
            SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, BILL_ID, BILL_NUMBER, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
            OR LOWER(BUILDING_NAME) LIKE CONCAT('%', @cleanQuery, '%')
            OR LOWER(BUILDING_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
            OR LOWER(CUSTOMER_PHONE) LIKE CONCAT('%', @cleanQuery, '%')
            OR LOWER(PHONE_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
            OR document_id = @rawQuery
        )`;
        queryParams.searchIndexQuery = queryText.trim();
        queryParams.cleanQuery = cleanQuery;
        queryParams.rawQuery = queryText.trim();
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    // 12. SINGLE-PASS QUERY WITH WINDOW FUNCTION COUNTING (No duplicate full-table count scan!)
    const query = `
      SELECT 
        document_id,
        raw_data AS data,
        COUNT(1) OVER() AS total_count
      FROM ${T_BILLS}
      WHERE STATUS = 'COMPLETED'
        AND (AGREEMENT_TYPE IN ('NEW', 'EXTRA') OR UPPER(AGREEMENT_TYPE) IN ('NEW', 'EXTRA'))
        AND (
          SAFE_CAST(JSON_VALUE(FIVE_GALLON_BOTTLE, '$.DEPOSIT') AS INT64) > 0 OR
          SAFE_CAST(JSON_VALUE(FIVE_GALLON_BOTTLE, '$.deposit') AS INT64) > 0
        )
        ${dynamicFilters}
      ORDER BY ADDED_BY_DATE_MILLIS DESC
      ${paginationClause}
    `;

    console.log("🔍 [fetchDepositReportBigQuery] Generated dynamicFilters:", dynamicFilters || "(No dynamic filters)");

    // Run query with BigQuery MB statistics tracking
    const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
    const [rows, , dataResp] = await dataJob.getQueryResults();

    // Fetch completed job metadata
    const [metadata] = await dataJob.getMetadata();
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log("=========================================================\n");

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

            // Ensure ADDED_BY_DATE is an integer millisecond timestamp so Flutter's (ts is int) parses it directly
            if (dataObj.ADDED_BY_DATE && typeof dataObj.ADDED_BY_DATE === "object") {
                if (dataObj.ADDED_BY_DATE._seconds !== undefined) {
                    dataObj.ADDED_BY_DATE = Math.trunc(dataObj.ADDED_BY_DATE._seconds * 1000);
                } else if (dataObj.ADDED_BY_DATE.seconds !== undefined) {
                    dataObj.ADDED_BY_DATE = Math.trunc(dataObj.ADDED_BY_DATE.seconds * 1000);
                }
            } else if (typeof dataObj.ADDED_BY_DATE === "string") {
                const parsed = Date.parse(dataObj.ADDED_BY_DATE);
                if (!isNaN(parsed)) {
                    dataObj.ADDED_BY_DATE = parsed;
                }
            } else if (!dataObj.ADDED_BY_DATE && dataObj.ADDED_BY_DATE_MILLIS) {
                dataObj.ADDED_BY_DATE = Math.trunc(Number(dataObj.ADDED_BY_DATE_MILLIS));
            }

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing deposit bill row JSON: ", e);
        }
    }

    const totalPages = Math.ceil(totalCount / limit) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [fetchDepositReportBigQuery] Execution completed in ${duration}ms`);
    console.log(`📊 [fetchDepositReportBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);
    if (resultList.length > 0) {
        console.log("🎯 [fetchDepositReportBigQuery] First row preview:", {
            id: resultList[0].id,
            CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
            REGION: resultList[0].REGION,
            ROUTE: resultList[0].ROUTE_NUMBER,
            DEPOSIT: resultList[0]?.FIVE_GALLON_BOTTLE?.DEPOSIT ?? resultList[0]?.FIVE_GALLON_BOTTLE?.deposit,
            ADDED_BY_DATE: resultList[0].ADDED_BY_DATE
        });
    } else {
        console.log("⚠️ [fetchDepositReportBigQuery] 0 rows matched the query and filters.");
    }
    console.log("=======================================================\n");

    const resultPayload = {
        success: true,
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
        bigQueryStats: {
            bytesProcessed: dataBytesProcessed,
            bytesProcessedMB: totalBytesProcessed_MB,
            bytesBilledMB: totalBytesBilled_MB,
            cached: isCacheHit,
            durationMs: duration,
        },
    };

    setDepositCache(cacheKey, resultPayload);

    return resultPayload;
}

module.exports = fetchDepositReportBigQuery;
module.exports.fetchDepositReportBigQuery = fetchDepositReportBigQuery;
module.exports.clearDepositCache = clearDepositCache;
