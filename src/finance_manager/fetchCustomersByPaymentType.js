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
 * @param {string} params.fromWhere
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchCustomersByPaymentType({ fromWhere, startDate, endDate }) {
    if (!fromWhere) throw new Error("fromWhere is required");
    console.log("========== fetchCustomersByPaymentType (Global) ==========");
    console.log({ fromWhere, startDate, endDate });

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0)
    );
    const endTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999)
    );

    let billsStringSnap = null;
    let billsTimestampSnap = null;

    if (fromWhere === "CASH" || fromWhere === "CARD" || fromWhere === "CREDIT" || fromWhere === "ONLINE") {
        let billQueryString = db.collection("BILLS")
            .where("ADDED_BY_DATE", ">=", startOfDay)
            .where("ADDED_BY_DATE", "<=", endOfDay);

        let billQueryTimestamp = db.collection("BILLS")
            .where("ADDED_BY_DATE", ">=", startTimestamp)
            .where("ADDED_BY_DATE", "<=", endTimestamp);

   if (fromWhere === "CASH") {
    billQueryString = billQueryString.where("CASH", ">", 0);
    billQueryTimestamp = billQueryTimestamp.where("CASH", ">", 0);
} else if (fromWhere === "CARD") {
    billQueryString = billQueryString.where("CARD", ">", 0);
    billQueryTimestamp = billQueryTimestamp.where("CARD", ">", 0);
} else if (fromWhere === "CREDIT") {
    billQueryString = billQueryString.where("CUSTOMER_CATEGORY", "in", ["Corporate Customer", "CORPORATE CUSTOMER"]);
    billQueryTimestamp = billQueryTimestamp.where("CUSTOMER_CATEGORY", "in", ["Corporate Customer", "CORPORATE CUSTOMER"]);
} else if (fromWhere === "ONLINE") {                                          // ★ NEW
    billQueryString = billQueryString.where("BANK_AMOUNT", ">", 0);
    billQueryTimestamp = billQueryTimestamp.where("BANK_AMOUNT", ">", 0);
}

        [billsStringSnap, billsTimestampSnap] = await Promise.all([
            billQueryString.get(),
            billQueryTimestamp.get()
        ]);
    } else if (fromWhere === "LOST") {
        let serviceQueryString = db.collection("SERVICE_AGREEMENTS")
            .where("AGREEMENT_TYPE", "==", "LOST")
            .where("ADDED_BY_DATE", ">=", startOfDay)
            .where("ADDED_BY_DATE", "<=", endOfDay);

        let serviceQueryTimestamp = db.collection("SERVICE_AGREEMENTS")
            .where("AGREEMENT_TYPE", "==", "LOST")
            .where("ADDED_BY_DATE", ">=", startTimestamp)
            .where("ADDED_BY_DATE", "<=", endTimestamp);

        [billsStringSnap, billsTimestampSnap] = await Promise.all([
            serviceQueryString.get(),
            serviceQueryTimestamp.get()
        ]);
    }

    // Always fetch all Service Agreements for cancel/lost secondary filters
    let serviceAgreementQueryString = db.collection("SERVICE_AGREEMENTS")
        .where("ADDED_BY_DATE", ">=", startOfDay)
        .where("ADDED_BY_DATE", "<=", endOfDay);

    let serviceAgreementQueryTimestamp = db.collection("SERVICE_AGREEMENTS")
        .where("ADDED_BY_DATE", ">=", startTimestamp)
        .where("ADDED_BY_DATE", "<=", endTimestamp);

    const [serviceStringSnap, serviceTimestampSnap] = await Promise.all([
        serviceAgreementQueryString.get(),
        serviceAgreementQueryTimestamp.get()
    ]);

    // Merge and deduplicate
    const billsDocsMap = new Map();
    if (billsStringSnap) billsStringSnap.docs.forEach((doc) => billsDocsMap.set(doc.id, doc));
    if (billsTimestampSnap) billsTimestampSnap.docs.forEach((doc) => billsDocsMap.set(doc.id, doc));
    const billsDocs = Array.from(billsDocsMap.values());

    const serviceDocsMap = new Map();
    serviceStringSnap.docs.forEach((doc) => serviceDocsMap.set(doc.id, doc));
    serviceTimestampSnap.docs.forEach((doc) => serviceDocsMap.set(doc.id, doc));
    const serviceDocs = Array.from(serviceDocsMap.values());

    const customersByPaymentTypeList = [];

    // ================================================================
    // PROCESS BILLS
    // ================================================================
    for (const doc of billsDocs) {
        console.log(`${doc.id} Document ID`);
        const data = doc.data();
        const agreementType = data.AGREEMENT_TYPE || "";

        const agreements = data.AGREEMENTS ? Array.from(data.AGREEMENTS) : [];
        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        if (agreementType === "CANCEL" || (isCancelled && isLost)) {
            continue;
        }

        let totalAmount = 0.0;
        if (fromWhere === "LOST") {
            totalAmount = toDouble(data.TOTAL_PRICE || 0);
        } else if (fromWhere === "CREDIT") {
            totalAmount = toDouble(data.GRAND_TOTAL || 0);
        } else if (fromWhere === "ONLINE") {                     // ★ NEW
            totalAmount = toDouble(data.BANK_AMOUNT || 0);
        } else {
            totalAmount = toDouble(data[fromWhere] || 0);
        }

        const productsList = [];

        // FOC BOTTLES
        if (data.FOC_BOTTLES !== undefined) {
            const foc = toDouble(data.FOC_BOTTLES);
            if (foc > 0) {
                productsList.push({
                    productName: "FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: foc,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // M_FOC BOTTLES
        if (data.M_FOC_BOTTLES !== undefined) {
            const mFoc = toDouble(data.M_FOC_BOTTLES);
            if (mFoc > 0) {
                productsList.push({
                    productName: "M FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: mFoc,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // FIVE_GALLON_BOTTLE
        if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
            const fg = data.FIVE_GALLON_BOTTLE;
             const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                ? toDouble(fg.DEPOSIT_PRICE)
                : 20.0;
            const totalQty = toInt(fg.TOTAL_COUNT || 0);
            const depositCount = toInt(fg.DEPOSIT || 0);
            const facilityCount = toInt(fg.FACILITY || 0);
            const mainQty = totalQty - depositCount;
            let price = 0.0;

            if (agreementType === "LOST") {
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit(Lost)",
                        category: "Five Gallon Deposit(Lost)",
                        price: 0.0,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            } else if (agreementType === "NEW" || agreementType === "EXTRA") {
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit",
                        category: "Five Gallon Deposit",
                        price: docDepositPrice,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            } else if (agreementType === "RETURN") {
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit(Lost)",
                        category: "Five Gallon Deposit",
                        price: -docDepositPrice,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            } else {
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit",
                        category: "Five Gallon Deposit",
                        price: docDepositPrice,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            }

            if (mainQty > 0 && agreementType === "LOST") {
                const name = agreementType === "LOST" ? "Five Gallon Bottle(Lost)" : "Water";
                productsList.push({
                    productName: name,
                    category: name,
                    price: price,
                    qty: toDouble(totalQty),
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }

            const filled = toDouble(data.FILLED_FIVE_GALLON_BOTTLE || 0);
            if (filled > 0) {
                const price = toDouble(data.CUSTOMER_PRICE || 0);
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: price,
                    qty: filled,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        } else {
            const filled = toDouble(data.FILLED_FIVE_GALLON_BOTTLE || 0);
            if (filled > 0) {
                const price = toDouble(data.CUSTOMER_PRICE || 0);
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: price,
                    qty: filled,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // COUPON_DATA
        if (data.COUPON_DATA && typeof data.COUPON_DATA === "object") {
            for (const [key, value] of Object.entries(data.COUPON_DATA)) {
                if (value && typeof value === "object") {
                    const coupon = value;
                    productsList.push({
                        productName: coupon.NAME || key,
                        category: "Coupon",
                        price: toDouble(coupon.PRICE || 0),
                        qty: toDouble(coupon.QUANTITY || 0),
                        agreementType: "",
                        plan: "",
                        productId: coupon.COUPON_ID || "",
                        returnProductId: "",
                        imageUrl: coupon.IMAGE_URL || "",
                    });
                }
            }
        }

        // PRODUCTS MAP
        if (data.PRODUCTS && typeof data.PRODUCTS === "object") {
            for (const [key, value] of Object.entries(data.PRODUCTS)) {
                if (value && typeof value === "object") {
                    const product = value;
                    const plan = product.PLAN || "";
                    const category = product.CATEGORY || "";
                    const prodAgreementType = product.AGREEMENT_TYPE || "";

                    if (category === "Accessories" && plan === "Facility" && (prodAgreementType === "NEW" || prodAgreementType === "EXTRA")) {
                        continue;
                    }
                    const productStatus = (product.PRODUCT_STATUS || "").toString();
                    if (productStatus === "COUPON_PRODUCT") continue;

                    const normalQty = toDouble(product.QUANTITY || 0);

                    if (fromWhere === "LOST") {
                        if (normalQty > 0) {
                            productsList.push({
                                productId: product.PRODUCT_ID || "",
                                productName: product.NAME || "",
                                category: product.CATEGORY || "",
                                price: data.AGREEMENT_TYPE === "LOST"
                                    ? (product.PLAN === "Deposit" ? 0.0 : toDouble(product.PRICE || 0))
                                    : (product.PLAN === "Facility" ? 0.0 : toDouble(product.PRICE || 0)),
                                originalPrice: toDouble(product.ORIGINAL_PRICE || 0),
                                qty: normalQty,
                                agreementType: product.AGREEMENT_TYPE || "",
                                plan: product.PLAN || "",
                                billId: product.BILL_ID || "",
                                returnProductId: product.RETURN_PRODUCT_ID || "",
                                imageUrl: product.IMAGE_URL || "",
                            });
                        }
                    } else {
                        if (normalQty > 0) {
                            productsList.push({
                                productName: product.NAME || "",
                                category: product.CATEGORY || "",
                                price: data.AGREEMENT_TYPE === "LOST"
                                    ? (product.PLAN === "Deposit" ? 0.0 : toDouble(product.PRICE || 0))
                                    : (product.PLAN === "Facility" ? 0.0 : toDouble(product.PRICE || 0)),
                                qty: normalQty,
                                agreementType: product.AGREEMENT_TYPE || "",
                                plan: product.PLAN || "",
                                productId: product.PRODUCT_ID || "",
                                returnProductId: product.RETURN_PRODUCT_ID || "",
                                imageUrl: product.IMAGE_URL || "",
                            });
                        }
                    }

                    const focCount = toInt(product.FOC || 0);
                    if (focCount > 0) {
                        productsList.push({
                            productName: `${product.NAME || ""}(FOC)`,
                            category: product.CATEGORY || "",
                            price: 0.0,
                            qty: toDouble(focCount),
                            agreementType: product.AGREEMENT_TYPE || "",
                            plan: product.PLAN || "",
                            productId: product.PRODUCT_ID || "",
                            returnProductId: product.RETURN_PRODUCT_ID || "",
                            imageUrl: product.IMAGE_URL || "",
                        });
                    }
                }
            }
        }

        let timeVal = new Date().toISOString();
        if (data.ADDED_BY_DATE) {
            if (typeof data.ADDED_BY_DATE.toDate === "function") {
                timeVal = data.ADDED_BY_DATE.toDate().toISOString();
            } else {
                timeVal = data.ADDED_BY_DATE;
            }
        }

        customersByPaymentTypeList.push({
            "customer name": data.CUSTOMER_NAME || "",
            route: data.ROUTE_NUMBER || "",
            "customer phone": data.CUSTOMER_PHONE || "",
            "customer id": data.CUSTOMER_ID || "",
            totalAmount: totalAmount,
            products: productsList,
            paymentMethod: (data.BANK_TYPE && typeof data.BANK_TYPE === "object") ? (data.BANK_TYPE.TYPE || "") : "",
            cardType: (data.CARD_TYPE && typeof data.CARD_TYPE === "object") ? (data.CARD_TYPE.TYPE || "") : "",
            time: timeVal,
        });
    }

    // ================================================================
    // PROCESS SERVICE AGREEMENTS (cancel/lost)
    // ================================================================
    for (const doc of serviceDocs) {
        const data = doc.data();

        const agreements = data.AGREEMENTS ? Array.from(data.AGREEMENTS) : [];
        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        const agreementType = data.AGREEMENT_TYPE || "";

        // ---- LOST + APPROVED credit customer ----
        if (agreementType === "LOST" && data.APPROVED_CREDIT_CUSTOMER === "APPROVED") {
            const productsList = [];

            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                const fg = data.FIVE_GALLON_BOTTLE;
                 const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                ? toDouble(fg.DEPOSIT_PRICE)
                : 20.0;
                const totalQty = toInt(fg.TOTAL_COUNT || 0);

                if (totalQty > 0) {
                    productsList.push({
                        productName: "Five Gallon Bottle(Lost)",
                        category: "Five Gallon Bottle(Lost)",
                        price: 0.0,
                        qty: toDouble(totalQty),
                        agreementType: "LOST",
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            }

            const productsMap = data.PRODUCTS && typeof data.PRODUCTS === "object" ? data.PRODUCTS : {};

            for (const [key, value] of Object.entries(productsMap)) {
                if (value && typeof value === "object") {
                    const product = value;
                    const productName = product.NAME || "";
                    const category = product.CATEGORY || "";
                    const plan = product.PLAN || "";
                    const prodAgreementType = product.AGREEMENT_TYPE || "";

                    if (category === "Accessories" && plan === "Facility" && (prodAgreementType === "NEW" || prodAgreementType === "EXTRA")) {
                        continue;
                    }
                    const productStatus = (product.PRODUCT_STATUS || "").toString();
                    if (productStatus === "COUPON_PRODUCT") continue;

                    productsList.push({
                        productName: `${productName}(Lost)`,
                        category: product.CATEGORY || "",
                        price: toDouble(product.PRICE || 0),
                        qty: toDouble(product.QUANTITY || 0),
                        agreementType: "LOST",
                        plan: plan,
                        productId: product.PRODUCT_ID || "",
                        returnProductId: product.RETURN_PRODUCT_ID || "",
                        imageUrl: product.IMAGE_URL || "",
                    });
                }
            }

            let timeVal = new Date().toISOString();
            if (data.ADDED_BY_DATE) {
                if (typeof data.ADDED_BY_DATE.toDate === "function") {
                    timeVal = data.ADDED_BY_DATE.toDate().toISOString();
                } else {
                    timeVal = data.ADDED_BY_DATE;
                }
            }

            customersByPaymentTypeList.push({
                "customer name": data.CUSTOMER_NAME || "",
                route: data.ROUTE_NUMBER || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer id": data.CUSTOMER_ID || "",
                "by cash": toDouble(data.TOTAL_PRICE || 0),
                "by card": 0.0,
                totalAmount: toDouble(data.TOTAL_PRICE || 0),
                time: timeVal,
                products: productsList,
            });

            continue;
        }

        // ---- VALID SERVICE FILTER ----
        const isValidService = agreementType === "CANCEL" || (agreementType === "LOST" && isCancelled && isLost);

        if (!isValidService) continue;

        if (fromWhere === "CASH" && toDouble(data.CASH) <= 0) continue;
        if (fromWhere === "CARD" && toDouble(data.CARD) <= 0) continue;
        if (fromWhere === "ONLINE" && toDouble(data.BANK_AMOUNT) <= 0) continue;
        if (fromWhere === "CREDIT" && (data.CUSTOMER_CATEGORY || "").toUpperCase() !== "CORPORATE CUSTOMER") continue;

        const productsList = [];

        // FOC
        if (data.FOC_BOTTLES !== undefined) {
            const foc = toDouble(data.FOC_BOTTLES);
            if (foc > 0) {
                productsList.push({
                    productName: "FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: foc,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // M_FOC BOTTLES
        if (data.M_FOC_BOTTLES !== undefined) {
            const mFoc = toDouble(data.M_FOC_BOTTLES);
            if (mFoc > 0) {
                productsList.push({
                    productName: "M FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: mFoc,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // FIVE GALLON BOTTLE
        if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
            const fg = data.FIVE_GALLON_BOTTLE;
             const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                ? toDouble(fg.DEPOSIT_PRICE)
                : 20.0;
            const totalQty = toInt(fg.TOTAL_COUNT || 0);
            const depositCount = toInt(fg.DEPOSIT || 0);
            const facilityCount = toInt(fg.FACILITY || 0);
            const mainQty = totalQty - depositCount;

            // LOST
            if (agreementType === "LOST") {
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit(Lost)",
                        category: "Five Gallon Deposit(Lost)",
                        price: 0.0,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
                if (mainQty > 0) {
                    productsList.push({
                        productName: "Five Gallon Bottle(Lost)",
                        category: "Five Gallon Bottle(Lost)",
                        price: 0.0,
                        qty: toDouble(totalQty),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            }

            // CANCEL
            if (agreementType === "CANCEL" && fromWhere !== "LOST" && fromWhere !== "ONLINE") {
                console.log("wsdffffffffffffff");
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit(cancel)",
                        category: "Five Gallon Deposit(cancel)",
                        price: -docDepositPrice,
                        qty: toDouble(depositCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
                if (facilityCount > 0) {
                    productsList.push({
                        productName: "Five Gallon(cancel)",
                        category: "Five Gallon(cancel)",
                        price: agreementType === "CANCEL" ? 0.0 : 20.0,
                        qty: toDouble(facilityCount),
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
                const filled = toDouble(data.FILLED_FIVE_GALLON_BOTTLE || 0);
                const price = toDouble(data.CUSTOMER_PRICE || 0);
                if (filled > 0) {
                    productsList.push({
                        productName: "Water",
                        category: "Water",
                        price: price,
                        qty: filled,
                        agreementType,
                        plan: "",
                        productId: "",
                        returnProductId: "",
                        imageUrl: "",
                    });
                }
            }
        }

        // OTHER PRODUCTS
        const productsMap = data.PRODUCTS && typeof data.PRODUCTS === "object" ? data.PRODUCTS : {};

        for (const [key, value] of Object.entries(productsMap)) {
            if (value && typeof value === "object") {
                const product = value;
                const plan = product.PLAN || "";
                const category = product.CATEGORY || "";
                const prodAgreementType = product.AGREEMENT_TYPE || "";

                if (category === "Accessories" && plan === "Facility" && (prodAgreementType === "NEW" || prodAgreementType === "EXTRA")) {
                    continue;
                }
                const productStatus = (product.PRODUCT_STATUS || "").toString();
                if (productStatus === "COUPON_PRODUCT") continue;

                productsList.push({
                    productName: product.NAME || "",
                    category: product.CATEGORY || "",
                    price: agreementType === "LOST"
                        ? (plan === "Deposit" ? 0.0 : toDouble(product.PRICE || 0))
                        : (plan === "Facility" ? 0.0 : toDouble(product.PRICE || 0)),
                    qty: toDouble(product.QUANTITY || 0),
                    agreementType: product.AGREEMENT_TYPE || "",
                    plan: plan,
                    productId: product.PRODUCT_ID || "",
                    returnProductId: product.RETURN_PRODUCT_ID || "",
                    imageUrl: product.IMAGE_URL || "",
                });
            }
        }

        let timeVal = new Date().toISOString();
        if (data.ADDED_BY_DATE) {
            if (typeof data.ADDED_BY_DATE.toDate === "function") {
                timeVal = data.ADDED_BY_DATE.toDate().toISOString();
            } else {
                timeVal = data.ADDED_BY_DATE;
            }
        }

        if (agreementType === "CANCEL" && fromWhere !== "LOST" && fromWhere !== "ONLINE") {
            console.log("eeeeeeeeeeeeeee");
            customersByPaymentTypeList.push({
                "customer name": data.CUSTOMER_NAME || "",
                route: data.ROUTE_NUMBER || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer id": data.CUSTOMER_ID || "",
                "by cash": toDouble(data.CASH || 0),
                "by card": toDouble(data.CARD || 0),
                totalAmount: toDouble(data.TOTAL_BILL_AMOUNT || 0),
                paymentMethod: (data.BANK_TYPE && typeof data.BANK_TYPE === "object") ? (data.BANK_TYPE.TYPE || "") : "",
                cardType: (data.CARD_TYPE && typeof data.CARD_TYPE === "object") ? (data.CARD_TYPE.TYPE || "") : "",
                time: timeVal,
                products: productsList,
            });
        } else if (agreementType === "LOST") {
            console.log("fffffffffffffffff");
            customersByPaymentTypeList.push({
                "customer name": data.CUSTOMER_NAME || "",
                route: data.ROUTE_NUMBER || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer id": data.CUSTOMER_ID || "",
                "by cash": toDouble(data.CASH || 0),
                "by card": toDouble(data.CARD || 0),
                totalAmount: toDouble(data.TOTAL_BILL_AMOUNT || 0),
                paymentMethod: (data.BANK_TYPE && typeof data.BANK_TYPE === "object") ? (data.BANK_TYPE.TYPE || "") : "",
                cardType: (data.CARD_TYPE && typeof data.CARD_TYPE === "object") ? (data.CARD_TYPE.TYPE || "") : "",
                time: timeVal,
                products: productsList,
            });
        } else {
            console.log("rggggggggggggggggg");
            continue;
        }
    }

    return customersByPaymentTypeList;
}

module.exports = fetchCustomersByPaymentType;
