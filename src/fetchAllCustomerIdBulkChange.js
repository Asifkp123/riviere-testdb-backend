const admin = require("./firebase");
const db = admin.firestore();

/**
 * Ported from Dart _mapSCustomerypeQueryToStoredValues
 */
function mapCustomerTypeQueryToStoredValues(customerTypeQuery) {
  const trimmed = (customerTypeQuery || "").trim();
  const lower = trimmed.toLowerCase();

  if (lower === "corporate customer" || lower === "corporatecustomer") {
    return ["CO CORPORATE", "CORPORATE", "salesman"];
  }
  if (lower === "residence customer" || lower === "residencecustomer") {
    return [
      "RESIDANCE",
      "RESIDENCE",
      "Residence",
      "Residence Customer",
      "Residency Customer",
    ];
  }
  if (lower === "watch man" || lower === "watchman") {
    return ["watchman", "Watchman", "WATCH MAN"];
  }
  if (lower === "shop") {
    return ["shop", "Shop", "SHOP"];
  }

  // Fallback: no mapping needed, use as-is.
  return [trimmed];
}

/**
 * Ported from Dart _mapStaffTypeQueryToStoredValues
 */
function mapStaffTypeQueryToStoredValues(staffTypeQuery) {
  const trimmed = (staffTypeQuery || "").trim();
  const lower = trimmed.toLowerCase();

  if (lower === "sales man" || lower === "salesman") {
    return ["Salesman", "Sales Man", "salesman"];
  }
  if (lower === "sales executive" || lower === "salesexecutive") {
    return ["salesexecutive", "sales executive"];
  }
  if (lower === "driver") {
    return ["Driver", "driver"];
  }
  if (lower === "customercare" || lower === "customer care") {
    return ["Customer Care", "customer care"];
  }

  // Fallback: no mapping needed, use as-is.
  return [trimmed];
}

/**
 * Ported from Dart customerStatusSearchMap
 */
const customerStatusSearchMap = {
  "Residence Customer": [
    "residency customer",
    "residence",
    "residance",
    "residence customer",
  ],
  Watchman: ["watchman", "Watchman"],
  Shop: ["shop"],
  "Credit Customer": ["credit"],
  "Corporate Customer": ["corporate customer"],
};

/**
 * Ported from Dart staffNameForCustomerReportFilter.
 *
 * NOTE: the Dart version looks staffIdOrName up against an in-memory
 * `phoneOrderStaffList` (staffId -> staffName, or a name match returned
 * as-is). We don't yet know where that list lives in Firestore on the
 * server side, so this is a best-effort passthrough matching the Dart
 * function's final fallback (`return trimmed`).
 *
 * TODO: once you confirm the staff collection/fields, replace the body
 * below with a real lookup, e.g.:
 *
 *   const snap = await db.collection("STAFF").where("STAFF_ID", "==", trimmed).limit(1).get();
 *   if (!snap.empty) return snap.docs[0].data().STAFF_NAME;
 *   const snap2 = await db.collection("STAFF").where("STAFF_NAME", "==", trimmed).limit(1).get();
 *   if (!snap2.empty) return trimmed;
 *   return trimmed;
 */
async function staffNameForCustomerReportFilter(staffIdOrName) {
  if (!staffIdOrName || staffIdOrName.trim() === "") return null;
  return staffIdOrName.trim();
}

