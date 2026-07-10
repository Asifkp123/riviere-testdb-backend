const { db } = require("../firebase");
const admin = require("firebase-admin");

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
 */
async function fetchCouponSales({ startDate, endDate }) {
    console.log("========== fetchCouponSales (Global) ==========");
    console.log({ startDate, endDate });

    const start = toDateObj(startDate);
    const end   = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0)
    );
    const endTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999)
    );

    const snapshot = await db.collection("BILLS")
        .where("STATUS", "==", "COMPLETED")
        .where("COUPON", ">", 0)
        .where("ADDED_BY_DATE", ">=", startTimestamp)
        .where("ADDED_BY_DATE", "<=", endTimestamp)
        .get();

    console.log(`Total docs fetched: ${snapshot.docs.length}`);

    const couponReportList = snapshot.docs.map(doc => doc.data());

    return {
        couponReportList,
    };
}

module.exports = fetchCouponSales;
