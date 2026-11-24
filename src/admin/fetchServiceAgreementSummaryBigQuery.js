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
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.customers_search_live\``;

// In-memory LRU cache for Service Agreement Summary report (TTL: 60 seconds)
const summaryCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

function getSummaryCache(key) {
    const entry = summaryCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        summaryCache.delete(key);
        return null;
    }
    return entry.data;
}

function setSummaryCache(key, data) {
    if (summaryCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = summaryCache.keys().next().value;
        summaryCache.delete(oldestKey);
    }
    summaryCache.set(key, { data, timestamp: Date.now() });
}

/**
 * Fetch staff progress summary for service agreements.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} [params.regionQuery]
 * @param {string} [params.addedByStaffType]
 * @param {string} [params.addedByStaff]
 * @param {number|string} [params.page] - 0-indexed page number
 * @param {number|string} [params.pageSize] - items per page (default 100)
 * @param {boolean} [params.isExport] - whether to fetch all records without pagination
 */
async function fetchServiceAgreementSummaryBigQuery({
    startDate,
    endDate,
    regionQuery,
    addedByStaffType,
    addedByStaff,
    page = 0,
    pageSize = 100,
    isExport = false,
} = {}) {
    const startTime = Date.now();
    const currentPage = Math.max(0, toInt(page, 0));
    const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 100));
    const offset = isExport ? 0 : currentPage * limit;

    const cacheKey = JSON.stringify({
        startDate,
        endDate,
        regionQuery,
        addedByStaffType,
        addedByStaff,
        page: currentPage,
        pageSize: limit,
        isExport,
    });

    const cached = getSummaryCache(cacheKey);
    if (cached) {
        console.log("⚡ [fetchServiceAgreementSummaryBigQuery] Returning memory-cached result");
        return cached;
    }

    const start = toDateObj(startDate) || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const end = toDateObj(endDate) || new Date();

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    // Preceding calendar month based on startDate (for New Register Cancel cohort)
    const prevMonthStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    const prevMonthEnd = new Date(start.getFullYear(), start.getMonth(), 0, 23, 59, 59, 999);
    const prevMonthStartStr = `${prevMonthStart.getFullYear()}-${pad2(prevMonthStart.getMonth() + 1)}-${pad2(prevMonthStart.getDate())}`;
    const prevMonthEndStr = `${prevMonthEnd.getFullYear()}-${pad2(prevMonthEnd.getMonth() + 1)}-${pad2(prevMonthEnd.getDate())}`;
    const prevMonthCancelMax = new Date(prevMonthEnd.getTime() + 46 * 24 * 60 * 60 * 1000);
    const prevMonthCancelMaxStr = `${prevMonthCancelMax.getFullYear()}-${pad2(prevMonthCancelMax.getMonth() + 1)}-${pad2(prevMonthCancelMax.getDate())}`;

    let dynamicFilters = "";
    const queryParams = {
        startDate: startDateStr,
        endDate: endDateStr,
        startMillis,
        endMillis,
        prevMonthStart: prevMonthStartStr,
        prevMonthEnd: prevMonthEndStr,
        prevMonthCancelMax: prevMonthCancelMaxStr,
        limit,
        offset,
    };

    if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND sa.REGION = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    // SQL expression for staff id, staff name and staff type
    const staffIdExpr = `COALESCE(
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERAL_BY_ID')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referalById')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERRAL_BY_ID')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referralById')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERAL_STAFF_ID')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referralStaffId')), ''),
        NULLIF(TRIM(SAFE_CAST(sa.ADDED_BY_ID AS STRING)), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.ADDED_BY_ID')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.addedById')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.ADDED_BY_USER_ID')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.addedByUserId')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.STAFF_ID')), ''),
        '-'
    )`;

    const staffNameExpr = `COALESCE(
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERAL_BY_NAME')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referalByName')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERRAL_BY_NAME')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referralByName')), ''),
        NULLIF(TRIM(sa.ADDED_BY_NAME), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.ADDED_BY_NAME')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.addedByName')), ''),
        '-'
    )`;

    const staffTypeExpr = `COALESCE(
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERAL_BY_STAFF_TYPE')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referalByStaffType')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.REFERRAL_BY_STAFF_TYPE')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.referralByStaffType')), ''),
        NULLIF(TRIM(sa.ADDED_ADMIN_TYPE), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.ADDED_ADMIN_TYPE')), ''),
        NULLIF(TRIM(JSON_VALUE(sa.raw_data, '$.addedAdminType')), ''),
        '-'
    )`;

    if (addedByStaffType && addedByStaffType !== "Staff Type" && addedByStaffType !== "All" && addedByStaffType.trim().length > 0) {
        dynamicFilters += ` AND LOWER(${staffTypeExpr}) = LOWER(@addedByStaffType)`;
        queryParams.addedByStaffType = addedByStaffType.trim();
    }

    if (addedByStaff && addedByStaff !== "Added By Staff" && addedByStaff !== "Select Staff" && addedByStaff !== "All" && addedByStaff.trim().length > 0) {
        dynamicFilters += ` AND (LOWER(${staffNameExpr}) = LOWER(@addedByStaff) OR ${staffIdExpr} = @addedByStaff)`;
        queryParams.addedByStaff = addedByStaff.trim();
    }

    if (isExport) {
        delete queryParams.limit;
        delete queryParams.offset;
    }

    const query = `
      WITH current_period AS (
        SELECT 
          COALESCE(NULLIF(TRIM(sa.REGION), ''), '-') AS region,
          ${staffIdExpr} AS addedByStaffId,
          ${staffNameExpr} AS addedByStaffName,
          ${staffTypeExpr} AS addedByStaffType,
          COUNTIF(UPPER(sa.AGREEMENT_TYPE) = 'NEW') AS newCount,
          COUNTIF(UPPER(sa.AGREEMENT_TYPE) = 'CANCEL') AS cancelCount,
          0 AS newRegisterCancel
        FROM ${T_SERVICE} sa
        WHERE sa.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDate), INTERVAL 1 DAY) 
                               AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDate), INTERVAL 1 DAY)
          AND sa.ADDED_BY_DATE_MILLIS >= @startMillis 
          AND sa.ADDED_BY_DATE_MILLIS <= @endMillis
          ${dynamicFilters}
        GROUP BY region, addedByStaffId, addedByStaffType, addedByStaffName
      ),
      prev_month_cancels AS (
        SELECT 
          COALESCE(NULLIF(TRIM(sa.REGION), ''), '-') AS region,
          ${staffIdExpr} AS addedByStaffId,
          ${staffNameExpr} AS addedByStaffName,
          ${staffTypeExpr} AS addedByStaffType,
          0 AS newCount,
          0 AS cancelCount,
          COUNT(DISTINCT sa.CUSTOMER_ID) AS newRegisterCancel
        FROM ${T_SERVICE} sa
        INNER JOIN ${T_CUSTOMERS} c
          ON sa.CUSTOMER_ID = c.CUSTOMER_ID
        WHERE UPPER(sa.AGREEMENT_TYPE) = 'CANCEL'
          AND sa.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @prevMonthStart), INTERVAL 1 DAY) 
                               AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @prevMonthCancelMax), INTERVAL 1 DAY)
          ${dynamicFilters}
          AND COALESCE(
            SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S%Ez', c.CUSTOMER_JOINED_DATE)),
            SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', c.CUSTOMER_JOINED_DATE)),
            SAFE.PARSE_DATE('%Y-%m-%d', c.CUSTOMER_JOINED_DATE),
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(c.CUSTOMER_JOINED_DATE AS INT64)))
          ) BETWEEN PARSE_DATE('%Y-%m-%d', @prevMonthStart) AND PARSE_DATE('%Y-%m-%d', @prevMonthEnd)
          AND DATE_DIFF(
            DATE(TIMESTAMP_MILLIS(sa.ADDED_BY_DATE_MILLIS)),
            COALESCE(
              SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S%Ez', c.CUSTOMER_JOINED_DATE)),
              SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', c.CUSTOMER_JOINED_DATE)),
              SAFE.PARSE_DATE('%Y-%m-%d', c.CUSTOMER_JOINED_DATE),
              SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(c.CUSTOMER_JOINED_DATE AS INT64)))
            ),
            DAY
          ) BETWEEN 0 AND 45
        GROUP BY region, addedByStaffId, addedByStaffType, addedByStaffName
      ),
      combined AS (
        SELECT * FROM current_period
        UNION ALL
        SELECT * FROM prev_month_cancels
      ),
      aggregated AS (
        SELECT 
          COALESCE(MAX(NULLIF(TRIM(region), '-')), '-') AS region,
          COALESCE(MAX(NULLIF(TRIM(addedByStaffId), '-')), '-') AS addedByStaffId,
          COALESCE(MAX(NULLIF(UPPER(TRIM(addedByStaffType)), '-')), '-') AS addedByStaffType,
          COALESCE(MAX(NULLIF(TRIM(addedByStaffName), '-')), '-') AS addedByStaffName,
          SUM(newCount) AS newCount,
          SUM(cancelCount) AS cancelCount,
          SUM(newRegisterCancel) AS newRegisterCancel,
          COUNT(1) OVER() AS total_count
        FROM combined
        GROUP BY 
          CASE 
            WHEN addedByStaffId IS NOT NULL AND addedByStaffId != '-' AND TRIM(addedByStaffId) != '' 
            THEN TRIM(addedByStaffId)
            ELSE CONCAT(
              COALESCE(TRIM(region), '-'), '||', 
              COALESCE(UPPER(TRIM(addedByStaffType)), '-'), '||', 
              COALESCE(TRIM(addedByStaffName), '-')
            )
          END
      )
      SELECT *
      FROM aggregated
      ORDER BY newCount DESC, cancelCount ASC, addedByStaffName ASC
      ${isExport ? "" : "LIMIT @limit OFFSET @offset"}
    `;

    console.log("🔍 [fetchServiceAgreementSummaryBigQuery] Running summary query with page:", currentPage, "limit:", limit, "isExport:", isExport);

    const [job] = await bigquery.createQueryJob({ query, params: queryParams });
    const [rows] = await job.getQueryResults();

    const [metadata] = await job.getMetadata();
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const bytesProcessed = Number(queryStats.totalBytesProcessed || 0);
    const duration = Date.now() - startTime;

    let totalCount = 0;
    if (rows.length > 0) {
        totalCount = rows[0].total_count ? (Number(rows[0].total_count) || 0) : rows.length;
    }

    const totalPages = isExport ? 1 : (Math.ceil(totalCount / limit) || 1);

    console.log(`⏱️ [fetchServiceAgreementSummaryBigQuery] Query completed in ${duration}ms, rows: ${rows.length}, total: ${totalCount}, pages: ${totalPages}`);

    const resultPayload = {
        success: true,
        data: rows.map(r => ({
            region: r.region || "-",
            addedByStaffId: r.addedByStaffId || "-",
            addedByStaffType: r.addedByStaffType || "-",
            addedByStaffName: r.addedByStaffName || "-",
            newCount: Number(r.newCount) || 0,
            cancelCount: Number(r.cancelCount) || 0,
            newRegisterCancel: Number(r.newRegisterCancel) || 0,
        })),
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
        durationMs: duration,
    };

    setSummaryCache(cacheKey, resultPayload);
    return resultPayload;
}

module.exports = fetchServiceAgreementSummaryBigQuery;
module.exports.fetchServiceAgreementSummaryBigQuery = fetchServiceAgreementSummaryBigQuery;
module.exports.clearSummaryCache = function clearSummaryCache() {
    summaryCache.clear();
    console.log("🧹 In-memory Service Agreement Summary cache cleared.");
};
