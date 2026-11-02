const admin = require("../firebase");
const { AggregateField } = require("firebase-admin/firestore");

const db = admin.db;

/**
 * Fetch Sales Report for General Manager (GM) Dashboard.
 * Follows the Head Cashier (HC) aggregation pattern while preserving
 * GM-specific business logic, region filtering, and calculations.
 *
 * @param {Object} params
 * @param {string} [params.regionId]
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 */
async function fetchSalesReportForGM({
    regionId,
    startDate,
    endDate,
}) {
    const result = {
        totalSalesAmount: 0,
        totalSalesByCashAmount: 0,
        totalSalesByCardAmount: 0,
        depositReturnedAmount: 0,
        couponReceivedCash: 0,
        totalLostAmount: 0,
        cashToCardTransfer: 0,
        cardToCashTransfer: 0,
        returnTotal: 0,
        totalSalesByOnlineAmount: 0,
        finalReceivedAmount: 0,
    };

    try {
        const start = startDate instanceof Date ? startDate : new Date(startDate);
        const end = endDate instanceof Date ? endDate : new Date(endDate);

        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            throw new Error("Invalid startDate or endDate provided.");
        }

        const pad = (n) => n.toString().padStart(2, "0");

        const startOfDay = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} 00:00:00`;
        const endOfDay = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())} 23:59:59`;

        const regStr = (regionId ?? "").toString().trim();
        const hasRegion = regStr.length > 0 && regStr.toLowerCase() !== "all";

        // -----------------------------
        // QUERY BUILDERS
        // -----------------------------

        function billsQuery() {
            let q = db
                .collection("BILLS")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay);

            if (hasRegion) {
                q = q.where("REGION_ID", "==", regStr);
            }

            return q;
        }

        function serviceAgreementQuery() {
            let q = db
                .collection("SERVICE_AGREEMENTS")
                .where("ADDED_BY_DATE", ">=", startOfDay)
                .where("ADDED_BY_DATE", "<=", endOfDay);

            if (hasRegion) {
                q = q.where("REGION_ID", "==", regStr);
            }

            return q;
        }

        // -----------------------------
        // RUN AGGREGATIONS IN PARALLEL
        // -----------------------------

        const results = await Promise.all([
            // 0: totalSalesAmount: SUM(SALES_AMOUNT_TOTAL_ONLY)
            billsQuery().aggregate({ sum: AggregateField.sum("SALES_AMOUNT_TOTAL_ONLY") }).get(),

            // 1: totalSalesByCardAmount: SUM(CARD)
            billsQuery()
                .where("PAYMENT_TYPE", "array-contains", "CARD")
                .aggregate({ sum: AggregateField.sum("CARD") })
                .get(),

            // 2: totalSalesByCashAmount: SUM(CASH)
            billsQuery().aggregate({ sum: AggregateField.sum("CASH") }).get(),

            // 3: depositReturnedAmount: RETURN_AMOUNT sum for RETURN & CANCEL
            serviceAgreementQuery()
                .where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"])
                .where("RETURN_AMOUNT", "<", 0)
                .aggregate({ sum: AggregateField.sum("RETURN_AMOUNT") })
                .get(),

            // 4: totalLostAmount: LOST_AMOUNT sum
            billsQuery()
                .where("CREDIT_CUSTOMER", "==", "YES")
                .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                .where("AGREEMENT_TYPE", "==", "LOST")
                .aggregate({ sum: AggregateField.sum("LOST_AMOUNT") })
                .get(),

            // 5: returnTotal: RETURN_AMOUNT sum
            billsQuery()
                .where("STATUS", "==", "COMPLETED")
                .where("CREDIT_CUSTOMER", "==", "YES")
                .aggregate({ sum: AggregateField.sum("RETURN_AMOUNT") })
                .get(),

            // 6: couponReceivedCash: CASH sum for COUPON_RECEIVED
            billsQuery()
                .where("TYPE", "==", "COUPON_RECEIVED")
                .aggregate({ sum: AggregateField.sum("CASH") })
                .get(),

            // 7: cashToCardTransfer: TRANSFER_AMOUNT sum for EXCESS_TRANSFER from CASH
            billsQuery()
                .where("TYPE", "==", "EXCESS_TRANSFER")
                .where("FROM_TYPE", "==", "CASH")
                .where("STAFF_JOB_ROLE", "in", ["Salesman", "Driver"])
                .aggregate({ sum: AggregateField.sum("TRANSFER_AMOUNT") })
                .get(),

            // 8: cardToCashTransfer: TRANSFER_AMOUNT sum for EXCESS_TRANSFER from CARD
            billsQuery()
                .where("TYPE", "==", "EXCESS_TRANSFER")
                .where("FROM_TYPE", "==", "CARD")
                .where("STAFF_JOB_ROLE", "in", ["Salesman", "Driver"])
                .aggregate({ sum: AggregateField.sum("TRANSFER_AMOUNT") })
                .get(),

            // 9: totalSalesByOnlineAmount: BANK_AMOUNT sum
            billsQuery().aggregate({ sum: AggregateField.sum("BANK_AMOUNT") }).get(),
        ]);

        // -----------------------------
        // EXTRACT & ASSIGN VALUES
        // -----------------------------

        result.totalSalesAmount = Number(results[0].data().sum ?? 0);
        const totalSalesByCardAmountRaw = Number(results[1].data().sum ?? 0);
        const totalSalesByCashAmountRaw = Number(results[2].data().sum ?? 0);
        result.depositReturnedAmount = Number(results[3].data().sum ?? 0);
        result.totalLostAmount = Number(results[4].data().sum ?? 0);
        result.returnTotal = Number(results[5].data().sum ?? 0);
        result.couponReceivedCash = Number(results[6].data().sum ?? 0);
        result.cashToCardTransfer = Number(results[7].data().sum ?? 0);
        result.cardToCashTransfer = Number(results[8].data().sum ?? 0);
        result.totalSalesByOnlineAmount = Number(results[9].data().sum ?? 0);

        // -----------------------------
        // APPLY ADJUSTMENTS
        // -----------------------------
        // Preserve existing lost amount and excess transfer adjustments
        result.totalSalesByCashAmount = totalSalesByCashAmountRaw + result.totalLostAmount;
        result.totalSalesByCashAmount = result.totalSalesByCashAmount - result.cashToCardTransfer + result.cardToCashTransfer;
        result.totalSalesByCardAmount = totalSalesByCardAmountRaw + result.cashToCardTransfer - result.cardToCashTransfer;

        // -----------------------------
        // FINAL GM CALCULATIONS
        // -----------------------------
        // Total Received Amount = Cash + Card + Online (Bank) + Coupon Cash − ABS(Deposit Returned)
        // Matches Head Cashier (HC) dashboard calculation exactly
        result.finalReceivedAmount = (result.totalSalesByCashAmount + result.totalSalesByCardAmount + result.totalSalesByOnlineAmount + result.couponReceivedCash) - Math.abs(result.depositReturnedAmount);

        return result;
    } catch (e) {
        console.error("Error in fetchSalesReportForGM:", e);
        throw e;
    }
}

module.exports = fetchSalesReportForGM;
