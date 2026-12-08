const admin = require("./firebase");
const db = admin.firestore();
const { bigquery } = require("./bigquery");
const todayDeliveryOverviewFirestore = require("./today_delivery_overview");

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_PHONE_ORDERS = `\`${BQ_PROJECT}.PHONE_ORDERS.PHONE_ORDERS_raw_changelog\``;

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
 * @param {Object} [options]
 * @param {boolean} [options.includeRouteProgress]
 */
async function todayDeliveryOverviewBigQuery(regionId, startDate, endDate, options = {}) {
  const includeRouteProgress = Boolean(options.includeRouteProgress);
  if (!regionId || !startDate || !endDate) {
    throw new Error("regionId, startDate and endDate are required");
  }

  const startTime = Date.now();

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid date format");
  }

  // Prefer explicit client local-timezone bounds/weekday so server UTC TZ cannot skew day boundaries
  const pad = (n) => String(n).padStart(2, "0");
  const fallbackStartDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  const fallbackEndDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;

  const today =
    typeof options.today === "string" && options.today.trim().length > 0
      ? options.today.trim()
      : start.toLocaleDateString("en-US", { weekday: "long" });

  const startDateStr =
    typeof options.startDateStr === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.startDateStr)
      ? options.startDateStr
      : fallbackStartDateStr;
  const endDateStr =
    typeof options.endDateStr === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.endDateStr)
      ? options.endDateStr
      : fallbackEndDateStr;

  const startOfDay =
    typeof options.startOfDay === "string" && options.startOfDay.trim().length > 0
      ? options.startOfDay.trim()
      : `${startDateStr} 00:00:00`;
  const endOfDay =
    typeof options.endOfDay === "string" && options.endOfDay.trim().length > 0
      ? options.endOfDay.trim()
      : `${endDateStr} 23:59:59`;

  const parsedStartMillis = Date.parse(`${startDateStr}T00:00:00.000Z`);
  const parsedEndMillis = Date.parse(`${endDateStr}T23:59:59.000Z`);
  const startMillis = Number.isFinite(parsedStartMillis) ? parsedStartMillis : start.getTime();
  const endMillis = Number.isFinite(parsedEndMillis) ? parsedEndMillis : end.getTime();

  // Resolve region ID and name (works whether caller passes ID or Name)
  const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(regionId);
  const effectiveRegionId = resolvedRegionId || regionId;

  // BigQuery Unified Query for Bills and Phone Orders (strictly matches Firestore dual Timestamp+String query semantics)
  const bqQuery = `
    WITH bills_data AS (
      SELECT
        'BILL' AS doc_type,
        document_id,
        COALESCE(JSON_VALUE(raw_data, '$.STATUS'), '') AS STATUS,
        COALESCE(JSON_VALUE(raw_data, '$.CUSTOMER_ID'), '') AS CUSTOMER_ID,
        SAFE_CAST(JSON_VALUE(raw_data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64) AS FILLED_FIVE_GALLON_BOTTLE,
        SAFE_CAST(JSON_VALUE(raw_data, '$.DSR_BOTTLES') AS FLOAT64) AS DSR_BOTTLES,
        SAFE_CAST(JSON_VALUE(raw_data, '$.FOC_BOTTLES') AS FLOAT64) AS FOC_BOTTLES,
        SAFE_CAST(JSON_VALUE(raw_data, '$.M_FOC_BOTTLES') AS FLOAT64) AS M_FOC_BOTTLES,
        COALESCE(JSON_VALUE(raw_data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(raw_data, '$.BUILDING_ID'), '') AS BUILDING_ID,
        COALESCE(JSON_VALUE(raw_data, '$.ROUTE_NUMBER'), JSON_VALUE(raw_data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(raw_data, '$.CANCELLATION_TYPE'), '') AS CANCELLATION_TYPE,
        COALESCE(JSON_VALUE(raw_data, '$.FROM_WHERE'), JSON_VALUE(raw_data, '$.fromWhere'), '') AS FROM_WHERE,
        COALESCE(JSON_VALUE(raw_data, '$.PHONE_ORDER_ID'), JSON_VALUE(raw_data, '$.phoneOrderId'), JSON_VALUE(raw_data, '$.PHONEORDER_ID'), '') AS PHONE_ORDER_ID,
        COALESCE(JSON_VALUE(raw_data, '$.ORDER_TYPE'), JSON_VALUE(raw_data, '$.orderType'), JSON_VALUE(raw_data, '$.TYPE'), '') AS ORDER_TYPE,
        COALESCE(SAFE_CAST(COALESCE(JSON_VALUE(raw_data, '$.IS_PHONE_ORDER'), JSON_VALUE(raw_data, '$.isPhoneOrder'), JSON_VALUE(raw_data, '$.is_phone_order')) AS BOOL), false) AS IS_PHONE_ORDER,
        COALESCE(JSON_VALUE(raw_data, '$.CALL_TYPE'), JSON_VALUE(raw_data, '$.callType'), JSON_VALUE(raw_data, '$.TICKET_CALL_TYPE'), '') AS CALL_TYPE,
        COALESCE(JSON_VALUE(raw_data, '$.FROM_SHIFT_LOCATION'), JSON_VALUE(raw_data, '$.fromShiftLocation'), '') AS FROM_SHIFT_LOCATION,
        COALESCE(SAFE_CAST(COALESCE(JSON_VALUE(raw_data, '$.IS_SHIFT_LOCATION'), JSON_VALUE(raw_data, '$.isShiftLocation'), JSON_VALUE(raw_data, '$.is_shift_location')) AS BOOL), false) AS IS_SHIFT_LOCATION,
        COALESCE(SAFE_CAST(COALESCE(JSON_VALUE(raw_data, '$.IS_SHIFTED'), JSON_VALUE(raw_data, '$.isShifted'), JSON_VALUE(raw_data, '$.is_shifted')) AS BOOL), false) AS IS_SHIFTED,
        '' AS PHONE_ORDER_STATUS,
        COALESCE(JSON_VALUE(raw_data, '$.ADDED_BY_DATE'), '') AS sort_str,
        COALESCE(
          SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000
          + CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._nanoseconds') AS INT64), 0) / 1000000) AS INT64),
          -1
        ) AS sort_ts_millis
      FROM ${T_BILLS}
      WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                          AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
        AND JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
        AND (
          (
            JSON_VALUE(raw_data, '$.ADDED_BY_DATE') IS NOT NULL
            AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') >= @startOfDay
            AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') <= @endOfDay
          )
          OR (
            JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') IS NOT NULL
            AND (
              SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000
              + CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._nanoseconds') AS INT64), 0) / 1000000) AS INT64)
            ) >= @startMillis
            AND (
              SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000
              + CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._nanoseconds') AS INT64), 0) / 1000000) AS INT64)
            ) <= @endMillis
          )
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
    ),
    phone_data AS (
      SELECT
        'PHONE_ORDER' AS doc_type,
        document_id,
        '' AS STATUS,
        '' AS CUSTOMER_ID,
        CAST(NULL AS FLOAT64) AS FILLED_FIVE_GALLON_BOTTLE,
        CAST(NULL AS FLOAT64) AS DSR_BOTTLES,
        CAST(NULL AS FLOAT64) AS FOC_BOTTLES,
        CAST(NULL AS FLOAT64) AS M_FOC_BOTTLES,
        '' AS BUILDING_NAME,
        '' AS BUILDING_ID,
        '' AS ROUTE_NUMBER,
        '' AS CANCELLATION_TYPE,
        '' AS FROM_WHERE,
        '' AS PHONE_ORDER_ID,
        '' AS ORDER_TYPE,
        false AS IS_PHONE_ORDER,
        '' AS CALL_TYPE,
        '' AS FROM_SHIFT_LOCATION,
        false AS IS_SHIFT_LOCATION,
        false AS IS_SHIFTED,
        COALESCE(JSON_VALUE(data, '$.PHONE_ORDER_STATUS'), '') AS PHONE_ORDER_STATUS,
        '' AS sort_str,
        -1 AS sort_ts_millis
      FROM latest_phone_orders
      WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND (
          (
            JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL
            AND JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay
            AND JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay
          )
          OR (
            JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL
            AND (
              SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000
              + CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._nanoseconds') AS INT64), 0) / 1000000) AS INT64)
            ) >= @startMillis
            AND (
              SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000
              + CAST(FLOOR(COALESCE(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._nanoseconds') AS INT64), 0) / 1000000) AS INT64)
            ) <= @endMillis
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
    },
  };

  const custSelectFields = [
    "DELIVERY_DAY",
    "CUSTOMER_STATUS",
    "REGION_ID",
    "BUILDING_ID",
    "CUSTOMER_ID",
    "ROUTE_NUMBER",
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

    // Execute BigQuery and Firestore Customer (+ optional Routes) fetch concurrently (with field projection)
    const [bqResult, customersSnap, routesSnap] = await Promise.all([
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
      includeRouteProgress
        ? db
            .collection("ROUTES")
            .select("ROUTE_NO", "ROUTE_NUMBER")
            .where("REGION_ID", "==", effectiveRegionId)
            .get()
        : Promise.resolve(null),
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

    // Match Firestore billSnapTS (ADDED_BY_DATE ASC) + billSnapStr (ADDED_BY_DATE ASC) iteration order
    // so multi-bill unscheduled customers pick the same initial DSR_BOTTLES as Firestore.
    billRows.sort((a, b) => {
      const aHasTs = Number(a.sort_ts_millis) >= 0;
      const bHasTs = Number(b.sort_ts_millis) >= 0;
      if (aHasTs && !bHasTs) return -1;
      if (!aHasTs && bHasTs) return 1;
      if (aHasTs && bHasTs) {
        const diff = Number(a.sort_ts_millis) - Number(b.sort_ts_millis);
        if (diff !== 0) return diff;
      } else {
        const aStr = String(a.sort_str || "");
        const bStr = String(b.sort_str || "");
        if (aStr < bStr) return -1;
        if (aStr > bStr) return 1;
      }
      return String(a.document_id || "").localeCompare(String(b.document_id || ""));
    });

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
          ROUTE_NUMBER: r.ROUTE_NUMBER || "",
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

    let routeProgressBars;
    if (includeRouteProgress && routesSnap) {
      const routeStatsMap = new Map();
      Object.entries(custById).forEach(([custId, cust]) => {
        const rNo = String(cust?.ROUTE_NUMBER || "").trim();
        if (!rNo) return;
        let stats = routeStatsMap.get(rNo);
        if (!stats) {
          stats = { total: 0, deliveredCount: 0, cancelledCount: 0 };
          routeStatsMap.set(rNo, stats);
        }
        stats.total += 1;
        if (completedCustIds.has(custId)) {
          stats.deliveredCount += 1;
        } else if (cancelledCustIds.has(custId)) {
          stats.cancelledCount += 1;
        }
      });

      routeProgressBars = routesSnap.docs.map((routeDoc) => {
        const rData = routeDoc.data() || {};
        const routeNumber =
          rData.ROUTE_NO != null
            ? String(rData.ROUTE_NO)
            : String(rData.ROUTE_NUMBER || "");
        const stats = routeStatsMap.get(routeNumber.trim()) || {
          total: 0,
          deliveredCount: 0,
          cancelledCount: 0,
        };
        const deliveredCount = stats.deliveredCount;
        const cancelledCount = stats.cancelledCount;
        const pendingCount = Math.max(
          0,
          stats.total - (deliveredCount + cancelledCount)
        );
        const totalCount = deliveredCount + cancelledCount + pendingCount;
        const flex1 =
          totalCount > 0 ? Math.trunc((deliveredCount * 100) / totalCount) : 0;
        const flex2 =
          totalCount > 0 ? Math.trunc((cancelledCount * 100) / totalCount) : 0;
        const flex3 =
          totalCount > 0 ? Math.trunc((pendingCount * 100) / totalCount) : 0;

        return {
          deliveredCount,
          cancelledCount,
          pendingCount,
          flex1,
          flex2,
          flex3,
          routeNumber,
          total: stats.total,
        };
      });
    }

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
      ...(includeRouteProgress ? { routeProgressBars: routeProgressBars || [] } : {}),
    };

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
    if (includeRouteProgress) {
      return { ...fallbackResult, routeProgressBars: [] };
    }
    return fallbackResult;
  }
}

module.exports = todayDeliveryOverviewBigQuery;

