function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function safeParseJson(v) {
    if (!v) return null;
    if (typeof v === 'object') return v;
    try {
        return JSON.parse(v);
    } catch (e) {
        return null;
    }
}

/**
 * High-performance shared processor for Customers By Payment Type records.
 *
 * @param {Array} billRows Raw row objects from BigQuery for bills
 * @param {Array} serviceRows Raw row objects from BigQuery for service agreements
 * @param {string} fromWhere 'CASH' | 'CARD' | 'ONLINE' | 'CREDIT' | 'LOST'
 * @returns {Array} List of processed customer payment type records
 */
function processPaymentTypeRows(billRows, serviceRows, fromWhere) {
    const customersByPaymentTypeList = [];

    // ================================================================
    // PROCESS BILLS
    // ================================================================
    for (const r of billRows) {
        // If row is a plain object with projected columns
        const data = r.raw_data ? safeParseJson(r.raw_data) || r : r;
        const agreementType = r.AGREEMENT_TYPE || data.AGREEMENT_TYPE || "";

        let agreements = [];
        if (Array.isArray(r.agreements)) {
            agreements = r.agreements;
        } else if (Array.isArray(data.AGREEMENTS)) {
            agreements = data.AGREEMENTS;
        } else if (typeof data.AGREEMENTS === 'string') {
            try { agreements = JSON.parse(data.AGREEMENTS); } catch (e) {}
        }

        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        if (agreementType === "CANCEL" || (isCancelled && isLost)) {
            continue;
        }

        let totalAmount = 0.0;
        if (fromWhere === "LOST") {
            totalAmount = toDouble(r.total_bill_amount !== undefined ? r.total_bill_amount : data.TOTAL_PRICE || 0);
        } else if (fromWhere === "CREDIT") {
            totalAmount = toDouble(r.GRAND_TOTAL !== undefined ? r.GRAND_TOTAL : data.GRAND_TOTAL || 0);
        } else if (fromWhere === "ONLINE") {
            totalAmount = toDouble(r.bank_amount !== undefined ? r.bank_amount : data.BANK_AMOUNT || 0);
        } else if (fromWhere === "CASH") {
            totalAmount = toDouble(r.cash !== undefined ? r.cash : data.CASH || 0);
        } else if (fromWhere === "CARD") {
            totalAmount = toDouble(r.card !== undefined ? r.card : data.CARD || 0);
        } else {
            totalAmount = toDouble(data[fromWhere] || 0);
        }

        const productsList = [];

        // FOC BOTTLES
        const foc = toDouble(r.FOC_BOTTLES !== undefined ? r.FOC_BOTTLES : data.FOC_BOTTLES || 0);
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

        // M_FOC BOTTLES
        const mFoc = toDouble(r.M_FOC_BOTTLES !== undefined ? r.M_FOC_BOTTLES : data.M_FOC_BOTTLES || 0);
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

        // FIVE_GALLON_BOTTLE
        const fg = safeParseJson(r.FIVE_GALLON_BOTTLE) || safeParseJson(data.FIVE_GALLON_BOTTLE);
        if (fg && typeof fg === "object") {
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

            const filled = toDouble(r.FILLED_FIVE_GALLON_BOTTLE !== undefined ? r.FILLED_FIVE_GALLON_BOTTLE : data.FILLED_FIVE_GALLON_BOTTLE || 0);
            if (filled > 0) {
                const waterPrice = toDouble(r.customer_price !== undefined ? r.customer_price : data.CUSTOMER_PRICE || 0);
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: waterPrice,
                    qty: filled,
                    agreementType,
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        } else {
            const filled = toDouble(r.FILLED_FIVE_GALLON_BOTTLE !== undefined ? r.FILLED_FIVE_GALLON_BOTTLE : data.FILLED_FIVE_GALLON_BOTTLE || 0);
            if (filled > 0) {
                const waterPrice = toDouble(r.customer_price !== undefined ? r.customer_price : data.CUSTOMER_PRICE || 0);
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: waterPrice,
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
        const couponData = safeParseJson(r.coupon_data) || safeParseJson(data.COUPON_DATA);
        if (couponData && typeof couponData === "object") {
            for (const [key, value] of Object.entries(couponData)) {
                if (value && typeof value === "object") {
                    productsList.push({
                        productName: value.NAME || key,
                        category: "Coupon",
                        price: toDouble(value.PRICE || 0),
                        qty: toDouble(value.QUANTITY || 0),
                        agreementType: "",
                        plan: "",
                        productId: value.COUPON_ID || "",
                        returnProductId: "",
                        imageUrl: value.IMAGE_URL || "",
                    });
                }
            }
        }

        // PRODUCTS MAP
        const productsMap = safeParseJson(r.PRODUCTS) || safeParseJson(data.PRODUCTS);
        if (productsMap && typeof productsMap === "object") {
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

                    const normalQty = toDouble(product.QUANTITY || 0);

                    if (fromWhere === "LOST") {
                        if (normalQty > 0) {
                            productsList.push({
                                productId: product.PRODUCT_ID || "",
                                productName: product.NAME || "",
                                category: product.CATEGORY || "",
                                price: agreementType === "LOST"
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
                                price: agreementType === "LOST"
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
        const dateInput = r.ADDED_BY_DATE || data.ADDED_BY_DATE;
        if (dateInput) {
            if (typeof dateInput.toDate === "function") {
                timeVal = dateInput.toDate().toISOString();
            } else {
                timeVal = String(dateInput);
            }
        }

        const bankType = safeParseJson(r.bank_type) || data.BANK_TYPE;
        const cardType = safeParseJson(r.card_type) || data.CARD_TYPE;

        const paymentMethodStr = (bankType && typeof bankType === "object" ? bankType.TYPE : null) ||
                                (cardType && typeof cardType === "object" ? cardType.TYPE : null) ||
                                data.paymentMethod || data.payment_method || "";

        const cardTypeStr = (cardType && typeof cardType === "object" ? cardType.TYPE : null) || data.cardType || "";

        const refCode = (data.REFERENCE_CODE || data.reference_code || data.referenceCode ||
                         data.PAYMENT_REFERENCE || data.REFERENCE_NO || data.REF_CODE || "").toString().trim();

        const paymentLinkStatus = (data.PAYMENT_LINK_STATUS || data.paymentLinkStatus || "").toString().trim();
        const bankTransferStatus = (data.BANK_TRANSFER_STATUS || data.bankTransferStatus || "").toString().trim();
        const paymentStatus = (paymentLinkStatus || bankTransferStatus || data.paymentStatus || data.PAYMENT_STATUS || data.status || "").toString().trim();

        customersByPaymentTypeList.push({
            "customer name": r.CUSTOMER_NAME || data.CUSTOMER_NAME || "",
            route: r.ROUTE_NUMBER || data.ROUTE_NUMBER || "",
            "customer phone": r.CUSTOMER_PHONE || data.CUSTOMER_PHONE || "",
            "customer id": r.CUSTOMER_ID || data.CUSTOMER_ID || "",
            "customer code": r.CUSTOMER_CODE || data.CUSTOMER_CODE || data.CUSTOMER_NUMBER || data.CUST_CODE || "",
            totalAmount: totalAmount,
            products: productsList,
            paymentMethod: paymentMethodStr,
            cardType: cardTypeStr,
            time: timeVal,
            "REFERENCE_CODE": refCode,
            "PAYMENT_LINK_STATUS": paymentLinkStatus,
            "BANK_TRANSFER_STATUS": bankTransferStatus,
            "paymentStatus": paymentStatus,
        });
    }

    // ================================================================
    // PROCESS SERVICE AGREEMENTS (cancel/lost)
    // ================================================================
    for (const r of serviceRows) {
        const s = safeParseJson(r.raw_service_data) || safeParseJson(r.raw_data) || r;
        const agreementType = r.AGREEMENT_TYPE || s.AGREEMENT_TYPE || "";

        let agreements = [];
        if (Array.isArray(r.agreements)) {
            agreements = r.agreements;
        } else if (Array.isArray(s.AGREEMENTS)) {
            agreements = s.AGREEMENTS;
        } else if (typeof s.AGREEMENTS === 'string') {
            try { agreements = JSON.parse(s.AGREEMENTS); } catch (e) {}
        }

        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        // ---- LOST + APPROVED credit customer ----
        if (agreementType === "LOST" && s.APPROVED_CREDIT_CUSTOMER === "APPROVED") {
            const productsList = [];

            const fg = safeParseJson(r.FIVE_GALLON_BOTTLE) || safeParseJson(s.FIVE_GALLON_BOTTLE);
            if (fg && typeof fg === "object") {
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

            const productsMap = safeParseJson(r.PRODUCTS) || safeParseJson(s.PRODUCTS) || {};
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
            const dateInput = r.ADDED_BY_DATE || s.ADDED_BY_DATE;
            if (dateInput) {
                if (typeof dateInput.toDate === "function") {
                    timeVal = dateInput.toDate().toISOString();
                } else {
                    timeVal = String(dateInput);
                }
            }

            customersByPaymentTypeList.push({
                "customer name": r.CUSTOMER_NAME || s.CUSTOMER_NAME || "",
                route: r.ROUTE_NUMBER || s.ROUTE_NUMBER || "",
                "customer phone": r.CUSTOMER_PHONE || s.CUSTOMER_PHONE || "",
                "customer id": r.CUSTOMER_ID || s.CUSTOMER_ID || "",
                "customer code": r.CUSTOMER_CODE || s.CUSTOMER_CODE || s.CUSTOMER_NUMBER || s.CUST_CODE || "",
                "by cash": toDouble(s.TOTAL_PRICE || r.total_bill_amount || 0),
                "by card": 0.0,
                totalAmount: toDouble(s.TOTAL_PRICE || r.total_bill_amount || 0),
                time: timeVal,
                products: productsList,
                paymentMethod: "",
                cardType: "",
                "REFERENCE_CODE": "",
                "PAYMENT_LINK_STATUS": "",
                "BANK_TRANSFER_STATUS": "",
                "paymentStatus": "",
            });

            continue;
        }

        // ---- VALID SERVICE FILTER ----
        const isValidService = agreementType === "CANCEL" || (agreementType === "LOST" && isCancelled && isLost);
        if (!isValidService) continue;

        const cashVal = toDouble(r.cash !== undefined ? r.cash : s.CASH || 0);
        const cardVal = toDouble(r.card !== undefined ? r.card : s.CARD || 0);
        const bankAmountVal = toDouble(r.bank_amount !== undefined ? r.bank_amount : s.BANK_AMOUNT || 0);
        const custCategory = (r.CUSTOMER_CATEGORY || s.CUSTOMER_CATEGORY || "").toUpperCase();

        if (fromWhere === "CASH" && cashVal <= 0) continue;
        if (fromWhere === "CARD" && cardVal <= 0) continue;
        if (fromWhere === "ONLINE" && bankAmountVal <= 0) continue;
        if (fromWhere === "CREDIT" && custCategory !== "CORPORATE CUSTOMER") continue;

        const productsList = [];

        // FOC
        const foc = toDouble(r.FOC_BOTTLES !== undefined ? r.FOC_BOTTLES : s.FOC_BOTTLES || 0);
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

        // M_FOC BOTTLES
        const mFoc = toDouble(r.M_FOC_BOTTLES !== undefined ? r.M_FOC_BOTTLES : s.M_FOC_BOTTLES || 0);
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

        // FIVE GALLON BOTTLE
        const fg = safeParseJson(r.FIVE_GALLON_BOTTLE) || safeParseJson(s.FIVE_GALLON_BOTTLE);
        if (fg && typeof fg === "object") {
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
                const filled = toDouble(r.FILLED_FIVE_GALLON_BOTTLE !== undefined ? r.FILLED_FIVE_GALLON_BOTTLE : s.FILLED_FIVE_GALLON_BOTTLE || 0);
                const waterPrice = toDouble(r.customer_price !== undefined ? r.customer_price : s.CUSTOMER_PRICE || 0);
                if (filled > 0) {
                    productsList.push({
                        productName: "Water",
                        category: "Water",
                        price: waterPrice,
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
        const productsMap = safeParseJson(r.PRODUCTS) || safeParseJson(s.PRODUCTS) || {};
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
        const dateInput = r.ADDED_BY_DATE || s.ADDED_BY_DATE;
        if (dateInput) {
            if (typeof dateInput.toDate === "function") {
                timeVal = dateInput.toDate().toISOString();
            } else {
                timeVal = String(dateInput);
            }
        }

        const bankType = safeParseJson(r.bank_type) || s.BANK_TYPE;
        const cardType = safeParseJson(r.card_type) || s.CARD_TYPE;

        const paymentMethodStr = (bankType && typeof bankType === "object" ? bankType.TYPE : null) ||
                                (cardType && typeof cardType === "object" ? cardType.TYPE : null) ||
                                s.paymentMethod || s.payment_method || "";

        const cardTypeStr = (cardType && typeof cardType === "object" ? cardType.TYPE : null) || s.cardType || "";

        const refCode = (s.REFERENCE_CODE || s.reference_code || s.referenceCode ||
                         s.PAYMENT_REFERENCE || s.REFERENCE_NO || s.REF_CODE || "").toString().trim();

        const paymentLinkStatus = (s.PAYMENT_LINK_STATUS || s.paymentLinkStatus || "").toString().trim();
        const bankTransferStatus = (s.BANK_TRANSFER_STATUS || s.bankTransferStatus || "").toString().trim();
        const paymentStatus = (paymentLinkStatus || bankTransferStatus || s.paymentStatus || s.PAYMENT_STATUS || s.status || "").toString().trim();

        const totalBillAmountVal = toDouble(s.TOTAL_BILL_AMOUNT !== undefined ? s.TOTAL_BILL_AMOUNT : r.total_bill_amount || 0);

        if (agreementType === "CANCEL" && fromWhere !== "LOST" && fromWhere !== "ONLINE") {
            customersByPaymentTypeList.push({
                "customer name": r.CUSTOMER_NAME || s.CUSTOMER_NAME || "",
                route: r.ROUTE_NUMBER || s.ROUTE_NUMBER || "",
                "customer phone": r.CUSTOMER_PHONE || s.CUSTOMER_PHONE || "",
                "customer id": r.CUSTOMER_ID || s.CUSTOMER_ID || "",
                "customer code": r.CUSTOMER_CODE || s.CUSTOMER_CODE || s.CUSTOMER_NUMBER || s.CUST_CODE || "",
                "by cash": cashVal,
                "by card": cardVal,
                totalAmount: totalBillAmountVal,
                paymentMethod: paymentMethodStr,
                cardType: cardTypeStr,
                time: timeVal,
                products: productsList,
                "REFERENCE_CODE": refCode,
                "PAYMENT_LINK_STATUS": paymentLinkStatus,
                "BANK_TRANSFER_STATUS": bankTransferStatus,
                "paymentStatus": paymentStatus,
            });
        } else if (agreementType === "LOST") {
            customersByPaymentTypeList.push({
                "customer name": r.CUSTOMER_NAME || s.CUSTOMER_NAME || "",
                route: r.ROUTE_NUMBER || s.ROUTE_NUMBER || "",
                "customer phone": r.CUSTOMER_PHONE || s.CUSTOMER_PHONE || "",
                "customer id": r.CUSTOMER_ID || s.CUSTOMER_ID || "",
                "customer code": r.CUSTOMER_CODE || s.CUSTOMER_CODE || s.CUSTOMER_NUMBER || s.CUST_CODE || "",
                "by cash": cashVal,
                "by card": cardVal,
                totalAmount: totalBillAmountVal,
                paymentMethod: paymentMethodStr,
                cardType: cardTypeStr,
                time: timeVal,
                products: productsList,
                "REFERENCE_CODE": refCode,
                "PAYMENT_LINK_STATUS": paymentLinkStatus,
                "BANK_TRANSFER_STATUS": bankTransferStatus,
                "paymentStatus": paymentStatus,
            });
        }
    }

    return customersByPaymentTypeList;
}

module.exports = { processPaymentTypeRows };
