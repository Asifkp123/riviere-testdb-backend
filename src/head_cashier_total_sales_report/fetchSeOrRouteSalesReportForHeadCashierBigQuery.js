const admin = require("../firebase");
const { bigquery } = require("../bigquery");
const fetchSeOrRouteSalesReportForHeadCashierFirestore = require("./fetchSeOrRouteSalesReportForHeadCashier");

const db = admin.db;

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();
const countsCache = new Map();
const COUNTS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function resolveRegion(regionId) {
    if (!regionId || regionId === "All" || regionId === "all") {
        return { regionId: "", regionName: "" };
    }
    const cleanId = String(regionId).trim();
    if (regionCache.has(cleanId)) {
        return { regionId: cleanId, regionName: regionCache.get(cleanId) };
    }

    try {
        const doc = await db.collection("REGIONS").doc(cleanId).get();
        if (doc.exists) {
            const data = doc.data() || {};
            const name = data.REGION_NAME || data.NAME || data.REGION || "";
            if (name) {
                regionCache.set(cleanId, name);
                return { regionId: cleanId, regionName: name };
            }
        }
    } catch (err) {
        console.warn("⚠️ [fetchSeOrRouteSalesReportBigQuery] Region lookup warning for ID:", cleanId, err.message);
    }

    return { regionId: cleanId, regionName: cleanId };
}

// In-memory LRU cache for Sales Report (TTL: 3 minutes)
const reportCache = new Map();
const CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

function getCachedReport(key) {
    const entry = reportCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        reportCache.delete(key);
        return null;
    }
    return entry.data;
}

function setCachedReport(key, data) {
    if (reportCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = reportCache.keys().next().value;
        reportCache.delete(oldestKey);
    }
    reportCache.set(key, { data, timestamp: Date.now() });
}

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

/**
 * Ultra-Optimized Sales Executive or Route Sales Report for Head Cashier & Branch Manager
 * Uses columnar storage projection, partition pruning, clustered index, 1-roundtrip BigQuery query,
 * client & server dual LRU caching, and non-blocking counts.
 *
 * @param {Object} params
 * @param {string} params.regionId
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} [params.routeNumber]
 * @param {string} [params.staffId]
 */
