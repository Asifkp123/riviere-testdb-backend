const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
// Use the high-performance clustered hybrid live view
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.reactive_customers_search_live\``;

// In-memory LRU cache for Re-Active Customer Report results (TTL: 60 seconds)
const reActiveCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getReActiveCache(key) {
    const entry = reActiveCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        reActiveCache.delete(key);
        return null;
    }
    return entry.data;
}

function setReActiveCache(key, data) {
    if (reActiveCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = reActiveCache.keys().next().value;
        reActiveCache.delete(oldestKey);
    }
    reActiveCache.set(key, { data, timestamp: Date.now() });
}

function clearReActiveReportCache() {
    reActiveCache.clear();
    console.log("🧹 [fetchReActiveReportBigQuery] In-memory Re-Active Report cache cleared.");
}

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

/**
 * Optimized Fetch Re-Active Customer Report from BigQuery
 */
async function fetchReActiveReportBigQuery({
    inactiveStartDate,
    inactiveEndDate,
    reactiveStartDate,
    reactiveEndDate,
    startDate,
    endDate,
    dateFilterType,
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    queryText,
    searchTerm,
    page = 0,
    pageSize = 50,
    isExport = false,
} = {}) {
    const startTime = Date.now();
    console.log("========== fetchReActiveReportBigQuery (BigQuery - Clustered Live View) ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    // Resolve date filters
    let effInactiveStart = inactiveStartDate;
    let effInactiveEnd = inactiveEndDate;
    let effReactiveStart = reactiveStartDate;
    let effReactiveEnd = reactiveEndDate;

    if (dateFilterType === 'inactive' && startDate && endDate) {
        effInactiveStart = startDate;
        effInactiveEnd = endDate;
    } else if (dateFilterType === 'reactive' && startDate && endDate) {
        effReactiveStart = startDate;
        effReactiveEnd = endDate;
    }

    const reg = (regionQuery || region || "").trim();
    const rNo = (routeNumber || routeQuery || "").toString().trim();
    const qText = (queryText || searchTerm || "").trim();

    // Check In-Memory Cache
    const cacheKey = JSON.stringify({
        effInactiveStart,
        effInactiveEnd,
        effReactiveStart,
        effReactiveEnd,
        dateFilterType,
        reg,
        rNo,
        qText,
        currentPage,
        limit,
        isExport,
    });

    const cachedResult = getReActiveCache(cacheKey);
    if (cachedResult) {
        console.log("⚡ [fetchReActiveReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
        return cachedResult;
    }

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // 1. INACTIVE DATE FILTER
    if (effInactiveStart && effInactiveEnd) {
        const start = toDateObj(effInactiveStart);
        const end = toDateObj(effInactiveEnd);
        if (start && end) {
            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            queryParams.inactiveStartMillis = startMillis;
            queryParams.inactiveEndMillis = endMillis;

            dynamicFilters += ` AND (
                inactive_timestamp >= @inactiveStartMillis AND 
                inactive_timestamp <= @inactiveEndMillis
            )`;
        }
    }

    // 2. RE-ACTIVE DATE FILTER
    if (effReactiveStart && effReactiveEnd) {
        const start = toDateObj(effReactiveStart);
        const end = toDateObj(effReactiveEnd);
        if (start && end) {
            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            queryParams.reactiveStartMillis = startMillis;
            queryParams.reactiveEndMillis = endMillis;

            dynamicFilters += ` AND (
                reactive_timestamp >= @reactiveStartMillis AND 
                reactive_timestamp <= @reactiveEndMillis
            )`;
        }
    }

    // 3. REGION
    if (reg && reg !== "Region" && reg !== "All") {
        dynamicFilters += ` AND (
            LOWER(REGION) = @regionQueryLower OR
            LOWER(REGION_LOWERCASE) = @regionQueryLower
        )`;
        queryParams.regionQueryLower = reg.toLowerCase();
    }

    // 4. ROUTE NUMBER
    if (rNo && rNo !== "Route" && rNo !== "All") {
        dynamicFilters += ` AND ROUTE_NUMBER = @routeQuery`;
        queryParams.routeQuery = rNo;
    }

    // 5. TEXT SEARCH (Customer Name, Phone, Code, ID)
    if (qText) {
        const cleanQuery = qText.toLowerCase();
        dynamicFilters += ` AND (
            SEARCH((CUSTOMER_NAME, CUSTOMER_CODE, CUSTOMER_PHONE, CUSTOMER_ID, REGION, ROUTE_NUMBER, BUILDING_NAME, LOCATION), @searchQueryText) OR
            LOWER(CUSTOMER_NAME) LIKE @queryPattern OR
            LOWER(CUSTOMER_NAME_LOWERCASE) LIKE @queryPattern OR
            LOWER(CUSTOMER_PHONE) LIKE @queryPattern OR
            LOWER(CUSTOMER_ID) LIKE @queryPattern OR
            LOWER(CUSTOMER_CODE) LIKE @queryPattern
        )`;
        queryParams.searchQueryText = qText;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      SELECT 
        document_id,
        raw_data,
        CUSTOMER_ID,
        CUSTOMER_CODE,
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        REGION,
        ROUTE_NUMBER,
        LOCATION,
        BUILDING_NAME,
        BUILDING_NUMBER,
        FLOOR,
        ROOM_NUMBER,
        sort_timestamp,
        reactive_timestamp,
        inactive_timestamp,
        COUNT(1) OVER() AS total_count
      FROM ${T_CUSTOMERS}
      WHERE 1=1
        ${dynamicFilters}
      ORDER BY sort_timestamp DESC
      ${paginationClause}
    `;

    console.log("Executing Optimized BigQuery query for Re-Active Customer Report...");
    const [job] = await bigquery.createQueryJob({
        query,
        params: queryParams,
    });

    const [rows] = await job.getQueryResults();
    const [metadata] = await job.getMetadata();

    const queryStats = metadata?.statistics?.query || {};
    const stats = metadata?.statistics || {};
    const bytesScanned = parseInt(queryStats.totalBytesBilled || queryStats.totalBytesProcessed || stats.totalBytesProcessed || 0, 10);
    const bytesProcessed = parseInt(queryStats.totalBytesProcessed || stats.totalBytesProcessed || 0, 10);
    const billedMb = (bytesScanned / (1024 * 1024)).toFixed(4);
    const cacheHit = queryStats.cacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)";
    const slotMs = queryStats.totalSlotMs || stats.totalSlotMs || "N/A";
    const durationMs = Date.now() - startTime;

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`🔥 TOTAL BYTES PROCESSED: ${(bytesProcessed / 1024).toFixed(2)} KB (${bytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED   : ${billedMb} MB (${bytesScanned} bytes)`);
    console.log(`⚡ BigQuery Cache Hit    : ${cacheHit}`);
    console.log(`⏱️ Total Slot Millis     : ${slotMs}`);
    console.log(`⏱️ Execution Time        : ${durationMs} ms`);
    console.log("=========================================================\n");

    let totalCount = 0;
    const resultList = [];

    for (const row of rows) {
        if (totalCount === 0 && row.total_count) {
            totalCount = Number(row.total_count) || 0;
        }
        if (!row.raw_data) continue;
        try {
            const dataObj = JSON.parse(row.raw_data);
            dataObj.id = row.document_id;
            dataObj.CUSTOMER_ID = dataObj.CUSTOMER_ID || row.CUSTOMER_ID || row.document_id;

            // Prioritize CUSTOMER_CODE over CUSTOMER_ID
            const custCode = (dataObj.CUSTOMER_CODE || row.CUSTOMER_CODE || "").toString().trim();
            const custId = (dataObj.CUSTOMER_ID || row.CUSTOMER_ID || row.document_id || "").toString().trim();
            dataObj.CUSTOMER_CODE_ID = custCode.length > 0 ? custCode : custId;

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing customer row JSON: ", e);
        }
    }

    const totalPages = Math.max(1, Math.ceil(totalCount / limit));

    const resultPayload = {
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
    };

    setReActiveCache(cacheKey, resultPayload);
    return resultPayload;
}

module.exports = fetchReActiveReportBigQuery;
module.exports.fetchReActiveReportBigQuery = fetchReActiveReportBigQuery;
module.exports.clearReActiveReportCache = clearReActiveReportCache;
module.exports.default = fetchReActiveReportBigQuery;
