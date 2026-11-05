const { bigquery } = require("../bigquery");
const { db } = require("../firebase");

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

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegion(regionId, regionName) {
    let effId = (regionId || "").trim();
    let effName = (regionName || "").trim();

    if (effId && effId !== "all" && effId !== "All" && effId !== "Region") {
        if (regionCache.has(effId)) {
            effName = regionCache.get(effId);
        } else {
            try {
                const snap = await db.collection("REGIONS").doc(effId).get();
                if (snap.exists) {
                    const d = snap.data() || {};
                    const nm = d.REGION_NAME || d.NAME || d.REGION || "";
                    if (nm) {
                        regionCache.set(effId, nm);
                        effName = nm;
                    }
                }
            } catch (err) {
                console.warn("⚠️ [fetchServiceAgreementsBigQueryBM] Region lookup failed for ID:", effId, err.message);
            }
        }
    }

    return { regionId: effId, regionName: effName };
}

/**
 * Core query function for BM Service Agreements via BigQuery
 */
async function executeFetchServiceAgreementsBM({
    startDate,
    fromDate,
    endDate,
    toDate,
    regionId,
    regionQuery,
    region,
    regionName,
    salesManQuery,
    customerCategoryQuery,
    customerTypeQuery,
    serviceDayQuery,
    routeNumber,
    route,
    routeNo,
    productName,
    staffType,
    addedByStaffType,
    addedByStaff,
    serviceAgreementType,
    agreementType,
    searchText,
    queryText,
    page = 0,
    pageSize = 50,
    limit,
    isExport = false,
} = {}) {
    const startTime = Date.now();

    const effAgreementType = (serviceAgreementType || agreementType || "").trim();
    const effRoute = (routeNumber || route || routeNo || "").trim();
    const effSearch = (searchText || queryText || "").trim();

    const cacheKey = JSON.stringify({
        startDate: startDate || fromDate,
        endDate: endDate || toDate,
        regionId,
        region: region || regionName || regionQuery,
        effRoute,
        effAgreementType,
        effSearch,
        salesManQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDayQuery,
        productName,
        staffType,
        addedByStaffType,
        addedByStaff,
        page,
        pageSize: limit || pageSize,
        isExport,
    });

    const cachedResult = getAgreementCache(cacheKey);
    if (cachedResult) {
        console.log(`[Page: fetchServiceAgreementsBigQueryBM] [Collection: SERVICE_AGREEMENTS] Total Memory Used: 0 MB [CACHE HIT]`);
        return cachedResult;
    }

    const start = toDateObj(startDate || fromDate);
    const end = toDateObj(endDate || toDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const currentPage = Math.max(0, toInt(page, 0));
    const limitVal = isExport ? 1000000 : Math.max(1, toInt(limit || pageSize, 50));
    const offsetVal = isExport ? 0 : currentPage * limitVal;

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    // Resolve Region
    const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(
        regionId,
        region || regionName || regionQuery
    );

    let baseFilters = "";
    const baseQueryParams = {
        startDate: startDateStr,
        endDate: endDateStr,
        startMillis,
        endMillis,
    };

    // Region Filter (match on REGION_ID or REGION name)
    if (resolvedRegionId && resolvedRegionId !== "All" && resolvedRegionId !== "all") {
        if (resolvedRegionName && resolvedRegionName !== resolvedRegionId) {
            baseFilters += " AND (REGION_ID = @regionId OR REGION = @regionName)";
            baseQueryParams.regionId = resolvedRegionId;
            baseQueryParams.regionName = resolvedRegionName;
        } else {
            baseFilters += " AND (REGION_ID = @regionId OR REGION = @regionId)";
            baseQueryParams.regionId = resolvedRegionId;
        }
    } else if (resolvedRegionName && resolvedRegionName !== "All" && resolvedRegionName !== "all" && resolvedRegionName !== "Region") {
        baseFilters += " AND REGION = @regionName";
        baseQueryParams.regionName = resolvedRegionName;
    }

    // Route Filter
    if (effRoute && effRoute !== "Route" && effRoute !== "All" && effRoute !== "all" && effRoute.length > 0) {
        baseFilters += " AND ROUTE_NUMBER = @routeNumber";
        baseQueryParams.routeNumber = effRoute;
    }

    // Optional filters matching Admin logic
    if (salesManQuery && salesManQuery !== "Salesman" && salesManQuery.trim().length > 0) {
        baseFilters += " AND ADDED_BY_NAME = @salesManQuery";
        baseQueryParams.salesManQuery = salesManQuery.trim();
    }

    if (customerCategoryQuery && customerCategoryQuery !== "Customer Category" && customerCategoryQuery.trim().length > 0) {
        baseFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategoryQuery)";
        baseQueryParams.customerCategoryQuery = customerCategoryQuery.trim();
    }

    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery.trim().length > 0) {
        const ct = customerTypeQuery.trim().toLowerCase();
        if (ct === "pet customer") {
            baseFilters += " AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'";
        } else if (ct === "credit customer") {
            baseFilters += " AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) != 'YES' AND UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES'";
        } else if (ct === "one time customer" || ct === "one-time customer") {
            baseFilters += ` AND UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) != 'YES' 
                AND UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) != 'YES' 
                AND (
                    REGEXP_CONTAINS(COALESCE(PRODUCTS, ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"') OR
                    REGEXP_CONTAINS(COALESCE(PET_BOTTLE_PRODUCTS, ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"')
                )`;
        } else {
            baseFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@customerTypeQuery)";
            baseQueryParams.customerTypeQuery = customerTypeQuery.trim();
        }
    }

    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        baseFilters += " AND ADDED_ADMIN_TYPE = @staffType";
        baseQueryParams.staffType = staffType.trim();
    }

    if (addedByStaff && addedByStaff !== "Added By Staff" && addedByStaff !== "Select Staff" && addedByStaff !== "All" && addedByStaff.trim().length > 0) {
        baseFilters += " AND LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_NAME'), JSON_VALUE(raw_data, '$.referalByName'), JSON_VALUE(raw_data, '$.REFERRAL_BY_NAME'), '')) = LOWER(@addedByStaff)";
        baseQueryParams.addedByStaff = addedByStaff.trim();
    }

    if (addedByStaffType && addedByStaffType !== "Staff Type" && addedByStaffType !== "All" && addedByStaffType.trim().length > 0) {
        baseFilters += " AND LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_STAFF_TYPE'), JSON_VALUE(raw_data, '$.referalByStaffType'), JSON_VALUE(raw_data, '$.REFERRAL_BY_STAFF_TYPE'), '')) = LOWER(@addedByStaffType)";
        baseQueryParams.addedByStaffType = addedByStaffType.trim();
    }

    if (serviceDayQuery && serviceDayQuery !== "Service Day" && serviceDayQuery.trim().length > 0) {
        baseFilters += " AND @serviceDayQuery IN UNNEST(DELIVERY_DAY)";
        baseQueryParams.serviceDayQuery = serviceDayQuery.trim();
    }

    if (productName && productName !== "Products" && productName.trim().length > 0) {
        baseFilters += " AND @productName IN UNNEST(PRODUCT_IDS)";
        baseQueryParams.productName = productName.trim();
    }

    // Search filter
    if (effSearch.length > 0) {
        baseFilters += ` AND (
            SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, AGREEMENT_ID, BILL_ID, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanSearch, '%')
            OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanSearch, '%')
            OR LOWER(BUILDING_NAME) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(STREET) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(CANCELLED_REMARKS) LIKE CONCAT('%', @cleanSearch, '%')
            OR LOWER(COALESCE(JSON_VALUE(raw_data, '$.REFERAL_BY_NAME'), '')) LIKE CONCAT('%', @cleanSearch, '%')
            OR document_id = @searchTerm
        )`;
        baseQueryParams.searchIndexQuery = effSearch;
        baseQueryParams.cleanSearch = effSearch.toLowerCase();
        baseQueryParams.searchTerm = effSearch;
    }

    // Agreement Type specific filter
    let dynamicFilters = baseFilters;
    const queryParams = {
        ...baseQueryParams,
        limit: limitVal,
        offset: offsetVal,
    };

    if (effAgreementType && effAgreementType !== "All" && effAgreementType !== "ALL" && effAgreementType.length > 0) {
        dynamicFilters += " AND UPPER(AGREEMENT_TYPE) = UPPER(@serviceAgreementType)";
        queryParams.serviceAgreementType = effAgreementType;
    }

    // 1. Concurrently run the counts query for all 5 categories (NEW, EXTRA, RETURN, LOST, CANCEL)
    const countsQuery = `
      SELECT
        COUNTIF(UPPER(AGREEMENT_TYPE) = 'NEW') AS countNew,
        COUNTIF(UPPER(AGREEMENT_TYPE) = 'EXTRA') AS countExtra,
        COUNTIF(UPPER(AGREEMENT_TYPE) = 'RETURN') AS countReturn,
        COUNTIF(UPPER(AGREEMENT_TYPE) = 'LOST') AS countLost,
        COUNTIF(UPPER(AGREEMENT_TYPE) = 'CANCEL') AS countCancel,
        COUNT(1) AS totalAcrossAll
      FROM ${T_SERVICE}
      WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDate), INTERVAL 1 DAY) 
                           AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDate), INTERVAL 1 DAY)
        AND ADDED_BY_DATE_MILLIS >= @startMillis 
        AND ADDED_BY_DATE_MILLIS <= @endMillis
        ${baseFilters}
    `;

    // 2. Data query for paginated results
    const dataQuery = `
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

    const [countsJobPromise, dataJobPromise] = await Promise.all([
        bigquery.createQueryJob({ query: countsQuery, params: baseQueryParams }),
        bigquery.createQueryJob({ query: dataQuery, params: queryParams }),
    ]);

    const countsJob = countsJobPromise[0];
    const dataJob = dataJobPromise[0];

    const [[countsRows], [dataRows], [countsMetadata], [dataMetadata]] = await Promise.all([
        countsJob.getQueryResults(),
        dataJob.getQueryResults(),
        countsJob.getMetadata(),
        dataJob.getMetadata(),
    ]);

    const countsBytes = Number(countsMetadata?.statistics?.query?.totalBytesProcessed || countsMetadata?.statistics?.totalBytesProcessed || 0);
    const dataBytes = Number(dataMetadata?.statistics?.query?.totalBytesProcessed || dataMetadata?.statistics?.totalBytesProcessed || 0);
    const totalBytesProcessed_MB = ((countsBytes + dataBytes) / 1024 / 1024).toFixed(4);

    console.log(`[Page: fetchServiceAgreementsBigQueryBM] [Collection: SERVICE_AGREEMENTS] Total Memory Used: ${totalBytesProcessed_MB} MB`);

    // Parse counts
    const countRow = countsRows && countsRows.length > 0 ? countsRows[0] : {};
    const categoryCounts = {
        NEW: Number(countRow.countNew) || 0,
        EXTRA: Number(countRow.countExtra) || 0,
        RETURN: Number(countRow.countReturn) || 0,
        LOST: Number(countRow.countLost) || 0,
        CANCEL: Number(countRow.countCancel) || 0,
        TOTAL: Number(countRow.totalAcrossAll) || 0,
    };

    let totalCount = 0;
    const resultList = [];

    for (const row of dataRows) {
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

    const totalPages = Math.ceil(totalCount / limitVal) || 1;
    const duration = Date.now() - startTime;

    const resultPayload = {
        success: true,
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limitVal,
        counts: categoryCounts,
        durationMs: duration,
    };

    setAgreementCache(cacheKey, resultPayload);
    return resultPayload;
}

/**
 * Express Controller: Route handler for BM Service Agreements
 * Supports both GET and POST requests
 */
async function fetchServiceAgreementsBigQueryBM(req, res) {
    try {
        const payload = { ...(req.query || {}), ...(req.body || {}) };
        const result = await executeFetchServiceAgreementsBM(payload);
        return res.status(200).json(result);
    } catch (error) {
        console.error("❌ Error in fetchServiceAgreementsBigQueryBM:", error);
        if (!res.headersSent) {
            return res.status(500).json({ success: false, message: error.message });
        }
    }
}

module.exports = fetchServiceAgreementsBigQueryBM;
module.exports.fetchServiceAgreementsBigQueryBM = fetchServiceAgreementsBigQueryBM;
module.exports.executeFetchServiceAgreementsBM = executeFetchServiceAgreementsBM;
module.exports.clearAgreementCache = function () {
    agreementCache.clear();
    console.log("🧹 [fetchServiceAgreementsBigQueryBM] In-memory cache cleared.");
};
