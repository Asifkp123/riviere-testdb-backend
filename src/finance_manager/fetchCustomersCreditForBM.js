const { db } = require("../firebase");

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
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersCreditForBM({ startDate, endDate, regionId }) {
    console.log("========== fetchCustomersCreditForBM (Region-Wise) ==========");
    console.log({ startDate, endDate, regionId });

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end   = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay   = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const baseQuery = db.collection("BILLS")
        .where("REGION_ID", "==", regionId)
        .where("CREDIT_CUSTOMER", "==", "YES")
        .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
        .where("ADDED_BY_DATE", ">=", startOfDay)
        .where("ADDED_BY_DATE", "<=", endOfDay);

    // Count query
    const countSnap = await baseQuery.count().get();
    const totalCreditCount = countSnap.data().count ?? 0;
    console.log(`Total credit count: ${totalCreditCount}`);

    // Full docs ordered by date descending
    const billsSnapshot = await baseQuery
        .orderBy("ADDED_BY_DATE", "desc")
        .get();

    const customersCreditList = [];
    let totalSalesByCreditAmount = 0.0;

    for (const doc of billsSnapshot.docs) {
        const data = doc.data();

        // Parse CREDIT field as grand total
        const grandTotalAmount = toDouble(data["CREDIT"]);
        totalSalesByCreditAmount += grandTotalAmount;

        // ── Build products list ────────────────────────────────────────────
        const productsList = [];

        // 1. Five Gallon Deposit
        if (data["FIVE_GALLON_BOTTLE"] && typeof data["FIVE_GALLON_BOTTLE"] === "object") {
            const fg = data["FIVE_GALLON_BOTTLE"];
            const depositCount = toInt(fg["DEPOSIT"] ?? 0);
            if (depositCount > 0) {
                productsList.push({
                    productName:     "Five Gallon Deposit",
                    category:        "Five Gallon Deposit",
                    price:           20.0,
                    qty:             depositCount,
                    agreementType:   "",
                    plan:            "",
                    productId:       "",
                    returnProductId: "",
                    imageUrl:        "",
                });
            }
        }

        // 2. Filled Five Gallon Bottles
        if (data["FILLED_FIVE_GALLON_BOTTLE"] != null) {
            const fiveGallon = toInt(data["FILLED_FIVE_GALLON_BOTTLE"]);
            if (fiveGallon > 0) {
                productsList.push({
                    productName:     "Water",
                    category:        "Water",
                    price:           toDouble(data["CUSTOMER_PRICE"] ?? 6.5),
                    qty:             fiveGallon,
                    agreementType:   "",
                    plan:            "",
                    productId:       "",
                    returnProductId: "",
                    imageUrl:        "",
                });
            }
        }

        // 3. FOC Bottles
        if (data["FOC_BOTTLES"] != null) {
            const foc = toDouble(data["FOC_BOTTLES"]);
            if (foc > 0) {
                productsList.push({
                    productName:     "FOC Bottle",
                    category:        "FOC Bottle",
                    price:           0.0,
                    qty:             foc,
                    agreementType:   "",
                    plan:            "",
                    productId:       "",
                    returnProductId: "",
                    imageUrl:        "",
                });
            }
        }

        // 4. M-FOC Bottles
        if (data["M_FOC_BOTTLES"] != null) {
            const mfocCount = toInt(data["M_FOC_BOTTLES"]);
            if (mfocCount > 0) {
                productsList.push({
                    productName:     "M-FOC Bottle",
                    category:        "MFOC",
                    price:           0.0,
                    qty:             mfocCount,
                    agreementType:   "",
                    plan:            "",
                    productId:       "",
                    returnProductId: "",
                    imageUrl:        "",
                });
            }
        }

        // 5. PRODUCTS map
        if (data["PRODUCTS"] && typeof data["PRODUCTS"] === "object") {
            for (const key of Object.keys(data["PRODUCTS"])) {
                const value = data["PRODUCTS"][key];
                if (!value || typeof value !== "object") continue;

                const product       = value;
                const plan          = product["PLAN"]           ?? "";
                const category      = product["CATEGORY"]       ?? "";
                const agreementType = product["AGREEMENT_TYPE"] ?? "";

                // Skip accessories/facility new-or-extra entries
                if (
                    category === "Accessories" &&
                    plan === "Facility" &&
                    (agreementType === "NEW" || agreementType === "EXTRA")
                ) continue;

                let productPrice = toDouble(product["PRICE"] ?? 0);
                if (plan.toLowerCase() === "facility") {
                    productPrice = 0.0;
                }

                productsList.push({
                    productName:     product["NAME"]              ?? "",
                    category:        category,
                    price:           productPrice,
                    qty:             toDouble(product["QUANTITY"] ?? 0),
                    agreementType:   agreementType,
                    plan:            plan,
                    productId:       product["PRODUCT_ID"]        ?? "",
                    returnProductId: product["RETURN_PRODUCT_ID"] ?? "",
                    imageUrl:        product["IMAGE_URL"]          ?? "",
                    taxCategory:     product["PRODUCT_VAT_CATEGORY"] || data["TAX_CATEGORY"] || "INCLUDING",   
                });

                // FOC sub-entry
                const focCount = toInt(product["FOC"] ?? 0);
                if (focCount > 0) {
                    productsList.push({
                        productName:     `${product["NAME"] ?? ""}(FOC)`,
                        category:        category,
                        price:           0.0,
                        qty:             focCount,
                        agreementType:   agreementType,
                        plan:            plan,
                        productId:       product["PRODUCT_ID"]        ?? "",
                        returnProductId: product["RETURN_PRODUCT_ID"] ?? "",
                        imageUrl:        product["IMAGE_URL"]          ?? "",
                         taxCategory:     product["PRODUCT_VAT_CATEGORY"] || data["TAX_CATEGORY"] || "INCLUDING",   
                    });
                }
            }
        }

        // 6. COUPON_DATA map
        if (data["COUPON_DATA"] && typeof data["COUPON_DATA"] === "object") {
            for (const key of Object.keys(data["COUPON_DATA"])) {
                const value = data["COUPON_DATA"][key];
                if (!value || typeof value !== "object") continue;
                const coupon = value;
                productsList.push({
                    productName:     coupon["NAME"]      ?? key,
                    category:        "Coupon",
                    price:           toDouble(coupon["PRICE"]    ?? 0),
                    qty:             toDouble(coupon["QUANTITY"] ?? 0),
                    agreementType:   "",
                    plan:            "",
                    productId:       coupon["COUPON_ID"]  ?? "",
                    returnProductId: "",
                    imageUrl:        coupon["IMAGE_URL"]  ?? "",
                });
            }
        }

        // Resolve time
        let time = new Date();
        if (data["ADDED_BY_DATE"]) {
            const parsed = new Date(data["ADDED_BY_DATE"]);
            if (!isNaN(parsed.getTime())) time = parsed;
        }

        customersCreditList.push({
            "customer name":  data["CUSTOMER_NAME"]  ?? "",
            "route":          data["ROUTE_NUMBER"]    ?? "",
            "customer phone": data["CUSTOMER_PHONE"]  ?? "",
            "customer id":    data["CUSTOMER_ID"]     ?? "",
            "by cash":        toDouble(data["CASH"]   ?? 0),
            "by card":        toDouble(data["CARD"]   ?? 0),
            "totalAmount":    grandTotalAmount,
            "time":           time,
            "taxCategory":    data["TAX_CATEGORY"]    ?? "INCLUDING",
            "products":       productsList,
        });
    }

    console.log(`Total credit sales: ${totalSalesByCreditAmount}, count: ${totalCreditCount}`);

    return {
        customersCreditList,
        totalSalesByCreditAmount,
        totalCreditCount,
    };
}

module.exports = fetchCustomersCreditForBM;
