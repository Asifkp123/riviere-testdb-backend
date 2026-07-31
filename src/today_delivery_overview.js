const admin = require("./firebase");
const db = admin.firestore();

function isPhoneOrderDoc(data) {
  if (!data) return false;
  const fromWhere = String(
    data.FROM_WHERE || data.fromWhere || ""
  ).toUpperCase();
  const phoneOrderId = String(
    data.PHONE_ORDER_ID || data.phoneOrderId || data.PHONEORDER_ID || ""
  );
  const orderType = String(
    data.ORDER_TYPE || data.orderType || data.TYPE || ""
  ).toUpperCase();
  const isPhoneOrder =
    data.IS_PHONE_ORDER ?? data.isPhoneOrder ?? data.is_phone_order;

  return (
    fromWhere.includes("PHONE") ||
    fromWhere.includes("CARE") ||
    phoneOrderId.length > 0 ||
    orderType.includes("PHONE") ||
    isPhoneOrder === true
  );
}

function sumBottles(docs, field) {
  let sum = 0;
  for (const doc of docs) {
    const data = doc.data ? doc.data() : doc;
    if (!data) continue;
    let val = 0;
    if (field === "FILLED_FIVE_GALLON_BOTTLE") {
      const mainVal = data.FILLED_FIVE_GALLON_BOTTLE ?? data.DSR_BOTTLES ?? 0;
      const focVal = data.FOC_BOTTLES ?? 0;
      const mfocVal = data.M_FOC_BOTTLES ?? 0;
      val += Number(mainVal) || 0;
      val += Number(focVal) || 0;
      val += Number(mfocVal) || 0;
    } else {
      val = Number(data[field]) || 0;
    }
    sum += val;
  }
  return sum;
}

