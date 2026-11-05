function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function processCashReceivedRows(billRows, serviceRows) {
    console.log(`  🔄 processCashReceivedRows: Parsing ${billRows.length} bills & ${serviceRows.length} service agreements...`);
    const customersByCashReceivedList = [];

    // ================================================================
    // PROCESS BILLS
    // ================================================================
    for (const data of billRows) {
        if (data.credit_customer === "YES") {
            continue;
        }

        const grandTotal = toDouble(data.GRAND_TOTAL || 0);
        const isCouponOnlySale = grandTotal === 0;

        const agreements = data.agreements ? Array.from(data.agreements) : [];
        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        const agreementType = data.AGREEMENT_TYPE || "";
        const billType = data.bill_type || "";

        if (agreementType === "CANCEL") continue;
        if (
            agreementType !== "NEW" &&
            agreementType !== "EXTRA" &&
            billType !== "SALE"
        ) {
            if (
                (isCouponOnlySale && agreementType !== "RETURN") ||
                agreementType === "CANCEL" ||
                (isCancelled && isLost)
            ) {
                continue;
            }
        }

        let productsMap = {};
        if (data.PRODUCTS) {
            try {
                productsMap = typeof data.PRODUCTS === 'string' ? JSON.parse(data.PRODUCTS) : data.PRODUCTS;
            } catch (e) {}
        }
        const productsList = [];

        // FOC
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

        // M-FOC
        const mfoc = toDouble(data.M_FOC_BOTTLES);
        if (mfoc > 0) {
            productsList.push({
                productName: "M-FOC Bottle",
                category: "M-FOC Bottle",
                price: 0.0,
                qty: mfoc,
                agreementType,
                plan: "",
                productId: "",
                returnProductId: "",
                imageUrl: "",
            });
        }

        // FIVE GALLON BOTTLE
        let fg = null;
        if (data.FIVE_GALLON_BOTTLE) {
            try {
                fg = typeof data.FIVE_GALLON_BOTTLE === 'string' ? JSON.parse(data.FIVE_GALLON_BOTTLE) : data.FIVE_GALLON_BOTTLE;
            } catch (e) {}
        }
        if (fg && typeof fg === "object") {
            const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                ? toDouble(fg.DEPOSIT_PRICE)
                : 20.0;
            const depositCount = toInt(fg.DEPOSIT || 0);
            const facilityCount = toInt(fg.FACILITY || 0);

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
                if (facilityCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Bottle(Lost)",
                        category: "Five Gallon Bottle(Lost)",
                        price: docDepositPrice,
                        qty: toDouble(facilityCount),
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
                        productName: "Five Gallon Deposit",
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

            const filled = toDouble(data.FILLED_FIVE_GALLON_BOTTLE || 0);
            if (filled > 0) {
                const price = toDouble(data.customer_price || 0);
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
                const price = toDouble(data.customer_price || 0);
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

        // PRODUCTS MAP
        for (const [key, value] of Object.entries(productsMap)) {
            if (value && typeof value === "object") {
                const product = value;
                const plan = product.PLAN || "";
                const category = product.CATEGORY || "";

                if (category === "Accessories" && plan === "Facility") {
                    continue;
                }
                const productStatus = (product.PRODUCT_STATUS || "").toString();
                if (productStatus === "COUPON_PRODUCT") continue;

                const agreementPrice =
                    agreementType === "LOST"
                        ? plan === "Deposit"
                            ? 0.0
                            : toDouble(product.PRICE || 0)
                        : plan === "Facility"
                        ? 0.0
                        : toDouble(product.PRICE || 0);

                productsList.push({
                    productName: product.NAME || "",
                    category: product.CATEGORY || "",
                    price: agreementPrice,
                    qty: toDouble(product.QUANTITY || 0),
                    agreementType: product.AGREEMENT_TYPE || "",
                    plan: plan,
                    productId: product.PRODUCT_ID || "",
                    returnProductId: product.RETURN_PRODUCT_ID || "",
                    imageUrl: product.IMAGE_URL || "",
                });

                const focCount = toInt(product.FOC || 0);
                if (focCount > 0) {
                    productsList.push({
                        productName: `${product.NAME || ""}(FOC)`,
                        category: product.CATEGORY || "",
                        price: 0.0,
                        qty: toDouble(focCount),
                        agreementType: product.AGREEMENT_TYPE || "",
                        plan: plan,
                        productId: product.PRODUCT_ID || "",
                        returnProductId: product.RETURN_PRODUCT_ID || "",
                        imageUrl: product.IMAGE_URL || "",
                    });
                }
            }
        }

        // COUPON_DATA
        if (data.coupon_data) {
            let cd = null;
            try {
                cd = typeof data.coupon_data === 'string' ? JSON.parse(data.coupon_data) : data.coupon_data;
            } catch (e) {}
            if (cd && typeof cd === "object") {
                for (const [key, value] of Object.entries(cd)) {
                    if (value && typeof value === "object") {
                        const coupon = value;
                        productsList.push({
                            productName: coupon.NAME || key,
                            category: "CouponBook",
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
        }

        const totalBillAmt = toDouble(data.total_bill_amount || 0);

        if (agreementType === "RETURN" && totalBillAmt === 0) {
            continue;
        }
        if (
            productsList.length === 0 &&
            totalBillAmt === 0 &&
            toDouble(data.cash || 0) === 0 &&
            toDouble(data.card || 0) === 0 &&
            toDouble(data.bank_amount || 0) === 0
        ) {
            continue;
        }

        let couponTotal = 0.0;
        if (data.coupon_details) {
            let cdetails = null;
            try {
                cdetails = typeof data.coupon_details === 'string' ? JSON.parse(data.coupon_details) : data.coupon_details;
            } catch (e) {}
            if (Array.isArray(cdetails)) {
                for (const entry of cdetails) {
                    if (entry && typeof entry === "object") {
                        couponTotal += toDouble(entry.total_amount || 0);
                    }
                }
            }
        }

        customersByCashReceivedList.push({
            "customer name": data.CUSTOMER_NAME || "",
            "customer phone": data.CUSTOMER_PHONE || "",
            "customer code": data.CUSTOMER_CODE || "",
            "customer id": data.CUSTOMER_ID || "",
            route: data.ROUTE_NUMBER || "",
            "by cash": toDouble(data.cash || 0),
            "by card": toDouble(data.card || 0),
            "by online": toDouble(data.bank_amount || 0),
            "by coupon": couponTotal,
            "by foc": toDouble(data.FOC_BOTTLES || 0) * toDouble(data.customer_price || 0),
            "by m-foc": toDouble(data.M_FOC_BOTTLES || 0) * toDouble(data.customer_price || 0),
            totalAmount: totalBillAmt,
            time: data.ADDED_BY_DATE || new Date().toISOString(),
            products: productsList,
        });
    }

    // ================================================================
    // PROCESS SERVICE AGREEMENTS
    // ================================================================
    for (const s of serviceRows) {
        let data;
        try {
            data = JSON.parse(s.raw_service_data);
        } catch (e) {
            continue;
        }

        const agreements = data.AGREEMENTS ? Array.from(data.AGREEMENTS) : [];
        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");
        const agreementType = data.AGREEMENT_TYPE || "";

        // ---- LOST + already has a bill entry → merge products into existing ----
        if (agreementType === "LOST" && isCancelled && isLost) {
            const customerId = data.CUSTOMER_ID || "";
            const existingCustomer = customersByCashReceivedList.find(
                (item) => item["customer id"] === customerId
            );

            if (existingCustomer) {
                const existingProducts = existingCustomer.products;

                if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                    const fg = data.FIVE_GALLON_BOTTLE;
                    const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                        ? toDouble(fg.DEPOSIT_PRICE)
                        : 20.0;
                    const totalQty = toInt(fg.TOTAL_COUNT || 0);
                    const depositCount = toInt(fg.DEPOSIT || 0);

                    if (depositCount > 0) {
                        existingProducts.push({
                            productName: "Five Gallon Deposit(Lost)",
                            category: "Five Gallon Deposit(Lost)",
                            price: 0.0,
                            qty: toDouble(depositCount),
                            agreementType: "LOST",
                            plan: "",
                            productId: "",
                            returnProductId: "",
                            imageUrl: "",
                        });
                    }

                    const mainQty = totalQty - depositCount;
                    if (mainQty > 0) {
                        existingProducts.push({
                            productName: "Five Gallon Bottle(Lost)",
                            category: "Five Gallon Bottle(Lost)",
                            price: 0.0,
                            qty: toDouble(mainQty),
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
                        const plan = product.PLAN || "";
                        const productName = product.NAME || "";
                        const category = product.CATEGORY || "";

                        if (category === "Accessories" && plan === "Facility" && agreementType !== "LOST") {
                            continue;
                        }
                        existingProducts.push({
                            productName: `${productName}(Lost)`,
                            category: product.CATEGORY || "",
                            price: plan === "Deposit" ? 0.0 : toDouble(product.PRICE || 0),
                            qty: toDouble(product.QUANTITY || 0),
                            agreementType: "LOST",
                            plan: plan,
                            productId: product.PRODUCT_ID || "",
                            returnProductId: product.RETURN_PRODUCT_ID || "",
                            imageUrl: product.IMAGE_URL || "",
                        });
                    }
                }
            }
            continue;
        }

        // ---- LOST + APPROVED credit customer ----
        if (agreementType === "LOST" && data.APPROVED_CREDIT_CUSTOMER === "APPROVED") {
            const productsList = [];

            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                const fg = data.FIVE_GALLON_BOTTLE;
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
                    const plan = product.PLAN || "";
                    const category = product.CATEGORY || "";

                    if (category === "Accessories" && plan === "Facility") {
                        continue;
                    }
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
                    timeVal = new Date(data.ADDED_BY_DATE).toISOString();
                }
            }

            customersByCashReceivedList.push({
                "customer name": data.CUSTOMER_NAME || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer code": s.CUSTOMER_CODE || data.CUSTOMER_CODE || data.CUSTOMER_NUMBER || data.CUST_CODE || "",
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": toDouble(data.TOTAL_PRICE || 0),
                "by card": 0.0,
                "by online": 0.0,
                "by coupon": 0.0,
                "by foc": toDouble(data.FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                "by m-foc": toDouble(data.M_FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                totalAmount: toDouble(data.TOTAL_PRICE || 0),
                time: timeVal,
                products: productsList,
            });

            continue;
        }

        // ---- LOST + NOT approved credit customer ----
        if (agreementType === "LOST" && data.APPROVED_CREDIT_CUSTOMER !== "APPROVED") {
            const customerId = data.CUSTOMER_ID || "";
            const alreadyExists = customersByCashReceivedList.some(
                (item) => item["customer id"] === customerId
            );

            if (alreadyExists) {
                continue;
            }

            const productsList = [];

            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                const fg = data.FIVE_GALLON_BOTTLE;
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
                    const plan = product.PLAN || "";
                    const category = product.CATEGORY || "";

                    if (category === "Accessories" && plan === "Facility") {
                        continue;
                    }
                    productsList.push({
                        productName: product.NAME || "",
                        category: product.CATEGORY || "",
                        price: 0.0,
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
                    timeVal = new Date(data.ADDED_BY_DATE).toISOString();
                }
            }

            customersByCashReceivedList.push({
                "customer name": data.CUSTOMER_NAME || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer code": s.CUSTOMER_CODE || data.CUSTOMER_CODE || data.CUSTOMER_NUMBER || data.CUST_CODE || "",
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": toDouble(data.TOTAL_PRICE || 0),
                "by card": 0.0,
                "by online": 0.0,
                "by coupon": 0.0,
                "by foc": toDouble(data.FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                "by m-foc": toDouble(data.M_FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                totalAmount: toDouble(data.TOTAL_PRICE || 0),
                time: timeVal,
                products: productsList,
            });

            continue;
        }

        // ---- RETURN ----
        if (agreementType === "RETURN") {
            const customerId = data.CUSTOMER_ID || "";
            const alreadyExists = customersByCashReceivedList.some(
                (item) => item["customer id"] === customerId
            );
            if (alreadyExists || toDouble(data.TOTAL_PRICE || 0) === 0) {
                continue;
            }
            const productsList = [];

            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                const fg = data.FIVE_GALLON_BOTTLE;
                const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                    ? toDouble(fg.DEPOSIT_PRICE)
                    : 20.0;
                const depositCount = toInt(fg.DEPOSIT || 0);
                if (depositCount > 0) {
                    productsList.push({
                        productName: "Five Gallon Deposit",
                        category: "Five Gallon Deposit",
                        price: -docDepositPrice,
                        qty: toDouble(depositCount),
                        agreementType: "RETURN",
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
                    const plan = product.PLAN || "";
                    const category = product.CATEGORY || "";

                    if (category === "Accessories" && plan === "Facility") {
                        continue;
                    }
                    productsList.push({
                        productName: product.NAME || "",
                        category: product.CATEGORY || "",
                        price: plan === "Deposit" ? -20.0 : -toDouble(product.PRICE || 0),
                        qty: toDouble(product.QUANTITY || 0),
                        agreementType: "RETURN",
                        plan: plan,
                        productId: product.PRODUCT_ID || "",
                        returnProductId: product.RETURN_PRODUCT_ID || "",
                        imageUrl: product.IMAGE_URL || "",
                    });
                }
            }

            const totalPrice = -toDouble(data.TOTAL_PRICE || 0);

            let timeVal = new Date().toISOString();
            if (data.ADDED_BY_DATE) {
                if (typeof data.ADDED_BY_DATE.toDate === "function") {
                    timeVal = data.ADDED_BY_DATE.toDate().toISOString();
                } else {
                    timeVal = new Date(data.ADDED_BY_DATE).toISOString();
                }
            }

            customersByCashReceivedList.push({
                "customer name": data.CUSTOMER_NAME || "",
                "customer phone": data.CUSTOMER_PHONE || "",
                "customer code": s.CUSTOMER_CODE || data.CUSTOMER_CODE || data.CUSTOMER_NUMBER || data.CUST_CODE || "",
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": totalPrice,
                "by card": 0.0,
                "by online": 0.0,
                "by coupon": 0.0,
                "by foc": toDouble(data.FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                "by m-foc": toDouble(data.M_FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
                totalAmount: totalPrice,
                time: timeVal,
                products: productsList,
            });

            continue;
        }

        // ---- CANCEL only at this point ----
        const isValidService =
            agreementType === "CANCEL" ||
            (agreementType === "LOST" && isCancelled && isLost);
        if (!isValidService) continue;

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

        // FIVE GALLON
        if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
            const fg = data.FIVE_GALLON_BOTTLE;
            const docDepositPrice = (fg.DEPOSIT_PRICE !== undefined && fg.DEPOSIT_PRICE !== null && toDouble(fg.DEPOSIT_PRICE) > 0)
                ? toDouble(fg.DEPOSIT_PRICE)
                : 20.0;
            const totalQty = toInt(fg.TOTAL_COUNT || 0);
            const depositCount = toInt(fg.DEPOSIT || 0);
            const facilityCount = toInt(fg.FACILITY || 0);
            const mainQty = totalQty - depositCount;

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

            if (agreementType === "CANCEL") {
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
                        price: 0.0,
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

        const productsMap = data.PRODUCTS && typeof data.PRODUCTS === "object" ? data.PRODUCTS : {};

        for (const [key, value] of Object.entries(productsMap)) {
            if (value && typeof value === "object") {
                const product = value;
                const plan = product.PLAN || "";
                const productName = product.NAME || "";
                const category = product.CATEGORY || "";

                if (category === "Accessories" && plan === "Facility" && agreementType !== "CANCEL") {
                    continue;
                }
                const displayName =
                    agreementType === "CANCEL"
                        ? `${productName}(cancel)`
                        : agreementType === "LOST"
                        ? `${productName}(Lost)`
                        : productName;

                const qty = toDouble(product.QUANTITY || 0);
                if (agreementType === "CANCEL" && qty <= 0) continue;

                productsList.push({
                    productName: displayName,
                    category: product.CATEGORY || "",
                    price:
                        agreementType === "LOST"
                            ? plan === "Deposit"
                                ? 0.0
                                : toDouble(product.PRICE || 0)
                            : plan === "Facility"
                            ? 0.0
                            : toDouble(product.PRICE || 0),
                    qty: qty,
                    agreementType: product.AGREEMENT_TYPE || "",
                    plan: plan,
                    productId: product.PRODUCT_ID || "",
                    returnProductId: product.RETURN_PRODUCT_ID || "",
                    imageUrl: product.IMAGE_URL || "",
                });
            }
        }

        // COUPON HANDLING
        let totalCouponAmount = 0;
        const couponDetails = [];

        if (data.COUPON_DETAILS && Array.isArray(data.COUPON_DETAILS)) {
            for (const entry of data.COUPON_DETAILS) {
                if (entry && typeof entry === "object") {
                    const coupon = entry;
                    const couponName = (coupon.coupon_name || "").toString().trim();
                    const redeemedCount = toInt(coupon.redeemed_count || 0);
                    const leafPrice = toDouble(coupon.leaf_price || 0);
                    const totalAmount = toDouble(coupon.total_amount || 0);

                    if (redeemedCount <= 0) continue;

                    totalCouponAmount += totalAmount;

                    couponDetails.push({
                        couponName: couponName,
                        quantity: toDouble(redeemedCount),
                        unitPrice: leafPrice,
                        amount: totalAmount,
                    });
                }
            }
        }

        // ATTACH COUPON TO WATER
        for (const product of productsList) {
            if (product.productName === "Water") {
                product.couponAmount = totalCouponAmount;
                product.couponDetails = couponDetails;
                product.cashAmount = toDouble(data.CASH || 0);
                product.cardAmount = toDouble(data.CARD || 0);
            }
        }

        let timeVal = new Date().toISOString();
        if (data.ADDED_BY_DATE) {
            if (typeof data.ADDED_BY_DATE.toDate === "function") {
                timeVal = data.ADDED_BY_DATE.toDate().toISOString();
            } else {
                timeVal = new Date(data.ADDED_BY_DATE).toISOString();
            }
        }

        // ADD CUSTOMER
        customersByCashReceivedList.push({
            "customer name": data.CUSTOMER_NAME || "",
            "customer phone": data.CUSTOMER_PHONE || "",
            "customer code": s.CUSTOMER_CODE || data.CUSTOMER_CODE || data.CUSTOMER_NUMBER || data.CUST_CODE || "",
            "customer id": data.CUSTOMER_ID || "",
            route: data.ROUTE_NUMBER || "",
            "by cash": toDouble(data.CASH || 0),
            "by card": toDouble(data.CARD || 0),
            "by online": 0.0,
            "by coupon": 0.0,
            "by foc": 0.0,
            "by m-foc": 0.0,
            totalAmount: agreementType === "CANCEL" ? 0.0 : toDouble(data.TOTAL_BILL_AMOUNT || 0),
            time: timeVal,
            products: productsList,
        });
    }

    return customersByCashReceivedList;
}

module.exports = { processCashReceivedRows };
