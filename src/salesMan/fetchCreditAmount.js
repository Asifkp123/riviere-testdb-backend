const admin = require("../firebase");
const db = admin.firestore();
const { AggregateField } = require("firebase-admin/firestore");

module.exports = async function fetchCreditAmount(req, res) {
  try {
    const { staffId, regionId } = req.body;

    if (!staffId) {
      return res.status(400).json({ error: "staffId required" });
    }

    /// -------- Pendings from CASHIER_SETTLEMENT --------
    let pendingQuery = db.collection("CASHIER_SETTLEMENT")
      .where("STAFF_ID", "==", staffId);
    if (regionId) {
      pendingQuery = pendingQuery.where("REGION_ID", "==", regionId);
    }

    const pendingSnap = await pendingQuery
      .aggregate({ total: AggregateField.sum("PENDING_AMOUNT") })
      .get();
    const pendingAmount = pendingSnap.data().total || 0;

    /// -------- Received from CREDIT_SETTLEMENT --------
    let receivedQuery = db.collection("CREDIT_SETTLEMENT")
      .where("STAFF_ID", "==", staffId);
    if (regionId) {
      receivedQuery = receivedQuery.where("REGION_ID", "==", regionId);
    }

    const receivedSnap = await receivedQuery
      .aggregate({ total: AggregateField.sum("RECEIVED_AMOUNT") })
      .get();
    const receivedAmount = receivedSnap.data().total || 0;

    /// -------- Shortage Taken from CASHIER_SETTLEMENT --------
    const shortageTakenSnap = await db.collection("CASHIER_SETTLEMENT")
      .where("STAFF_ID", "==", staffId)
      .aggregate({ total: AggregateField.sum("SHORTAGE_TAKEN_FROM_EXCESS") })
      .get();
    const shortageTakenAmount = shortageTakenSnap.data().total || 0;

    /// -------- Final Credit (Pending - Received) --------
    const totalCreditAmount = pendingAmount - (receivedAmount + shortageTakenAmount);

    return res.status(200).json({
      totalCreditAmount,
      pendingAmount,
      receivedAmount,
      shortageTakenAmount,
    });
  } catch (err) {
    console.error("fetchCreditAmount error:", err);
    return res.status(500).json({ error: err.message || "internal error" });
  }
};