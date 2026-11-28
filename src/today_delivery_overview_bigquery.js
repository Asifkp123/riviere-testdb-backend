const admin = require("./firebase");
const db = admin.firestore();
const { bigquery } = require("./bigquery");
const todayDeliveryOverviewFirestore = require("./today_delivery_overview");

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_PHONE_ORDERS = `\`${BQ_PROJECT}.PHONE_ORDERS.PHONE_ORDERS_raw_changelog\``;

// 60-second in-memory LRU cache to eliminate duplicate scans
const overviewCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

function getCachedOverview(key) {
  const entry = overviewCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    overviewCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedOverview(key, data) {
  if (overviewCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = overviewCache.keys().next().value;
    overviewCache.delete(oldestKey);
  }
  overviewCache.set(key, { data, timestamp: Date.now() });
}

// In-memory region cache to resolve regionId <-> regionName
const regionCache = new Map();
let allRegionsLoaded = false;

async function resolveRegion(regionId) {
  if (!regionId || regionId === "All" || regionId === "all") {
    return { regionId: "", regionName: "" };
  }
  const cleanId = String(regionId).trim();
  if (regionCache.has(cleanId)) {
    return regionCache.get(cleanId);
  }

  try {
    if (!allRegionsLoaded) {
      const snap = await db.collection("REGIONS").get();
      snap.docs.forEach((doc) => {
        const data = doc.data() || {};
        const name = (data.REGION_NAME || data.NAME || data.REGION || "").trim();
        const entry = { regionId: doc.id, regionName: name || doc.id };
        regionCache.set(doc.id, entry);
        if (name) {
          regionCache.set(name, entry);
          regionCache.set(name.toLowerCase(), entry);
        }
      });
      allRegionsLoaded = true;
      if (regionCache.has(cleanId)) {
        return regionCache.get(cleanId);
      }
      if (regionCache.has(cleanId.toLowerCase())) {
        return regionCache.get(cleanId.toLowerCase());
      }
    }
  } catch (err) {
    console.warn("⚠️ [todayDeliveryOverviewBigQuery] Region lookup warning for ID:", cleanId, err.message);
  }

  return { regionId: cleanId, regionName: cleanId };
}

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

/**
 * High-Performance Today Delivery Overview via BigQuery
 * Strictly preserves all calculation logic, conditions, filters, status classifications, and return structures.
 *
 * @param {string} regionId
 * @param {string|Date} startDate
 * @param {string|Date} endDate
 */
async function todayDeliveryOverviewBigQuery(regionId, startDate, endDate) {
  if (!regionId || !startDate || !endDate) {
    throw new Error("regionId, startDate and endDate are required");
  }

  const startTime = Date.now();

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid date format");
  }

  const today = start.toLocaleDateString("en-US", {
    weekday: "long",
  });

  const pad = (n) => String(n).padStart(2, "0");
  const startDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  const endDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
  const startOfDay = `${startDateStr} 00:00:00`;
  const endOfDay = `${endDateStr} 23:59:59`;

  const startMillis = start.getTime();
  const endMillis = end.getTime();

  // Cache check
  const cacheKey = `${regionId}_${startDateStr}_${endDateStr}`;
  const cachedData = getCachedOverview(cacheKey);
  if (cachedData) {
    console.log(`⚡ [todayDeliveryOverviewBigQuery] Cache hit for ${cacheKey} (Served in 0ms)`);
    return cachedData;
  }

  // Resolve region ID and name (works whether caller passes ID or Name)
  const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(regionId);
  const effectiveRegionId = resolvedRegionId || regionId;

  // BigQuery Unified Query for Bills and Phone Orders
  const bqQuery = `
    WITH bills_data AS (
      SELECT
        'BILL' AS doc_type,
        document_id,
        STATUS,
        CUSTOMER_ID,
        COALESCE(FILLED_FIVE_GALLON_BOTTLE, 0) AS FILLED_FIVE_GALLON_BOTTLE,
        COALESCE(DSR_BOTTLES, 0) AS DSR_BOTTLES,
        COALESCE(FOC_BOTTLES, 0) AS FOC_BOTTLES,
        COALESCE(M_FOC_BOTTLES, 0) AS M_FOC_BOTTLES,
        BUILDING_NAME,
        COALESCE(JSON_VALUE(raw_data, '$.BUILDING_ID'), '') AS BUILDING_ID,
        COALESCE(JSON_VALUE(raw_data, '$.CANCELLATION_TYPE'), '') AS CANCELLATION_TYPE,
        COALESCE(JSON_VALUE(raw_data, '$.FROM_WHERE'), '') AS FROM_WHERE,
        COALESCE(JSON_VALUE(raw_data, '$.PHONE_ORDER_ID'), '') AS PHONE_ORDER_ID,
        COALESCE(JSON_VALUE(raw_data, '$.ORDER_TYPE'), TYPE, '') AS ORDER_TYPE,
        COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.IS_PHONE_ORDER') AS BOOL), false) AS IS_PHONE_ORDER,
        COALESCE(JSON_VALUE(raw_data, '$.CALL_TYPE'), '') AS CALL_TYPE,
        COALESCE(JSON_VALUE(raw_data, '$.FROM_SHIFT_LOCATION'), '') AS FROM_SHIFT_LOCATION,
        COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.IS_SHIFT_LOCATION') AS BOOL), false) AS IS_SHIFT_LOCATION,
        COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.IS_SHIFTED') AS BOOL), false) AS IS_SHIFTED,
        '' AS PHONE_ORDER_STATUS
      FROM ${T_BILLS}
      WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                          AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
        AND (
          (ADDED_BY_DATE_MILLIS > 0 AND ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
          OR (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
        )
        AND (
          REGION = @resolvedRegionName 
          OR REGION = @regionId 
          OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
        )
    ),
    latest_phone_orders AS (
      SELECT
        document_id,
        data,
        operation,
        timestamp,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
      FROM ${T_PHONE_ORDERS}
      WHERE timestamp >= TIMESTAMP_SUB(TIMESTAMP(@startOfDay), INTERVAL 3 DAY)
    ),
    phone_data AS (
      SELECT
        'PHONE_ORDER' AS doc_type,
        document_id,
        '' AS STATUS,
        '' AS CUSTOMER_ID,
        0 AS FILLED_FIVE_GALLON_BOTTLE,
        0 AS DSR_BOTTLES,
        0 AS FOC_BOTTLES,
        0 AS M_FOC_BOTTLES,
        '' AS BUILDING_NAME,
        '' AS BUILDING_ID,
        '' AS CANCELLATION_TYPE,
        '' AS FROM_WHERE,
        '' AS PHONE_ORDER_ID,
        '' AS ORDER_TYPE,
        false AS IS_PHONE_ORDER,
        '' AS CALL_TYPE,
        '' AS FROM_SHIFT_LOCATION,
        false AS IS_SHIFT_LOCATION,
        false AS IS_SHIFTED,
        COALESCE(JSON_VALUE(data, '$.PHONE_ORDER_STATUS'), '') AS PHONE_ORDER_STATUS
      FROM latest_phone_orders
      WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
        AND (JSON_VALUE(data, '$.REGION_ID') = @regionId OR JSON_VALUE(data, '$.REGION') = @resolvedRegionName)
        AND (
          (SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) >= @startMillis AND SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) <= @endMillis)
          OR (JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay)
          OR (
            COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))
            ) >= TIMESTAMP(@startOfDay)
            AND COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))
            ) <= TIMESTAMP(@endOfDay)
          )
        )
    )
    SELECT * FROM bills_data
    UNION ALL
    SELECT * FROM phone_data
  `;

  const bqOptions = {
    query: bqQuery,
    params: {
      startDateStr,
      endDateStr,
      startOfDay,
      endOfDay,
      startMillis,
      endMillis,
      regionId: effectiveRegionId,
      resolvedRegionName: resolvedRegionName || effectiveRegionId,
    },
  };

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
    "CALL_TYPE",
  ];

  try {
    const bqStartTime = Date.now();

    // Execute BigQuery and Firestore Customer fetch concurrently (with field projection)
    const [bqResult, customersSnap] = await Promise.all([
      (async () => {
        const [dataJob] = await bigquery.createQueryJob(bqOptions);
        const [rows, , dataResp] = await dataJob.getQueryResults();
        const [metadata] = await dataJob.getMetadata();
        return { rows, metadata, dataResp };
      })(),
      db
        .collection("CUSTOMERS")
        .select(...custSelectFields)
        .where("REGION_ID", "==", effectiveRegionId)
        .where("DELIVERY_DAY", "array-contains", today)
        .where("CUSTOMER_STATUS", "==", "ACTIVE")
        .get(),
    ]);

    const bqDuration = Date.now() - bqStartTime;
    const { rows, metadata, dataResp } = bqResult;

    // BigQuery statistics
    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

    // ==============================
    // NODE V8 PROCESSING (EXACT LOGIC PRESERVATION)
    // ==============================
    const processStartTime = Date.now();

    const billRows = [];
    const phoneRows = [];
    for (const r of rows) {
      if (r.doc_type === "BILL") {
        billRows.push(r);
      } else if (r.doc_type === "PHONE_ORDER") {
        phoneRows.push(r);
      }
    }

    // CUSTOMERS MAP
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
    billRows.forEach((r) => {
      if (!r || isPhoneOrderDoc(r)) return;
      const customerId = r.CUSTOMER_ID;
      if (customerId && !custById[customerId]) {
        custById[customerId] = {
          id: customerId,
          CUSTOMER_ID: customerId,
          BUILDING_ID: r.BUILDING_ID || "",
          BUILDING_NAME: r.BUILDING_NAME || "",
          DSR_BOTTLES: r.DSR_BOTTLES ?? r.FILLED_FIVE_GALLON_BOTTLE ?? 0,
        };
      }
    });

    // BILLS CATEGORIZATION
    const completedBills = billRows.filter((b) => {
      return b.STATUS === "COMPLETED" && !isPhoneOrderDoc(b);
    });

    const completedCustIds = new Set(
      completedBills
        .map((b) => b.CUSTOMER_ID)
        .filter((id) => id && String(id).trim().length > 0)
    );

    const cancelledBills = billRows.filter((b) => {
      if (b.STATUS !== "CANCELLED") return false;
      if (isPhoneOrderDoc(b)) return false;
      const custId = b.CUSTOMER_ID;
      return custId && !completedCustIds.has(custId);
    });

    const cancelledCustIds = new Set(
      cancelledBills
        .map((b) => b.CUSTOMER_ID)
        .filter((id) => id && String(id).trim().length > 0)
    );

    const allCompletedBills = billRows.filter(
      (b) => b.STATUS === "COMPLETED"
    );

    const withdrewBills = cancelledBills.filter(
      (b) => (b.CANCELLATION_TYPE || "") !== "Unavailable"
    );

    const unavailableBills = cancelledBills.filter(
      (b) => (b.CANCELLATION_TYPE || "") === "Unavailable"
    );

    const withdrewCustIds = new Set(
      withdrewBills
        .map((b) => b.CUSTOMER_ID)
        .filter((id) => id && String(id).trim().length > 0)
    );

    const unavailableCustIds = new Set(
      unavailableBills
        .map((b) => b.CUSTOMER_ID)
        .filter((id) => id && String(id).trim().length > 0)
    );

    // COUNTS & CALCULATIONS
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

    // Pre-index shifted customer bills: O(M) once instead of O(N * M) nested loop
    const shiftedCompletedCustIds = new Set();
    completedBills.forEach((b) => {
      const data = b.data ? b.data() : b;
      if (!data) return;
      const cid = String(data.CUSTOMER_ID || "");
      if (!cid) return;
      const callType = String(data.CALL_TYPE || data.callType || data.TICKET_CALL_TYPE || "").toUpperCase();
      const fromWhere = String(data.FROM_WHERE || data.fromWhere || "").toUpperCase();
      const orderType = String(data.ORDER_TYPE || data.orderType || data.TYPE || "").toUpperCase();
      const fromShiftLocation = String(data.FROM_SHIFT_LOCATION || data.fromShiftLocation || "").toUpperCase();
      const isShiftLocation = data.IS_SHIFT_LOCATION ?? data.isShiftLocation ?? data.is_shift_location;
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
        shiftedCompletedCustIds.add(cid);
      }
    });

    // Calculate pending bottles per customer
    const customerDeliveredBottles = {};
    completedBills.forEach((b) => {
      if (!b) return;
      const cid = String(b.CUSTOMER_ID || "");
      if (!cid) return;
      const val = b.FILLED_FIVE_GALLON_BOTTLE ?? b.DSR_BOTTLES ?? 0;
      const amt = Number(val) || 0;
      customerDeliveredBottles[cid] = (customerDeliveredBottles[cid] || 0) + amt;
    });

    let pendingBottlesVal = 0;
    Object.values(custById).forEach((e) => {
      const custId = String(e.CUSTOMER_ID || e.id || "");
      if (!custId) return;
      const dsrBottles = Number(e.DSR_BOTTLES) || 0;

      const isShiftedCust =
        e.IS_SHIFTED === true ||
        String(e.IS_SHIFTED || "").toUpperCase() === "YES" ||
        e.IS_SHIFT_LOCATION === true ||
        String(e.IS_SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        String(e.SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        e.IS_LOCATION_SHIFTED === true ||
        String(e.IS_LOCATION_SHIFTED || "").toUpperCase() === "YES" ||
        String(e.WAS_SHIFTED || "").toUpperCase() === "YES" ||
        String(e.FROM_SHIFT_LOCATION || "").toUpperCase() === "YES" ||
        String(e.CALL_TYPE || "").toUpperCase() === "SHIFT_LOCATION" ||
        String(e.CALL_TYPE || "").toUpperCase() === "SHIFT LOCATION";

      const isShifted = isShiftedCust || shiftedCompletedCustIds.has(custId);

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

    // BUILDING OVERVIEW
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

    // PHONE ORDERS
    let completedPhoneOrders = 0;
    let cancelledPhoneOrders = 0;

    phoneRows.forEach((r) => {
      const status = r.PHONE_ORDER_STATUS;
      if (status === "COMPLETED") completedPhoneOrders++;
      if (status === "CANCELLED") cancelledPhoneOrders++;
    });

    const totalPhoneOrders = phoneRows.length;

    // PERCENTAGE
    const smCurrentPercent =
      totalCustomersCount > 0
        ? ((completedCustomersCount + cancelledCustomersCount) /
          totalCustomersCount) *
        100
        : 0;

    // PROGRESS ARRAYS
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

    const processDuration = Date.now() - processStartTime;

    const result = {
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

    setCachedOverview(cacheKey, result);

    // Required Console Logs
    console.log("\n=================== TODAY DELIVERY OVERVIEW SUMMARY ===================");
    console.log(`📍 Region ID            : ${regionId} (${resolvedRegionName || "N/A"})`);
    console.log(`👥 Total Customer Docs   : ${totalCustomersCount}`);
    console.log(`✅ Completed Customers  : ${completedCustomersCount}`);
    console.log(`❌ Cancelled Customers  : ${cancelledCustomersCount} (Withdrew: ${withdrewCustomersCount}, Unavailable: ${unavailableCustomersCount})`);
    console.log(`🍾 Total Bottles Count  : ${totalBottlesCount} (Completed: ${totalCompletedBottlesCount}, Cancelled: ${totalCancelledBottlesCount}, Pending: ${totalPendingBottlesCount})`);
    console.log(`🏢 Total Buildings      : ${totalBuildings} (Delivered: ${totalDelivered}, Pending: ${totalPendingBuilding})`);
    console.log(`📞 Total Phone Orders   : ${totalPhoneOrders} (Completed: ${completedPhoneOrders}, Cancelled: ${cancelledPhoneOrders})`);
    console.log(`📊 Delivery Percentage  : ${smCurrentPercent.toFixed(1)}%`);
    console.log("=======================================================================");

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📍 REGION ID           : ${regionId}`);
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
    console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
    console.log(`📄 Total Result Docs    : ${rows.length}`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");

    return result;
  } catch (error) {
    console.warn("⚠️ [todayDeliveryOverviewBigQuery] BigQuery query failed, falling back to Firestore:", error.message);
    const fallbackResult = await todayDeliveryOverviewFirestore(regionId, startDate, endDate);
    return fallbackResult;
  }
}

module.exports = todayDeliveryOverviewBigQuery;

