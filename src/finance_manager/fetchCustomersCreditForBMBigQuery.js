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

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersCreditForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("========== fetchCustomersCreditForBMBigQuery ==========");
    console.log({ startDate, endDate, regionId });

    if (!regionId) throw new Error("regionId is required");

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
            AND UPPER(JSON_VALUE(data, '$.CREDIT_CUSTOMER')) = 'YES'
            AND UPPER(JSON_VALUE(data, '$.APPROVED_CREDIT_CUSTOMER')) = 'YES'
          GROUP BY document_name
          HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
        `;
    };

    const query = getLatestDocsSql(T_BILLS, 'ADDED_BY_DATE');

    const bqOptions = {
        query: query,
        params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, regionId }
    };

    const [rows] = await bigquery.query(bqOptions);

    const customersCreditList = [];
    let totalSalesByCreditAmount = 0.0;

    for (const row of rows) {
        if (!row.data) continue;
        let data;
        try {
            data = JSON.parse(row.data);
        } catch (e) {
            continue;
        }

        // Extra safety checks
        if (
            data.REGION_ID !== regionId ||
            (data.CREDIT_CUSTOMER || "").toUpperCase() !== "YES" ||
            (data.APPROVED_CREDIT_CUSTOMER || "").toUpperCase() !== "YES"
        ) {
            continue;
        }

        // Parse CREDIT field as grand total
        const grandTotalAmount = toDouble(data.CREDIT);
        totalSalesByCreditAmount += grandTotalAmount;

        const productsList = [];

        // 1. Five Gallon Deposit
        if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
            const fg = data.FIVE_GALLON_BOTTLE;
            const depositCount = toInt(fg.DEPOSIT ?? 0);
            if (depositCount > 0) {
                productsList.push({
                    productName: "Five Gallon Deposit",
                    category: "Five Gallon Deposit",
                    price: docDepositPrice,
                    qty: toDouble(depositCount),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // 2. Filled Five Gallon Bottles
        if (data.FILLED_FIVE_GALLON_BOTTLE != null) {
            const fiveGallon = toInt(data.FILLED_FIVE_GALLON_BOTTLE);
            if (fiveGallon > 0) {
                productsList.push({
                    productName: "Water",
                    category: "Water",
                    price: toDouble(data.CUSTOMER_PRICE ?? 6.5),
                    qty: toDouble(fiveGallon),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // 3. FOC Bottles
        if (data.FOC_BOTTLES != null) {
            const foc = toDouble(data.FOC_BOTTLES);
            if (foc > 0) {
                productsList.push({
                    productName: "FOC Bottle",
                    category: "FOC Bottle",
                    price: 0.0,
                    qty: foc,
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // 4. M-FOC Bottles
        if (data.M_FOC_BOTTLES != null) {
            const mfocCount = toInt(data.M_FOC_BOTTLES);
            if (mfocCount > 0) {
                productsList.push({
                    productName: "M-FOC Bottle",
                    category: "MFOC",
                    price: 0.0,
                    qty: toDouble(mfocCount),
                    agreementType: "",
                    plan: "",
                    productId: "",
                    returnProductId: "",
                    imageUrl: "",
                });
            }
        }

        // 5. PRODUCTS map
        if (data.PRODUCTS && typeof data.PRODUCTS === "object") {
            for (const [key, value] of Object.entries(data.PRODUCTS)) {
                if (value && typeof value === "object") {
                    const product = value;
                    const plan = product.PLAN || "";
                    const category = product.CATEGORY || "";
                    const agreementType = product.AGREEMENT_TYPE || "";

                    // Skip accessories/facility new-or-extra entries
                    if (
                        category === "Accessories" &&
                        plan === "Facility" &&
                        (agreementType === "NEW" || agreementType === "EXTRA")
                    ) continue;

                    let productPrice = toDouble(product.PRICE || 0);
                    if (plan.toLowerCase() === "facility") {
                        productPrice = 0.0;
                    }

                    productsList.push({
                        productName: product.NAME || "",
                        category: category,
                        price: productPrice,
                        qty: toDouble(product.QUANTITY || 0),
                        agreementType: agreementType,
                        plan: plan,
                        productId: product.PRODUCT_ID || "",
                        returnProductId: product.RETURN_PRODUCT_ID || "",
                        imageUrl: product.IMAGE_URL || "",
                    });

                    // FOC sub-entry
                    const focCount = toInt(product.FOC || 0);
                    if (focCount > 0) {
                        productsList.push({
                            productName: `${product.NAME || ""}(FOC)`,
                            category: category,
                            price: 0.0,
                            qty: toDouble(focCount),
                            agreementType: agreementType,
                            plan: plan,
                            productId: product.PRODUCT_ID || "",
                            returnProductId: product.RETURN_PRODUCT_ID || "",
                            imageUrl: product.IMAGE_URL || "",
                        });
                    }
                }
            }
        }

        // 6. COUPON_DATA map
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

        // Resolve time
        let timeVal = new Date().toISOString();
        if (data.ADDED_BY_DATE) {
            if (typeof data.ADDED_BY_DATE.toDate === "function") {
                timeVal = data.ADDED_BY_DATE.toDate().toISOString();
            } else {
                timeVal = new Date(data.ADDED_BY_DATE).toISOString();
            }
        }

        customersCreditList.push({
            "customer name": data.CUSTOMER_NAME || "",
            "route": data.ROUTE_NUMBER || "",
            "customer phone": data.CUSTOMER_PHONE || "",
            "customer id": data.CUSTOMER_ID || "",
            "by cash": toDouble(data.CASH || 0),
            "by card": toDouble(data.CARD || 0),
            "totalAmount": grandTotalAmount,
            "time": timeVal,
            "taxCategory": data.TAX_CATEGORY || "INCLUDING",
            "products": productsList,
        });
    }

    const totalCreditCount = customersCreditList.length;
    console.log(`Total credit sales (BQ-Region): ${totalSalesByCreditAmount}, count: ${totalCreditCount}`);

    return {
        customersCreditList,
        totalSalesByCreditAmount,
        totalCreditCount,
    };
}

module.exports = fetchCustomersCreditForBMBigQuery;
