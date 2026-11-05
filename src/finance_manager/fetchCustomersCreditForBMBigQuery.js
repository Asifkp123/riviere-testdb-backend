const { bigquery } = require("../bigquery");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
    return n.toString().padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}/.test(input)) {
        const [year, month, day] = input.split("T")[0].split("-").map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

function parseJson(v) {
    if (!v) return null;
    if (typeof v === "object") return v;
    if (typeof v === "string") {
        try {
            return JSON.parse(v);
        } catch {
            return null;
        }
    }
    return null;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.customers_snapshot\``;

// In-memory LRU cache for BM customers credit (TTL: 60 seconds)
const bmCustomersCreditCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

function getCache(key) {
    const entry = bmCustomersCreditCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        bmCustomersCreditCache.delete(key);
        return null;
    }
    return entry.data;
}

function setCache(key, data) {
    if (bmCustomersCreditCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = bmCustomersCreditCache.keys().next().value;
        bmCustomersCreditCache.delete(oldestKey);
    }
    bmCustomersCreditCache.set(key, { data, timestamp: Date.now() });
}

function clearCustomersCreditForBMCache() {
    bmCustomersCreditCache.clear();
}

/**
 * High-Performance Region-Wise Customers Credit Fetch for Branch Manager
 * Optimized for BigQuery partition pruning, columnar projection, in-memory parsing, and caching.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersCreditForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("========== fetchCustomersCreditForBMBigQuery (Optimized) ==========");
    console.log({ startDate, endDate, regionId });
    const startTime = Date.now();

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    const cacheKey = `bm_${regionId}_${startDateStr}_${endDateStr}`;
    const cachedResult = getCache(cacheKey);
    if (cachedResult) {
        console.log(`⚡ [Cache Hit] Returning cached BM credit customers for ${cacheKey}`);
        return cachedResult;
    }

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startTimestampSeconds = Math.floor(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const query = `
      SELECT 
        b.document_id,
        b.CUSTOMER_NAME,
        b.CUSTOMER_PHONE,
        COALESCE(
          NULLIF(b.CUSTOMER_CODE, ''),
          NULLIF(JSON_VALUE(b.raw_data, '$.CUSTOMER_CODE'), ''),
          NULLIF(c.CUSTOMER_CODE, ''),
          ''
        ) AS CUSTOMER_CODE,
        b.CUSTOMER_ID,
        b.ROUTE_NUMBER,
        b.REGION,
        b.ADDED_BY_DATE,
        b.FILLED_FIVE_GALLON_BOTTLE,
        b.FOC_BOTTLES,
        b.M_FOC_BOTTLES,
        b.FIVE_GALLON_BOTTLE,
        b.PRODUCTS,
        SAFE_CAST(JSON_VALUE(b.raw_data, '$.CREDIT') AS FLOAT64) AS credit_amount,
        SAFE_CAST(JSON_VALUE(b.raw_data, '$.CASH') AS FLOAT64) AS cash,
        SAFE_CAST(JSON_VALUE(b.raw_data, '$.CARD') AS FLOAT64) AS card,
        SAFE_CAST(JSON_VALUE(b.raw_data, '$.CUSTOMER_PRICE') AS FLOAT64) AS customer_price,
        COALESCE(JSON_VALUE(b.raw_data, '$.TAX_CATEGORY'), 'INCLUDING') AS tax_category,
        JSON_QUERY(b.raw_data, '$.COUPON_DATA') AS coupon_data,
        JSON_VALUE(b.raw_data, '$.REGION_ID') AS region_id
      FROM ${T_BILLS} b
      LEFT JOIN ${T_CUSTOMERS} c
        ON b.CUSTOMER_ID = c.CUSTOMER_ID AND c.CUSTOMER_ID != ''
      WHERE b.bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                            AND PARSE_DATE('%Y-%m-%d', @endDateStr)
        AND (
          (b.ADDED_BY_DATE != '' AND b.ADDED_BY_DATE >= @startOfDay AND b.ADDED_BY_DATE <= @endOfDay)
          OR 
          (JSON_VALUE(b.raw_data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
           CAST(JSON_VALUE(b.raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
           CAST(JSON_VALUE(b.raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        )
        AND (b.REGION = @regionId OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionId)
        AND UPPER(JSON_VALUE(b.raw_data, '$.CREDIT_CUSTOMER')) = 'YES'
        AND UPPER(JSON_VALUE(b.raw_data, '$.APPROVED_CREDIT_CUSTOMER')) = 'YES'
      ORDER BY b.ADDED_BY_DATE DESC
    `;

    const bqOptions = {
        query,
        params: {
            startDateStr,
            endDateStr,
            startOfDay,
            endOfDay,
            startTimestampSeconds,
            endTimestampSeconds,
            regionId,
        },
    };

    const bqStartTime = Date.now();
    const [dataJob] = await bigquery.createQueryJob(bqOptions);
    const [rows, , dataResp] = await dataJob.getQueryResults();
    const [metadata] = await dataJob.getMetadata();
    const bqDuration = Date.now() - bqStartTime;

    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

    const processStartTime = Date.now();
    const customersCreditList = [];
    let totalSalesByCreditAmount = 0.0;

    for (const row of rows) {
        const grandTotalAmount = toDouble(row.credit_amount);
        totalSalesByCreditAmount += grandTotalAmount;
        const billTaxCategory = row.tax_category || "INCLUDING";

        const productsList = [];

        // 1. Five Gallon Deposit
        const fg = parseJson(row.FIVE_GALLON_BOTTLE);
        if (fg && typeof fg === "object") {
            const depositCount = toInt(fg.DEPOSIT ?? 0);
            if (depositCount > 0) {
                productsList.push({
                    productName: "Five Gallon Deposit",
                    category: "Five Gallon Deposit",
                    price: 20.0,
                    qty: toDouble(depositCount),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                    taxCategory: billTaxCategory,
                });
            }
        }

        // 2. Filled Five Gallon Bottles
        if (row.FILLED_FIVE_GALLON_BOTTLE != null) {
            const fiveGallon = toInt(row.FILLED_FIVE_GALLON_BOTTLE);
            if (fiveGallon > 0) {
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: toDouble(row.customer_price ?? 6.5),
                    qty: toDouble(fiveGallon),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                    taxCategory: billTaxCategory,
                });
            }
        }

        // 3. FOC Bottles
        if (row.FOC_BOTTLES != null) {
            const foc = toDouble(row.FOC_BOTTLES);
            if (foc > 0) {
                productsList.push({
                    productName: "FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: foc,
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                    taxCategory: billTaxCategory,
                });
            }
        }

        // 4. M-FOC Bottles
        if (row.M_FOC_BOTTLES != null) {
            const mfocCount = toInt(row.M_FOC_BOTTLES);
            if (mfocCount > 0) {
                productsList.push({
                    productName: "M-FOC Bottle",
                    category: "MFOC",
                    price: 0.0,
                    qty: toDouble(mfocCount),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                    taxCategory: billTaxCategory,
                });
            }
        }

        // 5. PRODUCTS map
        const productsObj = parseJson(row.PRODUCTS);
        if (productsObj && typeof productsObj === "object") {
            for (const key of Object.keys(productsObj)) {
                const product = productsObj[key];
                if (!product || typeof product !== "object") continue;

                const plan = product.PLAN ?? "";
                const category = product.CATEGORY ?? "";
                const agreementType = product.AGREEMENT_TYPE ?? "";

                // Skip accessories/facility new-or-extra entries
                if (
                    category === "Accessories" &&
                    plan === "Facility" &&
                    (agreementType === "NEW" || agreementType === "EXTRA")
                ) continue;

                let productPrice = toDouble(product.PRICE ?? 0);
                if (plan.toLowerCase() === "facility") {
                    productPrice = 0.0;
                }

                const prodTaxCategory = product.PRODUCT_VAT_CATEGORY || billTaxCategory;

                productsList.push({
                    productName: product.NAME ?? "",
                    category: category,
                    price: productPrice,
                    qty: toDouble(product.QUANTITY ?? 0),
                    agreementType: agreementType,
                    plan: plan,
                    productId: product.PRODUCT_ID ?? "",
                    returnProductId: product.RETURN_PRODUCT_ID ?? "",
                    imageUrl: product.IMAGE_URL ?? "",
                    taxCategory: prodTaxCategory,
                });

                // FOC sub-entry
                const focCount = toInt(product.FOC ?? 0);
                if (focCount > 0) {
                    productsList.push({
                        productName: `${product.NAME ?? ""}(FOC)`,
                        category: category,
                        price: 0.0,
                        qty: toDouble(focCount),
                        agreementType: agreementType,
                        plan: plan,
                        productId: product.PRODUCT_ID ?? "",
                        returnProductId: product.RETURN_PRODUCT_ID ?? "",
                        imageUrl: product.IMAGE_URL ?? "",
                        taxCategory: prodTaxCategory,
                    });
                }
            }
        }

        // 6. COUPON_DATA map
        const couponObj = parseJson(row.coupon_data);
        if (couponObj && typeof couponObj === "object") {
            for (const key of Object.keys(couponObj)) {
                const coupon = couponObj[key];
                if (!coupon || typeof coupon !== "object") continue;
                productsList.push({
                    productName: coupon.NAME ?? key,
                    category: "Coupon",
                    price: toDouble(coupon.PRICE ?? 0),
                    qty: toDouble(coupon.QUANTITY ?? 0),
                    agreementType: "",
                    plan: "",
                    productId: coupon.COUPON_ID ?? "",
                    returnProductId: "",
                    imageUrl: coupon.IMAGE_URL ?? "",
                    taxCategory: billTaxCategory,
                });
            }
        }

        // Resolve time
        let timeVal = new Date().toISOString();
        if (row.ADDED_BY_DATE) {
            const parsed = new Date(row.ADDED_BY_DATE.replace(" ", "T"));
            if (!isNaN(parsed.getTime())) {
                timeVal = parsed.toISOString();
            }
        }

        customersCreditList.push({
            "customer name": row.CUSTOMER_NAME ?? "",
            "route": row.ROUTE_NUMBER ?? "",
            "customer phone": row.CUSTOMER_PHONE ?? "",
            "customer id": row.CUSTOMER_ID ?? "",
            "customer code": row.CUSTOMER_CODE ?? "",
            "by cash": toDouble(row.cash ?? 0),
            "by card": toDouble(row.card ?? 0),
            "totalAmount": grandTotalAmount,
            "time": timeVal,
            "taxCategory": billTaxCategory,
            "products": productsList,
        });
    }

    const processDuration = Date.now() - processStartTime;
    const totalCreditCount = customersCreditList.length;

    console.log("\n=================== PAYMENT TYPE SUMMARY ===================");
    console.log(`💳 Payment Type         : CREDIT`);
    console.log(`💰 Total Payment Amount  : AED ${totalSalesByCreditAmount.toFixed(2)}`);
    console.log(`👥 Total Customer Docs   : ${customersCreditList.length}`);
    console.log("============================================================");

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📍 REGION ID           : ${regionId}`);
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
    console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
    console.log(`📄 Total Result Docs    : ${customersCreditList.length}`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");

    console.log("🔴 totalPaymentAmount: " + totalSalesByCreditAmount);

    const result = {
        customersCreditList,
        totalSalesByCreditAmount,
        totalCreditCount,
    };

    setCache(cacheKey, result);
    return result;
}

module.exports = fetchCustomersCreditForBMBigQuery;
module.exports.clearCustomersCreditForBMCache = clearCustomersCreditForBMCache;
