const admin = require("../firebase");
const db = admin.firestore();
const { AggregateField } = require("firebase-admin/firestore");


async function getShortageExcessAmountsForCashPayable(staffId, routeId, totalSalesByCashAmount) {
  const result = {
    shortageAmountItems: [],
    totalShortageAmount: 0,
    totalExcessAmount: 0,
    adjustedPayableAmount: totalSalesByCashAmount,
  };


  if (!routeId || !staffId) {
    return result;
  }

  const day = new Date();
  const firstDate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0);
  const endDate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59);

  const querySnapshot = await db
    .collection("SHORTAGE_OR_EXCESS")
    .where("ADDED_BY_TYPE", "==", "Driver")
    .where("ADDED_BY", "==", staffId)
    .where("ADDED_DATE", ">=", firstDate)
    .where("ADDED_DATE", "<=", endDate)
    .where("ROUTE_ID", "array-contains", routeId)
    .get();

  let totalShortageAmount = 0;
  let totalExcessAmount = 0;
  const shortageAmountItems = [];

  querySnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const type = data.TYPE || "EXCESS";
    const otherProducts = data.OTHER_PRODUCTS || [];

    otherProducts.forEach((product) => {
      const totalAmount = Number(product.totalAmount || product.TOTAL_AMOUNT || 0);
      shortageAmountItems.push({ ...product, type });

      if (type === "Shortage") {
        totalShortageAmount += totalAmount;
      } else if (type === "Excess") {
        totalExcessAmount += totalAmount;
      }
    });
  });

  result.shortageAmountItems = shortageAmountItems;
  result.totalShortageAmount = totalShortageAmount;
  result.totalExcessAmount = totalExcessAmount;
  result.adjustedPayableAmount = totalSalesByCashAmount + totalShortageAmount;

  return result;
}

