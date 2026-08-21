
const { bigquery } = require("../bigquery");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
    return String(n).padStart(2, "0");
}

function parseDateString(dateStr) {
    if (!dateStr) return new Date();
    if (dateStr instanceof Date) return dateStr;
    if (typeof dateStr.toDate === "function") return dateStr.toDate();
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
        const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? new Date() : d;
}

function aggregateDetailsByUnitPrice(details) {
    const grouped = {};

    details.forEach((d) => {
        const unitPrice = d.unitPrice ?? 0;
        const couponName = d.couponName || "";
        const key = `${unitPrice}_${couponName}`;

        if (!grouped[key]) {
            grouped[key] = {
                ...d,
                quantity: 0,
                deposit: 0,
                amount: 0,
            };
        }

        grouped[key].quantity += d.quantity || 0;
        grouped[key].deposit += d.deposit || 0;
        grouped[key].amount += d.amount || 0;
    });

    return Object.values(grouped);
}

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchTotalProductsFromTotalSalesForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("🚀 Function Started: fetchTotalProductsFromTotalSalesForBMBigQuery (Region-Wise)");
    console.log("regionId:", regionId);

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const startOfDay = `${startDateObj.getFullYear()}-${pad2(startDateObj.getMonth() + 1)}-${pad2(startDateObj.getDate())} 00:00:00`;
    const endOfDay = `${endDateObj.getFullYear()}-${pad2(endDateObj.getMonth() + 1)}-${pad2(endDateObj.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(
        new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(endDateObj.getFullYear(), endDateObj.getMonth(), endDateObj.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const limitDateObj = new Date(startDateObj.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    const getLatestDocsSql = (tableName, dateColumn) => {
        return `
          SELECT 
            SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
            ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
          FROM ${tableName}
          WHERE timestamp >= TIMESTAMP('${timestampLimit}')
            AND JSON_VALUE(data, '$.REGION_ID') = @regionId
            AND (
              (JSON_VALUE(data, '$.${dateColumn}') IS NOT NULL AND JSON_VALUE(data, '$.${dateColumn}') >= @startOfDay AND JSON_VALUE(data, '$.${dateColumn}') <= @endOfDay)
              OR 
              (JSON_VALUE(data, '$.${dateColumn}._seconds') IS NOT NULL AND 
               CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) >= @startTimestampSeconds AND 
               CAST(JSON_VALUE(data, '$.${dateColumn}._seconds') AS INT64) <= @endTimestampSeconds)
            )
          GROUP BY document_name
          HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
        `;
    };

    const productMap = {};
    let totalVatAmount = 0.0;

    try {
        const query = getLatestDocsSql(T_BILLS, 'ADDED_BY_DATE');

        const bqOptions = {
            query: query,
            params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, regionId }
        };

        const [rows] = await bigquery.query(bqOptions);

        for (const row of rows) {
            if (!row.data) continue;
            let data;
            try {
                data = JSON.parse(row.data);
            } catch (e) {
                continue;
            }

            const billId = row.document_id;
            
            const filled = toDouble(data.FILLED_FIVE_GALLON_BOTTLE);
            const coupon = toDouble(data.COUPON_COUNT);
            const foc = toDouble(data.FOC_BOTTLES);
            const mfoc = toDouble(data.M_FOC_BOTTLES);

            const taxCategory = (data.TAX_CATEGORY || "").toString();
            const vatAmount = toDouble(data.VAT_AMOUNT);
            const netFilled = filled - coupon;

            const hasProducts = data.PRODUCTS && typeof data.PRODUCTS === "object" && Object.keys(data.PRODUCTS).length > 0;
            if (filled === 0 && netFilled === 0 && !hasProducts) {
                totalVatAmount += vatAmount;
            }

            // console.log("🔴 totalVatAmount: " + totalVatAmount);

            const waterPrice = toDouble(data.CUSTOMER_PRICE);

            // WATER
            if (!productMap["Water"]) {
                productMap["Water"] = {
                    name: "Water",
                    count: 0.0,
                    totalAmount: 0.0,
                    category: "Water",
                    details: []
                };
            }

            let waterLineAmount = 0;
            const fiveGallonVat = toDouble(data.FIVE_GALLON_BOTTLE_VAT_AMOUNT_TOTAL);
            if (netFilled > 0) {
                waterLineAmount = taxCategory === "EXCLUDING" && fiveGallonVat > 0
                    ? fiveGallonVat
                    : netFilled * waterPrice;
            }

            productMap["Water"].count += netFilled;
            productMap["Water"].totalAmount += waterLineAmount;

            if (netFilled > 0) {
                productMap["Water"].details.push({
                    billId,
                    date: data.ADDED_BY_DATE,
                    quantity: netFilled,
                    unitPrice: waterPrice,
                    amount: waterLineAmount,
                });
            }

            // FOC
            if (foc > 0) {
                if (!productMap["FOC Bottles"]) {
                    productMap["FOC Bottles"] = {
                        name: "FOC Bottles",
                        count: 0.0,
                        totalAmount: 0.0,
                        category: "FOC",
                        details: []
                    };
                }
                productMap["FOC Bottles"].count += foc;
                productMap["FOC Bottles"].details.push({
                    billId,
                    date: data.ADDED_BY_DATE,
                    quantity: foc,
                    unitPrice: 0,
                    amount: 0,
                });
            }

            // M-FOC
            if (mfoc > 0) {
                if (!productMap["M-FOC Bottles"]) {
                    productMap["M-FOC Bottles"] = {
                        name: "M-FOC Bottles",
                        count: 0.0,
                        totalAmount: 0.0,
                        category: "M-FOC",
                        details: []
                    };
                }
                productMap["M-FOC Bottles"].count += mfoc;
                productMap["M-FOC Bottles"].details.push({
                    billId,
                    date: data.ADDED_BY_DATE,
                    quantity: mfoc,
                    unitPrice: 0,
                    amount: 0,
                });
            }

            // COUPON REDEEMED
            if (data.PAYMENT_TYPE && Array.isArray(data.PAYMENT_TYPE) && data.PAYMENT_TYPE.includes("COUPON")) {
                const couponDetailsList = data.COUPON_DETAILS || [];
                couponDetailsList.forEach((couponEntry) => {
                    const redeemedCount = toInt(couponEntry.redeemed_count);
                    const unitPrice = toDouble(couponEntry.leaf_price);
                    const totalAmount = toDouble(couponEntry.total_amount);

                    let couponName = (couponEntry.coupon_name || "").toString().trim();
                    if (!couponName) couponName = "Coupon";

                    if (redeemedCount > 0) {
                        productMap["Water"].count += redeemedCount;
                        productMap["Water"].totalAmount += totalAmount;
                        productMap["Water"].details.push({
                            billId,
                            date: data.ADDED_BY_DATE,
                            quantity: redeemedCount,
                            unitPrice,
                            amount: totalAmount,
                            couponName,
                        });
                    }
                });
            }

            // Five Gallon Deposit
            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === 'object') {
                const bottleData = data.FIVE_GALLON_BOTTLE;
                const agreementType = (data.AGREEMENT_TYPE || "").toString();

                if (agreementType === "NEW" || agreementType === "EXTRA") {
                    const deposit = toDouble(bottleData.DEPOSIT);
                    const depositPrice = toDouble(bottleData.DEPOSIT_PRICE);
                    const depositName = "Five Gallon Bottle Deposit";

                    if (!productMap[depositName]) {
                        productMap[depositName] = {
                            name: depositName,
                            count: 0.0,
                            totalAmount: 0.0,
                            category: 'Five Gallon Deposit',
                            details: []
                        };
                    }

                    productMap[depositName].count += deposit;
                    productMap[depositName].totalAmount += deposit * depositPrice;
                    productMap[depositName].details.push({
                        billId,
                        date: data.ADDED_BY_DATE,
                        deposit,
                        unitPrice: depositPrice,
                        amount: deposit * depositPrice,
                    });
                }
            }

            // COUPON BOOK SOLD (COUPON_DATA)
            if (data.COUPON_BOOK === "YES" && data.COUPON_DATA && typeof data.COUPON_DATA === 'object') {
                Object.entries(data.COUPON_DATA).forEach(([key, value]) => {
                    if (value && typeof value === 'object') {
                        const couponName = (value.NAME || "Coupon Book").toString();
                        const quantity = toInt(value.QUANTITY);
                        const price = toDouble(value.PRICE);
                        const vatAmount = toDouble(value.COUPON_VAT_AMOUNT_TOTAL);

                        if (quantity > 0) {
                            const lineAmount = vatAmount > 0 ? vatAmount : price * quantity;

                            if (!productMap[couponName]) {
                                productMap[couponName] = {
                                    name: couponName,
                                    count: 0.0,
                                    totalAmount: 0.0,
                                    category: "Coupon",
                                    details: []
                                };
                            }

                            productMap[couponName].count += quantity;
                            productMap[couponName].totalAmount += lineAmount;
                            productMap[couponName].details.push({
                                billId,
                                date: data.ADDED_BY_DATE,
                                quantity,
                                unitPrice: price,
                                amount: lineAmount,
                            });
                        }
                    }
                });
            }

            // PRODUCTS
            if (data.PRODUCTS && typeof data.PRODUCTS === 'object') {
                Object.values(data.PRODUCTS).forEach((productData) => {
                    if (productData && typeof productData === 'object') {
                        const productStatus = (productData.PRODUCT_STATUS || "").toString();
                        if (productStatus === "COUPON_PRODUCT") return;

                        const name = (productData.NAME || "").toString();
                        const quantity = toDouble(productData.QUANTITY);
                        const price = toDouble(productData.PRICE);
                        const category = (productData.CATEGORY || "").toString();
                        const agreement = (productData.AGREEMENT_TYPE || "").toString();
                        const plan = (productData.PLAN || "").toString();
                        const vatAmount = toDouble(productData.PRODUCT_VAT_AMOUNT_TOTAL);

                        if (!name) return;
                        if (category === "Accessories" && plan === "Facility") return;

                        if (agreement === "FOC") {
                            if (quantity > 0) {
                                if (!productMap[name]) {
                                    productMap[name] = {
                                        name,
                                        count: 0.0,
                                        totalAmount: 0.0,
                                        category,
                                        isFacility: false,
                                        details: []
                                    };
                                }
                                const saleAmount = quantity * price;
                                productMap[name].count += quantity;
                                productMap[name].totalAmount += saleAmount;
                                productMap[name].details.push({
                                    billId,
                                    date: data.ADDED_BY_DATE,
                                    quantity,
                                    unitPrice: price,
                                    amount: saleAmount,
                                });
                            }
                            return;
                        }

                        if (!(agreement === "NEW" || agreement === "EXTRA" || agreement === "NIL")) return;

                        const isFacility = category.toLowerCase() === "facility" || plan.toLowerCase() === "facility";
                        const lineAmount = isFacility ? 0 : vatAmount;

                        if (!productMap[name]) {
                            productMap[name] = {
                                name,
                                count: 0.0,
                                totalAmount: 0.0,
                                category,
                                details: []
                            };
                        }

                        productMap[name].count += quantity;
                        productMap[name].totalAmount += lineAmount;
                        productMap[name].details.push({
                            billId,
                            date: data.ADDED_BY_DATE,
                            quantity,
                            unitPrice: price,
                            amount: lineAmount,
                        });
                    }
                });
            }

            // PET BOTTLES FOC / Others FOC
            if (data.PRODUCTS && typeof data.PRODUCTS === 'object') {
                Object.values(data.PRODUCTS).forEach((productData) => {
                    if (productData && typeof productData === 'object') {
                        const name = (productData.NAME || "").toString();
                        const category = (productData.CATEGORY || "").toString();
                        const foc = productData.FOC || 0;
                        const focCount = Number(foc) || 0;

                        if (!name || focCount <= 0) return;
                        if (category !== "Pet Bottles" && category !== "Others") return;

                        const focKey = `${name} FOC`;

                        if (!productMap[focKey]) {
                            productMap[focKey] = {
                                name: name,
                                count: 0.0,
                                totalAmount: 0.0,
                                category: `${category} FOC`,
                                details: [],
                                isFocItem: true,
                            };
                        }

                        productMap[focKey].count += focCount;
                    }
                });
            }
        }

        console.log("🔴 totalVatAmount: " + totalVatAmount);

        // AGGREGATE + RECALCULATE TOTALS
        Object.entries(productMap).forEach(([key, item]) => {
            const details = item.details || [];
            if (details.length === 0) return;

            const filteredDetails = aggregateDetailsByUnitPrice(details)
                .filter((d) => (d.quantity || d.deposit || 0) > 0);

            item.details = filteredDetails;
            item.totalAmount = filteredDetails.reduce((sum, d) => sum + toDouble(d.amount), 0.0);
        });

        // CONVERT TO LIST
        const totalSalesProductsHistory = Object.values(productMap)
            .filter((item) => toDouble(item.count) > 0 || toDouble(item.totalAmount) > 0);

        // SUMMARY ROW
        const totalCountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.count), 0.0);
        const totalAmountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.totalAmount), 0.0) + totalVatAmount;

        totalSalesProductsHistory.push({
            name: 'Total',
            count: totalCountSum,
            totalAmount: totalAmountSum,
            category: 'Total',
            details: []
        });

        return {
            totalSalesProductsHistory,
            totalVatAmount,
        };

    } catch (e) {
        console.error("Error in fetchTotalProductsFromTotalSalesForBMBigQuery:", e);
        throw e;
    }
}

module.exports = fetchTotalProductsFromTotalSalesForBMBigQuery;
