const { db } = require("../firebase");
const admin = require("firebase-admin");
const { AggregateField } = require("firebase-admin/firestore");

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

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchAllSalesCountAndAmountsRegionWise({ startDate, endDate, regionId }) {
    console.log("🚀 Function Started: fetchAllSalesCountAndAmountsRegionWise");
    console.log("regionId:", regionId);

    const startDateObj = parseDateString(startDate);
    const endDateObj = parseDateString(endDate);

    const pad = (n) => String(n).padStart(2, '0');
    const startOfDay = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())} 00:00:00`;
    const endOfDay = `${endDateObj.getFullYear()}-${pad(endDateObj.getMonth() + 1)}-${pad(endDateObj.getDate())} 23:59:59`;

    const startTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate(), 0, 0, 0, 0)
    );
    const endTimestamp = admin.firestore.Timestamp.fromDate(
        new Date(endDateObj.getFullYear(), endDateObj.getMonth(), endDateObj.getDate(), 23, 59, 59, 999)
    );

    // Initializing state/results object mirroring the Dart notifier properties
    const result = {
        totalSalesAmount: 0,
        depositReturnedAmount: 0,
        depositReturnedCount: 0,
        totalSalesByCardAmount: 0,
        totalSalesByCashAmount: 0,
        totalSalesByCashAmountCount: 0,
        totalSalesByCorporateCustomers: 0,
        totalSalesByCorporateCustomersCount: 0,
        totalPenalty: 0,
        totalPenaltyCount: 0,
        totalStaffCount: 0,
        totalCompletedStaffCount: 0,
        shortageAmount: 0,
        shortageCount: 0,
        excessCount: 0,
        excessAmount: 0,
        salesByCreditInfo: 0,
        salesByCreditCountInfo: 0,
        totalSalesCouponAmount: 0,
        totalSalesCouponCount: 0,
        totalCouponBookSaleAmount: 0,
        totalCouponBookSaleCount: 0,
        totalDepositReturnBottles: 0,
        saleByCouponAmount: 0,
        couponReceivedCash: 0,
        cashToCardTransfer: 0,
        cardToCashTransfer: 0,
        returnTotal: 0,
        totalLostAmount: 0,
        totalCouponsFromData: 0,
        totalCountByCard: 0,
        totalSalesByOnlineAmount: 0,
        totalCountByOnline: 0,
        couponLeafCount: 0,
    };

    try {
        console.log("starting the section....................");
        const results = await Promise.all([
            // 0: BILLS - SALES_AMOUNT_TOTAL_ONLY sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("SALES_AMOUNT_TOTAL_ONLY") })
                .get(),

            // 1: BILLS - CARD sum
            db.collection("BILLS")
                .where("PAYMENT_TYPE", "array-contains", "CARD")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("CARD") })
                .get(),

            // 2: BILLS - CARD count
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("PAYMENT_TYPE", "array-contains", "CARD")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .count()
                .get(),

            // 3: BILLS - Corporate Customer GRAND_TOTAL sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("CUSTOMER_CATEGORY", "==", "Corporate Customer")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("GRAND_TOTAL") })
                .get(),

            // 4: BILLS - Corporate Customer count
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("CUSTOMER_CATEGORY", "==", "Corporate Customer")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .count()
                .get(),

            // 5: BILLS - CASH sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("CASH") })
                .get(),

            // 6: BILLS - CASH count
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("CASH", ">", 0)
                .count()
                .get(),

            // 7: SERVICE_AGREEMENTS - LOST TOTAL_PRICE sum
            db.collection("SERVICE_AGREEMENTS")
                .where("REGION_ID", "==", regionId)
                .where("AGREEMENT_TYPE", "==", "LOST")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("TOTAL_PRICE") })
                .get(),

            // 8: SERVICE_AGREEMENTS - LOST count
            db.collection("SERVICE_AGREEMENTS")
                .where("REGION_ID", "==", regionId)
                .where("AGREEMENT_TYPE", "==", "LOST")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .count()
                .get(),

            // 9: STAFF_DETAILS - staff count
            db.collection("STAFF_DETAILS")
                .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "Salesman", "Driver"])
                .count()
                .get(),

            // 10: CASHIER_SETTLEMENT - staff settlement count
            db.collection("CASHIER_SETTLEMENT")
                .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "Salesman", "Driver"])
                .where("ADDED_DATE", ">=", startTimestamp)
                .where("ADDED_DATE", "<=", endTimestamp)
                .count()
                .get(),

            // 11: SERVICE_AGREEMENTS - RETURN/CANCEL RETURN_AMOUNT sum
            db.collection("SERVICE_AGREEMENTS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"])
                .where("RETURN_AMOUNT", "<", 0)
                .aggregate({ sumVal: AggregateField.sum("RETURN_AMOUNT") })
                .get(),

            // 12: SERVICE_AGREEMENTS - RETURN/CANCEL count
            db.collection("SERVICE_AGREEMENTS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"])
                .count()
                .get(),

            // 13: BILLS - CREDIT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("CREDIT_CUSTOMER", "==", "YES")
                .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("CREDIT") })
                .get(),

            // 14: BILLS - CREDIT count
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("CREDIT_CUSTOMER", "==", "YES")
                .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .count()
                .get(),

            // 15: BILLS - COUPON sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("PAYMENT_TYPE", "array-contains", "COUPON")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("COUPON") })
                .get(),

            // 16: BILLS - COUPON count
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("PAYMENT_TYPE", "array-contains", "COUPON")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .count()
                .get(),

            // 17: BILLS - LOST_AMOUNT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("CREDIT_CUSTOMER", "==", "YES")
                .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                .where("AGREEMENT_TYPE", "==", "LOST")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("LOST_AMOUNT") })
                .get(),

            // 18: BILLS - RETURN_AMOUNT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("STATUS", "==", "COMPLETED")
                .where("CREDIT_CUSTOMER", "==", "YES")
                .aggregate({ sumVal: AggregateField.sum("RETURN_AMOUNT") })
                .get(),

            // 19: BILLS - COUPON_RECEIVED CASH sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("TYPE", "==", "COUPON_RECEIVED")
                .aggregate({ sumVal: AggregateField.sum("CASH") })
                .get(),            // 20: BILLS - EXCESS_TRANSFER (CASH) TRANSFER_AMOUNT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("TYPE", "==", "EXCESS_TRANSFER")
                .where("FROM_TYPE", "==", "CASH")
                .aggregate({ sumVal: AggregateField.sum('TRANSFER_AMOUNT') })
                .get(),
 
            // 21: BILLS - EXCESS_TRANSFER (CARD) TRANSFER_AMOUNT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("TYPE", "==", "EXCESS_TRANSFER")
                .where("FROM_TYPE", "==", "CARD")
                .aggregate({ sumVal: AggregateField.sum('TRANSFER_AMOUNT') })
                .get(),
            // 22: BILLS - ONLINE (BANK_AMOUNT) sum   ★ NEW
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("BANK_AMOUNT") })
                .get(),

            // 23: BILLS - ONLINE count               ★ NEW
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("BANK_AMOUNT", ">", 0)
                .count()
                .get(),

            // 24: BILLS - COUPON_COUNT sum
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("COUPON_COUNT") })
                .get(),
        ]);

        result.totalSalesAmount = toDouble(results[0].data().sumVal);
        const totalSalesByCardAmountRaw = toDouble(results[1].data().sumVal);
        result.totalCountByCard = toInt(results[2].data().count);
        result.totalSalesByCorporateCustomers = toDouble(results[3].data().sumVal);
        result.totalSalesByCorporateCustomersCount = toInt(results[4].data().count);
        const totalSalesByCashAmountRaw = toDouble(results[5].data().sumVal);
        result.totalSalesByCashAmountCount = toInt(results[6].data().count);
        result.totalPenalty = toDouble(results[7].data().sumVal);
        result.totalPenaltyCount = toInt(results[8].data().count);
        result.totalStaffCount = toInt(results[9].data().count);
        result.totalCompletedStaffCount = toInt(results[10].data().count);
        // NOTE: results[11]/results[12] (RETURN_AMOUNT sum / RETURN-CANCEL count) are
        // intentionally NOT used here anymore. depositReturnedAmount and
        // depositReturnedCount are computed further below from depositReturnSnapshot,
        // which matches the cashier report's logic and avoids relying on this
        // aggregate query's result (kept in place only to preserve query order/index usage).
        const creditSumRaw = toDouble(results[13].data().sumVal);
        result.salesByCreditCountInfo = toInt(results[14].data().count);
        result.totalSalesCouponAmount = toDouble(results[15].data().sumVal);
        result.totalSalesCouponCount = toInt(results[16].data().count);

        result.totalLostAmount = toDouble(results[17].data().sumVal);
        result.returnTotal = toDouble(results[18].data().sumVal);
        result.couponReceivedCash = toDouble(results[19].data().sumVal);
        result.cashToCardTransfer = toDouble(results[20].data().sumVal);
        result.cardToCashTransfer = toDouble(results[21].data().sumVal);
        result.totalSalesByOnlineAmount = toDouble(results[22].data().sumVal);
        result.totalCountByOnline = toInt(results[23].data().count);
        result.couponLeafCount = toInt(results[24].data().sumVal);

        // Coupon sales query and loop
        const couponSaleBills = await db
            .collection("BILLS")
            .where("REGION_ID", "==", regionId)
            .where("PAYMENT_TYPE", "array-contains", "COUPON")
            .where("ADDED_BY_DATE", ">=", startOfDay)
            .where("ADDED_BY_DATE", "<=", endOfDay)
            .get();

        couponSaleBills.docs.forEach((doc) => {
            const data = doc.data();

            if (Array.isArray(data.COUPON_DETAILS)) {
                data.COUPON_DETAILS.forEach((coupon) => {
                    const redeemedCount = toDouble(coupon.redeemed_count);
                    const leafPrice = toDouble(coupon.leaf_price);
                    const couponName = (coupon.coupon_name || "").toString();

                    if (redeemedCount > 0) {
                        const amount = redeemedCount * leafPrice;
                        result.couponLeafCount += redeemedCount;
                        result.saleByCouponAmount += amount;
                        console.log(`Bill ${doc.id} → ${couponName} : ${redeemedCount} × ${leafPrice} = ${amount} AED`);
                    }
                });
            }
        });

        // Shortages query
        const shortageSnapshot = await db
            .collection("SHORTAGE_OR_EXCESS")
            .where("REGION_ID", "==", regionId)
            .where("TYPE", "==", "Shortage")
            .where("APPROVAL_STATUS", "in", ["PENDING", "REJECT"])
            .where("ADDED_DATE", ">=", startTimestamp)
            .where("ADDED_DATE", "<=", endTimestamp)
            .get();

        shortageSnapshot.docs.forEach((doc) => {
            const data = doc.data();
            const otherProducts = data.OTHER_PRODUCTS || [];
            otherProducts.forEach((product) => {
                const qty = toInt(product.quantity);
                const price = toDouble(product.PRICE);
                result.shortageAmount += price * qty;
                result.shortageCount += qty;
            });
        });

        // Excess query
        const excessSnapshot = await db
            .collection("SHORTAGE_OR_EXCESS")
            .where("REGION_ID", "==", regionId)
            .where("TYPE", "==", "Excess")
            .where("ADDED_DATE", ">=", startTimestamp)
            .where("ADDED_DATE", "<=", endTimestamp)
            .get();

        excessSnapshot.docs.forEach((doc) => {
            const data = doc.data();
            const otherProducts = data.OTHER_PRODUCTS || [];
            otherProducts.forEach((product) => {
                const qty = toInt(product.quantity);
                const price = toDouble(product.PRICE);
                result.excessAmount += price * qty;
                result.excessCount += qty;
            });
        });

        // Deposit returns
        const depositReturnSnapshot = await db
            .collection("SERVICE_AGREEMENTS")
            .where("REGION_ID", "==", regionId)
            .where("ADDED_BY_DATE", ">=", startOfDay)
            .where("ADDED_BY_DATE", "<=", endOfDay)
            .where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"])
            .get();

        let depositReturnedAmount = 0;
        let depositReturnedCount = 0;

        depositReturnSnapshot.docs.forEach((doc) => {
            const data = doc.data();
            console.log(`ddaaaaaaaaaaaaaaad: ${doc.id}`);

            // Amount is summed independently of bottle count — matches the
            // cashier report, which sums RETURN_AMOUNT for every RETURN/CANCEL
            // doc with RETURN_AMOUNT < 0, regardless of FIVE_GALLON_BOTTLE data.
            const returnAmount = toDouble(data.RETURN_AMOUNT);
            if (returnAmount < 0) {
                depositReturnedAmount += returnAmount;
            }

            // Count / bottle totals stay gated on a valid bottle deposit,
            // same as the cashier report's loop.
            let bottleCount = 0;
            if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === "object") {
                const depositValue = data.FIVE_GALLON_BOTTLE.DEPOSIT;
                if (typeof depositValue === "number") {
                    bottleCount = Math.floor(depositValue);
                } else if (depositValue !== undefined && depositValue !== null) {
                    bottleCount = parseInt(depositValue.toString(), 10) || 0;
                }
            }
            if (bottleCount <= 0) return; // matches cashier's `if (bottleCount <= 0) continue;`

            depositReturnedCount += 1;
            result.totalDepositReturnBottles += 20.0 * bottleCount;

            console.log(result.totalDepositReturnBottles);
            console.log("corectvaluessssssssssssssssssss");
        });

        result.depositReturnedAmount = depositReturnedAmount;
        result.depositReturnedCount = depositReturnedCount;

        // Coupon Book details list query
        const [
            couponBookCountSnapshot,
            couponBookListSnapshot,
            couponBookAmountSnapshot
        ] = await Promise.all([
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .where("COUPON_AMOUNT", ">", 0)
                .count()
                .get(),
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("COUPON_AMOUNT", ">", 0)
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .get(),
            db.collection("BILLS")
                .where("REGION_ID", "==", regionId)
                .where("STATUS", "==", "COMPLETED")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay)
                .aggregate({ sumVal: AggregateField.sum("COUPON_AMOUNT") })
                .get()
        ]);

        result.totalCouponBookSaleCount = couponBookCountSnapshot.data().count ?? 0;
        let totalAmountWithVat = 0.0;

        couponBookListSnapshot.docs.forEach((doc) => {
            const data = doc.data();
            const couponData = data.COUPON_DATA;
            if (couponData && typeof couponData === 'object') {
                result.totalCouponsFromData += Object.keys(couponData).length;
            }

            let itemAmount = toDouble(data.COUPON_AMOUNT);

            if (itemAmount === 0 && couponData && typeof couponData === 'object') {
                let couponSubtotal = 0;
                Object.values(couponData).forEach((entry) => {
                    if (entry && typeof entry === 'object') {
                        const quantity = toDouble(entry.QUANTITY);
                        const price = toDouble(entry.PRICE);
                        couponSubtotal += quantity * price;
                    }
                });
                itemAmount = couponSubtotal;
            }

            const taxCategory = (data.TAX_CATEGORY || 'INCLUDING').toString().trim().toUpperCase();
            const isExcluding = taxCategory === 'EXCLUDING';
            const vatAmount = itemAmount * 0.05; // Matches frontend Dart calculation exactly
 
            if (isExcluding && itemAmount > 0 && vatAmount > 0) {
                totalAmountWithVat += (itemAmount + vatAmount);
            } else {
                totalAmountWithVat += itemAmount;
            }
        });

        if (couponBookListSnapshot.docs.length > 0 && totalAmountWithVat > 0) {
            result.totalCouponBookSaleAmount = totalAmountWithVat;
            console.log(`ifamount .............. : ${result.totalCouponBookSaleAmount}`);
        } else {
            result.totalCouponBookSaleAmount = toDouble(couponBookAmountSnapshot.data().sumVal);
        }

        result.salesByCreditInfo = creditSumRaw - result.totalLostAmount + result.returnTotal;
        result.totalSalesByCashAmount = totalSalesByCashAmountRaw + result.totalLostAmount;
        result.totalSalesByCashAmount = result.totalSalesByCashAmount - result.cashToCardTransfer + result.cardToCashTransfer;
        result.totalSalesByCardAmount = totalSalesByCardAmountRaw + result.cashToCardTransfer - result.cardToCashTransfer;

        const totalReceivedDebug = (result.totalSalesByCashAmount + result.totalSalesByCardAmount + result.shortageAmount) - Math.abs(result.depositReturnedAmount);

        console.log("==== DEBUG RECEIVED AMOUNT CALCULATION ====");
        console.log(`totalSalesByCashAmount: ${result.totalSalesAmount}`);
        console.log(`totalSalesByCardAmount: ${result.totalSalesByCardAmount}`);
        console.log(`shortageAmount: ${result.shortageAmount}`);
        console.log(`depositReturnedAmount (abs): ${Math.abs(result.depositReturnedAmount)}`);
        console.log(`depositReturnedCount: ${result.depositReturnedCount}`);
        console.log("------------------------------------------");
        console.log(`FINAL COUPON AMOUNT : ${result.totalCouponBookSaleAmount}`);
        console.log("==========================================");

        return result;

    } catch (e) {
        console.error("Error in fetchAllSalesCountAndAmountsRegionWise:", e);
        throw e;
    }
}

module.exports = fetchAllSalesCountAndAmountsRegionWise;
