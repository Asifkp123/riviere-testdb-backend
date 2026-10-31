const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live view
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

/**
 * High-Performance Coupon Reports Fetch from BigQuery
 * Uses partitioned pruning, BigQuery SQL array unnesting & grouping push-down,
 * fast structured aggregation, and comprehensive telemetry.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionID
 * @param {string} params.from  - "CASHIER" | "sale" | "bmcash" | (any = global)
 * @param {string} [params.staffId]
 */
async function fetchCouponReportsBigQuery({ startDate, endDate, regionID, from, staffId }) {
    console.log("========== fetchCouponReportsBigQuery (Optimized) ==========");
    console.log({ from, regionID, staffId, startDate, endDate });
    const startTime = Date.now();

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        console.log("Date range not provided");
        return {
            couponLeafWiseReportMap: {},
            totalCouponQuantity: 0,
            totalCouponPrice: 0.0,
            totalUniqueCustomers: 0,
        };
    }

    const pad = (n) => String(n).padStart(2, '0');
    const startDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startTimestampMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endTimestampMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    let queryConditions = `
        AND b.bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                            AND PARSE_DATE('%Y-%m-%d', @endDateStr)
        AND b.COUPON_COUNT > 0
        AND (
            (b.ADDED_BY_DATE != '' AND b.ADDED_BY_DATE >= @startOfDay AND b.ADDED_BY_DATE <= @endOfDay)
            OR 
            (b.ADDED_BY_DATE_MILLIS >= @startTimestampMillis AND b.ADDED_BY_DATE_MILLIS <= @endTimestampMillis)
        )
    `;

    const params = {
        startDateStr,
        endDateStr,
        startOfDay,
        endOfDay,
        startTimestampMillis,
        endTimestampMillis,
    };

    if (from === "CASHIER" || from === "sale") {
        queryConditions += ` AND (b.REGION = @regionID OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionID)`;
        params.regionID = regionID;
    } else if (from === "bmcash") {
        queryConditions += ` AND JSON_VALUE(b.raw_data, '$.SETTLED_BY') = @regionID`;
        params.regionID = regionID;
    }

    if (staffId && staffId.trim().length > 0) {
        queryConditions += ` AND (b.ADDED_BY_ID = @staffId OR JSON_VALUE(b.raw_data, '$.ADDED_BY_ID') = @staffId)`;
        params.staffId = staffId.trim();
    }

    const sql = `
        WITH bills_filtered AS (
            SELECT 
                b.document_id,
                b.BILL_ID,
                b.CUSTOMER_NAME,
                b.CUSTOMER_PHONE,
                COALESCE(
                    NULLIF(b.CUSTOMER_CODE, ''),
                    NULLIF(JSON_VALUE(b.raw_data, '$.CUSTOMER_CODE'), ''),
                    NULLIF(b.CUSTOMER_ID, ''),
                    '-'
                ) AS customer_code,
                b.CUSTOMER_ID,
                b.ADDED_BY_DATE,
                b.ADDED_BY_DATE_MILLIS,
                JSON_EXTRACT_ARRAY(b.raw_data, '$.COUPON_DETAILS') AS coupon_array
            FROM ${T_BILLS} b
            WHERE 1=1
            ${queryConditions}
        ),
        unnested_coupons AS (
            SELECT
                bf.document_id,
                bf.BILL_ID,
                bf.CUSTOMER_NAME,
                bf.CUSTOMER_PHONE,
                bf.customer_code,
                bf.CUSTOMER_ID,
                bf.ADDED_BY_DATE,
                bf.ADDED_BY_DATE_MILLIS,
                TRIM(COALESCE(JSON_VALUE(c, '$.coupon_id'), '')) AS coupon_id,
                UPPER(TRIM(COALESCE(JSON_VALUE(c, '$.coupon_name'), ''))) AS coupon_name,
                COALESCE(SAFE_CAST(JSON_VALUE(c, '$.redeemed_count') AS INT64), 0) AS redeemed_count,
                ROUND(COALESCE(SAFE_CAST(JSON_VALUE(c, '$.leaf_price') AS FLOAT64), 0.0), 4) AS leaf_price,
                COALESCE(
                    SAFE_CAST(JSON_VALUE(c, '$.total_amount') AS FLOAT64),
                    COALESCE(SAFE_CAST(JSON_VALUE(c, '$.redeemed_count') AS FLOAT64), 0.0) * ROUND(COALESCE(SAFE_CAST(JSON_VALUE(c, '$.leaf_price') AS FLOAT64), 0.0), 4)
                ) AS line_total
            FROM bills_filtered bf,
            UNNEST(bf.coupon_array) AS c
        ),
        aggregated AS (
            SELECT 
                coupon_name,
                leaf_price,
                ANY_VALUE(coupon_id) AS coupon_id,
                ANY_VALUE(COALESCE(BILL_ID, document_id, '')) AS sample_bill_id,
                ANY_VALUE(COALESCE(ADDED_BY_DATE_MILLIS, 0)) AS sample_date_millis,
                SUM(redeemed_count) AS total_count,
                SUM(line_total) AS total_amount,
                ARRAY_AGG(
                    STRUCT(
                        COALESCE(BILL_ID, document_id, '') AS billId,
                        COALESCE(CUSTOMER_NAME, 'Unknown') AS customerName,
                        COALESCE(CUSTOMER_PHONE, '') AS customerPhone,
                        customer_code AS customerCode,
                        COALESCE(CUSTOMER_ID, '') AS customerId,
                        redeemed_count AS quantity,
                        line_total AS totalPrice,
                        COALESCE(ADDED_BY_DATE, '') AS time
                    )
                    ORDER BY ADDED_BY_DATE_MILLIS DESC
                    LIMIT 200
                ) AS bill_details
            FROM unnested_coupons
            WHERE redeemed_count > 0 AND coupon_name != ''
            GROUP BY coupon_name, leaf_price
        )
        SELECT 
            *,
            (SELECT COUNT(DISTINCT NULLIF(TRIM(CUSTOMER_PHONE), '')) FROM unnested_coupons WHERE redeemed_count > 0 AND coupon_name != '') AS overall_unique_customers
        FROM aggregated
        ORDER BY total_amount DESC
    `;

    const bqStartTime = Date.now();
    const [job] = await bigquery.createQueryJob({
        query: sql,
        params,
    });
    const [rows] = await job.getQueryResults();
    const bqDuration = Date.now() - bqStartTime;

    const [metadata] = await job.getMetadata();
    const stats = metadata.statistics || {};
    const totalBytesProcessed = Number(stats.totalBytesProcessed || 0);
    const totalBytesBilled = Number(stats.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (totalBytesProcessed / (1024 * 1024)).toFixed(2);
    const totalBytesBilled_MB = (totalBytesBilled / (1024 * 1024)).toFixed(2);
    const isCacheHit = stats.query ? stats.query.cacheHit : false;

    console.log(`BigQuery Aggregated Rows fetched: ${rows.length} in ${bqDuration}ms`);

    const processStartTime = Date.now();
    const couponLeafWiseReportMap = {};

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const couponName = row.coupon_name;
        const unitPrice = toDouble(row.leaf_price);
        const key = `${couponName}_${unitPrice.toFixed(4)}`;

        const billDetails = (row.bill_details || []).map(d => ({
            billId: d.billId || "",
            customerName: d.customerName || "Unknown",
            customerPhone: d.customerPhone || "",
            customerCode: d.customerCode || d.customerId || "-",
            customerId: d.customerId || "",
            quantity: toInt(d.quantity),
            totalPrice: toDouble(d.totalPrice),
            time: d.time ? new Date(d.time) : new Date(),
        }));

        const saleDate = row.sample_date_millis ? new Date(Number(row.sample_date_millis)) : new Date();

        couponLeafWiseReportMap[key] = {
            billId: row.sample_bill_id || "",
            couponId: row.coupon_id || "",
            couponName: couponName,
            unitPrice: unitPrice,
            couponCount: toInt(row.total_count),
            totalPrice: toDouble(row.total_amount),
            saleDate: saleDate,
            billDetails: billDetails,
        };
    }

    let totalCouponQuantity = 0;
    let totalCouponPrice = 0.0;
    for (const item of Object.values(couponLeafWiseReportMap)) {
        totalCouponQuantity += item.couponCount;
        totalCouponPrice += item.totalPrice;
    }
    const totalUniqueCustomers = rows.length > 0 ? Number(rows[0].overall_unique_customers || 0) : 0;
    const processDuration = Date.now() - processStartTime;

    console.log("\n=================== COUPON REPORT SUMMARY ===================");
    console.log(`🎟️ Total Coupon Types   : ${Object.keys(couponLeafWiseReportMap).length}`);
    console.log(`📦 Total Coupon Quantity: ${totalCouponQuantity}`);
    console.log(`💰 Total Coupon Price   : AED ${totalCouponPrice.toFixed(2)}`);
    console.log(`👥 Total Unique Custs   : ${totalUniqueCustomers}`);
    console.log("=============================================================");

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${totalBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${totalBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
    console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");

    return {
        couponLeafWiseReportMap,
        totalCouponQuantity,
        totalCouponPrice,
        totalUniqueCustomers,
    };
}

module.exports = fetchCouponReportsBigQuery;
