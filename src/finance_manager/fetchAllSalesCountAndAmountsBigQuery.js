const { bigquery } = require("../bigquery");
const { db } = require("../firebase");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function parseDateString(dateStr) {
    if (!dateStr) return new Date();
    if (dateStr instanceof Date) return dateStr;
    if (typeof dateStr.toDate === "function") return dateStr.toDate();
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
        const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? new Date() : d;
}

/**
 * Replace these dataset and table names with your actual BigQuery config.
 * E.g., if using Firebase extensions, dataset might be 'firestore_export'
 * and table might be 'BILLS_raw_latest' or 'BILLS_schema_latest'.
 */
const BQ_PROJECT = "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live views
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;
const T_SETTLEMENT = `\`${BQ_PROJECT}.CASHIER_SETTLEMENT.CASHIER_SETTLEMENT_raw_changelog\``;
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

// In-memory master cache for active staff role counts (TTL: 10 minutes)
let cachedStaffCount = null;
let cachedStaffCountTime = 0;
const STAFF_CACHE_TTL = 10 * 60 * 1000;

async function getStaffCount() {
    if (cachedStaffCount !== null && (Date.now() - cachedStaffCountTime < STAFF_CACHE_TTL)) {
        return cachedStaffCount;
    }
    try {
        const snap = await db.collection("STAFF_DETAILS")
            .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "Salesman", "Driver"])
            .count()
            .get();
        cachedStaffCount = snap.data().count;
        cachedStaffCountTime = Date.now();
        return cachedStaffCount;
    } catch (e) {
        console.error("Error fetching staff count:", e);
        return cachedStaffCount || 0;
    }
}

function clearStaffCountCache() {
    cachedStaffCount = null;
    cachedStaffCountTime = 0;
}

// In-memory LRU cache for All Sales Count and Amounts (TTL: 60 seconds)
const salesCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getSalesCache(key) {
    const entry = salesCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        salesCache.delete(key);
        return null;
    }
    return entry.data;
}

function setSalesCache(key, data) {
    if (salesCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = salesCache.keys().next().value;
        salesCache.delete(oldestKey);
    }
    salesCache.set(key, { data, timestamp: Date.now() });
}

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchAllSalesCountAndAmountsBigQuery({ startDate, endDate }) {
    console.log("🚀 Function Started: fetchAllSalesCountAndAmountsBigQuery");
    const startTime = Date.now();

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startDateStr = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())}`;
    const endDateStr = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())}`;

    // Fast In-Memory Cache Check (0ms / 0 MB)
    const cacheKey = `${startDateStr}_${endDateStr}`;
    const cached = getSalesCache(cacheKey);
    if (cached) {
        console.log(`⚡ [fetchAllSalesCountAndAmountsBigQuery] Served from In-Memory Cache for ${cacheKey} (0ms / 0 MB) [CACHE HIT]`);
        return cached;
    }

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startTimestamp = startDateObj.getTime();
    const endTimestamp = endDateObj.getTime() + (24 * 60 * 60 * 1000) - 1;

    // Fixed timestamp limit for BigQuery Partition pruning (2 days prior to start date)
    const limitDateObj = new Date(startDateObj.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad(limitDateObj.getMonth() + 1)}-${pad(limitDateObj.getDate())} 00:00:00 UTC`;

    const result = {
        totalSalesAmount: 0,
        depositReturnedAmount: 0,
        depositReturnedCount: 0,
        totalSalesByCardAmount: 0,
        totalSalesByCashAmount: 0,
        totalSalesByCashAmountCount: 0,
        totalSalesByCorporateCustomers: 0,
        totalSalesByCorporateCustomersCount: 0,
        totalPenalty: 0,
        totalPenaltyCount: 0,
        totalStaffCount: 0,
        totalCompletedStaffCount: 0,
        shortageAmount: 0,
        shortageCount: 0,
        excessCount: 0,
        excessAmount: 0,
        salesByCreditInfo: 0,
        salesByCreditCountInfo: 0,
        totalSalesCouponAmount: 0,
        totalSalesCouponCount: 0,
        totalCouponBookSaleAmount: 0,
        totalCouponBookSaleCount: 0,
        totalDepositReturnBottles: 0,
        saleByCouponAmount: 0,
        couponReceivedCash: 0,
        cashToCardTransfer: 0,
        cardToCashTransfer: 0,
        returnTotal: 0,
        totalLostAmount: 0,
        totalCouponsFromData: 0,
        totalCountByCard: 0,
        totalSalesByOnlineAmount: 0,
        totalCountByOnline: 0,
        couponLeafCount: 0,
    };

    try {
        // Helper to get the latest version of documents from a changelog table
        const getLatestDocsSql = (tableName, dateColumn = null, timeFilterEnabled = true) => {
            // Remove upper bound on timestamp to ensure we get the latest updates for historical records
            const timeFilter = timeFilterEnabled 
                ? `WHERE timestamp >= TIMESTAMP('${timestampLimit}')` 
                : "WHERE 1=1";
                
            let jsonFilter = "";
            if (dateColumn) {
                jsonFilter = ` 
                  AND (
                    (JSON_VALUE(data, '$.${dateColumn}') IS NOT NULL AND JSON_VALUE(data, '$.${dateColumn}') >= @startOfDay AND JSON_VALUE(data, '$.${dateColumn}') <= @endOfDay)
                    OR 
                    (JSON_VALUE(data, '$.${dateColumn}._seconds') IS NOT NULL AND 
                     CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) >= @startTimestampSeconds AND 
                     CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) <= @endTimestampSeconds)
                  )
                `;
            }

            return `
              SELECT 
                SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
                ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
              FROM ${tableName}
              ${timeFilter}
              ${jsonFilter}
              GROUP BY document_name
              HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
            `;
        };

        // --- Single optimized query using BigQuery JS UDF to avoid downloading thousands of large JSON rows ---
        const ultimateQuery = `
