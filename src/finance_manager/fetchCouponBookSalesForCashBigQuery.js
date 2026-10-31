const { bigquery } = require("../bigquery");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function pad2(n) {
    return n.toString().padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input)) {
        const [year, month, day] = input.split('T')[0].split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.customers_snapshot\``;

// In-memory LRU cache for Region-Wise Coupon Book Sales (TTL: 60 seconds)
const couponBMCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getCouponBMCache(key) {
    const entry = couponBMCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        couponBMCache.delete(key);
        return null;
    }
    return entry.data;
}

function setCouponBMCache(key, data) {
    if (couponBMCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = couponBMCache.keys().next().value;
        couponBMCache.delete(oldestKey);
    }
    couponBMCache.set(key, { data, timestamp: Date.now() });
}

/**
 * High-Performance Region-Wise Coupon Book Sales Fetch for Finance Manager / Cashier
 * Uses partitioned & clustered live view, partition pruning, LEFT JOIN for customer codes,
 * and fast in-memory Node V8 processing.
 *
 * @param {Object} params
 * @param {string} params.regionId
 * @param {string} [params.routeNumber]
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} [params.fromWhere]
 */
async function fetchCouponBookSalesForCashBigQuery({ regionId, routeNumber, startDate, endDate, fromWhere = "COUPON" }) {
    console.log("========== fetchCouponBookSalesForCashBigQuery (Region-Wise) ==========");
    console.log({ regionId, routeNumber, fromWhere, startDate, endDate });
    const startTime = Date.now();

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    // Fast In-Memory Cache Check (0ms / 0 MB)
    const cacheKey = `REGION_${regionId}_${routeNumber || 'ALL'}_${startDateStr}_${endDateStr}_${fromWhere || ''}`;
    const cached = getCouponBMCache(cacheKey);
    if (cached) {
        console.log(`⚡ [fetchCouponBookSalesForCashBigQuery] Served from In-Memory Cache for ${cacheKey} (0ms / 0 MB) [CACHE HIT]`);
        return cached;
    }

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    const regionIdStr = String(regionId);

    const query = `
      SELECT 
        b.document_id,
        COALESCE(
          NULLIF(b.CUSTOMER_CODE, ''),
          NULLIF(JSON_VALUE(b.raw_data, '$.CUSTOMER_CODE'), ''),
          NULLIF(c.CUSTOMER_CODE, ''),
          '-'
        ) AS CUSTOMER_CODE,
        b.raw_data
      FROM ${T_BILLS} b
      LEFT JOIN ${T_CUSTOMERS} c ON b.CUSTOMER_ID = c.CUSTOMER_ID
      WHERE b.bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                            AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
        AND (
          (b.ADDED_BY_DATE_MILLIS > 0 AND b.ADDED_BY_DATE_MILLIS >= @startMillis AND b.ADDED_BY_DATE_MILLIS <= @endMillis)
          OR (b.ADDED_BY_DATE >= @startOfDay AND b.ADDED_BY_DATE <= @endOfDay)
        )
        AND b.STATUS = 'COMPLETED'
        AND SAFE_CAST(JSON_VALUE(b.raw_data, '$.COUPON_AMOUNT') AS FLOAT64) > 0
        AND (
          b.REGION = @regionIdStr
          OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionIdStr
        )
    `;

    const bqOptions = {
        query,
        params: { startDateStr, endDateStr, startOfDay, endOfDay, startMillis, endMillis, regionIdStr }
    };

    console.log(`⏳ Running BigQuery query for BM Coupon Book Sales (regionId=${regionId})...`);
    const bqStartTime = Date.now();

    const [dataJob] = await bigquery.createQueryJob(bqOptions);
    const [rows, , dataResp] = await dataJob.getQueryResults();
    const [metadata] = await dataJob.getMetadata();

    const bqDuration = Date.now() - bqStartTime;
    console.log(`✅ BigQuery query completed in ${bqDuration}ms (Returned ${rows.length} total rows)`);

    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

    const processStartTime = Date.now();
    let couponBookSaleReportList = [];

    for (const row of rows) {
        let data = {};
        try {
            data = typeof row.raw_data === 'string' ? JSON.parse(row.raw_data) : (row.raw_data || {});
        } catch (e) {
            console.error("Error parsing row data", e);
            continue;
        }

        // Pre-populate resolved customer code if missing in document
        if (!data["CUSTOMER_CODE"] || data["CUSTOMER_CODE"] === '' || data["CUSTOMER_CODE"] === '-') {
            data["CUSTOMER_CODE"] = row.CUSTOMER_CODE;
        }

        couponBookSaleReportList.push(data);
    }

    couponBookSaleReportList.sort((a, b) => {
        let dateA = new Date(0);
        if (a.ADDED_BY_DATE) {
            if (a.ADDED_BY_DATE._seconds) dateA = new Date(a.ADDED_BY_DATE._seconds * 1000);
            else dateA = new Date(a.ADDED_BY_DATE);
        }
        let dateB = new Date(0);
        if (b.ADDED_BY_DATE) {
            if (b.ADDED_BY_DATE._seconds) dateB = new Date(b.ADDED_BY_DATE._seconds * 1000);
            else dateB = new Date(b.ADDED_BY_DATE);
        }
        return dateB - dateA;
    });

    let totalAmountWithVat = 0.0;
    let rawCouponAmountSum = 0.0;

    if (couponBookSaleReportList.length > 0) {
        for (const report of couponBookSaleReportList) {
            let itemAmount = toDouble(report["COUPON_AMOUNT"] ?? 0);
            rawCouponAmountSum += itemAmount;

            let couponData = {};
            if (report["COUPON_DATA"]) {
                try {
                    couponData = typeof report["COUPON_DATA"] === 'string' ? JSON.parse(report["COUPON_DATA"]) : report["COUPON_DATA"];
                } catch(e){}
            }

            if (itemAmount === 0 && Object.keys(couponData).length > 0) {
                let couponSubtotal = 0.0;
                for (const key of Object.keys(couponData)) {
                    const entry = couponData[key];
                    if (!entry || typeof entry !== "object") continue;
                    const quantity = toDouble(entry["QUANTITY"] ?? 0);
                    const price = toDouble(entry["PRICE"] ?? 0);
                    couponSubtotal += quantity * price;
                }
                itemAmount = couponSubtotal;
            }

            let taxCategory = (report["TAX_CATEGORY"] || "INCLUDING").toString().trim().toUpperCase();
            if (taxCategory === "") taxCategory = "INCLUDING";
            
            const isExcluding = taxCategory === "EXCLUDING";
            const vatAmount = toDouble(report["VAT_AMOUNT"] ?? 0);

            if (isExcluding && itemAmount > 0 && vatAmount > 0) {
                totalAmountWithVat += itemAmount + vatAmount;
            } else {
                totalAmountWithVat += itemAmount;
            }
        }
    }

    const totalCouponBookSaleCount = couponBookSaleReportList.length;
    let totalCouponBookSaleAmount = 0.0;

    if (couponBookSaleReportList.length > 0 && totalAmountWithVat > 0) {
        totalCouponBookSaleAmount = totalAmountWithVat;
    } else {
        totalCouponBookSaleAmount = rawCouponAmountSum;
    }

    const processDuration = Date.now() - processStartTime;

    const totalAmountSum = totalCouponBookSaleAmount;
    const customersByPaymentTypeList = couponBookSaleReportList;

    console.log("\n=================== PAYMENT TYPE SUMMARY ===================");
    console.log(`💳 Payment Type         : ${fromWhere}`);
    console.log(`💰 Total Payment Amount  : AED ${totalAmountSum.toFixed(2)}`);
    console.log(`👥 Total Customer Docs   : ${customersByPaymentTypeList.length}`);
    console.log("============================================================");

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📍 REGION ID           : ${regionId}`);
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
    console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
    console.log(`📄 Total Result Docs    : ${customersByPaymentTypeList.length}`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");

    console.log("🔴 totalPaymentAmount: " + totalAmountSum);

    const result = {
        couponBookSaleReportList,
        totalCouponBookSaleCount,
        totalCouponBookSaleAmount,
    };

    setCouponBMCache(cacheKey, result);

    return result;
}

module.exports = fetchCouponBookSalesForCashBigQuery;
