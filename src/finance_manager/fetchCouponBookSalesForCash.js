const { db } = require("../firebase");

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
 * @param {string} params.regionId
 * @param {string} [params.routeNumber]  - reserved, currently unused in query
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchCouponBookSalesForCash({ regionId, routeNumber, startDate, endDate }) {
    console.log("========== fetchCouponBookSalesForCash (Region-Wise) ==========");
    console.log({ regionId, routeNumber, startDate, endDate });

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end   = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay   = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const listSnapshot = await db
        .collection("BILLS")
        .where("REGION_ID", "==", regionId)
        .where("STATUS", "==", "COMPLETED")
        .where("COUPON_AMOUNT", ">", 0)
        .where("ADDED_BY_DATE", ">=", startOfDay)
        .where("ADDED_BY_DATE", "<=", endOfDay)
        .get();

    console.log(`Total docs fetched: ${listSnapshot.docs.length}`);

    const couponBookSaleReportList = [];
    let totalAmountWithVat = 0.0;
    let rawCouponAmountSum = 0.0;

    for (const doc of listSnapshot.docs) {
        const data = doc.data();

        // Resolve sale date
        let saleDate = new Date();
        if (data["ADDED_BY_DATE"]) {
            if (typeof data["ADDED_BY_DATE"].toDate === "function") {
                saleDate = data["ADDED_BY_DATE"].toDate();
            } else {
                const parsed = new Date(data["ADDED_BY_DATE"]);
                if (!isNaN(parsed.getTime())) saleDate = parsed;
            }
        }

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

module.exports = fetchCouponBookSalesForCash;
