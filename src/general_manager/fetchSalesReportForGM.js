const admin = require("../firebase");
const { AggregateField } = require("firebase-admin/firestore");

const db = admin.db;

let cachedRegionIds = null;
let lastRegionIdsFetch = 0;

async function getRegionIds() {
    const now = Date.now();
    if (cachedRegionIds && now - lastRegionIdsFetch < 10 * 60 * 1000) {
        return cachedRegionIds;
    }
    const snap = await db.collection("REGIONS").get();
    cachedRegionIds = snap.docs.map(d => d.id);
    lastRegionIdsFetch = now;
    return cachedRegionIds;
}

/**
 * Fetch Sales Report for General Manager (GM) Dashboard.
 * Follows the Head Cashier (HC) aggregation pattern while preserving
 * GM-specific business logic, region filtering, and calculations.
 *
 * GM Formulas:
 * Total Sales   = SUM(SALES_AMOUNT_TOTAL_ONLY)
 * Total Cash    = Cash + Lost adjustments (- cashToCard + cardToCash)
 * Total Card    = Card + Transfer adjustments (cashToCard - cardToCash)
 * Coupon Received = Coupon Cash
 * Total Received = Cash + Card + Coupon − ABS(Deposit Returned)
 * (GM Total Received does NOT include BANK_AMOUNT)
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

        // -----------------------------------------------------------
        // LOST AMOUNT AGGREGATION (Handles composite index requirements)
        // -----------------------------------------------------------
        async function fetchLostAmount() {
            if (hasRegion) {
                const snap = await billsQuery()
                    .where("CREDIT_CUSTOMER", "==", "YES")
                    .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                    .where("AGREEMENT_TYPE", "==", "LOST")
                    .aggregate({ sum: AggregateField.sum("LOST_AMOUNT") })
                    .get();
                return Number(snap.data().sum ?? 0);
            } else {
                // When region is 'all', query each region in parallel to match
                // the existing composite indexes with REGION_ID
                const regionIds = await getRegionIds();
                const snaps = await Promise.all(
                    regionIds.map(rid =>
                        db.collection("BILLS")
                            .where("REGION_ID", "==", rid)
                            .where("ADDED_BY_DATE", ">=", startOfDay)
                            .where("ADDED_BY_DATE", "<=", endOfDay)
                            .where("CREDIT_CUSTOMER", "==", "YES")
                            .where("APPROVED_CREDIT_CUSTOMER", "==", "YES")
                            .where("AGREEMENT_TYPE", "==", "LOST")
                            .aggregate({ sum: AggregateField.sum("LOST_AMOUNT") })
                            .get()
                    )
                );
                return snaps.reduce((acc, r) => acc + Number(r.data().sum ?? 0), 0);
            }
        }

        // -----------------------------
        // RUN AGGREGATIONS IN PARALLEL
        // -----------------------------

        const [
            salesSnap,
            cardSnap,
            cashSnap,
            depositSnap,
            lostAmountVal,
            returnSnap,
            couponSnap,
            cashToCardSnap,
            cardToCashSnap,
            onlineSnap
        ] = await Promise.all([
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
            fetchLostAmount(),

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

        result.totalSalesAmount = Number(salesSnap.data().sum ?? 0);
        const totalSalesByCardAmountRaw = Number(cardSnap.data().sum ?? 0);
        const totalSalesByCashAmountRaw = Number(cashSnap.data().sum ?? 0);
        result.depositReturnedAmount = Number(depositSnap.data().sum ?? 0);
        result.totalLostAmount = Number(lostAmountVal ?? 0);
        result.returnTotal = Number(returnSnap.data().sum ?? 0);
        result.couponReceivedCash = Number(couponSnap.data().sum ?? 0);
        result.cashToCardTransfer = Number(cashToCardSnap.data().sum ?? 0);
        result.cardToCashTransfer = Number(cardToCashSnap.data().sum ?? 0);
        result.totalSalesByOnlineAmount = Number(onlineSnap.data().sum ?? 0);

        // -----------------------------
        // APPLY ADJUSTMENTS
        // -----------------------------
        // Total Cash = Cash + Lost adjustments (- cashToCardTransfer + cardToCashTransfer)
        result.totalSalesByCashAmount = totalSalesByCashAmountRaw + result.totalLostAmount;
        result.totalSalesByCashAmount = result.totalSalesByCashAmount - result.cashToCardTransfer + result.cardToCashTransfer;

        // Total Card = Card + Transfer adjustments (cashToCardTransfer - cardToCashTransfer)
        result.totalSalesByCardAmount = totalSalesByCardAmountRaw + result.cashToCardTransfer - result.cardToCashTransfer;

        // -----------------------------
        // FINAL GM CALCULATIONS
        // -----------------------------
        // Total Received = Cash + Card + Online (Bank) + Coupon − ABS(Deposit Returned)
        // Matches Head Cashier (HC) dashboard calculation exactly
        result.finalReceivedAmount = (result.totalSalesByCashAmount + result.totalSalesByCardAmount + result.totalSalesByOnlineAmount + result.couponReceivedCash) - Math.abs(result.depositReturnedAmount);

        return result;
    } catch (e) {
        console.error("Error in fetchSalesReportForGM:", e);
        throw e;
    }
}

module.exports = fetchSalesReportForGM;
