const { db } = require("../firebase");
const admin = require("firebase-admin");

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

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */

async function fetchCouponSalesForBM({ startDate, endDate, regionId }) {
    console.log("========== fetchCouponSalesForBM (Region-Wise) ==========");
    console.log({ startDate, endDate, regionId });

    if (!regionId) throw new Error("regionId is required");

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

    const listSnapshot = await db
        .collection("BILLS")
        .where("REGION_ID", "==", regionId)
        .where("STATUS", "==", "COMPLETED")
        .where("COUPON_AMOUNT", ">", 0)
        .where("ADDED_BY_DATE", ">=", startTimestamp)
        .where("ADDED_BY_DATE", "<=", endTimestamp)
        .get();

    console.log(`Total docs fetched: ${listSnapshot.docs.length}`);

    const couponBookSaleReportList = [];
    let totalAmountWithVat = 0.0;
    let rawCouponAmountSum = 0.0;

    for (const doc of listSnapshot.docs) {
        const data = doc.data();

        const couponAmountBook = toDouble(data["COUPON_AMOUNT"] ?? 0);
        const couponData       = (data["COUPON_DATA"] && typeof data["COUPON_DATA"] === "object")
            ? data["COUPON_DATA"]
            : {};
        const taxCategory      = ((data["TAX_CATEGORY"] ?? "INCLUDING")).toUpperCase().trim();
        const vatAmount        = toDouble(data["VAT_AMOUNT"] ?? 0);

        rawCouponAmountSum += couponAmountBook;

        // ── VAT-inclusive amount calculation (mirrors Dart logic) ──────────
        let itemAmount = couponAmountBook;

        if (itemAmount === 0 && Object.keys(couponData).length > 0) {
            // Fallback: calculate from COUPON_DATA entries
            let couponSubtotal = 0.0;
            for (const key of Object.keys(couponData)) {
                const entry = couponData[key];
                if (!entry || typeof entry !== "object") continue;
                const quantity = toDouble(entry["QUANTITY"] ?? 0);
                const price    = toDouble(entry["PRICE"]    ?? 0);
                couponSubtotal += quantity * price;
            }
            itemAmount = couponSubtotal;
        }

        const isExcluding = taxCategory === "EXCLUDING";
        if (isExcluding && itemAmount > 0 && vatAmount > 0) {
            totalAmountWithVat += itemAmount + vatAmount;
        } else {
            totalAmountWithVat += itemAmount;
        }

        couponBookSaleReportList.push(data);
    }

    // Sort by ADDED_BY_DATE descending
    couponBookSaleReportList.sort((a, b) => {
        const dateA = a.ADDED_BY_DATE ? new Date(a.ADDED_BY_DATE) : new Date(0);
        const dateB = b.ADDED_BY_DATE ? new Date(b.ADDED_BY_DATE) : new Date(0);
        return dateB - dateA;
    });
    
    const totalCouponBookSaleCount  = listSnapshot.docs.length;
    const totalCouponBookSaleAmount = (couponBookSaleReportList.length > 0 && totalAmountWithVat > 0)
        ? totalAmountWithVat
        : rawCouponAmountSum;

    console.log(`couponBookSaleReportList.length: ${totalCouponBookSaleCount}`);
    console.log(`totalAmountWithVat: ${totalAmountWithVat}`);
    console.log(`totalCouponBookSaleAmount: ${totalCouponBookSaleAmount}`);

    return {
        couponBookSaleReportList,
        totalCouponBookSaleCount,
        totalCouponBookSaleAmount,
    };
}

module.exports = fetchCouponSalesForBM;
