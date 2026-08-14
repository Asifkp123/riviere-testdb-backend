const admin = require("firebase-admin");

// Helper: yyyy-MM-dd string (matches Flutter's _toIsoDateString logic)
function toIsoDateString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const fetchCashierSettlementReport = async (req, res) => {
  console.log("==================================================");
  console.log("[fetchCashierSettlementReport] START", new Date().toISOString());
  console.log("[fetchCashierSettlementReport] Request body:", JSON.stringify(req.body));

  try {
    const {
      regionId,
      routeNo,
      staffJobRole,
      staffId,
      cashierId,
      startSettlementDate, // "yyyy-MM-dd" or ISO string, optional
      endSettlementDate,   // "yyyy-MM-dd" or ISO string, optional
    } = req.body || {};

    const db = admin.firestore();
    let baseQuery = db.collection("CASHIER_SETTLEMENT");

    const filterableFields = {
      REGION_ID: regionId === "All" || !regionId ? null : regionId,
      ROUTE_NUMBER: routeNo || null,
      STAFF_JOB_ROLE: staffJobRole || null,
      STAFF_ID: staffId || null,
      CASHIER_ID: cashierId || null,
    };

    Object.entries(filterableFields).forEach(([key, value]) => {
      if (value !== null && String(value).trim() !== "") {
        console.log(`[fetchCashierSettlementReport] Applying filter: ${key} = ${value}`);
        baseQuery = baseQuery.where(key, "==", value);
      }
    });

    // ---- Date range (default last 6 months if not provided) ----
    let start, end;
    if (startSettlementDate && endSettlementDate) {
      start = new Date(startSettlementDate);
      start.setHours(0, 0, 0, 0);
      end = new Date(endSettlementDate);
      end.setHours(23, 59, 59, 999);
    } else {
      const now = new Date();
      start = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate(), 0, 0, 0);
      end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    }

    console.log("[fetchCashierSettlementReport] Date range:", start.toISOString(), "to", end.toISOString());

    const startMs = start.getTime();
    const endMs = end.getTime();
    const startStr = toIsoDateString(start);
    const endStr = toIsoDateString(end);

    // --- Variant 1: ADDED_DATE stored as numeric timestamp ---
    const timestampQuery = baseQuery
      .where("ADDED_DATE", ">=", startMs)
      .where("ADDED_DATE", "<=", endMs)
      .limit(100);

    // --- Variant 2: ADDED_DATE stored as ISO string ---
    const stringQuery = baseQuery
      .where("ADDED_DATE", ">=", startStr)
      .where("ADDED_DATE", "<=", endStr)
      .limit(100);

    console.log("[fetchCashierSettlementReport] Running Firestore queries...");
    const [timestampSnap, stringSnap] = await Promise.all([
      timestampQuery.get(),
      stringQuery.get(),
    ]);

    console.log(
      `[fetchCashierSettlementReport] timestampQuery docs: ${timestampSnap.size}, stringQuery docs: ${stringSnap.size}`
    );

    const mergedDocs = {};
    [timestampSnap, stringSnap].forEach((snapshot) => {
      snapshot.docs.forEach((doc) => {
        mergedDocs[doc.id] = { id: doc.id, ...doc.data() };
      });
    });

    const settlementList = Object.values(mergedDocs);

    console.log(`[fetchCashierSettlementReport] Merged unique docs: ${settlementList.length}`);
    console.log("[fetchCashierSettlementReport] SUCCESS. Sending response.");

    return res.status(200).json({
      success: true,
      count: settlementList.length,
      data: settlementList,
    });
  } catch (error) {
    console.error("[fetchCashierSettlementReport] ERROR:", error.message);
    console.error(error.stack);
    return res.status(500).json({
      success: false,
      message: "Error fetching cashier settlement report",
      error: error.message,
    });
  } finally {
    console.log("[fetchCashierSettlementReport] END", new Date().toISOString());
    console.log("==================================================");
  }
};

module.exports = fetchCashierSettlementReport;