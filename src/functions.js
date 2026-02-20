const admin = require("firebase-admin");
const serviceAccount = require("../serviceAccountKey.json");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: "riviere-a1ff4",
  });
}

const db = admin.firestore();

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

  // ==============================
  // PARALLEL FETCH WITH SELECT
  // ==============================
  const [customersSnap, billsSnap, phoneSnap] = await Promise.all([
    db.collection("CUSTOMERS")
      .select("DSR_BOTTLES", "PRODUCTS", "BUILDING_ID")
      .where("REGION_ID", "==", regionId)
      .where("DELIVERY_DAY", "==", today)
      .where("CUSTOMER_STATUS", "==", "ACTIVE")
      .get(),

    db.collection("BILLS")
      .select("STATUS", "CUSTOMER_ID", "DSR_BOTTLES", "BUILDING_ID")
      .where("REGION_ID", "==", regionId)
      .where("ADDED_BY_DATE", ">=", start)
      .where("ADDED_BY_DATE", "<=", end)
      .get(),

    db.collection("PHONE_ORDERS")
      .select("PHONE_ORDER_STATUS")
      .where("REGION_ID", "==", regionId)
      .where("ADDED_DATE", ">=", start)
      .where("ADDED_DATE", "<=", end)
      .get(),
  ]);

  const customers = customersSnap.docs;
  const bills = billsSnap.docs;
  const phones = phoneSnap.docs;

  // ==============================
  // CUSTOMERS
  // ==============================

  const custIds = new Set();
  let totalCustomersCount = customers.length;
  let totalBottlesCount = 0;
  let totalPetBottles = 0;

  const uniqueBuildings = new Set();

  customers.forEach((doc) => {
    const data = doc.data();
    custIds.add(doc.id);

    totalBottlesCount += Number(data?.DSR_BOTTLES || 0);

    const buildingId = data?.BUILDING_ID;
    if (buildingId) uniqueBuildings.add(buildingId);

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

  // ==============================
  // BILLS (SINGLE PASS)
  // ==============================

  let totalCompletedBottlesCount = 0;
  let totalCancelledBottlesCount = 0;

  const completedCustIds = new Set();
  const cancelledCustIds = new Set();

  const uniqueCompletedBuildings = new Set();
  const uniqueCancelledBuildings = new Set();

  bills.forEach((doc) => {
    const data = doc.data();

    const status = data?.STATUS;
    const customerId = data?.CUSTOMER_ID;
    const bottles = Number(data?.DSR_BOTTLES || 0);
    const buildingId = data?.BUILDING_ID;

    if (status === "COMPLETED") {
      totalCompletedBottlesCount += bottles;
      if (customerId) completedCustIds.add(customerId);
      if (buildingId) uniqueCompletedBuildings.add(buildingId);
    }

    if (status === "CANCELLED") {
      totalCancelledBottlesCount += bottles;
      if (customerId) cancelledCustIds.add(customerId);
      if (buildingId) uniqueCancelledBuildings.add(buildingId);
    }
  });

  const completedCustomersCount =
    [...custIds].filter((id) => completedCustIds.has(id)).length;

  const cancelledCustomersCount =
    [...custIds].filter((id) => cancelledCustIds.has(id)).length;

  // ==============================
  // PHONE ORDERS
  // ==============================

  let completedPhoneOrders = 0;
  let cancelledPhoneOrders = 0;

  phones.forEach((doc) => {
    const status = doc.data()?.PHONE_ORDER_STATUS;

    if (status === "COMPLETED") completedPhoneOrders++;
    if (status === "CANCELLED") cancelledPhoneOrders++;
  });

  const totalPhoneOrders = phones.length;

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
  // BUILDING OVERVIEW
  // ==============================

  const totalBuildings = uniqueBuildings.size;
  const totalDeliveredBuilding = uniqueCompletedBuildings.size;
  const totalCancelledBuildings = uniqueCancelledBuildings.size;

  const totalDelivered =
    totalDeliveredBuilding + totalCancelledBuildings;

  const totalPendingBuilding =
    totalBuildings - totalDelivered;

  // ==============================
  // PROGRESS ARRAYS
  // ==============================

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
    totalCustomersCount -
    (completedCustomersCount + cancelledCustomersCount),
    Math.floor(
      totalBottlesCount -
      (totalCompletedBottlesCount +
        totalCancelledBottlesCount)
    ),
    totalPhoneOrders -
    (completedPhoneOrders + cancelledPhoneOrders),
    0,
  ];

  return {
    totalCustomersCount,
    completedCustomersCount,
    cancelledCustomersCount,
    totalBottlesCount,
    totalCompletedBottlesCount,
    totalCancelledBottlesCount,
    totalPhoneOrders,
    completedPhoneOrders,
    cancelledPhoneOrders,
    smCurrentPercent,
    buildingOverView: {
      delivered: totalDelivered,
      pending: totalPendingBuilding,
      cancelled: totalCancelledBuildings,
    },
    totalProgressItems,
    cancelledProgressItems,
    deliveredProgressItems,
    pendingProgressItems,
  };
}

module.exports = todayDeliveryOverview;

