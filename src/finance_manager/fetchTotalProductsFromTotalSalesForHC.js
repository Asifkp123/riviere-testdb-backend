const { db } = require("../firebase");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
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

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchTotalProductsFromTotalSalesForHC({ startDate, endDate }) {
    console.log("🚀 Function Started: fetchTotalProductsFromTotalSalesForHC (Global)");

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startOfDay = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())} 00:00:00`;
    const endOfDay = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())} 23:59:59`;

    const productMap = {};
    let totalVatAmount = 0.0;

    try {
        const billsSnapshot = await db.collection("BILLS")
            .where("ADDED_BY_DATE", ">=", startOfDay)
            .where("ADDED_BY_DATE", "<=", endOfDay)
            .get();

        for (const doc of billsSnapshot.docs) {
            const data = doc.data();
            const billId = doc.id;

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

            console.log("🔴 totalVatAmount: " + totalVatAmount);

            const waterPrice = toDouble(data.CUSTOMER_PRICE);

            // ----------------------------------------------------------
            // WATER
            // ----------------------------------------------------------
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

            console.log("🔵 WATER BILL: " + billId);
            console.log(`🔵   filled: ${filled}, coupon: ${coupon}, netFilled: ${netFilled}`);
            console.log(`🔵   waterPrice: ${waterPrice}, taxCategory: ${taxCategory}`);
            console.log(`🔵   vatAmount: ${vatAmount}`);
            console.log(`🔵   waterLineAmount: ${waterLineAmount}`);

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

            // ----------------------------------------------------------
            // FOC
            // ----------------------------------------------------------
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

            // ----------------------------------------------------------
            // M-FOC
            // ----------------------------------------------------------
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

            // ----------------------------------------------------------
            // COUPON REDEEMED (ADD TO WATER)
            // ----------------------------------------------------------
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

            // ----------------------------------------------------------
            // Five Gallon Deposit
            // ----------------------------------------------------------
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

            // ----------------------------------------------------------
            // COUPON BOOK SOLD (COUPON_DATA)
            // ----------------------------------------------------------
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

            // ----------------------------------------------------------
            // PRODUCTS
            // ----------------------------------------------------------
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
                                console.log(`🔴 FOC SALE: name=${name}, qty=${quantity}, price=${price}, saleAmount=${saleAmount}`);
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

            // ----------------------------------------------------------
            // PET BOTTLES FOC / Others FOC
            // ----------------------------------------------------------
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

        // ----------------------------------------------------------
        // AGGREGATE + RECALCULATE TOTALS
        // ----------------------------------------------------------
        Object.entries(productMap).forEach(([key, item]) => {
            const details = item.details || [];
            if (details.length === 0) return;

            const filteredDetails = aggregateDetailsByUnitPrice(details)
                .filter((d) => (d.quantity || d.deposit || 0) > 0);

            item.details = filteredDetails;

            if (key === "Water") {
                console.log("Water AFTER AGGREGATE:");
                filteredDetails.forEach((d) => {
                    console.log(`Water: quantity=${d.quantity}, unitPrice=${d.unitPrice}, amount=${d.amount}`);
                });
            }

            item.totalAmount = filteredDetails.reduce((sum, d) => sum + toDouble(d.amount), 0.0);

            if (key === "Water") {
                console.log("Water FINAL totalAmount: " + item.totalAmount);
            }
        });

        // ----------------------------------------------------------
        // CONVERT TO LIST
        // ----------------------------------------------------------
        const totalSalesProductsHistory = Object.values(productMap)
            .filter((item) => toDouble(item.count) > 0 || toDouble(item.totalAmount) > 0);

        // ----------------------------------------------------------
        // SUMMARY ROW
        // ----------------------------------------------------------
        const totalCountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.count), 0.0);
        const totalAmountSum = totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.totalAmount), 0.0) + totalVatAmount;

        console.log("🔴 fold total before vat: " + totalSalesProductsHistory.reduce((sum, item) => sum + toDouble(item.totalAmount), 0.0));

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
        console.error("Error in fetchTotalProductsFromTotalSalesForHC:", e);
        throw e;
    }
}

module.exports = fetchTotalProductsFromTotalSalesForHC;