module.exports = async function fetchSalesReport(req, res) {
  try {
    const { userId, startDate, endDate, routeId } = req.body; 

    if (!userId || !startDate || !endDate) {
      return res.status(400).json({ error: "userId, startDate, endDate required" });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    const pad = (n) => n.toString().padStart(2, "0");
    const startDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} 00:00:00`;
    const endDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())} 23:59:59`;

    const billsBaseQuery = db.collection("BILLS")
      .where("ADDED_BY_ID", "==", userId)
      .where("ADDED_BY_DATE", ">=", startDateStr)
      .where("ADDED_BY_DATE", "<=", endDateStr);

    const serviceAgreementsBaseQuery = db.collection("SERVICE_AGREEMENTS")
      .where("ADDED_BY_ID", "==", userId)
      .where("ADDED_BY_DATE", ">=", startDateStr)
      .where("ADDED_BY_DATE", "<=", endDateStr);

    const sumAgg = (query, field) =>
      query.aggregate({ total: AggregateField.sum(field) }).get()
        .then((snap) => snap.data().total || 0);

    const countAgg = (query) =>
      query.count().get().then((snap) => snap.data().count || 0);

    const [
      totalBillAmount,
      totalSalesByCardAmountRes,
      creditAmountRes,
      totalSalesByCashAmountRes,
      totalSalesCouponRes,
      totalCountByCard,
      totalSalesByCorporateCustomersCount,
      totalSalesByCashAmountCount,
      totalSalesCouponCount,
      totalPenaltyRes,
      totalPenaltyCount,
      totalReturnSalesAmountRes,
      totalCancelledSalesAmountRes,
      totalSalesByCorporateCustomersRes,
      depositReturnedAmountRes,
      creditCustomerCountNew,
      creditAmountByCreditCustomerRes,
      depositReturnedCount,
      totalCouponBookSaleAmountRes,
      totalCouponBookSaleCount,
      totalPetBottleAmountRes,
      totalPetBottleCount,
      approvedCreditSalesAmountRes,
      totalFocBottlesCountRes,
      totalMFocBottlesCountRes,
      totalPetBottleFocCountRes,
      totalSalesByOnlineAmountRes,
      totalCountByOnline,
    ] = await Promise.all([
      sumAgg(billsBaseQuery, "SALES_AMOUNT_TOTAL_ONLY"),
      sumAgg(billsBaseQuery, "CARD"),
      sumAgg(billsBaseQuery, "CREDIT"),
      sumAgg(billsBaseQuery, "CASH"),
      sumAgg(billsBaseQuery, "COUPON"),
      countAgg(billsBaseQuery.where("CARD", ">", 0)),
      countAgg(billsBaseQuery.where("GRAND_TOTAL", "!=", 0).where("CUSTOMER_CATEGORY", "==", "Corporate Customer")),
      countAgg(billsBaseQuery.where("CASH", ">", 0)),
      countAgg(billsBaseQuery.where("COUPON", ">", 0)),
      sumAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "==", "LOST"), "TOTAL_PRICE"),
      countAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "==", "LOST")),
      sumAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "==", "RETURN"), "TOTAL_PRICE"),
      sumAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "==", "CANCEL"), "TOTAL_PRICE"),
      sumAgg(billsBaseQuery.where("CUSTOMER_CATEGORY", "==", "Corporate Customer"), "GRAND_TOTAL"),
      sumAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"]).where("RETURN_AMOUNT", "<", 0), "RETURN_AMOUNT"),
      countAgg(billsBaseQuery.where("CREDIT_CUSTOMER", "==", "YES")),
      sumAgg(billsBaseQuery.where("CREDIT_CUSTOMER", "==", "YES"), "CREDIT"),
      countAgg(serviceAgreementsBaseQuery.where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"]).where("RETURN_AMOUNT", "<", 0)),
      sumAgg(billsBaseQuery, "COUPON_AMOUNT"),
      countAgg(billsBaseQuery.where("COUPON_AMOUNT", ">", 0)),
      sumAgg(billsBaseQuery, "PETBOTTLE_TOTAL_AMOUNT"),
      countAgg(billsBaseQuery.where("PETBOTTLE_TOTAL_AMOUNT", ">", 0)),
      sumAgg(billsBaseQuery.where("APPROVED_CREDIT_CUSTOMER", "==", "YES"), "SALES_AMOUNT_TOTAL_ONLY"),
      sumAgg(billsBaseQuery, "FOC_BOTTLES"),
      sumAgg(billsBaseQuery, "M_FOC_BOTTLES"),
      sumAgg(billsBaseQuery, "PET_BOTTLE_FOC_COUNT"),
      sumAgg(billsBaseQuery, "BANK_AMOUNT"),
      countAgg(billsBaseQuery.where("BANK_AMOUNT", ">", 0)),
    ]);


    let saleByCouponAmount = 0;
    const couponSaleBillsSnap = await billsBaseQuery
      .where("PAYMENT_TYPE", "array-contains", "COUPON")
      .get();

    couponSaleBillsSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (Array.isArray(data.COUPON_DETAILS)) {
        data.COUPON_DETAILS.forEach((coupon) => {
          const redeemed = Number(coupon.redeemed_count || 0);
          const leafPrice = Number(coupon.leaf_price || 0);
          if (redeemed > 0) {
            saleByCouponAmount += redeemed * leafPrice;
          }
        });
      }
    });

    const totalSalesAmount = totalBillAmount - saleByCouponAmount - approvedCreditSalesAmountRes;

    const shortageExcessData = await getShortageExcessAmountsForCashPayable(
      userId,              
      routeId,             
      totalSalesByCashAmountRes
    );

    return res.status(200).json({
      totalSalesAmount,
      saleByCouponAmount,
      depositReturnedAmount: Math.abs(depositReturnedAmountRes),
      depositReturnedCount,
      totalSalesByCardAmount: totalSalesByCardAmountRes,
      totalSalesByCashAmount: totalSalesByCashAmountRes,
      totalSalesByCashAmountCount,
      totalSalesByCorporateCustomers: totalSalesByCorporateCustomersRes,
      totalSalesByCorporateCustomersCount,
      totalPenalty: totalPenaltyRes,
      totalPenaltyCount,
      totalSalesCoupon: totalSalesCouponRes,
      totalSalesCouponCount,
      totalReturnSalesAmount: totalReturnSalesAmountRes,
      totalCancelledSalesAmount: totalCancelledSalesAmountRes,
      creditCustomerCountNew,
      creditAmount: creditAmountRes,
      totalCouponBookSaleAmount: totalCouponBookSaleAmountRes,
      totalCouponBookSaleCount,
      totalPetBottleAmount: totalPetBottleAmountRes,
      totalPetBottleCount,
      totalFocBottlesCount: totalFocBottlesCountRes,
      totalMFocBottlesCount: totalMFocBottlesCountRes,
      totalPetBottleFocCount: totalPetBottleFocCountRes,
      totalSalesByOnlineAmount: totalSalesByOnlineAmountRes,
      totalCountByOnline,
      totalCountByCard,
    
      shortageAmountItems: shortageExcessData.shortageAmountItems,
      totalShortageAmount: shortageExcessData.totalShortageAmount,
      totalExcessAmount: shortageExcessData.totalExcessAmount,
      adjustedPayableAmount: shortageExcessData.adjustedPayableAmount,
    });
  } catch (err) {
    console.error("fetchSalesReport error:", err);
    return res.status(500).json({ error: err.message || "internal error" });
  }
};