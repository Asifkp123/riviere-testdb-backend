const admin = require("firebase-admin");

// Helper: create start/end of day
function getStartOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function getEndOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

const fetchCreditSettlementGm = async (req, res) => {
  console.log("==================================================");
  console.log("[fetchCreditSettlementGm] START", new Date().toISOString());
  console.log("[fetchCreditSettlementGm] Request body:", JSON.stringify(req.body));

  try {
    const {
      regionId,
      routeNo,
      staffJobRole,
      staffId,
      cashierId,
      startSettlementDate, // "yyyy-MM-dd" or ISO
      endSettlementDate,   // "yyyy-MM-dd" or ISO
    } = req.body || {};

    const db = admin.firestore();

    // Base query + always filter TYPE = SETTLED
    let query = db
      .collection("CREDIT_SETTLEMENT")
      .where("TYPE", "==", "SETTLED");

    // Optional filters
    const filterableFields = {
      REGION_ID: regionId === "All" || !regionId ? null : regionId,
      STAFF_ROUTE: routeNo || null,
      STAFF_JOB_ROLE: staffJobRole || null,
      STAFF_ID: staffId || null,
      CASHIER_ID: cashierId || null,
    };

    Object.entries(filterableFields).forEach(([key, value]) => {
      if (value !== null && String(value).trim() !== "") {
        console.log(`[fetchCreditSettlementGm] Applying filter: ${key} = ${value}`);
        query = query.where(key, "==", value);
      }
    });

    // ---- Date range ----
    // If both dates provided → filter on SETTLEMENT_DATE
    // Else → default to TODAY only on ADDED_DATE
    if (startSettlementDate && endSettlementDate) {
      const start = getStartOfDay(startSettlementDate);
      const end = getEndOfDay(endSettlementDate);

      console.log(
        "[fetchCreditSettlementGm] Using SETTLEMENT_DATE range:",
        start.toISOString(),
        "→",
        end.toISOString()
      );

      query = query
        .where("SETTLEMENT_DATE", ">=", admin.firestore.Timestamp.fromDate(start))
        .where("SETTLEMENT_DATE", "<=", admin.firestore.Timestamp.fromDate(end));
    } else {
      const now = new Date();
      const todayStart = getStartOfDay(now);
      const todayEnd = getEndOfDay(now);

      console.log(
        "[fetchCreditSettlementGm] Default TODAY on ADDED_DATE:",
        todayStart.toISOString(),
        "→",
        todayEnd.toISOString()
      );

      query = query
        .where("ADDED_DATE", ">=", admin.firestore.Timestamp.fromDate(todayStart))
        .where("ADDED_DATE", "<=", admin.firestore.Timestamp.fromDate(todayEnd));
    }

    // Limit
    query = query.limit(100);

    console.log("[fetchCreditSettlementGm] Running Firestore query...");
    const snapshot = await query.get();

    const settlementList = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    console.log(`[fetchCreditSettlementGm] Found ${settlementList.length} docs`);
    console.log("[fetchCreditSettlementGm] SUCCESS");

    return res.status(200).json({
      success: true,
      count: settlementList.length,
      data: settlementList,
    });
  } catch (error) {
    console.error("[fetchCreditSettlementGm] ERROR:", error.message);
    console.error(error.stack);
    return res.status(500).json({
      success: false,
      message: "Error fetching credit settlement report",
      error: error.message,
    });
  } finally {
    console.log("[fetchCreditSettlementGm] END", new Date().toISOString());
    console.log("==================================================");
  }
};

module.exports = fetchCreditSettlementGm;