module.exports = async function selectAllCustomersId(req, res) {
  console.log("🔥 API HIT SUCCESS - selectAllCustomersId");

  try {
    const {
      fromWhere,
      fromPetBottle,
      fromPetBottleFoc,
      queryText,
      regionQuery,
      salesExecutiveQuery,
      customerTypeQuery,
      serviceDayQuery,
      statusQuery,
      routeNumber,
      dsrBottlesQuery,
      building,
      buildingNumber,
      location,
      salesManQuery,
      fromDate,
      toDate,
      foc,
      mFoc,
      staffId,
      productQuery,
      customerPrice,
      customerStatus,
      customerVatCategory,
      customerCategory,
      customerType,
      customerLocation,
      customerBuildingName,
      customerBuildingNumber,
      staffTypeQuery,
      section,
    } = req.body;

    // ---- status mapping (mirrors Dart's statusQuery handling) ----
    let mappedStatusQuery = customerStatus;
    if (customerStatus) {
      const trimmed = customerStatus.trim().toLowerCase();
      if (trimmed === "active") mappedStatusQuery = "ACTIVE";
      else if (trimmed === "inactive") mappedStatusQuery = "INACTIVE";
      else if (trimmed === "onvacation" || trimmed === "vacation")
        mappedStatusQuery = "VACATION";
    }

    let query = db.collection("CUSTOMERS");

    // fromWhere
    if (fromWhere === "Existing") {
      query = query.where("CALL_TYPE", "==", "EXISTING CUSTOMER");
    }

    // fromPetBottle
    if (fromPetBottle === "Yes") {
      query = query.where("PET_BOTTLE_CUSTOMER", "==", "YES");
    }

    // fromPetBottleFoc
    if (fromPetBottleFoc === "All") {
      query = query.where("PET_BOTTLE_FOC_COUNT", ">", 0);
    }

    // routeNumber
    if (routeNumber && routeNumber !== "" && routeNumber !== "Route") {
      query = query.where("ROUTE_NUMBER", "==", routeNumber);
    }

    // regionQuery
    if (regionQuery && regionQuery !== "" && regionQuery !== "Region") {
      query = query.where("REGION", "==", regionQuery);
    }

    // addedByName (staffId > salesExecutiveQuery > salesManQuery)
    let staffName = null;
    if (staffId && staffId !== "") {
      staffName = await staffNameForCustomerReportFilter(staffId);
    } else if (
      salesExecutiveQuery &&
      salesExecutiveQuery !== "" &&
      salesExecutiveQuery !== "Sales Executive"
    ) {
      staffName = await staffNameForCustomerReportFilter(salesExecutiveQuery);
    } else if (
      salesManQuery &&
      salesManQuery !== "" &&
      salesManQuery !== "Sales Man"
    ) {
      staffName = await staffNameForCustomerReportFilter(salesManQuery);
    }
    if (staffName != null) {
      query = query.where("ADDED_BY_NAME", "==", staffName);
    }

    // customerTypeQuery -> CUSTOMER_CATEGORY (mapped, possibly multi-value)
    if (
      customerTypeQuery &&
      customerTypeQuery !== "" &&
      customerTypeQuery !== "Customer Type"
    ) {
      const mappedValues = mapCustomerTypeQueryToStoredValues(customerTypeQuery);
      if (mappedValues && mappedValues.length > 0) {
        if (mappedValues.length === 1) {
          query = query.where("CUSTOMER_CATEGORY", "==", mappedValues[0]);
        } else {
          query = query.where("CUSTOMER_CATEGORY", "in", mappedValues.slice(0, 30));
        }
      }
    }

    // serviceDayQuery -> DELIVERY_DAY array-contains
    if (
      serviceDayQuery &&
      serviceDayQuery !== "" &&
      serviceDayQuery !== "Service Day"
    ) {
      query = query.where("DELIVERY_DAY", "array-contains", serviceDayQuery);
    }

    // status -> CUSTOMER_STATUS (mapped)
    if (
      mappedStatusQuery &&
      mappedStatusQuery !== "" &&
      mappedStatusQuery !== "Status"
    ) {
      query = query.where("CUSTOMER_STATUS", "==", mappedStatusQuery);
    }

    // dsrBottlesQuery
    if (dsrBottlesQuery && dsrBottlesQuery !== "") {
      const parsed = Number(dsrBottlesQuery);
      query = query.where(
        "DSR_BOTTLES",
        "==",
        Number.isNaN(parsed) ? dsrBottlesQuery : parsed
      );
    }

    // staffTypeQuery -> ADDED_ADMIN_TYPE (mapped, possibly multi-value)
    if (
      staffTypeQuery &&
      staffTypeQuery !== "" &&
      staffTypeQuery !== "Staff Type"
    ) {
      const mappedValues = mapStaffTypeQueryToStoredValues(staffTypeQuery);
      if (mappedValues && mappedValues.length > 0) {
        if (mappedValues.length === 1) {
          query = query.where("ADDED_ADMIN_TYPE", "==", mappedValues[0]);
        } else {
          query = query.where("ADDED_ADMIN_TYPE", "in", mappedValues.slice(0, 30));
        }
      }
    }

    // customerLocation -> LOCATION (fixed: use customerLocation for both gate and value)
    if (
      location &&
      location !== "" &&
      location !== "All" &&
      location !== "Location"
    ) {
      query = query.where("LOCATION", "==", location);
    }

    // customerPrice
    if (customerPrice && customerPrice !== "") {
      const parsedPrice = parseFloat(customerPrice);
      if (!Number.isNaN(parsedPrice)) {
        query = query.where("CUSTOMER_PRICE", "==", parsedPrice);
      }
    }

    // customerVatCategory
    if (customerVatCategory && customerVatCategory !== "") {
      query = query.where("CUSTOMER_TAX_CATEGORY", "==", customerVatCategory);
    }

    // section
    if (section && section !== "") {
      query = query.where("SECTION", "==", section);
    }

    // building
    if (
      building &&
      building !== "" &&
      building !== "Building Name" &&
      building !== "All"
    ) {
      query = query.where("BUILDING_NAME", "==", building);
    }

    // buildingNumber
    if (
      buildingNumber &&
      buildingNumber !== "" &&
      buildingNumber !== "Building Number" &&
      buildingNumber !== "All"
    ) {
      query = query.where("BUILDING_NUMBER", "==", buildingNumber);
    }

    // customerType booleans
    if (customerType === "Pet Bottle Customer") {
      query = query.where("PET_BOTTLE_CUSTOMER", "==", "YES");
    }
    if (customerType === "Credit Customer") {
      query = query.where("CREDIT_CUSTOMER", "==", "YES");
    }
    if (customerType === "One Time Customer") {
      query = query.where("ONE_TIME_CUSTOMER", "==", "YES");
    }

    // customerCategory -> CUSTOMER_CATEGORY_LOWERCASE whereIn keyword map
    if (customerCategory && customerCategory !== "") {
      const keywords = customerStatusSearchMap[customerCategory] || [];
      if (keywords.length > 0) {
        query = query.where(
          "CUSTOMER_CATEGORY_LOWERCASE",
          "in",
          keywords.slice(0, 30)
        );
      }
    }

    // date range (Timestamp, to match how Dart writes ADDED_DATE)
    if (fromDate && toDate) {
      const fromD = new Date(fromDate);
      const toD = new Date(toDate);

      const startOfDay = new Date(
        fromD.getFullYear(),
        fromD.getMonth(),
        fromD.getDate(),
        0,
        0,
        0
      );
      const endOfDay = new Date(
        toD.getFullYear(),
        toD.getMonth(),
        toD.getDate(),
        23,
        59,
        59,
        999
      );

      query = query
        .where("ADDED_DATE", ">=", admin.firestore.Timestamp.fromDate(startOfDay))
        .where("ADDED_DATE", "<=", admin.firestore.Timestamp.fromDate(endOfDay));
    }

    query = query.orderBy("ADDED_DATE", "desc");

    const snapshot = await query.get();

    const selectedBulkCustomerListIndex = snapshot.docs.map((doc) => doc.id);
    const totalPossibleDocCount = selectedBulkCustomerListIndex.length;

    console.log(`=======${totalPossibleDocCount} customer selected`);

    return res.status(200).json({
      success: true,
      totalPossibleDocCount,
      selectedBulkCustomerListIndex,
    });
  } catch (e) {
    console.error(e);
    console.error(e.stack);
    return res.status(500).json({ error: e.message });
  }
};