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

async function todayDeliveryOverviewGM(regionId, startDate, endDate) {
  // ==============================
  // VALIDATION
  // ==============================
  if (!startDate || !endDate) {
    throw new Error("startDate and endDate are required");
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid date format");
  }

  // ==============================
  // PERIODIC DATE RANGE (WEEKDAYS)
  // ==============================
  const weekdays = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDateOnly = new Date(end.getFullYear(), end.getMonth(), end.getDate());

  while (cur <= endDateOnly) {
    const dayName = cur.toLocaleDateString("en-US", { weekday: "long" });
    if (!weekdays.includes(dayName)) {
      weekdays.push(dayName);
    }
    if (weekdays.length === 7) break;
    cur.setDate(cur.getDate() + 1);
  }

  const pad = (n) => String(n).padStart(2, "0");
  const startOfDay = `${start.getFullYear()}-${pad(
    start.getMonth() + 1
  )}-${pad(start.getDate())} 00:00:00`;
  const endOfDay = `${end.getFullYear()}-${pad(
    end.getMonth() + 1
  )}-${pad(end.getDate())} 23:59:59`;

  const filterByRegion = Boolean(
    regionId &&
    String(regionId).trim() !== "" &&
    String(regionId).toLowerCase() !== "all"
  );

  // ==============================
  // FIRESTORE QUERIES (WITH FIELD PROJECTIONS FOR 14X SPEEDUP)
  // ==============================
  const billSelectFields = [
    "CUSTOMER_ID",
    "STATUS",
    "FILLED_FIVE_GALLON_BOTTLE",
    "DSR_BOTTLES",
    "FOC_BOTTLES",
    "M_FOC_BOTTLES",
    "CANCELLATION_TYPE",
    "BUILDING_ID",
    "BUILDING_NAME",
    "FROM_WHERE",
    "fromWhere",
    "PHONE_ORDER_ID",
    "phoneOrderId",
    "PHONEORDER_ID",
    "ORDER_TYPE",
    "orderType",
    "TYPE",
    "IS_PHONE_ORDER",
    "isPhoneOrder",
    "is_phone_order",
    "CALL_TYPE",
    "callType",
    "TICKET_CALL_TYPE",
    "FROM_SHIFT_LOCATION",
    "fromShiftLocation",
    "IS_SHIFT_LOCATION",
    "isShiftLocation",
    "is_shift_location",
    "IS_SHIFTED",
    "isShifted",
    "is_shifted",
    "REGION_ID",
    "ADDED_BY_DATE"
  ];

  let billQueryTS = db
    .collection("BILLS")
    .select(...billSelectFields)
    .where("ADDED_BY_DATE", ">=", start)
    .where("ADDED_BY_DATE", "<=", end);

  let billQueryStr = db
    .collection("BILLS")
    .select(...billSelectFields)
    .where("ADDED_BY_DATE", ">=", startOfDay)
    .where("ADDED_BY_DATE", "<=", endOfDay);

  let phoneQueryTS = db
    .collection("PHONE_ORDERS")
    .select("PHONE_ORDER_STATUS", "REGION_ID", "ADDED_DATE")
    .where("ADDED_DATE", ">=", start)
    .where("ADDED_DATE", "<=", end);

  let phoneQueryStr = db
    .collection("PHONE_ORDERS")
    .select("PHONE_ORDER_STATUS", "REGION_ID", "ADDED_DATE")
    .where("ADDED_DATE", ">=", startOfDay)
    .where("ADDED_DATE", "<=", endOfDay);

  if (filterByRegion) {
    billQueryTS = billQueryTS.where("REGION_ID", "==", regionId);
    billQueryStr = billQueryStr.where("REGION_ID", "==", regionId);
    phoneQueryTS = phoneQueryTS.where("REGION_ID", "==", regionId);
    phoneQueryStr = phoneQueryStr.where("REGION_ID", "==", regionId);
  }

  // Build CUSTOMERS queries for each weekday (or all active if >= 7 days)
  const custSelectFields = [
    "DELIVERY_DAY",
    "CUSTOMER_STATUS",
    "REGION_ID",
    "BUILDING_ID",
    "CUSTOMER_ID",
    "DSR_BOTTLES",
    "PRODUCTS",
    "IS_SHIFTED",
    "IS_SHIFT_LOCATION",
    "SHIFT_LOCATION",
    "IS_LOCATION_SHIFTED",
    "WAS_SHIFTED",
    "FROM_SHIFT_LOCATION",
    "CALL_TYPE"
  ];

  let custPromises = [];
  if (weekdays.length >= 7) {
    let q = db
      .collection("CUSTOMERS")
      .select(...custSelectFields)
      .where("CUSTOMER_STATUS", "==", "ACTIVE");
    if (filterByRegion) {
      q = q.where("REGION_ID", "==", regionId);
    }
    custPromises.push(q.get());
  } else {
    custPromises = weekdays.map((day) => {
      let q = db
        .collection("CUSTOMERS")
        .select(...custSelectFields)
        .where("DELIVERY_DAY", "array-contains", day)
        .where("CUSTOMER_STATUS", "==", "ACTIVE");
      if (filterByRegion) {
        q = q.where("REGION_ID", "==", regionId);
      }
      return q.get();
    });
  }

  const [
    custSnaps,
    billSnapTS,
    billSnapStr,
    phoneSnapTS,
    phoneSnapStr,
  ] = await Promise.all([
    Promise.all(custPromises),
    billQueryTS.get(),
    billQueryStr.get(),
    phoneQueryTS.get(),
    phoneQueryStr.get(),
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

  // Merge CUSTOMERS
  const custDocsMap = new Map();
  custSnaps.forEach((snap) => {
    snap.docs.forEach((doc) => custDocsMap.set(doc.id, doc));
  });

  // ==============================
  // CUSTOMERS MAP
  // ==============================
  const custById = {};
  let totalPetBottles = 0;

  custDocsMap.forEach((doc, docId) => {
    const data = doc.data();
    if (!data) return;

    data.id = docId;
    custById[docId] = data;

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

module.exports = todayDeliveryOverviewGM;
