const { bigquery } = require("../bigquery");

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
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.SERVICE_AGREEMENTS_raw_changelog\``;
const T_STAFF = `\`${BQ_PROJECT}.STAFF_DETAILS.STAFF_DETAILS_raw_changelog\``;
const T_SETTLEMENT = `\`${BQ_PROJECT}.CASHIER_SETTLEMENT.CASHIER_SETTLEMENT_raw_changelog\``;
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchAllSalesCountAndAmountsRegionWiseBigQuery({ startDate, endDate, regionId }) {
    console.log("🚀 Function Started: fetchAllSalesCountAndAmountsRegionWiseBigQuery");
    console.log("regionId:", regionId);

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startOfDay = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())} 00:00:00`;
    const endOfDay = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())} 23:59:59`;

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
        const getLatestDocsSql = (tableName, dateColumn = null, timeFilterEnabled = true, applyRegionFilter = false) => {
            // Remove upper bound on timestamp to ensure we get the latest updates for historical records
            const timeFilter = timeFilterEnabled 
                ? `WHERE timestamp >= TIMESTAMP('${timestampLimit}')` 
                : "WHERE 1=1";
                
            let jsonFilter = "";
            if (dateColumn) {
                jsonFilter += ` 
                  AND (
                    (JSON_VALUE(data, '$.${dateColumn}') IS NOT NULL AND JSON_VALUE(data, '$.${dateColumn}') >= @startOfDay AND JSON_VALUE(data, '$.${dateColumn}') <= @endOfDay)
                    OR 
                    (JSON_VALUE(data, '$.${dateColumn}._seconds') IS NOT NULL AND 
                     CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) >= @startTimestampSeconds AND 
                     CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) <= @endTimestampSeconds)
                  )
                `;
            }

            if (applyRegionFilter) {
                jsonFilter += ` AND JSON_VALUE(data, '$.REGION_ID') = @regionId `;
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

          WITH FilteredBills AS (${getLatestDocsSql(T_BILLS, 'ADDED_BY_DATE', true, true)}),
          BillsAgg AS (
            SELECT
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
          StaffLatest AS (${getLatestDocsSql(T_STAFF, null, false, false)}),
          StaffAgg AS (
            SELECT COUNT(*) AS count_staff
            FROM StaffLatest
            WHERE JSON_VALUE(data, '$.STAFF_JOB_ROLE') IN ('Sales Executive', 'Salesman', 'Driver')
          ),
          SettlementLatest AS (${getLatestDocsSql(T_SETTLEMENT, 'ADDED_DATE', true, false)}),
          SettlementAgg AS (
            SELECT COUNT(*) AS count_settlement
            FROM SettlementLatest
            WHERE JSON_VALUE(data, '$.STAFF_JOB_ROLE') IN ('Sales Executive', 'Salesman', 'Driver')
          ),
          ServiceLatest AS (${getLatestDocsSql(T_SERVICE, 'ADDED_BY_DATE', true, true)}),
          ServiceList AS (
            SELECT document_id, 
                   JSON_VALUE(data, '$.AGREEMENT_TYPE') AS agreement_type,
                   JSON_VALUE(data, '$.TOTAL_PRICE') AS total_price,
                   JSON_VALUE(data, '$.RETURN_AMOUNT') AS return_amount,
                   JSON_EXTRACT(data, '$.FIVE_GALLON_BOTTLE') AS five_gallon_bottle
            FROM ServiceLatest
            WHERE JSON_VALUE(data, '$.AGREEMENT_TYPE') IN ('RETURN', 'CANCEL', 'LOST')
          ),
          ShortageLatest AS (${getLatestDocsSql(T_SHORTAGE, 'ADDED_DATE', true, true)}),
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
            (SELECT AS STRUCT * FROM StaffAgg) as staff_agg,
            (SELECT AS STRUCT * FROM SettlementAgg) as settlement_agg,
            ARRAY(SELECT AS STRUCT * FROM ServiceList) as service_list,
            ARRAY(SELECT AS STRUCT * FROM ShortageAgg) as shortage_list
        `;

        const startTimestampSeconds = Math.floor(startTimestamp / 1000);
        const endTimestampSeconds = Math.floor(endTimestamp / 1000);

        const bqOptions = {
            query: ultimateQuery,
            params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, regionId }
        };

        const [results] = await bigquery.query(bqOptions);
        const agg = results[0] || {};
        
        const bRes = agg.bills_agg || {};
        const cRes = agg.coupon_agg || {};
        const sRes = agg.staff_agg || {};
        const setRes = agg.settlement_agg || {};
        
        const combinedServiceSnapshot = agg.service_list || [];
        const combinedShortageExcessSnapshot = agg.shortage_list || [];

        result.totalSalesAmount = toDouble(bRes.sum_sales_amount_total);
        const totalSalesByCardAmountRaw = toDouble(bRes.sum_card);
        result.totalCountByCard = toInt(bRes.count_card);
        result.totalSalesByCorporateCustomers = toDouble(bRes.sum_corp_grand_total);
        result.totalSalesByCorporateCustomersCount = toInt(bRes.count_corp);
        const totalSalesByCashAmountRaw = toDouble(bRes.sum_cash);
        result.totalSalesByCashAmountCount = toInt(bRes.count_cash);
        
        result.totalStaffCount = toInt(sRes.count_staff);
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

        // Process combined Service Agreements (LOST, RETURN, CANCEL)
        let sum_lost_total = 0;
        let count_lost = 0;
        let depositReturnedAmount = 0;
        let depositReturnedCount = 0;
 
        combinedServiceSnapshot.forEach((doc) => {
            const agreementType = doc.agreement_type;
            
            if (agreementType === 'LOST') {
                sum_lost_total += toDouble(doc.total_price);
                count_lost++;
            } else if (agreementType === 'RETURN' || agreementType === 'CANCEL') {
     
                const returnAmount = toDouble(doc.return_amount);
                if (returnAmount < 0) {
                    depositReturnedAmount += returnAmount;
                }
     
                let bottleCount = 0;
                if (doc.five_gallon_bottle) {
                    let bottleData = {};
                    try { bottleData = JSON.parse(doc.five_gallon_bottle); } catch (e) { }
                    const depositValue = bottleData.DEPOSIT;
                    if (typeof depositValue === "number") {
                        bottleCount = Math.floor(depositValue);
                    } else if (depositValue !== undefined && depositValue !== null) {
                        bottleCount = parseInt(depositValue.toString(), 10) || 0;
                    }
                }
                if (bottleCount > 0) {
                    depositReturnedCount += 1;
                    result.totalDepositReturnBottles += 20.0 * bottleCount;
                }
            }
        });
 
        result.totalPenalty = sum_lost_total;
        result.totalPenaltyCount = count_lost;
        result.depositReturnedAmount = depositReturnedAmount;
        result.depositReturnedCount = depositReturnedCount;
 
        result.salesByCreditInfo = creditSumRaw - result.totalLostAmount + result.returnTotal;
        result.totalSalesByCashAmount = totalSalesByCashAmountRaw + result.totalLostAmount;
        result.totalSalesByCashAmount = result.totalSalesByCashAmount - result.cashToCardTransfer + result.cardToCashTransfer;
        result.totalSalesByCardAmount = totalSalesByCardAmountRaw + result.cashToCardTransfer - result.cardToCashTransfer;
 
        const totalReceivedDebug = (result.totalSalesByCashAmount + result.totalSalesByCardAmount + result.shortageAmount) - Math.abs(result.depositReturnedAmount);
 
        return result;
 
    } catch (e) {
        console.error("Error in fetchAllSalesCountAndAmountsRegionWiseBigQuery:", e);
        throw e;
    }
}
 
module.exports = fetchAllSalesCountAndAmountsRegionWiseBigQuery;
