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
 * @param {string} params.type
 * @param {string} params.regionId
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 */
async function fetchShortageOrExcessForBM({ type, regionId, startDate, endDate }) {
    if (!type) throw new Error("type is required");
    if (!regionId) throw new Error("regionId is required");

    console.log("========== fetchShortageOrExcessForBM (Region-Wise) ==========");
    console.log({ type, regionId, startDate, endDate });

    // Use current date if no date range is passed
    let start = toDateObj(startDate);
    let end = toDateObj(endDate);

    if (!start || !end) {
        const today = new Date();
        start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
        end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
    }

    const startTimestamp = admin.firestore.Timestamp.fromDate(start);
    const endTimestamp = admin.firestore.Timestamp.fromDate(end);

    const snapshot = await db
        .collection("SHORTAGE_OR_EXCESS")
        .where("TYPE", "==", type)
        .where("REGION_ID", "==", regionId)
        .where("APPROVAL_STATUS", "in", ["PENDING", "REJECT"])
        .where("ADDED_DATE", ">=", startTimestamp)
        .where("ADDED_DATE", "<=", endTimestamp)
        .get();

    console.log(`Total docs fetched: ${snapshot.docs.length}`);

    const resultList = [];

    for (const doc of snapshot.docs) {
        const data = doc.data();
        console.log(`Processing docId: ${doc.id}, data:`, data);

        const otherProducts = data.OTHER_PRODUCTS || [];
        
        let routeNumbers = "";
        if (Array.isArray(data.ROUTE_NUMBER)) {
            routeNumbers = data.ROUTE_NUMBER.join(", ");
        } else if (data.ROUTE_NUMBER !== undefined && data.ROUTE_NUMBER !== null) {
            routeNumbers = data.ROUTE_NUMBER.toString();
        }

        console.log(`Route numbers: ${routeNumbers}, otherProducts count: ${otherProducts.length}`);

        for (const product of otherProducts) {
            if (!product) continue;
            const quantity = toInt(product.quantity || 0);
            const price = toDouble(product.PRICE || 0.0);

            console.log(`  ➝ Product: ${product.productName}, Qty: ${quantity}, Price: ${price}`);

            resultList.push({
                route: routeNumbers,
                product_name: product.productName || "",
                quantity: quantity,
                price: price,
            });
        }
    }

    console.log(`Final result list length: ${resultList.length}`);
    return resultList;
}

module.exports = fetchShortageOrExcessForBM;
