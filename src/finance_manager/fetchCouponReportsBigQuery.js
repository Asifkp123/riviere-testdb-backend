const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;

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
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionID
 * @param {string} params.from  - "CASHIER" | "sale" | "bmcash" | (any = global)
 * @param {string} [params.staffId]
 */
async function fetchCouponReportsBigQuery({ startDate, endDate, regionID, from, staffId }) {
    console.log("========== fetchCouponReportsBigQuery ==========");
    console.log({ from, regionID, staffId, startDate, endDate });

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
    const startOfDay = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(start.getTime() / 1000);
    const endTimestampSeconds = Math.floor((end.getTime() + (24 * 60 * 60 * 1000) - 1) / 1000);

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad(limitDateObj.getMonth() + 1)}-${pad(limitDateObj.getDate())} 00:00:00 UTC`;

    let queryConditions = `
        AND CAST(JSON_VALUE(data, '$.COUPON_COUNT') AS FLOAT64) > 0
        AND (
            (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
            OR 
            (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        )
    `;

    const params = { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds };

    if (from === "CASHIER" || from === "sale") {
        queryConditions += ` AND JSON_VALUE(data, '$.REGION_ID') = @regionID`;
        params.regionID = regionID;
    } else if (from === "bmcash") {
        queryConditions += ` AND JSON_VALUE(data, '$.SETTLED_BY') = @regionID`;
        params.regionID = regionID;
    }

    if (staffId && staffId.trim().length > 0) {
        queryConditions += ` AND JSON_VALUE(data, '$.ADDED_BY_ID') = @staffId`;
        params.staffId = staffId.trim();
    }

    const getLatestDocsSql = `
        SELECT 
            SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
            ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${T_BILLS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        ${queryConditions}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    `;

    const bqOptions = {
        query: getLatestDocsSql,
        params
    };

    const [rows] = await bigquery.query(bqOptions);
    console.log(`Total docs fetched from BigQuery: ${rows.length}`);

    const couponLeafWiseReportMap = {};
    const uniqueCustomerPhones = new Set();

    for (const row of rows) {
        let data = {};
        try {
            data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        } catch (e) {
            console.error("Error parsing row data", e);
            continue;
        }

        // ✅ Extract COUPON_DETAILS array (new multi-coupon structure)
        const couponDetailsList = Array.isArray(data.COUPON_DETAILS) ? data.COUPON_DETAILS : [];

        if (couponDetailsList.length === 0) {
            console.log(`⚠️ Skipping bill ${data.BILL_ID ?? "Unknown"}: no COUPON_DETAILS found`);
            continue;
        }

        const customerPhone = (data.CUSTOMER_PHONE ?? "").toString().trim();
        const customerName = data.CUSTOMER_NAME ?? "Unknown";
        const customerCode = (data.CUSTOMER_CODE ?? data.CUSTOMER_NUMBER ?? data.CUST_CODE ?? data.customerCode ?? data.customer_code ?? "").toString().trim();
        const customerId = (data.CUSTOMER_ID ?? data.customerId ?? "").toString().trim();

        // Resolve sale date
        let saleDate = new Date();
        if (data.ADDED_BY_DATE) {
            if (data.ADDED_BY_DATE._seconds) {
                saleDate = new Date(data.ADDED_BY_DATE._seconds * 1000);
            } else {
                const parsed = new Date(data.ADDED_BY_DATE);
                if (!isNaN(parsed.getTime())) saleDate = parsed;
            }
        }

        // ✅ Add to unique customers set
        if (customerPhone.length > 0) {
            uniqueCustomerPhones.add(customerPhone);
        }

        // ✅ Iterate each coupon entry in the array
        for (const couponEntryRaw of couponDetailsList) {
            const couponEntry = typeof couponEntryRaw === 'string' ? JSON.parse(couponEntryRaw) : couponEntryRaw;
            if (!couponEntry || typeof couponEntry !== "object") continue;

            const couponId      = (couponEntry.coupon_id    ?? "").toString().trim();
            const couponName    = (couponEntry.coupon_name  ?? "").toString().trim();
            const redeemedCount = toInt(couponEntry.redeemed_count ?? 0);
            const unitPrice     = toDouble(couponEntry.leaf_price  ?? 0.0);
            const lineTotal     = couponEntry.total_amount !== undefined ? toDouble(couponEntry.total_amount) : (redeemedCount * unitPrice);

            if (redeemedCount <= 0 || couponName.length === 0) {
                console.log(`⚠️ Skipping coupon entry in bill ${data.BILL_ID ?? "Unknown"}: redeemedCount=${redeemedCount}, couponName='${couponName}'`);
                continue;
            }

            // ✅ Create bill detail for this coupon entry
            const billDetail = {
                billId:        (data.BILL_ID ?? "").toString().trim(),
                customerName:  customerName,
                customerPhone: customerPhone,
                customerCode:  customerCode || customerId,
                customerId:    customerId,
                quantity:      redeemedCount,
                totalPrice:    lineTotal,
                time:          saleDate,
            };

            const key = `${couponName.toUpperCase()}_${unitPrice.toFixed(4)}`;

            if (couponLeafWiseReportMap[key]) {
                const existing = couponLeafWiseReportMap[key];
                couponLeafWiseReportMap[key] = {
                    billId:      existing.billId,
                    couponId:    existing.couponId,
                    couponName:  existing.couponName,
                    unitPrice:   existing.unitPrice,
                    couponCount: existing.couponCount + redeemedCount,
                    totalPrice:  existing.totalPrice  + lineTotal,
                    saleDate:    saleDate,
                    billDetails: [...existing.billDetails, billDetail],
                };
            } else {
                couponLeafWiseReportMap[key] = {
                    billId:      data.BILL_ID ?? "",
                    couponId:    couponId,
                    couponName:  couponName,
                    unitPrice:   unitPrice,
                    couponCount: redeemedCount,
                    totalPrice:  lineTotal,
                    saleDate:    saleDate,
                    billDetails: [billDetail],
                };
            }
        }
    }

    let totalCouponQuantity = 0;
    let totalCouponPrice    = 0.0;
    for (const item of Object.values(couponLeafWiseReportMap)) {
        totalCouponQuantity += item.couponCount;
        totalCouponPrice    += item.totalPrice;
    }
    const totalUniqueCustomers = uniqueCustomerPhones.size;

    console.log(`Coupon map keys: ${Object.keys(couponLeafWiseReportMap).length}, totalQty: ${totalCouponQuantity}, totalPrice: ${totalCouponPrice}, uniqueCustomers: ${totalUniqueCustomers}`);

    return {
        couponLeafWiseReportMap,
        totalCouponQuantity,
        totalCouponPrice,
        totalUniqueCustomers,
    };
}

module.exports = fetchCouponReportsBigQuery;
