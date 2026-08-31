const { bigquery } = require("../bigquery");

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

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.SERVICE_AGREEMENTS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersByCashReceivedForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("========== fetchCustomersByCashReceivedForBMBigQuery ==========");
    console.log({ startDate, endDate, regionId });

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    const getLatestDocsSql = (tableName, dateColumn) => {
        return `
          SELECT 
            SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
            ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
          FROM ${tableName}
          WHERE timestamp >= TIMESTAMP('${timestampLimit}')
            AND (
              (JSON_VALUE(data, '$.${dateColumn}') IS NOT NULL AND JSON_VALUE(data, '$.${dateColumn}') >= @startOfDay AND JSON_VALUE(data, '$.${dateColumn}') <= @endOfDay)
              OR 
              (JSON_VALUE(data, '$.${dateColumn}._seconds') IS NOT NULL AND 
               CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) >= @startTimestampSeconds AND 
               CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) <= @endTimestampSeconds)
            )
              AND JSON_VALUE(data, '$.REGION_ID') = @regionId
          GROUP BY document_name
          HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
        `;
    };

    const query = `
      WITH 
      Bills AS (${getLatestDocsSql(T_BILLS, 'ADDED_BY_DATE')}),
      Services AS (${getLatestDocsSql(T_SERVICE, 'ADDED_BY_DATE')})
      
      SELECT 'BILL' AS doc_type, document_id, data FROM Bills
      UNION ALL
      SELECT 'SERVICE' AS doc_type, document_id, data FROM Services
    `;

    const bqOptions = {
        query: query,
        params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, regionId }
    };

    const [rows] = await bigquery.query(bqOptions);

    const billsDocs = [];
    const serviceDocs = [];

    for (const row of rows) {
        if (!row.data) continue;
        let dataObj;
        try {
            dataObj = JSON.parse(row.data);
        } catch (e) {
            continue;
        }

        const doc = {
            id: row.document_id,
            data: () => dataObj
        };

        if (row.doc_type === 'BILL') {
            billsDocs.push(doc);
        } else {
            serviceDocs.push(doc);
        }
    }

    const customersByCashReceivedList = [];

    // ================================================================
    // PROCESS BILLS
    // ================================================================
    for (const doc of billsDocs) {
        const data = doc.data();

        if (data.CREDIT_CUSTOMER === "YES") {
            continue;
        }

        const grandTotal = toDouble(data.GRAND_TOTAL || 0);
        const isCouponOnlySale = grandTotal === 0;

        const agreements = data.AGREEMENTS ? Array.from(data.AGREEMENTS) : [];
        const isCancelled = agreements.includes("CANCELLED");
        const isLost = agreements.includes("LOST");

        const agreementType = data.AGREEMENT_TYPE || "";
        const billType = data.BILL_TYPE || "";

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

        const productsMap = data.PRODUCTS && typeof data.PRODUCTS === "object" ? data.PRODUCTS : {};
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

        // M-FOC
        if (data.M_FOC_BOTTLES !== undefined) {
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
                        price:docDepositPrice,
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
                    data.AGREEMENT_TYPE === "LOST"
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
        if (data.COUPON_DATA && typeof data.COUPON_DATA === "object") {
            for (const [key, value] of Object.entries(data.COUPON_DATA)) {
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

        if (agreementType === "RETURN" && toDouble(data.TOTAL_BILL_AMOUNT || 0) === 0) {
            continue;
        }
        if (
            productsList.length === 0 &&
            toDouble(data.TOTAL_BILL_AMOUNT || 0) === 0 &&
            toDouble(data.CASH || 0) === 0 &&
            toDouble(data.CARD || 0) === 0
        ) {
            continue;
        }

        let couponTotal = 0.0;
        if (data.COUPON_DETAILS && Array.isArray(data.COUPON_DETAILS)) {
            for (const entry of data.COUPON_DETAILS) {
                if (entry && typeof entry === "object") {
                    couponTotal += toDouble(entry.total_amount || 0);
                }
            }
        }

        const addedByDateStr = data.ADDED_BY_DATE || "";
        let timeVal;
        if (addedByDateStr) {
            timeVal = addedByDateStr;
        } else {
            timeVal = new Date().toISOString();
        }

        customersByCashReceivedList.push({
            "customer name": data.CUSTOMER_NAME || "",
            "customer phone": data.CUSTOMER_PHONE || "",
            "customer id": data.CUSTOMER_ID || "",
            route: data.ROUTE_NUMBER || "",
            "by cash": toDouble(data.CASH || 0),
            "by card": toDouble(data.CARD || 0),
             "by online": toDouble(data.BANK_AMOUNT || 0),
            "by coupon": couponTotal,
            "by foc": toDouble(data.FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
            "by m-foc": toDouble(data.M_FOC_BOTTLES || 0) * toDouble(data.CUSTOMER_PRICE || 0),
            totalAmount: toDouble(data.TOTAL_BILL_AMOUNT || 0),
            time: timeVal,
            products: productsList,
        });
    }

    // ================================================================
    // PROCESS SERVICE AGREEMENTS
    // ================================================================
    for (const doc of serviceDocs) {
        const data = doc.data();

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
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": toDouble(data.TOTAL_PRICE || 0),
                "by card": 0.0,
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
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": toDouble(data.TOTAL_PRICE || 0),
                "by card": 0.0,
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
            if (alreadyExists) {
                continue;
            }
            if (toDouble(data.TOTAL_PRICE || 0) === 0) {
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
                "customer id": data.CUSTOMER_ID || "",
                route: data.ROUTE_NUMBER || "",
                "by cash": totalPrice,
                "by card": 0.0,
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
            "customer id": data.CUSTOMER_ID || "",
            route: data.ROUTE_NUMBER || "",
            "by cash": toDouble(data.CASH || 0),
            "by card": toDouble(data.CARD || 0),
            "by coupon": 0.0,
            totalAmount: agreementType === "CANCEL" ? 0.0 : toDouble(data.TOTAL_BILL_AMOUNT || 0),
            time: timeVal,
            products: productsList,
        });
    }

    return customersByCashReceivedList;
}

module.exports = fetchCustomersByCashReceivedForBMBigQuery;