async function todayDeliveryOverview(regionId, startDate, endDate) {
  // ==============================
  // VALIDATION
  // ==============================
  if (!regionId || !startDate || !endDate) {
    throw new Error("regionId, startDate and endDate are required");
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid date format");
  }

  const today = start.toLocaleDateString("en-US", {
    weekday: "long",
  });

  const pad = (n) => String(n).padStart(2, "0");
  const startOfDay = `${start.getFullYear()}-${pad(
    start.getMonth() + 1
  )}-${pad(start.getDate())} 00:00:00`;
  const endOfDay = `${end.getFullYear()}-${pad(
    end.getMonth() + 1
  )}-${pad(end.getDate())} 23:59:59`;

  // ==============================
  // PARALLEL FETCH
  // ==============================
  const [
    customersSnap,
    billSnapTS,
    billSnapStr,
    phoneSnapTS,
    phoneSnapStr,
  ] = await Promise.all([
    db
      .collection("CUSTOMERS")
      .where("REGION_ID", "==", regionId)
      .where("DELIVERY_DAY", "array-contains", today)
      .where("CUSTOMER_STATUS", "==", "ACTIVE")
      .get(),

    db
      .collection("BILLS")
      .where("ADDED_BY_DATE", ">=", start)
      .where("ADDED_BY_DATE", "<=", end)
      .where("REGION_ID", "==", regionId)
      .get(),

    db
      .collection("BILLS")
      .where("ADDED_BY_DATE", ">=", startOfDay)
      .where("ADDED_BY_DATE", "<=", endOfDay)
      .where("REGION_ID", "==", regionId)
      .get(),

    db
      .collection("PHONE_ORDERS")
      .where("ADDED_DATE", ">=", start)
      .where("ADDED_DATE", "<=", end)
      .where("REGION_ID", "==", regionId)
      .get(),

    db
      .collection("PHONE_ORDERS")
      .where("ADDED_DATE", ">=", startOfDay)
      .where("ADDED_DATE", "<=", endOfDay)
      .where("REGION_ID", "==", regionId)
      .get(),
  ]);

  // Merge BILLS
  const billDocsMap = new Map();
  billSnapTS.docs.forEach((doc) => billDocsMap.set(doc.id, doc));
  billSnapStr.docs.forEach((doc) => billDocsMap.set(doc.id, doc));
  const allBillDocs = Array.from(billDocsMap.values());

  // Merge PHONE_ORDERS
  const phoneDocsMap = new Map();
  phoneSnapTS.docs.forEach((doc) => phoneDocsMap.set(doc.id, doc));
  phoneSnapStr.docs.forEach((doc) => phoneDocsMap.set(doc.id, doc));
  const allPhoneDocs = Array.from(phoneDocsMap.values());

  // ==============================
  // CUSTOMERS MAP
  // ==============================
  const custById = {};
  let totalPetBottles = 0;

  customersSnap.docs.forEach((doc) => {
    const data = doc.data();
    data.id = doc.id;
    custById[doc.id] = data;

    const products = data?.PRODUCTS;
    if (products && typeof products === "object") {
      Object.values(products).forEach((p) => {
        if (
          p?.CATEGORY?.trim() === "Pet Bottles" &&
          p?.PLAN?.trim() === "Weekly"
        ) {
          totalPetBottles += Number(p?.QUANTITY || 0);
        }
      });
    }
  });

  // Add unscheduled/new billed customers
  allBillDocs.forEach((doc) => {
    const data = doc.data();
    if (!data || isPhoneOrderDoc(data)) return;
    const customerId = data.CUSTOMER_ID;
    if (customerId && !custById[customerId]) {
      custById[customerId] = {
        id: customerId,
        CUSTOMER_ID: customerId,
        BUILDING_ID: data.BUILDING_ID || "",
        BUILDING_NAME: data.BUILDING_NAME || "",
        DSR_BOTTLES: data.DSR_BOTTLES ?? data.FILLED_FIVE_GALLON_BOTTLE ?? 0,
      };
    }
  });

  // ==============================
  // BILLS CATEGORIZATION
  // ==============================
  const completedBills = allBillDocs.filter((b) => {
    const data = b.data();
    return data?.STATUS === "COMPLETED" && !isPhoneOrderDoc(data);
  });

  const completedCustIds = new Set(
    completedBills
      .map((b) => b.data()?.CUSTOMER_ID)
      .filter((id) => id && String(id).trim().length > 0)
  );

  const cancelledBills = allBillDocs.filter((b) => {
    const data = b.data();
    if (data?.STATUS !== "CANCELLED") return false;
    if (isPhoneOrderDoc(data)) return false;
    const custId = data?.CUSTOMER_ID;
    return custId && !completedCustIds.has(custId);
  });

  const cancelledCustIds = new Set(
    cancelledBills
      .map((b) => b.data()?.CUSTOMER_ID)
      .filter((id) => id && String(id).trim().length > 0)
  );

  const allCompletedBills = allBillDocs.filter(
    (b) => b.data()?.STATUS === "COMPLETED"
  );

  const withdrewBills = cancelledBills.filter(
    (b) => (b.data()?.CANCELLATION_TYPE || "") !== "Unavailable"
  );

  const unavailableBills = cancelledBills.filter(
    (b) => (b.data()?.CANCELLATION_TYPE || "") === "Unavailable"
  );

  const withdrewCustIds = new Set(
    withdrewBills
      .map((b) => b.data()?.CUSTOMER_ID)
      .filter((id) => id && String(id).trim().length > 0)
  );

  const unavailableCustIds = new Set(
    unavailableBills
      .map((b) => b.data()?.CUSTOMER_ID)
      .filter((id) => id && String(id).trim().length > 0)
  );

  // ==============================
  // COUNTS & CALCULATIONS
  // ==============================
  const totalCustomersCount = Object.keys(custById).length;
  const completedCustomersCount = Object.keys(custById).filter((id) =>
    completedCustIds.has(id)
  ).length;
  const withdrewCustomersCount = Object.keys(custById).filter((id) =>
    withdrewCustIds.has(id)
  ).length;
  const unavailableCustomersCount = Object.keys(custById).filter((id) =>
    unavailableCustIds.has(id)
  ).length;
  const cancelledCustomersCount =
    withdrewCustomersCount + unavailableCustomersCount;

  const totalCompletedBottlesCount = sumBottles(
    allCompletedBills,
    "FILLED_FIVE_GALLON_BOTTLE"
  );
  const totalWithdrewBottlesCount = sumBottles(withdrewBills, "DSR_BOTTLES");
  const totalUnavailableBottlesCount = sumBottles(
    unavailableBills,
    "DSR_BOTTLES"
  );
  const totalCancelledBottlesCount =
    totalWithdrewBottlesCount + totalUnavailableBottlesCount;

  function isShiftedCustomerOrSale(custData, custId, completedBillsList) {
    if (custData) {
      const isShiftedCust =
        custData.IS_SHIFTED === true ||
        String(custData.IS_SHIFTED || "").toUpperCase() === "YES" ||
        custData.IS_SHIFT_LOCATION === true ||
        String(custData.IS_SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        String(custData.SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        custData.IS_LOCATION_SHIFTED === true ||
        String(custData.IS_LOCATION_SHIFTED || "").toUpperCase() === "YES" ||
        String(custData.WAS_SHIFTED || "").toUpperCase() === "YES" ||
        String(custData.FROM_SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        String(custData.CALL_TYPE || "").toUpperCase() === "SHIFT_LOCATION" ||
        String(custData.CALL_TYPE || "").toUpperCase() === "SHIFT LOCATION";

      if (isShiftedCust) return true;
    }

    if (completedBillsList && completedBillsList.length > 0) {
      for (const b of completedBillsList) {
        const data = b.data ? b.data() : b;
        if (!data) continue;
        if (String(data.CUSTOMER_ID || "") === String(custId)) {
          const callType = String(
            data.CALL_TYPE || data.callType || data.TICKET_CALL_TYPE || ""
          ).toUpperCase();
          const fromWhere = String(
            data.FROM_WHERE || data.fromWhere || ""
          ).toUpperCase();
          const orderType = String(
            data.ORDER_TYPE || data.orderType || data.TYPE || ""
          ).toUpperCase();
          const fromShiftLocation = String(
            data.FROM_SHIFT_LOCATION || data.fromShiftLocation || ""
          ).toUpperCase();
          const isShiftLocation =
            data.IS_SHIFT_LOCATION ?? data.isShiftLocation ?? data.is_shift_location;
          const isShifted = data.IS_SHIFTED ?? data.isShifted ?? data.is_shifted;

          if (
            callType.includes("SHIFT") ||
            fromWhere.includes("SHIFT") ||
            orderType.includes("SHIFT") ||
            fromShiftLocation === "YES" ||
            fromShiftLocation === "TRUE" ||
            isShiftLocation === true ||
            isShifted === true
          ) {
            return true;
          }
        }
      }
    }

    return false;
  }

  // Calculate pending bottles per customer
  const customerDeliveredBottles = {};
  completedBills.forEach((b) => {
    const data = b.data();
    if (!data) return;
    const cid = String(data.CUSTOMER_ID || "");
    if (!cid) return;
    const val = data.FILLED_FIVE_GALLON_BOTTLE ?? data.DSR_BOTTLES ?? 0;
    const amt = Number(val) || 0;
    customerDeliveredBottles[cid] = (customerDeliveredBottles[cid] || 0) + amt;
  });

  let pendingBottlesVal = 0;
  Object.values(custById).forEach((e) => {
    const custId = String(e.CUSTOMER_ID || e.id || "");
    if (!custId) return;
    const dsrBottles = Number(e.DSR_BOTTLES) || 0;

    const isShifted = isShiftedCustomerOrSale(e, custId, completedBills);

    if (completedCustIds.has(custId)) {
      const delivered = customerDeliveredBottles[custId] || 0;
      if (!isShifted && dsrBottles > delivered) {
        pendingBottlesVal += dsrBottles - delivered;
      }
    } else if (!cancelledCustIds.has(custId)) {
      pendingBottlesVal += dsrBottles;
    }
  });

  const totalPendingBottlesCount = Math.max(0, pendingBottlesVal);
  const totalBottlesCount =
    totalCompletedBottlesCount +
    totalPendingBottlesCount +
    totalCancelledBottlesCount;

  // ==============================
  // BUILDING OVERVIEW
  // ==============================
  const buildingCustomers = {};
  Object.values(custById).forEach((data) => {
    const bid = data.BUILDING_ID;
    const cid = data.CUSTOMER_ID || data.id;
    if (bid && cid) {
      if (!buildingCustomers[bid]) {
        buildingCustomers[bid] = [];
      }
      if (!buildingCustomers[bid].includes(cid)) {
        buildingCustomers[bid].push(cid);
      }
    }
  });

  const totalBuildings = Object.keys(buildingCustomers).length;
  let totalDeliveredBuilding = 0;
  let totalCancelledBuildings = 0;

  Object.keys(buildingCustomers).forEach((bid) => {
    const cids = buildingCustomers[bid];
    const allProcessed = cids.every(
      (cid) => completedCustIds.has(cid) || cancelledCustIds.has(cid)
    );
    const atLeastOneCompleted = cids.some((cid) => completedCustIds.has(cid));

    if (allProcessed && atLeastOneCompleted) {
      totalDeliveredBuilding++;
    }

    const allCancelled = cids.every((cid) => cancelledCustIds.has(cid));
    if (allCancelled) {
      totalCancelledBuildings++;
    }
  });

  const totalDelivered = totalDeliveredBuilding + totalCancelledBuildings;
  const totalPendingBuilding = Math.max(0, totalBuildings - totalDelivered);

  // ==============================
  // PHONE ORDERS
  // ==============================
  let completedPhoneOrders = 0;
  let cancelledPhoneOrders = 0;

  allPhoneDocs.forEach((doc) => {
    const status = doc.data()?.PHONE_ORDER_STATUS;
    if (status === "COMPLETED") completedPhoneOrders++;
    if (status === "CANCELLED") cancelledPhoneOrders++;
  });

  const totalPhoneOrders = allPhoneDocs.length;

  // ==============================
  // PERCENTAGE
  // ==============================
  const smCurrentPercent =
    totalCustomersCount > 0
      ? ((completedCustomersCount + cancelledCustomersCount) /
        totalCustomersCount) *
      100
      : 0;

  // ==============================
  // PROGRESS ARRAYS
  // ==============================
  const pendingCustomersVal = Math.max(
    0,
    totalCustomersCount - (completedCustomersCount + cancelledCustomersCount)
  );
  const pendingPhoneOrdersVal = Math.max(
    0,
    totalPhoneOrders - (completedPhoneOrders + cancelledPhoneOrders)
  );

  const totalProgressItems = [
    totalCustomersCount,
    Math.floor(totalBottlesCount),
    totalPhoneOrders,
    totalPetBottles,
  ];

  const cancelledProgressItems = [
    cancelledCustomersCount,
    Math.floor(totalCancelledBottlesCount),
    cancelledPhoneOrders,
    0,
  ];

  const deliveredProgressItems = [
    completedCustomersCount,
    Math.floor(totalCompletedBottlesCount),
    completedPhoneOrders,
    0,
  ];

  const pendingProgressItems = [
    pendingCustomersVal,
    Math.floor(totalPendingBottlesCount),
    pendingPhoneOrdersVal,
    0,
  ];

  return {
    totalCustomersCount,
    completedCustomersCount,
    cancelledCustomersCount,
    withdrewCustomersCount,
    unavailableCustomersCount,
    totalBottlesCount,
    totalCompletedBottlesCount,
    totalCancelledBottlesCount,
    totalWithdrewBottlesCount,
    totalUnavailableBottlesCount,
    totalPendingBottlesCount,
    totalPhoneOrders,
    completedPhoneOrders,
    cancelledPhoneOrders,
    smCurrentPercent,
    buildingOverView: {
      delivered: totalDelivered,
      pending: totalPendingBuilding,
      cancelled: totalCancelledBuildings,
      total: totalBuildings,
    },
    totalBuildings,
    totalDeliveredBuilding,
    totalPendingBuilding,
    totalCancelledBuildings,
    totalProgressItems,
    cancelledProgressItems,
    deliveredProgressItems,
    pendingProgressItems,
  };
}

module.exports = todayDeliveryOverview;


