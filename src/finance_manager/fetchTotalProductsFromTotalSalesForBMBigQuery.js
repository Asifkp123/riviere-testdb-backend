const { bigquery } = require("../bigquery");
const { getStaffCount } = require("./fetchAllSalesCountAndAmountsBigQuery");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
    return String(n).padStart(2, "0");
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

const BQ_PROJECT = "riviere-a1ff4";
// Use the partitioned & clustered live view for massive query speedup and partition pruning
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

/**
 * Optimized Region-Wise Total Products Sales Fetch for Branch Manager / Cashier
 * Executes parallel JS UDF document processing inside BigQuery slots and returns
 * pre-aggregated product buckets instead of downloading tens of thousands of raw JSONs.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchTotalProductsFromTotalSalesForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("🚀 Function Started: fetchTotalProductsFromTotalSalesForBMBigQuery (Region-Wise - Optimized)");
    console.log("regionId:", regionId);
    const startTime = Date.now();

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startDateStr = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())}`;
    const endDateStr = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())}`;

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startTimestampSeconds = Math.floor(
        new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(endDateObj.getFullYear(), endDateObj.getMonth(), endDateObj.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const query = `
CREATE TEMP FUNCTION process_bill_products(data STRING)
RETURNS STRUCT<
  vatOnlyAmount FLOAT64,
  items ARRAY<STRUCT<
    name STRING,
    category STRING,
    quantity FLOAT64,
    deposit FLOAT64,
    unitPrice FLOAT64,
    amount FLOAT64,
    couponName STRING,
    isFocItem BOOL
  >>
>
LANGUAGE js AS """
  let res = {
    vatOnlyAmount: 0,
    items: []
  };
  try {
    let d = JSON.parse(data);
    let toDouble = (v) => { let n = Number(v); return Number.isFinite(n) ? n : 0; };
    let toInt = (v) => { let n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

    let filled = toDouble(d.FILLED_FIVE_GALLON_BOTTLE);
    let coupon = toDouble(d.COUPON_COUNT);
    let foc = toDouble(d.FOC_BOTTLES);
    let mfoc = toDouble(d.M_FOC_BOTTLES);

    let taxCategory = (d.TAX_CATEGORY || "").toString();
    let vatAmount = toDouble(d.VAT_AMOUNT);
    let netFilled = filled - coupon;

    let hasProducts = d.PRODUCTS && typeof d.PRODUCTS === "object" && Object.keys(d.PRODUCTS).length > 0;
    if (filled === 0 && netFilled === 0 && !hasProducts) {
      res.vatOnlyAmount += vatAmount;
    }

    let waterPrice = toDouble(d.CUSTOMER_PRICE);

    // WATER
    if (netFilled > 0) {
      let fiveGallonVat = toDouble(d.FIVE_GALLON_BOTTLE_VAT_AMOUNT_TOTAL);
      let waterLineAmount = (taxCategory === "EXCLUDING" && fiveGallonVat > 0)
        ? fiveGallonVat
        : (netFilled * waterPrice);

      res.items.push({
        name: "Water",
        category: "Water",
        quantity: netFilled,
        deposit: 0,
        unitPrice: waterPrice,
        amount: waterLineAmount,
        couponName: "",
        isFocItem: false
      });
    }

    // FOC
    if (foc > 0) {
      res.items.push({
        name: "FOC Bottles",
        category: "FOC",
        quantity: foc,
        deposit: 0,
        unitPrice: 0,
        amount: 0,
        couponName: "",
        isFocItem: false
      });
    }

    // M-FOC
    if (mfoc > 0) {
      res.items.push({
        name: "M-FOC Bottles",
        category: "M-FOC",
        quantity: mfoc,
        deposit: 0,
        unitPrice: 0,
        amount: 0,
        couponName: "",
        isFocItem: false
      });
    }

    // COUPON REDEEMED
    if (d.PAYMENT_TYPE && Array.isArray(d.PAYMENT_TYPE) && d.PAYMENT_TYPE.includes("COUPON")) {
      let couponDetailsList = d.COUPON_DETAILS || [];
      couponDetailsList.forEach((c) => {
        let couponEntry = typeof c === 'string' ? JSON.parse(c) : c;
        let redeemedCount = toInt(couponEntry.redeemed_count);
        let unitPrice = toDouble(couponEntry.leaf_price);
        let totalAmount = toDouble(couponEntry.total_amount);
        let couponName = (couponEntry.coupon_name || "").toString().trim();
        if (!couponName) couponName = "Coupon";

        if (redeemedCount > 0) {
          res.items.push({
            name: "Water",
            category: "Water",
            quantity: redeemedCount,
            deposit: 0,
            unitPrice: unitPrice,
            amount: totalAmount,
            couponName: couponName,
            isFocItem: false
          });
        }
      });
    }

    // Five Gallon Deposit
    if (d.FIVE_GALLON_BOTTLE && typeof d.FIVE_GALLON_BOTTLE === 'object') {
      let bottleData = d.FIVE_GALLON_BOTTLE;
      let agreementType = (d.AGREEMENT_TYPE || "").toString();

      if (agreementType === "NEW" || agreementType === "EXTRA") {
        let deposit = toDouble(bottleData.DEPOSIT);
        let depositPrice = toDouble(bottleData.DEPOSIT_PRICE);
        let depositName = "Five Gallon Bottle Deposit";

        res.items.push({
          name: depositName,
          category: "Five Gallon Deposit",
          quantity: 0,
          deposit: deposit,
          unitPrice: depositPrice,
          amount: deposit * depositPrice,
          couponName: "",
          isFocItem: false
        });
      }
    }

    // COUPON BOOK SOLD
    if (d.COUPON_BOOK === "YES" && d.COUPON_DATA && typeof d.COUPON_DATA === 'object') {
      let cData = d.COUPON_DATA;
      if (typeof cData === 'string') {
        try { cData = JSON.parse(cData); } catch(e){}
      }
      if (cData && typeof cData === 'object') {
        Object.entries(cData).forEach(([key, value]) => {
          if (value && typeof value === 'object') {
            let couponName = (value.NAME || "Coupon Book").toString();
            let quantity = toInt(value.QUANTITY);
            let price = toDouble(value.PRICE);
            let vatAmount = toDouble(value.COUPON_VAT_AMOUNT_TOTAL);

            if (quantity > 0) {
              let lineAmount = vatAmount > 0 ? vatAmount : price * quantity;
              res.items.push({
                name: couponName,
                category: "Coupon",
                quantity: quantity,
                deposit: 0,
                unitPrice: price,
                amount: lineAmount,
                couponName: "",
                isFocItem: false
              });
            }
          }
        });
      }
    }

    // PRODUCTS
    if (d.PRODUCTS && typeof d.PRODUCTS === 'object') {
      let pObj = d.PRODUCTS;
      if (typeof pObj === 'string') {
        try { pObj = JSON.parse(pObj); } catch(e){}
      }
      if (pObj && typeof pObj === 'object') {
        Object.values(pObj).forEach((productData) => {
          if (productData && typeof productData === 'object') {
            let productStatus = (productData.PRODUCT_STATUS || "").toString();
            if (productStatus === "COUPON_PRODUCT") return;

            let name = (productData.NAME || "").toString();
            let quantity = toDouble(productData.QUANTITY);
            let price = toDouble(productData.PRICE);
            let category = (productData.CATEGORY || "").toString();
            let agreement = (productData.AGREEMENT_TYPE || "").toString();
            let plan = (productData.PLAN || "").toString();
            let vatAmount = toDouble(productData.PRODUCT_VAT_AMOUNT_TOTAL);

            if (!name) return;
            if (category === "Accessories" && plan === "Facility") return;

            if (agreement === "FOC") {
              if (quantity > 0) {
                let saleAmount = quantity * price;
                res.items.push({
                  name: name,
                  category: category,
                  quantity: quantity,
                  deposit: 0,
                  unitPrice: price,
                  amount: saleAmount,
                  couponName: "",
                  isFocItem: false
                });
              }
              return;
            }

            if (!(agreement === "NEW" || agreement === "EXTRA" || agreement === "NIL")) return;

            let isFacility = category.toLowerCase() === "facility" || plan.toLowerCase() === "facility";
            let lineAmount = isFacility ? 0 : vatAmount;

            res.items.push({
              name: name,
              category: category,
              quantity: quantity,
              deposit: 0,
              unitPrice: price,
              amount: lineAmount,
              couponName: "",
              isFocItem: false
            });
          }
        });

        // PET BOTTLES FOC / Others FOC
        Object.values(pObj).forEach((productData) => {
          if (productData && typeof productData === 'object') {
            let name = (productData.NAME || "").toString();
            let category = (productData.CATEGORY || "").toString();
            let foc = productData.FOC || 0;
            let focCount = Number(foc) || 0;

            if (!name || focCount <= 0) return;
            if (category !== "Pet Bottles" && category !== "Others") return;

            res.items.push({
              name: name,
              category: category + " FOC",
              quantity: focCount,
              deposit: 0,
              unitPrice: 0,
              amount: 0,
              couponName: "",
              isFocItem: true
            });
          }
        });
      }
    }
  } catch(e) {}
  return res;
""";

WITH BillResults AS (
  SELECT 
    process_bill_products(raw_data) AS proc
  FROM ${T_BILLS}
  WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                      AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
    AND (
      REGION = @regionId
      OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
    )
    AND (
      (JSON_VALUE(raw_data, '$.ADDED_BY_DATE') IS NOT NULL AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') >= @startOfDay AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') <= @endOfDay)
      OR 
      (JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
       CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
       CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
    )
),
VatSummary AS (
  SELECT SUM(proc.vatOnlyAmount) AS totalVatAmount, COUNT(1) AS totalDocs
  FROM BillResults
),
ItemDetails AS (
  SELECT 
    it.name,
    it.category,
    it.unitPrice,
    it.couponName,
    it.isFocItem,
    SUM(it.quantity) AS quantity,
    SUM(it.deposit) AS deposit,
    SUM(it.amount) AS amount
  FROM BillResults, UNNEST(proc.items) AS it
  GROUP BY it.name, it.category, it.unitPrice, it.couponName, it.isFocItem
)
SELECT 
  (SELECT totalVatAmount FROM VatSummary) AS totalVatAmount,
  (SELECT totalDocs FROM VatSummary) AS totalDocs,
  ARRAY_AGG(
    STRUCT(name, category, unitPrice, couponName, isFocItem, quantity, deposit, amount)
  ) AS aggregated_items
FROM ItemDetails
`;

    try {
        const bqOptions = {
            query,
            params: {
                startDateStr,
                endDateStr,
                startOfDay,
                endOfDay,
                startTimestampSeconds,
                endTimestampSeconds,
                regionId
            }
        };

        const bqJobPromise = (async () => {
            const [dataJob] = await bigquery.createQueryJob(bqOptions);
            const [rows, , dataResp] = await dataJob.getQueryResults();
            const [metadata] = await dataJob.getMetadata();
            return { rows, dataResp, metadata };
        })();

        const [bqResult, staffCount] = await Promise.all([
            bqJobPromise,
            getStaffCount(),
        ]);

        const { rows, dataResp, metadata } = bqResult;

        // Fetch completed job metadata
        const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
        const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
        const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
        const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
        const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
        const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
        const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

        const firstRow = rows[0] || {};
        const totalVatAmount = Number(firstRow.totalVatAmount || 0);
        const totalBillsDocs = Number(firstRow.totalDocs || 0);
        const totalStaffCount = toInt(staffCount);
        const aggregatedItems = firstRow.aggregated_items || [];

        console.log("\n=================== BIGQUERY MB STATS ===================");
        console.log(`📍 REGION ID           : ${regionId}`);
        console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
        console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
        console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
        console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
        console.log(`📄 Total Bills Docs     : ${totalBillsDocs}`);
        console.log(`📄 Total Active Staff   : ${totalStaffCount}`);
        console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
        console.log("=========================================================\n");

        console.log("🔴 totalVatAmount: " + totalVatAmount);

        // Group items into productMap exactly preserving structure
        const productMap = {};

        for (const item of aggregatedItems) {
            const name = item.name;
            const category = item.category;
            const isFocItem = Boolean(item.isFocItem);
            const key = isFocItem ? `${name} FOC` : name;

            if (!productMap[key]) {
                productMap[key] = {
                    name: name,
                    count: 0.0,
                    totalAmount: 0.0,
                    category: category,
                    details: [],
                    ...(isFocItem ? { isFocItem: true } : {})
                };
            }

            const qty = Number(item.quantity || 0);
            const dep = Number(item.deposit || 0);
            const amt = Number(item.amount || 0);
            const unitPrice = Number(item.unitPrice || 0);
            const couponName = item.couponName || "";

            const countIncrement = dep > 0 ? dep : qty;
            productMap[key].count += countIncrement;
            productMap[key].totalAmount += amt;

            if (!isFocItem) {
                productMap[key].details.push({
                    quantity: qty,
                    deposit: dep,
                    unitPrice: unitPrice,
                    amount: amt,
                    couponName: couponName
                });
            }
        }

        // Sort/filter details within each product
        Object.entries(productMap).forEach(([key, item]) => {
            const details = item.details || [];
            if (details.length === 0) return;
            item.details = details.filter((d) => (d.quantity || d.deposit || 0) > 0);
            item.totalAmount = item.details.reduce((sum, d) => sum + toDouble(d.amount), 0.0);
        });

        // CONVERT TO LIST
        const totalSalesProductsHistory = Object.values(productMap)
            .filter((item) => toDouble(item.count) > 0 || toDouble(item.totalAmount) > 0);

        // SUMMARY ROW
        const totalCountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.count), 0.0);
        const totalAmountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.totalAmount), 0.0) + totalVatAmount;

        totalSalesProductsHistory.push({
            name: 'Total',
            count: totalCountSum,
            totalAmount: totalAmountSum,
            category: 'Total',
            details: []
        });

        return {
            totalSalesProductsHistory,
            totalVatAmount,
        };

    } catch (e) {
        console.error("Error in fetchTotalProductsFromTotalSalesForBMBigQuery:", e);
        throw e;
    }
}

module.exports = fetchTotalProductsFromTotalSalesForBMBigQuery;
