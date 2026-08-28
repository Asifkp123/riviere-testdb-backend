const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;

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
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

async function fetchCouponBookSalesBigQuery({ userOrRouteId, isRoute, startDate, endDate }) {
    console.log("========== fetchCouponBookSalesBigQuery ==========");
    console.log({ userOrRouteId, isRoute, startDate, endDate });

    if (!userOrRouteId) throw new Error("userOrRouteId is required");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(start.getTime() / 1000);
    const endTimestampSeconds = Math.floor((end.getTime() + (24 * 60 * 60 * 1000) - 1) / 1000);

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    let queryConditions = `
        AND JSON_VALUE(data, '$.STATUS') = 'COMPLETED'
        AND CAST(JSON_VALUE(data, '$.COUPON_AMOUNT') AS FLOAT64) > 0
        AND (
            (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
            OR 
            (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        )
    `;

    if (isRoute === 'true' || isRoute === true) {
        queryConditions += `
            AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @userOrRouteId
            AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN ('SALESMAN', 'DRIVER')
        `;
    } else {
        queryConditions += `
            AND JSON_VALUE(data, '$.ADDED_BY_ID') = @userOrRouteId
        `;
    }

    const params = { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, userOrRouteId };

    const getLatestDocsSql = `
        SELECT 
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

    let couponBookSaleReportList = [];

    for (const row of rows) {
        let data = {};
        try {
            data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        } catch (e) {
            console.error("Error parsing row data", e);
            continue;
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

    return {
        couponBookSaleReportList,
        totalCouponBookSaleCount,
        totalCouponBookSaleAmount,
    };
}

module.exports = fetchCouponBookSalesBigQuery;
