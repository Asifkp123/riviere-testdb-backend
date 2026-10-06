const admin = require("../firebase");
const db = admin.firestore();
const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";

function parseDouble(val) {
  if (val === null || val === undefined) return 0.0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0.0;
}

function toInt(val, defaultVal = 0) {
  if (val === null || val === undefined) return defaultVal;
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * Controller to fetch comprehensive route details:
 * - Staff (drivers, salesmen, sales executives)
 * - Buildings
 * - Customers (for floor/building mapping)
 * - Dashboard counts (enquiries, new customers, service agreements, shortage/excess, sales amounts)
 * - Delivery overview (counts & progress)
 * - Product sales
 */
async function fetchRouteDetailsOverviewBigQuery(req, res) {
  try {
    const regionId = req.body?.regionId || req.query?.regionId || "";
    const regionName = req.body?.regionName || req.query?.regionName || "";
    const routeNo = req.body?.routeNo || req.query?.routeNo || "";
    const dateParam = req.body?.date || req.query?.date;
    const dayNameParam = req.body?.dayName || req.query?.dayName;

    if (!regionId || !routeNo) {
      return res.status(400).json({
        success: false,
        message: "regionId and routeNo are required",
      });
    }

    const targetDate = dateParam ? new Date(dateParam) : new Date();
    const dayName =
      dayNameParam ||
      targetDate.toLocaleDateString("en-US", { weekday: "long" });

    const pad = (n) => String(n).padStart(2, "0");
    const yyyy = targetDate.getFullYear();
    const mm = pad(targetDate.getMonth() + 1);
    const dd = pad(targetDate.getDate());

    const startOfDay = new Date(yyyy, targetDate.getMonth(), targetDate.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(yyyy, targetDate.getMonth(), targetDate.getDate(), 23, 59, 59, 999);

    const startOfDayStr = `${yyyy}-${mm}-${dd} 00:00:00`;
    const endOfDayStr = `${yyyy}-${mm}-${dd} 23:59:59`;

    // ==========================================
    // 1. STAFF DETAILS (Drivers, Salesmen, Sales Executives)
    // ==========================================
    let staffData = {
      drivers: [],
      salesmen: [],
      salesExecutives: [],
    };

    try {
      const staffSnapshot = await db
        .collection("STAFF_DETAILS")
        .where("STAFF_REGION_ID", "==", regionId)
        .where("STAFF_ROUTE", "array-contains", routeNo)
        .get();

      staffSnapshot.docs.forEach((doc) => {
        const data = doc.data() || {};
        const role = String(data.STAFF_JOB_ROLE || "").trim();
        const base64String = data.STAFF_IMAGE_BASE64 || "";

        const staffMap = {
          id: doc.id,
          staffId: data.STAFF_ID || "",
          name: data.STAFF_NAME || "",
          phone: data.STAFF_PHONE_NUMBER || "",
          whatsapp: data.STAFF_WHATSAPP_NUMBER || "",
          routes: Array.isArray(data.STAFF_ROUTE) ? data.STAFF_ROUTE : [],
          routeIds: Array.isArray(data.STAFF_ROUTE_ID) ? data.STAFF_ROUTE_ID : [],
          empid: data.STAFF_EMPLOYEE_ID || "",
          image: data.STAFF_IMAGE || "",
          region_id: Array.isArray(data.STAFF_REGION_ID) ? data.STAFF_REGION_ID.join(", ") : (data.STAFF_REGION_ID || ""),
          regionName: Array.isArray(data.STAFF_REGION) ? data.STAFF_REGION.join(", ") : (data.STAFF_REGION || regionName || ""),
          creditLimit: parseDouble(data.CREDIT_LIMIT),
          section: data.SECTION || "",
        };

        if (role === "Driver") {
          staffMap.TRANSFER_TO_ROUTE_NUMBER = data.TRANSFER_TO_ROUTE_NUMBER || "";
          staffMap.TRANSFER_TO_ROUTE_ID = data.TRANSFER_TO_ROUTE_ID || "";
          staffMap.ACTIVE_CUSTOMER = data.ACTIVE_CUSTOMER || "NO";
          staffMap.STAFF_LATITUDE = data.STAFF_LATITUDE ? String(data.STAFF_LATITUDE) : "";
          staffMap.STAFF_LONGITUDE = data.STAFF_LONGITUDE ? String(data.STAFF_LONGITUDE) : "";
          staffMap.STAFF_IMAGE_BASE64 = base64String;
          staffMap.ADDED_TIME = data.ADDED_TIME || null;
          staffMap.VACATION_FROM = data.VACATION_FROM || null;
          staffMap.VACATION_TO = data.VACATION_TO || null;
          staffData.drivers.push(staffMap);
        } else if (role === "Salesman") {
          staffData.salesmen.push(staffMap);
        } else if (role === "Sales Executive") {
          staffData.salesExecutives.push(staffMap);
        }
      });
    } catch (staffErr) {
      console.error("Error fetching staff details in route overview:", staffErr);
    }

    // ==========================================
    // 2. BUILDINGS DETAILS
    // ==========================================
    let buildingsList = [];
    try {
      const buildingsSnapshot = await db
        .collection("BUILDINGS")
        .where("REGION_ID", "==", regionId)
        .where("ROUTE_NUMBER", "==", routeNo)
        .get();

      buildingsList = buildingsSnapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
          BUILDING_ID: data.BUILDING_ID || doc.id,
          REGION: data.REGION || regionName || "",
          REGION_ID: data.REGION_ID || regionId,
          BUILDING_NAME: data.BUILDING_NAME || "",
          BUILDING_NUMBER: data.BUILDING_NUMBER || "",
          LATITUDE: parseDouble(data.LATITUDE),
          LONGITUDE: parseDouble(data.LONGITUDE),
          STREET_NAME: data.STREET_NAME || "",
          ROUTE_NUMBER: data.ROUTE_NUMBER || routeNo,
          LOCATION: data.LOCATION || data.BUILDING_LOCATION || "",
          SECTION: data.SECTION || "",
        };
      });
    } catch (bErr) {
      console.error("Error fetching buildings in route overview:", bErr);
    }

    // ==========================================
    // 3. CUSTOMERS (for floor/building mapping)
    // ==========================================
    let customersList = [];
    try {
      const customersSnapshot = await db
        .collection("CUSTOMERS")
        .where("REGION_ID", "==", regionId)
        .where("ROUTE_NUMBER", "==", routeNo)
        .where("DELIVERY_DAY", "array-contains", dayName)
        .get();

      customersList = customersSnapshot.docs.map((doc) => {
        const data = doc.data() || {};
        return {
          id: doc.id,
          ...data,
        };
      });
    } catch (cErr) {
      console.error("Error fetching customers in route overview:", cErr);
    }

    // ==========================================
    // 4. DASHBOARD COUNTS
    // ==========================================
    let dashboardCounts = {
      newCustomers: 0,
      enquiries: 0,
      serviceAgreements: 0,
      shortageOrExcess: 0,
      totalSales: 0.0,
      lostAmount: 0.0,
      depositAmount: 0.0,
      netSalesAmount: 0.0,
    };

    try {
      const [
        newCustSnap,
        enquirySnap,
        serviceAgreementsSnap,
        shortageExcessSnap,
        billsSnap,
      ] = await Promise.all([
        db
          .collection("CUSTOMERS")
          .where("REGION_ID", "==", regionId)
          .where("ROUTE_NUMBER", "==", routeNo)
          .where("RECENTLY_ADDED", "==", "YES")
          .get()
          .catch(() => ({ docs: [] })),
        db
          .collection("ENQUIRIES")
          .where("REGION_ID", "==", regionId)
          .where("ROUTE_NUMBER", "==", routeNo)
          .where("ENQUIRY_STATUS", "==", "SAVED")
          .where("ENQUIRY_DATE", ">=", startOfDay)
          .where("ENQUIRY_DATE", "<=", endOfDay)
          .get()
          .catch(() => ({ docs: [] })),
        db
          .collection("SERVICE_AGREEMENTS")
          .where("REGION_ID", "==", regionId)
          .where("ROUTE_NUMBER", "==", routeNo)
          .where("ADDED_BY_DATE", ">=", startOfDayStr)
          .where("ADDED_BY_DATE", "<=", endOfDayStr)
          .get()
          .catch(() => ({ docs: [] })),
        db
          .collection("SHORTAGE_OR_EXCESS")
          .where("REGION_ID", "==", regionId)
          .where("ROUTE_NUMBER", "array-contains", routeNo)
          .where("ADDED_DATE", ">=", startOfDay)
          .where("ADDED_DATE", "<=", endOfDay)
          .get()
          .catch(() => ({ docs: [] })),
        db
          .collection("BILLS")
          .where("REGION_ID", "==", regionId)
          .where("ROUTE_NUMBER", "==", routeNo)
          .where("ADDED_BY_DATE", ">=", startOfDayStr)
          .where("ADDED_BY_DATE", "<=", endOfDayStr)
          .get()
          .catch(() => ({ docs: [] })),
      ]);

      dashboardCounts.newCustomers = newCustSnap.docs.length;
      dashboardCounts.enquiries = enquirySnap.docs.length;
      dashboardCounts.serviceAgreements = serviceAgreementsSnap.docs.length;
      dashboardCounts.shortageOrExcess = shortageExcessSnap.docs.filter((d) => {
        const type = (d.data()?.TYPE || "").toLowerCase();
        return type === "shortage" || type === "excess";
      }).length;

      let totalSales = 0;
      let lostAmount = 0;
      let depositAmount = 0;

      billsSnap.docs.forEach((doc) => {
        const b = doc.data() || {};
        totalSales += parseDouble(b.TOTAL_SALES_AMOUNT);
        lostAmount += parseDouble(b.LOST_AMOUNT);
        depositAmount += parseDouble(b.DEPOSIT_TOTAL);
      });

      dashboardCounts.totalSales = totalSales;
      dashboardCounts.lostAmount = lostAmount;
      dashboardCounts.depositAmount = depositAmount;
      dashboardCounts.netSalesAmount = Math.max(0, totalSales - lostAmount - depositAmount);
    } catch (dashErr) {
      console.error("Error computing dashboard counts in route overview:", dashErr);
    }

    // ==========================================
    // 5. DELIVERY OVERVIEW
    // ==========================================
    let deliveryOverview = {
      totalCustomersCount: customersList.length,
      completedCustomersCount: 0,
      cancelledCustomersCount: 0,
      totalBottlesCount: 0,
      totalCompletedBottlesCount: 0,
      totalCancelledBottlesCount: 0,
      totalPhoneOrders: 0,
      completedPhoneOrders: 0,
      cancelledPhoneOrders: 0,
    };

    try {
      const [completedBillsSnap, cancelledBillsSnap, phoneOrdersSnap] =
        await Promise.all([
          db
            .collection("BILLS")
            .where("REGION_ID", "==", regionId)
            .where("ROUTE_NUMBER", "==", routeNo)
            .where("ADDED_BY_DATE", ">=", startOfDayStr)
            .where("ADDED_BY_DATE", "<=", endOfDayStr)
            .where("STATUS", "==", "COMPLETED")
            .get()
            .catch(() => ({ docs: [] })),
          db
            .collection("BILLS")
            .where("REGION_ID", "==", regionId)
            .where("ROUTE_NUMBER", "==", routeNo)
            .where("ADDED_BY_DATE", ">=", startOfDayStr)
            .where("ADDED_BY_DATE", "<=", endOfDayStr)
            .where("STATUS", "in", ["CANCELLED", "WITHDREW", "UNAVAILABLE"])
            .get()
            .catch(() => ({ docs: [] })),
          db
            .collection("PHONE_ORDERS")
            .where("REGION_ID", "==", regionId)
            .where("ROUTE_NUMBER", "==", routeNo)
            .where("ORDER_DATE", ">=", startOfDayStr)
            .where("ORDER_DATE", "<=", endOfDayStr)
            .get()
            .catch(() => ({ docs: [] })),
        ]);

      const completedCustIds = new Set();
      let completedBottles = 0;
      completedBillsSnap.docs.forEach((doc) => {
        const d = doc.data() || {};
        if (d.CUSTOMER_ID) completedCustIds.add(String(d.CUSTOMER_ID));
        completedBottles +=
          parseDouble(d.FILLED_FIVE_GALLON_BOTTLE) ||
          parseDouble(d.DSR_BOTTLES) ||
          0;
      });

      const cancelledCustIds = new Set();
      let cancelledBottles = 0;
      cancelledBillsSnap.docs.forEach((doc) => {
        const d = doc.data() || {};
        if (d.CUSTOMER_ID) cancelledCustIds.add(String(d.CUSTOMER_ID));
        cancelledBottles += parseDouble(d.DSR_BOTTLES) || 0;
      });

      let totalCustBottles = 0;
      customersList.forEach((c) => {
        totalCustBottles += parseDouble(c.DSR_BOTTLES) || parseDouble(c.BOTTLES) || 0;
      });

      let compPhone = 0;
      let cancPhone = 0;
      phoneOrdersSnap.docs.forEach((doc) => {
        const s = String(doc.data()?.PHONE_ORDER_STATUS || "").toUpperCase();
        if (s === "COMPLETED") compPhone++;
        if (s === "CANCELLED") cancPhone++;
      });

      deliveryOverview.completedCustomersCount = completedCustIds.size;
      deliveryOverview.cancelledCustomersCount = cancelledCustIds.size;
      deliveryOverview.totalBottlesCount = Math.max(
        totalCustBottles,
        completedBottles + cancelledBottles
      );
      deliveryOverview.totalCompletedBottlesCount = completedBottles;
      deliveryOverview.totalCancelledBottlesCount = cancelledBottles;
      deliveryOverview.totalPhoneOrders = phoneOrdersSnap.docs.length;
      deliveryOverview.completedPhoneOrders = compPhone;
      deliveryOverview.cancelledPhoneOrders = cancPhone;
    } catch (delErr) {
      console.error("Error computing delivery overview in route overview:", delErr);
    }

    return res.status(200).json({
      success: true,
      data: {
        dashboardCounts,
        staff: staffData,
        buildings: buildingsList,
        customers: customersList,
        deliveryOverview,
        productSales: {
          totalSales: dashboardCounts.netSalesAmount,
        },
      },
    });
  } catch (error) {
    console.error("Fatal error in fetchRouteDetailsOverviewBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Internal server error fetching route details",
    });
  }
}

module.exports = { fetchRouteDetailsOverviewBigQuery };