async function fetchSeOrRouteSalesReportForHeadCashierBigQuery({
    regionId,
    startDate,
    endDate,
    routeNumber,
    staffId,
}) {
    const startTime = Date.now();

    const start = startDate instanceof Date ? startDate : new Date(startDate);
    const end = endDate instanceof Date ? endDate : new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        throw new Error("Invalid startDate or endDate provided.");
    }

    const pad = (n) => n.toString().padStart(2, "0");
    const startDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const partitionStartDate = new Date(start.getTime() - 24 * 60 * 60 * 1000);
    const partitionEndDate = new Date(end.getTime() + 24 * 60 * 60 * 1000);
    const partitionStartStr = `${partitionStartDate.getFullYear()}-${pad(partitionStartDate.getMonth() + 1)}-${pad(partitionStartDate.getDate())}`;
    const partitionEndStr = `${partitionEndDate.getFullYear()}-${pad(partitionEndDate.getMonth() + 1)}-${pad(partitionEndDate.getDate())}`;

    const cleanRegionId = (regionId ?? "").toString().trim();
    const hasRegion = cleanRegionId.length > 0 && cleanRegionId.toLowerCase() !== "all";

    const routeStr = (routeNumber ?? "").toString().trim();
    const hasRoute = routeStr.length > 0 && routeStr.toLowerCase() !== "all";

    const staffStr = (staffId ?? "").toString().trim();
    const hasStaff = staffStr.length > 0;

    const cacheKey = `${hasRegion ? cleanRegionId : 'ALL'}_${startDateStr}_${endDateStr}_${hasRoute ? routeStr : 'ALL'}_${hasStaff ? staffStr : 'ALL'}`;
    const cachedData = getCachedReport(cacheKey);
    if (cachedData) {
        console.log(`⚡ [fetchSeOrRouteSalesReportBigQuery] Server Cache Hit for ${cacheKey} (0ms, 0 MB)`);
        return cachedData;
    }

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    try {
        const { regionName } = hasRegion ? await resolveRegion(cleanRegionId) : { regionName: "" };

        let billsRouteFilter = "";
        let serviceRouteFilter = "";
        if (hasRoute) {
            billsRouteFilter = " AND (b.ROUTE_NUMBER = @routeStr OR JSON_VALUE(b.raw_data, '$.ROUTE_NUMBER') = @routeStr)";
            serviceRouteFilter = " AND (s.ROUTE_NUMBER = @routeStr OR JSON_VALUE(s.raw_data, '$.ROUTE_NUMBER') = @routeStr)";
        }

        let billsStaffFilter = "";
        let serviceStaffFilter = "";
        if (hasStaff) {
            billsStaffFilter = " AND (b.ADDED_BY_ID = @staffStr OR JSON_VALUE(b.raw_data, '$.ADDED_BY_ID') = @staffStr)";
            serviceStaffFilter = " AND (s.ADDED_BY_ID = @staffStr OR JSON_VALUE(s.raw_data, '$.ADDED_BY_ID') = @staffStr)";
        }

        let billsRegionFilter = "";
        let serviceRegionFilter = "";
        if (hasRegion) {
            billsRegionFilter = regionName && regionName !== cleanRegionId
                ? " AND (b.REGION IN (@regionId, @regionName) OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionId)"
                : " AND (b.REGION = @regionId OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionId)";

            serviceRegionFilter = regionName && regionName !== cleanRegionId
                ? " AND (s.REGION_ID = @regionId OR s.REGION IN (@regionId, @regionName) OR JSON_VALUE(s.raw_data, '$.REGION_ID') = @regionId)"
                : " AND (s.REGION_ID = @regionId OR s.REGION = @regionId OR JSON_VALUE(s.raw_data, '$.REGION_ID') = @regionId)";
        }

        const query = `
        WITH FilteredBills AS (
            SELECT
                b.CUSTOMER_CATEGORY,
                b.GRAND_TOTAL,
                b.STATUS,
                b.TYPE,
                b.AGREEMENT_TYPE,
                b.PAYMENT_TYPE,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.SALES_AMOUNT_TOTAL_ONLY') AS FLOAT64), 0) AS sales_amount_total,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.CARD') AS FLOAT64), 0) AS card_amount,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.CASH') AS FLOAT64), 0) AS cash_amount,
                JSON_VALUE(b.raw_data, '$.CREDIT_CUSTOMER') AS credit_customer,
                JSON_VALUE(b.raw_data, '$.APPROVED_CREDIT_CUSTOMER') AS approved_credit_customer,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.CREDIT') AS FLOAT64), 0) AS credit_amount,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.COUPON_AMOUNT') AS FLOAT64), 0) AS coupon_amount,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.LOST_AMOUNT') AS FLOAT64), 0) AS lost_amount,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.RETURN_AMOUNT') AS FLOAT64), 0) AS return_amount,
                JSON_VALUE(b.raw_data, '$.FROM_TYPE') AS from_type,
                JSON_VALUE(b.raw_data, '$.STAFF_JOB_ROLE') AS staff_job_role,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.TRANSFER_AMOUNT') AS FLOAT64), 0) AS transfer_amount,
                COALESCE(SAFE_CAST(JSON_VALUE(b.raw_data, '$.BANK_AMOUNT') AS FLOAT64), 0) AS bank_amount
            FROM ${T_BILLS} b
            WHERE b.bill_date BETWEEN PARSE_DATE('%Y-%m-%d', @partitionStartStr) AND PARSE_DATE('%Y-%m-%d', @partitionEndStr)
              AND (
                (b.ADDED_BY_DATE >= @startOfDay AND b.ADDED_BY_DATE <= @endOfDay)
                OR (b.ADDED_BY_DATE_MILLIS > 0 AND b.ADDED_BY_DATE_MILLIS >= @startMillis AND b.ADDED_BY_DATE_MILLIS <= @endMillis)
              )
              ${billsRegionFilter}
              ${billsRouteFilter}
              ${billsStaffFilter}
        ),
        BillsAgg AS (
            SELECT
                COUNT(1) AS total_bills_count,
                SUM(sales_amount_total) AS totalSalesAmount,
                SUM(IF(
                    'CARD' IN UNNEST(PAYMENT_TYPE) OR card_amount > 0,
                    card_amount,
                    0
                )) AS totalSalesByCardAmount,
                COUNTIF(card_amount > 0) AS totalCountByCard,
                SUM(IF(
                    CUSTOMER_CATEGORY = 'Corporate Customer' AND GRAND_TOTAL > 0,
                    GRAND_TOTAL,
                    0
                )) AS totalSalesByCorporateCustomers,
                COUNTIF(
                    CUSTOMER_CATEGORY = 'Corporate Customer' AND GRAND_TOTAL > 0
                ) AS totalSalesByCorporateCustomersCount,
                SUM(cash_amount) AS totalSalesByCashAmount,
                COUNTIF(cash_amount > 0) AS totalSalesByCashAmountCount,
                SUM(IF(
                    credit_customer = 'YES' AND approved_credit_customer = 'YES',
                    credit_amount,
                    0
                )) AS salesByCreditInfo,
                COUNTIF(
                    credit_customer = 'YES' AND approved_credit_customer = 'YES'
                ) AS salesByCreditCountInfo,
                COUNTIF(
                    STATUS = 'COMPLETED' AND coupon_amount > 0
                ) AS totalCouponBookSaleCount,
                SUM(IF(
                    STATUS = 'COMPLETED',
                    coupon_amount,
                    0
                )) AS totalCouponBookSaleAmount,
                SUM(IF(
                    credit_customer = 'YES' AND approved_credit_customer = 'YES' AND AGREEMENT_TYPE = 'LOST',
                    lost_amount,
                    0
                )) AS totalLostAmount,
                SUM(IF(
                    STATUS = 'COMPLETED' AND credit_customer = 'YES',
                    return_amount,
                    0
                )) AS returnTotal,
                SUM(IF(
                    TYPE = 'COUPON_RECEIVED',
                    cash_amount,
                    0
                )) AS couponReceivedCash,
                SUM(IF(
                    TYPE = 'EXCESS_TRANSFER' AND from_type = 'CASH' AND staff_job_role IN ('Salesman', 'Driver'),
                    transfer_amount,
                    0
                )) AS cashToCardTransfer,
                SUM(IF(
                    TYPE = 'EXCESS_TRANSFER' AND from_type = 'CARD' AND staff_job_role IN ('Salesman', 'Driver'),
                    transfer_amount,
                    0
                )) AS cardToCashTransfer,
                SUM(bank_amount) AS totalSalesByOnlineAmount,
                COUNTIF(bank_amount > 0) AS totalCountByOnline
            FROM FilteredBills
        ),
        FilteredService AS (
            SELECT
                s.AGREEMENT_TYPE AS agreement_type,
                s.TOTAL_PRICE AS total_price,
                s.RETURN_AMOUNT AS return_amount,
                COALESCE(
                    SAFE_CAST(JSON_VALUE(s.FIVE_GALLON_BOTTLE, '$.DEPOSIT') AS FLOAT64),
                    SAFE_CAST(JSON_VALUE(s.raw_data, '$.FIVE_GALLON_BOTTLE.DEPOSIT') AS FLOAT64),
                    0
                ) AS bottle_deposit
            FROM ${T_SERVICE} s
            WHERE s.added_date BETWEEN PARSE_DATE('%Y-%m-%d', @partitionStartStr) AND PARSE_DATE('%Y-%m-%d', @partitionEndStr)
              AND (
                (s.ADDED_BY_DATE >= @startOfDay AND s.ADDED_BY_DATE <= @endOfDay)
                OR (s.ADDED_BY_DATE_MILLIS > 0 AND s.ADDED_BY_DATE_MILLIS >= @startMillis AND s.ADDED_BY_DATE_MILLIS <= @endMillis)
              )
              AND s.AGREEMENT_TYPE IN ('RETURN', 'CANCEL', 'LOST')
              ${serviceRegionFilter}
              ${serviceRouteFilter}
              ${serviceStaffFilter}
        ),
        ServiceAgg AS (
            SELECT
                SUM(IF(agreement_type = 'LOST', total_price, 0)) AS totalPenalty,
                COUNTIF(agreement_type = 'LOST') AS totalPenaltyCount,
                SUM(IF(agreement_type IN ('RETURN', 'CANCEL') AND return_amount < 0, return_amount, 0)) AS depositReturnedAmount,
                COUNTIF(agreement_type IN ('RETURN', 'CANCEL') AND CAST(FLOOR(bottle_deposit) AS INT64) > 0) AS depositReturnedCount,
                SUM(IF(agreement_type IN ('RETURN', 'CANCEL'), 20.0 * CAST(FLOOR(bottle_deposit) AS INT64), 0)) AS totalDepositReturnBottles
            FROM FilteredService
        )
        SELECT
            (SELECT AS STRUCT * FROM BillsAgg) AS bills_agg,
            (SELECT AS STRUCT * FROM ServiceAgg) AS service_agg
        `;

        const bqOptions = {
            query,
            params: {
                partitionStartStr,
                partitionEndStr,
                startDateStr,
                endDateStr,
                startOfDay,
                endOfDay,
                startMillis,
                endMillis,
                ...(hasRegion ? { regionId: cleanRegionId } : {}),
                ...(hasRegion && regionName ? { regionName } : {}),
                ...(hasRoute ? { routeStr } : {}),
                ...(hasStaff ? { staffStr } : {}),
            },
        };

        const bqStartTime = Date.now();

        // Run BigQuery query in a single network roundtrip
        const bqJobPromise = bigquery.query(bqOptions);

        // Check in-memory counts cache first
        const countsKey = `${hasRegion ? cleanRegionId : 'ALL'}_${startDateStr}_${hasStaff ? staffStr : 'ALL'}`;
        let cachedCounts = countsCache.get(countsKey);
        let countsPromise;
        if (cachedCounts && (Date.now() - cachedCounts.timestamp < COUNTS_CACHE_TTL)) {
            countsPromise = Promise.resolve(cachedCounts.data);
        } else {
            function cashierSettlementQuery() {
                let q = db
                    .collection("CASHIER_SETTLEMENT")
                    .where("ADDED_DATE", ">=", startOfDay)
                    .where("ADDED_DATE", "<=", endOfDay);

                if (hasRegion) {
                    q = q.where("STAFF_REGION_ID", "==", cleanRegionId);
                }
                if (hasRoute) {
                    q = q.where("ROUTE_NUMBER", "array-contains", routeStr);
                }
                if (hasStaff) {
                    q = q.where("STAFF_ID", "==", staffStr);
                }
                return q;
            }

            function staffCountQuery() {
                let q = db
                    .collection("STAFF_DETAILS")
                    .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "Salesman", "Driver"]);

                if (hasRegion) {
                    q = q.where("STAFF_REGION_ID", "==", cleanRegionId);
                }
                if (hasStaff) {
                    q = q.where("STAFF_ID", "==", staffStr);
                }
                return q;
            }

            countsPromise = Promise.race([
                Promise.all([
                    staffCountQuery().count().get().catch(() => ({ data: () => ({ count: 0 }) })),
                    cashierSettlementQuery()
                        .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "Salesman", "Driver"])
                        .count()
                        .get()
                        .catch(() => ({ data: () => ({ count: 0 }) })),
                ]).then((res) => {
                    countsCache.set(countsKey, { data: res, timestamp: Date.now() });
                    return res;
                }),
                new Promise((resolve) => setTimeout(() => resolve([{ data: () => ({ count: 0 }) }, { data: () => ({ count: 0 }) }]), 300))
            ]);
        }

        const [[rows, queryDetails], countsRes] = await Promise.all([bqJobPromise, countsPromise]);
        const bqDuration = Date.now() - bqStartTime;

        const queryStats = queryDetails?.metadata?.statistics?.query || queryDetails?.statistics || {};
        const dataBytesProcessed = Number(queryStats.totalBytesProcessed || queryDetails?.totalBytesProcessed || 0);
        const dataBytesBilled = Number(queryStats.totalBytesBilled || queryDetails?.totalBytesBilled || 0);
        const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
        const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
        const slotMs = queryStats.totalSlotMs || "N/A";
        const isCacheHit = Boolean(queryStats.cacheHit || dataBytesProcessed === 0);

        const processStartTime = Date.now();
        const agg = rows[0] || {};
        const bAgg = agg.bills_agg || {};
        const sAgg = agg.service_agg || {};

        const totalStaffCount = countsRes[0]?.data()?.count ?? 0;
        const totalCompletedStaffCount = countsRes[1]?.data()?.count ?? 0;

        const totalLostAmountVal = toDouble(bAgg.totalLostAmount);
        const returnTotalVal = toDouble(bAgg.returnTotal);
        const couponReceivedCashVal = toDouble(bAgg.couponReceivedCash);
        const cashToCardTransferVal = toDouble(bAgg.cashToCardTransfer);
        const cardToCashTransferVal = toDouble(bAgg.cardToCashTransfer);

        let initialSalesByCredit = toDouble(bAgg.salesByCreditInfo);
        let initialCashAmount = toDouble(bAgg.totalSalesByCashAmount);
        let initialCardAmount = toDouble(bAgg.totalSalesByCardAmount);

        // Exact business logic formulas from fetchSeOrRouteSalesReportForHeadCashier
        const finalSalesByCredit = initialSalesByCredit - totalLostAmountVal + returnTotalVal;
        const finalCashAmount = initialCashAmount + totalLostAmountVal - cashToCardTransferVal + cardToCashTransferVal;
        const finalCardAmount = initialCardAmount + cashToCardTransferVal - cardToCashTransferVal;

        const totalCouponBookSaleCount = toInt(bAgg.totalCouponBookSaleCount);
        const totalCouponBookSaleAmount = toDouble(bAgg.totalCouponBookSaleAmount);

        const result = {
            totalSalesAmount: toDouble(bAgg.totalSalesAmount),
            depositReturnedAmount: toDouble(sAgg.depositReturnedAmount),
            depositReturnedCount: toInt(sAgg.depositReturnedCount),
            totalSalesByCardAmount: finalCardAmount,
            totalCountByCard: toInt(bAgg.totalCountByCard),
            totalSalesByCashAmount: finalCashAmount,
            totalSalesByCashAmountCount: toInt(bAgg.totalSalesByCashAmountCount),
            totalSalesByCorporateCustomers: toDouble(bAgg.totalSalesByCorporateCustomers),
            totalSalesByCorporateCustomersCount: toInt(bAgg.totalSalesByCorporateCustomersCount),
            totalPenalty: toDouble(sAgg.totalPenalty),
            totalPenaltyCount: toInt(sAgg.totalPenaltyCount),
            totalCouponBookSaleAmount,
            totalCouponBookSaleCount,
            totalSalesCouponAmount: totalCouponBookSaleAmount,
            totalSalesCouponCount: totalCouponBookSaleCount,
            totalStaffCount,
            totalCompletedStaffCount,
            shortageAmount: 0,
            shortageCount: 0,
            excessCount: 0,
            excessAmount: 0,
            totalLostAmount: totalLostAmountVal,
            totalDepositReturnBottles: toDouble(sAgg.totalDepositReturnBottles),
            salesByCreditInfo: finalSalesByCredit,
            salesByCreditCountInfo: toInt(bAgg.salesByCreditCountInfo),
            returnTotal: returnTotalVal,
            couponReceivedCash: couponReceivedCashVal,
            cashToCardTransfer: cashToCardTransferVal,
            cardToCashTransfer: cardToCashTransferVal,
            totalSalesByOnlineAmount: toDouble(bAgg.totalSalesByOnlineAmount),
            totalCountByOnline: toInt(bAgg.totalCountByOnline),
            finalReceivedAmount: (finalCashAmount + finalCardAmount + toDouble(bAgg.totalSalesByOnlineAmount) + couponReceivedCashVal) - Math.abs(toDouble(sAgg.depositReturnedAmount)),
        };

        const totalDocsCount = toInt(bAgg.total_bills_count);
        const processDuration = Date.now() - processStartTime;

        setCachedReport(cacheKey, result);

        // Required Console Logs
        const fromWhere = "ALL_SALES";
        const totalAmountSum = result.totalSalesAmount;
        const customersByPaymentTypeList = { length: totalDocsCount };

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

        return result;
    } catch (e) {
        console.error("⚠️ [fetchSeOrRouteSalesReportBigQuery] BigQuery failed, falling back to Firestore:", e.message);
        if (e.stack) console.error(e.stack);
        return fetchSeOrRouteSalesReportForHeadCashierFirestore({
            regionId,
            startDate,
            endDate,
            routeNumber,
            staffId,
        });
    }
}

fetchSeOrRouteSalesReportForHeadCashierBigQuery.clearCache = () => {
    reportCache.clear();
};

module.exports = fetchSeOrRouteSalesReportForHeadCashierBigQuery;
