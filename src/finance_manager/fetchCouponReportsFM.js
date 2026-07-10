const { db } = require("../firebase");
const admin = require("firebase-admin");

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
async function fetchCouponReportsFM({ startDate, endDate, regionID, from, staffId }) {
    console.log("========== fetchCouponReportsFM ==========");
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

    const startTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0)
    );
    const endTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999)
    );

    // Build query based on `from` mode
    let query;
    if (from === "CASHIER" || from === "sale") {
        query = db.collection("BILLS")
            .where("REGION_ID", "==", regionID)
            .where("COUPON_COUNT", ">", 0)
            .where("ADDED_BY_DATE", ">=", startTimestamp)
            .where("ADDED_BY_DATE", "<=", endTimestamp);
    } else if (from === "bmcash") {
        query = db.collection("BILLS")
            .where("SETTLED_BY", "==", regionID)
            .where("COUPON_COUNT", ">", 0)
            .where("ADDED_BY_DATE", ">=", startTimestamp)
            .where("ADDED_BY_DATE", "<=", endTimestamp);
    } else {
        // Global — no region filter
        query = db.collection("BILLS")
            .where("COUPON_COUNT", ">", 0)
            .where("ADDED_BY_DATE", ">=", startTimestamp)
            .where("ADDED_BY_DATE", "<=", endTimestamp);
    }

    // Optional staff filter
    if (staffId && staffId.trim().length > 0) {
        query = query.where("ADDED_BY_ID", "==", staffId.trim());
    }

    // Only fetch the fields we actually need
    query = query.select(
        "CUSTOMER_PHONE",
        "CUSTOMER_NAME",
        "ADDED_BY_DATE",
        "COUPON_DETAILS",
        "BILL_ID"
    );

    const snap = await query.get();
    console.log(`Total docs fetched: ${snap.docs.length}`);

    const couponLeafWiseReportMap = {};
    const uniqueCustomerPhones = new Set();

    for (const doc of snap.docs) {
        const data = doc.data();
        const customerPhone = (data.CUSTOMER_PHONE ?? "").toString().trim();

        // Resolve sale date
        let saleDate = new Date();
        if (data.ADDED_BY_DATE) {
            if (typeof data.ADDED_BY_DATE.toDate === "function") {
                saleDate = data.ADDED_BY_DATE.toDate();
            } else {
                const parsed = new Date(data.ADDED_BY_DATE);
                if (!isNaN(parsed.getTime())) saleDate = parsed;
            }
        }

        if (customerPhone.length > 0) {
            uniqueCustomerPhones.add(customerPhone);
        }

        // Multi-coupon aggregation
        const couponDetailsList = Array.isArray(data.COUPON_DETAILS) ? data.COUPON_DETAILS : [];

        for (const couponEntry of couponDetailsList) {
            if (!couponEntry || typeof couponEntry !== "object") continue;

            const couponId      = (couponEntry.coupon_id    ?? "").toString().trim();
            const couponName    = (couponEntry.coupon_name  ?? "").toString().trim();
            const redeemedCount = toInt(couponEntry.redeemed_count ?? 0);
            const unitPrice     = toDouble(couponEntry.leaf_price  ?? 0.0);

            if (redeemedCount <= 0 || couponName.length === 0) continue;

            const lineTotal   = redeemedCount * unitPrice;
            const key         = `${couponName.toUpperCase()}_${unitPrice.toFixed(4)}`;

            const billDetail = {
                customerName:  data.CUSTOMER_NAME ?? "Unknown",
                customerPhone: customerPhone,
                quantity:      redeemedCount,
                totalPrice:    lineTotal,
                time:          saleDate,
            };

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

    // Compute totals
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

module.exports = fetchCouponReportsFM;
