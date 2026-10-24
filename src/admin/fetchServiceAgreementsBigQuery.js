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
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;

// In-memory LRU cache for Service Agreements report results (TTL: 60 seconds)
const agreementCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getAgreementCache(key) {
    const entry = agreementCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        agreementCache.delete(key);
        return null;
    }
    return entry.data;
}

function setAgreementCache(key, data) {
    if (agreementCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = agreementCache.keys().next().value;
        agreementCache.delete(oldestKey);
    }
    agreementCache.set(key, { data, timestamp: Date.now() });
}

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} [params.regionQuery]
 * @param {string} [params.salesManQuery]
 * @param {string} [params.customerCategoryQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDayQuery]
 * @param {string} [params.routeNumber]
 * @param {string} [params.productName]
 * @param {string} [params.staffType]
 * @param {string} [params.addedByStaffType]
 * @param {string} [params.addedByStaff]
 * @param {string} [params.serviceAgreementType]
 * @param {string} [params.searchText] - Full-text search term
 * @param {number|string} [params.page] - 0-indexed page number
 * @param {number|string} [params.pageSize] - items per page
 * @param {boolean} [params.isExport] - whether export query
 */
async function fetchServiceAgreementsBigQuery({
    startDate,
    endDate,
    regionQuery,
    salesManQuery,
    customerCategoryQuery,
    customerTypeQuery,
    serviceDayQuery,
    routeNumber,
    productName,
    staffType,
    addedByStaffType,
    addedByStaff,
    serviceAgreementType,
    searchText,
    page = 0,
    pageSize = 100,
    isExport = false,
} = {}) {
    const startTime = Date.now();
    console.log("\n=======================================================");
    console.log("🔍 [fetchServiceAgreementsBigQuery] INCOMING REQUEST");
    console.log("📦 Query Params:", JSON.stringify({
        startDate,
        endDate,
        regionQuery,
        salesManQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDayQuery,
        routeNumber,
        productName,
        staffType,
        addedByStaffType,
        addedByStaff,
        serviceAgreementType,
        searchText,
        page,
        pageSize,
        isExport
    }, null, 2));
    console.log("=======================================================");

    // Fast In-Memory Cache Check (0 MB / 0ms)
    const cacheKey = JSON.stringify({
        startDate,
        endDate,
        regionQuery,
        salesManQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDayQuery,
        routeNumber,
        productName,
        staffType,
        addedByStaffType,
        addedByStaff,
        serviceAgreementType,
        searchText,
        page,
        pageSize,
        isExport
    });

    const cachedResult = getAgreementCache(cacheKey);
    if (cachedResult) {
        console.log("⚡ [fetchServiceAgreementsBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
        return cachedResult;
    }

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 100));
    const offset = isExport ? 0 : currentPage * limit;

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    let dynamicFilters = "";
    const queryParams = {
        startDate: startDateStr,
        endDate: endDateStr,
        startMillis,
        endMillis,
        limit,
        offset,
    };

    if (serviceAgreementType && serviceAgreementType.trim().length > 0) {
        dynamicFilters += " AND AGREEMENT_TYPE = @serviceAgreementType";
        queryParams.serviceAgreementType = serviceAgreementType.trim();
    }

    if (routeNumber && routeNumber !== "Route" && routeNumber.trim().length > 0) {
        dynamicFilters += " AND ROUTE_NUMBER = @routeNumber";
        queryParams.routeNumber = routeNumber.trim();
    }

    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND REGION = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    if (salesManQuery && salesManQuery !== "Salesman" && salesManQuery.trim().length > 0) {
        dynamicFilters += " AND ADDED_BY_NAME = @salesManQuery";
        queryParams.salesManQuery = salesManQuery.trim();
    }

    if (customerCategoryQuery && customerCategoryQuery !== "Customer Category" && customerCategoryQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategoryQuery)";
        queryParams.customerCategoryQuery = customerCategoryQuery.trim();
    }

    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery.trim().length > 0) {
        const ct = customerTypeQuery.trim().toLowerCase();
        if (ct === "pet customer") {
            dynamicFilters += " AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'";
        } else if (ct === "credit customer") {
            dynamicFilters += " AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) != 'YES' AND UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES'";
        } else if (ct === "one time customer" || ct === "one-time customer") {
            dynamicFilters += ` AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) != 'YES' 
                AND UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) != 'YES' 
                AND (
                    REGEXP_CONTAINS(COALESCE(PRODUCTS, ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"') OR
                    REGEXP_CONTAINS(COALESCE(PET_BOTTLE_PRODUCTS, ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"')
                )`;
        } else {
            dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)";
            queryParams.customerTypeQuery = customerTypeQuery.trim();
        }
    }

    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        dynamicFilters += " AND ADDED_ADMIN_TYPE = @staffType";
        queryParams.staffType = staffType.trim();
    }

    if (addedByStaff && addedByStaff !== "Added By Staff" && addedByStaff !== "Select Staff" && addedByStaff !== "All" && addedByStaff.trim().length > 0) {
        dynamicFilters += " AND LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_NAME'), JSON_VALUE(raw_data, '$.referalByName'), JSON_VALUE(raw_data, '$.REFERRAL_BY_NAME'), '')) = LOWER(@addedByStaff)";
        queryParams.addedByStaff = addedByStaff.trim();
    }

    if (addedByStaffType && addedByStaffType !== "Staff Type" && addedByStaffType !== "All" && addedByStaffType.trim().length > 0) {
        dynamicFilters += " AND LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_STAFF_TYPE'), JSON_VALUE(raw_data, '$.referalByStaffType'), JSON_VALUE(raw_data, '$.REFERRAL_BY_STAFF_TYPE'), '')) = LOWER(@addedByStaffType)";
        queryParams.addedByStaffType = addedByStaffType.trim();
    }

    if (serviceDayQuery && serviceDayQuery !== "Service Day" && serviceDayQuery.trim().length > 0) {
        dynamicFilters += " AND @serviceDayQuery IN UNNEST(DELIVERY_DAY)";
        queryParams.serviceDayQuery = serviceDayQuery.trim();
    }

    if (productName && productName !== "Products" && productName.trim().length > 0) {
        dynamicFilters += " AND @productName IN UNNEST(PRODUCT_IDS)";
        queryParams.productName = productName.trim();
    }

    const searchTerm = (searchText || "").trim();
    if (searchTerm.length > 0) {
        dynamicFilters += ` AND (
            SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, AGREEMENT_ID, BILL_ID, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanSearch, '%')
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanSearch, '%')
            OR LOWER(BUILDING_NAME) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(STREET) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(CANCELLED_REMARKS) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_NAME'), '')) LIKE CONCAT('%', @cleanSearch, '%')
            OR document_id = @searchTerm
        )`;
        queryParams.searchIndexQuery = searchTerm;
        queryParams.cleanSearch = searchTerm.toLowerCase();
        queryParams.searchTerm = searchTerm;
    }
    // EXPORT PATH: no COUNT OVER, no ORDER BY, 20k-row pages from one job, sort in JS, no cache
    if (isExport) {
        delete queryParams.limit;
        delete queryParams.offset;

        const exportQuery = `
          SELECT document_id, raw_data AS data
          FROM ${T_SERVICE}
          WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDate), INTERVAL 1 DAY)
                               AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDate), INTERVAL 1 DAY)
            AND ADDED_BY_DATE_MILLIS >= @startMillis
            AND ADDED_BY_DATE_MILLIS <= @endMillis
            ${dynamicFilters}
        `;

        const [exportJob] = await bigquery.createQueryJob({ query: exportQuery, params: queryParams });
        const all = [];
        let pageToken;
        let pageNo = 0;
        do {
            const [rows, nextQuery] = await exportJob.getQueryResults({
                maxResults: 20000,
                pageToken,
                autoPaginate: false,
            });
            for (const row of rows) {
                if (!row.data) continue;
                try {
                    const obj = JSON.parse(row.data);
                    obj.id = row.document_id;
                    all.push(obj);
                } catch (e) {
                    console.error("Error parsing export row JSON: ", e);
                }
            }
            pageToken = nextQuery && nextQuery.pageToken;
            console.log(`📦 [EXPORT] page ${++pageNo} fetched, total rows = ${all.length}`);
        } while (pageToken);
        const [exportMeta] = await exportJob.getMetadata();
        const qs = exportMeta?.statistics?.query || {};
        const bytesProcessed = Number(qs.totalBytesProcessed || 0);
        const bytesBilled = Number(qs.totalBytesBilled || 0);
        console.log("\n============ EXPORT BIGQUERY MB STATS ============");
        console.log(`🔥 BYTES SCANNED : ${(bytesProcessed / 1024 / 1024).toFixed(4)} MB`);
        console.log(`💳 BYTES BILLED  : ${(bytesBilled / 1024 / 1024).toFixed(4)} MB`);
        console.log(`⚡ CACHE HIT     : ${qs.cacheHit ? "YES" : "NO"}`);
        console.log(`⏱️ SLOT MS       : ${qs.totalSlotMs || "N/A"}`);
        console.log(`📊 ROWS EXPORTED : ${all.length}`);
        console.log(`🕒 TOTAL TIME    : ${Date.now() - startTime}ms`);
        console.log("==================================================\n");
        all.sort((a, b) => Number(b.ADDED_BY_DATE_MILLIS || 0) - Number(a.ADDED_BY_DATE_MILLIS || 0));
        console.log(`✅ [EXPORT] done rows=${all.length} in ${Date.now() - startTime}ms`);

        return {
            success: true,
            data: all,
            totalCount: all.length,
            totalPages: 1,
            currentPage: 0,
            pageSize: all.length,
        };
    }
    // Partition-pruned, clustered single-pass query on hybrid live view
    const query = `
      SELECT 
        document_id,
        raw_data AS data,
        COUNT(1) OVER() AS total_count
      FROM ${T_SERVICE}
      WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDate), INTERVAL 1 DAY) 
                           AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDate), INTERVAL 1 DAY)
        AND ADDED_BY_DATE_MILLIS >= @startMillis 
        AND ADDED_BY_DATE_MILLIS <= @endMillis
        ${dynamicFilters}
      ORDER BY ADDED_BY_DATE_MILLIS DESC
      LIMIT @limit OFFSET @offset
    `;

    console.log("🔍 [fetchServiceAgreementsBigQuery] Generated dynamicFilters:", dynamicFilters || "(No dynamic filters)");

    // Run query with BigQuery stats tracking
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
            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing row JSON: ", e);
        }
    }

    const totalPages = Math.ceil(totalCount / limit) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [fetchServiceAgreementsBigQuery] Execution completed in ${duration}ms`);
    console.log(`📊 [fetchServiceAgreementsBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);
    if (resultList.length > 0) {
        console.log("🎯 [fetchServiceAgreementsBigQuery] First row preview:", {
            id: resultList[0].id,
            CUSTOMER_NAME: resultList[0].CUSTOMER_NAME,
            AGREEMENT_TYPE: resultList[0].AGREEMENT_TYPE,
            REGION: resultList[0].REGION,
            ROUTE: resultList[0].ROUTE_NUMBER,
            ADDED_BY_DATE: resultList[0].ADDED_BY_DATE
        });
    } else {
        console.log("⚠️ [fetchServiceAgreementsBigQuery] 0 rows matched the query and filters.");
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

    setAgreementCache(cacheKey, resultPayload);

    return resultPayload;
}

module.exports = fetchServiceAgreementsBigQuery;
module.exports.fetchServiceAgreementsBigQuery = fetchServiceAgreementsBigQuery;
module.exports.clearAgreementCache = function clearAgreementCache() {
    agreementCache.clear();
    console.log("🧹 In-memory Service Agreements cache cleared.");
};