CREATE TEMP FUNCTION process_bill(data STRING)
RETURNS STRUCT<
  couponLeafCount FLOAT64,
  saleByCouponAmount FLOAT64,
  hasCouponBook BOOL,
  totalCouponsFromData INT64,
  totalAmountWithVat FLOAT64
>
LANGUAGE js AS """
  let res = {
    couponLeafCount: 0,
    saleByCouponAmount: 0,
    hasCouponBook: false,
    totalCouponsFromData: 0,
    totalAmountWithVat: 0
  };
  try {
    let d = JSON.parse(data);
    let toDouble = (v) => { let n = Number(v); return Number.isFinite(n) ? n : 0; };
    
    let is_coupon_payment = false;
    if (Array.isArray(d.PAYMENT_TYPE)) {
      is_coupon_payment = d.PAYMENT_TYPE.includes('COUPON');
    }

    if (is_coupon_payment) {
      if (Array.isArray(d.COUPON_DETAILS) && d.COUPON_DETAILS.length > 0) {
        d.COUPON_DETAILS.forEach(c => {
          let coupon = typeof c === 'string' ? JSON.parse(c) : c;
          let r = toDouble(coupon.redeemed_count);
          let l = toDouble(coupon.leaf_price);
          if (r > 0) {
            res.couponLeafCount += r;
            res.saleByCouponAmount += (r * l);
          }
        });
      }
    }
    if (d.STATUS === 'COMPLETED' && toDouble(d.COUPON_AMOUNT) > 0) {
      res.hasCouponBook = true;
      let cData = null;
      if (typeof d.COUPON_DATA === 'string') {
        try { cData = JSON.parse(d.COUPON_DATA); } catch(e){}
      } else {
        cData = d.COUPON_DATA;
      }

      if (cData && typeof cData === 'object') {
        res.totalCouponsFromData += Object.keys(cData).length;
      }
      
      let itemAmount = toDouble(d.COUPON_AMOUNT);
      if (itemAmount === 0 && cData && typeof cData === 'object') {
        let sub = 0;
        Object.values(cData).forEach(entry => {
          if (entry && typeof entry === 'object') {
            sub += toDouble(entry.QUANTITY) * toDouble(entry.PRICE);
          }
        });
        itemAmount = sub;
      }
      
      let tax = (d.TAX_CATEGORY || 'INCLUDING').toString().trim().toUpperCase();
      let vat = itemAmount * 0.05; // Matches frontend Dart calculation exactly
      if (tax === 'EXCLUDING' && itemAmount > 0 && vat > 0) {
        res.totalAmountWithVat += (itemAmount + vat);
      } else {
        res.totalAmountWithVat += itemAmount;
      }
    }
  } catch(e) {}
  return res;
""";

          WITH FilteredBills AS (
            SELECT 
              document_id,
              raw_data AS data
            FROM ${T_BILLS}
            WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                                AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
              AND (
                (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
                OR (ADDED_BY_DATE_MILLIS > 0 AND ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
              )
          ),
          BillsAgg AS (
            SELECT
              COUNT(1) AS total_bills_count,
              SUM(CAST(JSON_VALUE(data, '$.SALES_AMOUNT_TOTAL_ONLY') AS FLOAT64)) AS sum_sales_amount_total,
              SUM(IF(EXISTS(SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PAYMENT_TYPE')) p WHERE JSON_VALUE(p) = 'CARD'), CAST(JSON_VALUE(data, '$.CARD') AS FLOAT64), 0)) AS sum_card,
              COUNTIF(EXISTS(SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PAYMENT_TYPE')) p WHERE JSON_VALUE(p) = 'CARD') AND CAST(JSON_VALUE(data, '$.CARD') AS FLOAT64) > 0) AS count_card,
              SUM(IF(JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = 'Corporate Customer', CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64), 0)) AS sum_corp_grand_total,
              COUNTIF(JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = 'Corporate Customer') AS count_corp,
              SUM(CAST(JSON_VALUE(data, '$.CASH') AS FLOAT64)) AS sum_cash,
              COUNTIF(CAST(JSON_VALUE(data, '$.CASH') AS FLOAT64) > 0) AS count_cash,
              SUM(IF(JSON_VALUE(data, '$.CREDIT_CUSTOMER') = 'YES' AND JSON_VALUE(data, '$.APPROVED_CREDIT_CUSTOMER') = 'YES', CAST(JSON_VALUE(data, '$.CREDIT') AS FLOAT64), 0)) AS sum_credit,
              COUNTIF(JSON_VALUE(data, '$.CREDIT_CUSTOMER') = 'YES' AND JSON_VALUE(data, '$.APPROVED_CREDIT_CUSTOMER') = 'YES') AS count_credit,
              SUM(IF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED' AND EXISTS(SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PAYMENT_TYPE')) p WHERE JSON_VALUE(p) = 'COUPON'), CAST(JSON_VALUE(data, '$.COUPON') AS FLOAT64), 0)) AS sum_coupon,
              COUNTIF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED' AND EXISTS(SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PAYMENT_TYPE')) p WHERE JSON_VALUE(p) = 'COUPON') AND CAST(JSON_VALUE(data, '$.COUPON') AS FLOAT64) > 0) AS count_coupon,
              SUM(IF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED', CAST(JSON_VALUE(data, '$.COUPON_AMOUNT') AS FLOAT64), 0)) AS sum_coupon_amount,
              COUNTIF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED' AND CAST(JSON_VALUE(data, '$.COUPON_AMOUNT') AS FLOAT64) > 0) AS count_coupon_amount,
              SUM(IF(JSON_VALUE(data, '$.CREDIT_CUSTOMER') = 'YES' AND JSON_VALUE(data, '$.APPROVED_CREDIT_CUSTOMER') = 'YES' AND JSON_VALUE(data, '$.AGREEMENT_TYPE') = 'LOST', CAST(JSON_VALUE(data, '$.LOST_AMOUNT') AS FLOAT64), 0)) AS sum_lost_amount,
              SUM(IF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED' AND JSON_VALUE(data, '$.CREDIT_CUSTOMER') = 'YES', CAST(JSON_VALUE(data, '$.RETURN_AMOUNT') AS FLOAT64), 0)) AS sum_return_amount,
              SUM(IF(JSON_VALUE(data, '$.TYPE') = 'COUPON_RECEIVED', CAST(JSON_VALUE(data, '$.CASH') AS FLOAT64), 0)) AS sum_coupon_received_cash,
              SUM(IF(JSON_VALUE(data, '$.TYPE') = 'EXCESS_TRANSFER' AND JSON_VALUE(data, '$.FROM_TYPE') = 'CASH', CAST(JSON_VALUE(data, '$.TRANSFER_AMOUNT') AS FLOAT64), 0)) AS sum_transfer_cash,
              SUM(IF(JSON_VALUE(data, '$.TYPE') = 'EXCESS_TRANSFER' AND JSON_VALUE(data, '$.FROM_TYPE') = 'CARD', CAST(JSON_VALUE(data, '$.TRANSFER_AMOUNT') AS FLOAT64), 0)) AS sum_transfer_card,
              SUM(CAST(JSON_VALUE(data, '$.BANK_AMOUNT') AS FLOAT64)) AS sum_bank_amount,
              COUNTIF(CAST(JSON_VALUE(data, '$.BANK_AMOUNT') AS FLOAT64) > 0) AS count_bank_amount,
              SUM(IF(JSON_VALUE(data, '$.STATUS') = 'COMPLETED', CAST(JSON_VALUE(data, '$.COUPON_COUNT') AS FLOAT64), 0)) AS sum_coupon_count
            FROM FilteredBills
          ),
          CouponAgg AS (
            SELECT 
              SUM(res.couponLeafCount) as couponLeafCount,
              SUM(res.saleByCouponAmount) as saleByCouponAmount,
              LOGICAL_OR(res.hasCouponBook) as hasCouponBook,
              SUM(res.totalCouponsFromData) as totalCouponsFromData,
              SUM(res.totalAmountWithVat) as totalAmountWithVat
            FROM (
              SELECT process_bill(data) as res
              FROM FilteredBills
              WHERE EXISTS(SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PAYMENT_TYPE')) p WHERE JSON_VALUE(p) = 'COUPON')
                 OR (JSON_VALUE(data, '$.STATUS') = 'COMPLETED' AND CAST(JSON_VALUE(data, '$.COUPON_AMOUNT') AS FLOAT64) > 0)
            )
          ),
          SettlementLatest AS (${getLatestDocsSql(T_SETTLEMENT, 'ADDED_DATE', true)}),
          SettlementAgg AS (
            SELECT COUNT(*) AS count_settlement
            FROM SettlementLatest
            WHERE JSON_VALUE(data, '$.STAFF_JOB_ROLE') IN ('Sales Executive', 'Salesman', 'Driver')
          ),
          ServiceAgg AS (
            SELECT
              SUM(IF(agreement_type = 'LOST', COALESCE(SAFE_CAST(total_price AS FLOAT64), 0), 0)) AS sum_lost_total,
              COUNTIF(agreement_type = 'LOST') AS count_lost,
              SUM(IF(agreement_type IN ('RETURN', 'CANCEL') AND SAFE_CAST(return_amount AS FLOAT64) < 0, SAFE_CAST(return_amount AS FLOAT64), 0)) AS deposit_returned_amount,
              COUNTIF(agreement_type IN ('RETURN', 'CANCEL') AND CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(five_gallon_bottle, '$.DEPOSIT') AS FLOAT64), 0)) AS INT64) > 0) AS deposit_returned_count,
              SUM(IF(agreement_type IN ('RETURN', 'CANCEL'), 20.0 * CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(five_gallon_bottle, '$.DEPOSIT') AS FLOAT64), 0)) AS INT64), 0)) AS total_deposit_return_bottles
            FROM (
              SELECT 
                UPPER(TRIM(AGREEMENT_TYPE)) AS agreement_type,
                TOTAL_PRICE AS total_price,
                RETURN_AMOUNT AS return_amount,
                FIVE_GALLON_BOTTLE AS five_gallon_bottle
              FROM ${T_SERVICE}
              WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                                   AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
                AND (
                  (ADDED_BY_DATE_MILLIS > 0 AND ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
                  OR (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
                )
                AND UPPER(TRIM(AGREEMENT_TYPE)) IN ('RETURN', 'CANCEL', 'LOST')
            )
          ),
          ShortageLatest AS (${getLatestDocsSql(T_SHORTAGE, 'ADDED_DATE', true)}),
          ShortageAgg AS (
            SELECT 
              JSON_VALUE(data, '$.TYPE') as doc_type,
              SUM(CAST(JSON_VALUE(product, '$.quantity') AS FLOAT64)) as total_count,
              SUM(CAST(JSON_VALUE(product, '$.quantity') AS FLOAT64) * CAST(JSON_VALUE(product, '$.PRICE') AS FLOAT64)) as total_amount
            FROM ShortageLatest, UNNEST(JSON_EXTRACT_ARRAY(data, '$.OTHER_PRODUCTS')) AS product
            WHERE (
                (JSON_VALUE(data, '$.TYPE') = 'Shortage' AND JSON_VALUE(data, '$.APPROVAL_STATUS') IN ('PENDING', 'REJECT'))
                OR (JSON_VALUE(data, '$.TYPE') = 'Excess')
              )
            GROUP BY JSON_VALUE(data, '$.TYPE')
          )
          SELECT 
            (SELECT AS STRUCT * FROM BillsAgg) as bills_agg,
            (SELECT AS STRUCT * FROM CouponAgg) as coupon_agg,
            (SELECT AS STRUCT * FROM SettlementAgg) as settlement_agg,
            (SELECT AS STRUCT * FROM ServiceAgg) as service_agg,
            ARRAY(SELECT AS STRUCT * FROM ShortageAgg) as shortage_list
        `;

        const startTimestampSeconds = Math.floor(startTimestamp / 1000);
        const endTimestampSeconds = Math.floor(endTimestamp / 1000);

        const bqOptions = {
            query: ultimateQuery,
            params: { 
                startOfDay, 
                endOfDay, 
                startTimestampSeconds, 
                endTimestampSeconds,
                startDateStr,
                endDateStr,
                startMillis: startTimestamp,
                endMillis: endTimestamp
            }
        };

        // Run BigQuery query and Staff Count in parallel
        const bqJobPromise = (async () => {
            const [dataJob] = await bigquery.createQueryJob(bqOptions);
            const [results, , dataResp] = await dataJob.getQueryResults();
            const [metadata] = await dataJob.getMetadata();
            return { results, dataResp, metadata };
        })();

        const [bqResult, staffCount] = await Promise.all([
            bqJobPromise,
            getStaffCount(),
        ]);

        const { results, dataResp, metadata } = bqResult;

        // Fetch completed job metadata
        const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
        const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
        const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
        const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
        const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
        const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
        const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

        const agg = results[0] || {};
        
        const bRes = agg.bills_agg || {};
        const cRes = agg.coupon_agg || {};
        const setRes = agg.settlement_agg || {};
        const srvRes = agg.service_agg || {};
        
        const combinedShortageExcessSnapshot = agg.shortage_list || [];

        const totalBillsCount = toInt(bRes.total_bills_count);
        const totalStaffCount = toInt(staffCount);
        const totalSettlementCount = toInt(setRes.count_settlement);

        console.log("\n=================== BIGQUERY MB STATS ===================");
        console.log(`📍 REGION ID           : ALL`);
        console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
        console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
        console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
        console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
        console.log(`📄 Total Bills Docs     : ${totalBillsCount}`);
        console.log(`📄 Total Active Staff   : ${totalStaffCount}`);
        console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
        console.log("=========================================================\n");

        result.totalSalesAmount = toDouble(bRes.sum_sales_amount_total);
        const totalSalesByCardAmountRaw = toDouble(bRes.sum_card);
        result.totalCountByCard = toInt(bRes.count_card);
        result.totalSalesByCorporateCustomers = toDouble(bRes.sum_corp_grand_total);
        result.totalSalesByCorporateCustomersCount = toInt(bRes.count_corp);
        const totalSalesByCashAmountRaw = toDouble(bRes.sum_cash);
        result.totalSalesByCashAmountCount = toInt(bRes.count_cash);
        
        result.totalStaffCount = totalStaffCount;
        result.totalCompletedStaffCount = toInt(setRes.count_settlement);
        
        const creditSumRaw = toDouble(bRes.sum_credit);
        result.salesByCreditCountInfo = toInt(bRes.count_credit);
        result.totalSalesCouponAmount = toDouble(bRes.sum_coupon);
        result.totalSalesCouponCount = toInt(bRes.count_coupon);
        const couponBookAmountSnapshotSum = toDouble(bRes.sum_coupon_amount);
        result.totalCouponBookSaleCount = toInt(bRes.count_coupon_amount);
 
        result.totalLostAmount = toDouble(bRes.sum_lost_amount);
        result.returnTotal = toDouble(bRes.sum_return_amount);
        result.couponReceivedCash = toDouble(bRes.sum_coupon_received_cash);
        result.cashToCardTransfer = toDouble(bRes.sum_transfer_cash);
        result.cardToCashTransfer = toDouble(bRes.sum_transfer_card);
        result.totalSalesByOnlineAmount = toDouble(bRes.sum_bank_amount);
        result.totalCountByOnline       = toInt(bRes.count_bank_amount);
        
        // Process UDF Coupon results
        result.couponLeafCount = toInt(bRes.sum_coupon_count) + toInt(cRes.couponLeafCount);
        result.saleByCouponAmount = toDouble(cRes.saleByCouponAmount);
        result.totalCouponsFromData = toInt(cRes.totalCouponsFromData);
        
        if (cRes.hasCouponBook && toDouble(cRes.totalAmountWithVat) > 0) {
            result.totalCouponBookSaleAmount = toDouble(cRes.totalAmountWithVat);
        } else {
            result.totalCouponBookSaleAmount = couponBookAmountSnapshotSum;
        }

        // Process Shortages and Excess
        combinedShortageExcessSnapshot.forEach(row => {
            if (row.doc_type === 'Shortage') {
                result.shortageAmount = toDouble(row.total_amount);
                result.shortageCount = toInt(row.total_count);
            } else if (row.doc_type === 'Excess') {
                result.excessAmount = toDouble(row.total_amount);
                result.excessCount = toInt(row.total_count);
            }
        });

        // In-database SQL aggregated Service Agreements (LOST, RETURN, CANCEL)
        result.totalPenalty = toDouble(srvRes.sum_lost_total);
        result.totalPenaltyCount = toInt(srvRes.count_lost);
        result.depositReturnedAmount = toDouble(srvRes.deposit_returned_amount);
        result.depositReturnedCount = toInt(srvRes.deposit_returned_count);
        result.totalDepositReturnBottles = toDouble(srvRes.total_deposit_return_bottles);
 
        result.salesByCreditInfo = creditSumRaw - result.totalLostAmount + result.returnTotal;
        result.totalSalesByCashAmount = totalSalesByCashAmountRaw + result.totalLostAmount;
        result.totalSalesByCashAmount = result.totalSalesByCashAmount - result.cashToCardTransfer + result.cardToCashTransfer;
        result.totalSalesByCardAmount = totalSalesByCardAmountRaw + result.cashToCardTransfer - result.cardToCashTransfer;
 
        const totalReceivedDebug = (result.totalSalesByCashAmount + result.totalSalesByCardAmount + result.shortageAmount) - Math.abs(result.depositReturnedAmount);
 
        setSalesCache(cacheKey, result);
        return result;
 
    } catch (e) {
        console.error("Error in fetchAllSalesCountAndAmountsBigQuery:", e);
        throw e;
    }
}

fetchAllSalesCountAndAmountsBigQuery.clearStaffCountCache = clearStaffCountCache;
fetchAllSalesCountAndAmountsBigQuery.getStaffCount = getStaffCount;

module.exports = fetchAllSalesCountAndAmountsBigQuery;
