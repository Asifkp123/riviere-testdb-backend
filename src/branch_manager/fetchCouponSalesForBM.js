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
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const pad = (n) => String(n).padStart(2, '0');
    const startOfDay = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())} 23:59:59`;

    const listSnapshot = await db
        .collection("BILLS")
        .where("REGION_ID", "==", regionId)
        .where("STATUS", "==", "COMPLETED")
        .where("COUPON_COUNT", ">", 0)
        .where("ADDED_BY_DATE", ">=", startOfDay)
        .where("ADDED_BY_DATE", "<=", endOfDay)
        .get();

    console.log(`Total docs fetched: ${listSnapshot.docs.length}`);

    const couponLeafWiseReportMap = {};
    let totalCouponQuantity = 0;
    let totalCouponPrice = 0.0;
    const uniqueCustomerPhones = new Set();

    for (const doc of listSnapshot.docs) {
        const data = doc.data();
        const couponDetailsList = Array.isArray(data["COUPON_DETAILS"]) ? data["COUPON_DETAILS"] : [];

        if (couponDetailsList.length === 0) {
            console.log(`⚠️ Skipping bill ${data["BILL_ID"]}: no COUPON_DETAILS found`);
            continue;
        }

        const customerPhone = (data["CUSTOMER_PHONE"]?.toString() || "").trim();
        const customerName = data["CUSTOMER_NAME"] || "Unknown";
        const customerCode = (data["CUSTOMER_CODE"] || data["CUSTOMER_NUMBER"] || data["CUST_CODE"] || data["customerCode"] || "").toString().trim();
        const customerId = (data["CUSTOMER_ID"] || "").toString().trim();

        let saleDateStr = new Date().toISOString();
        if (data["ADDED_BY_DATE"]) {
            if (typeof data["ADDED_BY_DATE"].toDate === "function") {
                saleDateStr = data["ADDED_BY_DATE"].toDate().toISOString();
            } else {
                const parsed = new Date(data["ADDED_BY_DATE"]);
                saleDateStr = isNaN(parsed) ? new Date().toISOString() : parsed.toISOString();
            }
        }

        if (customerPhone) {
            uniqueCustomerPhones.add(customerPhone);
        }

        for (const couponMap of couponDetailsList) {
            const couponId = (couponMap["coupon_id"]?.toString() || "").trim();
            const couponName = (couponMap["coupon_name"]?.toString() || "").trim();
            const redeemedCount = parseInt(couponMap["redeemed_count"], 10) || 0;
            const unitPrice = parseFloat(couponMap["leaf_price"]) || 0.0;
            const lineTotal = parseFloat(couponMap["total_amount"]) || 0.0;

            if (redeemedCount === 0 || !couponName) {
                console.log(`⚠️ Skipping coupon entry in bill ${data["BILL_ID"]}: redeemedCount=${redeemedCount}, couponName='${couponName}'`);
                continue;
            }

            const billDetail = {
                customerName,
                customerPhone,
                customerCode: customerCode || customerId,
                customerId,
                quantity: redeemedCount,
                totalPrice: lineTotal,
                time: saleDateStr,
            };

            const key = `${couponName.toUpperCase()}_${unitPrice.toFixed(2)}`;

            if (couponLeafWiseReportMap[key]) {
                const existing = couponLeafWiseReportMap[key];
                existing.couponCount += redeemedCount;
                existing.totalPrice += lineTotal;
                existing.billDetails.push(billDetail);
            } else {
                couponLeafWiseReportMap[key] = {
                    billId: data["BILL_ID"] || "",
                    couponId,
                    couponName,
                    unitPrice,
                    couponCount: redeemedCount,
                    totalPrice: lineTotal,
                    saleDate: saleDateStr,
                    billDetails: [billDetail]
                };
            }
        }
    }

    totalCouponQuantity = Object.values(couponLeafWiseReportMap).reduce((sum, item) => sum + item.couponCount, 0);
    totalCouponPrice = Object.values(couponLeafWiseReportMap).reduce((sum, item) => sum + item.totalPrice, 0);
    const totalUniqueCustomers = uniqueCustomerPhones.size;

    console.log(`✅ Aggregated ${listSnapshot.docs.length} bills into ${Object.keys(couponLeafWiseReportMap).length} unique coupon types`);
    console.log(`📊 Total Qty: ${totalCouponQuantity} | Total Price: ${totalCouponPrice.toFixed(2)} | Unique Customers: ${totalUniqueCustomers}`);

    return {
        couponLeafWiseReportMap,
        totalCouponQuantity,
        totalCouponPrice,
        totalUniqueCustomers,
    };
}

module.exports = fetchCouponSalesForBM;
