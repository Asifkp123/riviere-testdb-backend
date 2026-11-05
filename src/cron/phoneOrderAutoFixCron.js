const cron = require("node-cron");
const admin = require("../firebase");

let isFixInProgress = false;

/**
 * Checks if a Phone Order is stuck or in a state that breaks visibility in the APK:
 * 1. PHONE_ORDER_STATUS is REASSIGN (invisible in older APK Cancelled tab)
 * 2. CALL_TYPE_STATUS is REASSIGN (stuck in active route queue)
 * 3. ACKNOWLEDGMENT_STATUS is REJECTED (showing as rejected)
 */
function isOrderStuck(data) {
  if (!data) return false;
  const callTypeStatus = String(data.CALL_TYPE_STATUS || "").toUpperCase();
  const phoneOrderStatus = String(data.PHONE_ORDER_STATUS || "").toUpperCase();
  const ackStatus = String(data.ACKNOWLEDGMENT_STATUS || "").toUpperCase();
  const isCompleted = data.IS__TASK_COMPLETED === true;

  if (isCompleted && phoneOrderStatus === "CANCELLED" && ackStatus !== "REJECTED") {
    return false;
  }

  return (
    phoneOrderStatus === "REASSIGN" ||
    callTypeStatus === "REASSIGN" ||
    ackStatus === "REJECTED"
  );
}

/**
 * Automatically fixes a stuck order in Firestore:
 * - Updates PHONE_ORDERS to CANCELLED and ACCEPTED
 * - Updates CUSTOMER_CARE_LOGS and CUSTOMER_LOGS to CANCELLED and ACCEPTED
 * - Deletes from CUSTOMER_CARE_PENDING_TASKS
 */
async function fixStuckOrder(docId, data) {
  const db = admin.firestore();
  const activeLogId = String(data.ACTIVE_LOG_ID || "");
  const phoneOrderId = String(data.PHONE_ORDER_ID || docId);

  // Format cancelled date
  const now = new Date();
  let cancelledDate = String(data.CANCELLED_DATE || "");
  if (!cancelledDate || cancelledDate === "null") {
    const pad = (n) => String(n).padStart(2, "0");
    const dateStr = String(data.DATE || "");
    const baseDate =
      dateStr && dateStr !== "null"
        ? dateStr
        : `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    cancelledDate = `${baseDate} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  } else if (cancelledDate.length === 10) {
    cancelledDate = `${cancelledDate} 12:00:00`;
  }

  const phoneOrderUpdateData = {
    PHONE_ORDER_STATUS: "CANCELLED",
    STATUS: "CANCELLED",
    DELIVERY_STATUS: "CANCELLED",
    CALL_TYPE_STATUS: "CANCELLED",
    ACKNOWLEDGMENT_STATUS: "ACCEPTED",
    CANCELLED_ORDER_STATUS: data.CANCELLATION_TYPE || "Cancelled",
    CANCELLED_DATE: cancelledDate,
    IS__TASK_COMPLETED: true,
    APK_FIXED_AT: admin.firestore.FieldValue.serverTimestamp(),
  };

  const careLogUpdateData = {
    CALL_TYPE_STATUS: "CANCELLED",
    STATUS: "CANCELLED",
    PHONE_ORDER_STATUS: "CANCELLED",
    DELIVERY_STATUS: "CANCELLED",
    ACKNOWLEDGMENT_STATUS: "ACCEPTED",
    CALLED_STATUS: "Completed",
    IS__TASK_COMPLETED: true,
    APK_FIXED_AT: admin.firestore.FieldValue.serverTimestamp(),
  };

  const batch = db.batch();

  // 1. Target PHONE_ORDERS
  const targetPhoneOrderIds = new Set([phoneOrderId, docId]);
  if (activeLogId) targetPhoneOrderIds.add(activeLogId);

  for (const id of targetPhoneOrderIds) {
    if (id) {
      batch.set(db.collection("PHONE_ORDERS").doc(id), phoneOrderUpdateData, { merge: true });
    }
  }

  // 2. Target CUSTOMER_CARE_LOGS & CUSTOMER_LOGS & CUSTOMER_CARE_PENDING_TASKS
  const targetLogIds = new Set([docId]);
  if (activeLogId) targetLogIds.add(activeLogId);
  if (phoneOrderId) targetLogIds.add(phoneOrderId);

  for (const id of targetLogIds) {
    if (id) {
      batch.set(db.collection("CUSTOMER_CARE_LOGS").doc(id), careLogUpdateData, { merge: true });
      batch.set(db.collection("CUSTOMER_LOGS").doc(id), careLogUpdateData, { merge: true });
      batch.delete(db.collection("CUSTOMER_CARE_PENDING_TASKS").doc(id));
    }
  }

  await batch.commit();
  console.log(`[AUTO-FIX] ✅ Fixed Phone Order #${data.ORDER_NUMBER || docId} (${docId}) -> Visible in APK Cancelled tab`);
}

/**
 * Scans Firestore and fixes any stuck Phone Orders
 */
async function executePhoneOrderAutoFix(triggerType = "MANUAL_TRIGGER") {
  if (isFixInProgress) {
    console.log(`⚠️ [AUTO-FIX: ${triggerType}] Fix already in progress. Skipping duplicate.`);
    return { success: false, message: "Already in progress" };
  }

  isFixInProgress = true;
  const startTime = Date.now();
  const db = admin.firestore();

  try {
    const [careLogsSnap, phoneOrdersReassignSnap, phoneOrdersRejectedSnap] = await Promise.all([
      db.collection("CUSTOMER_CARE_LOGS")
        .where("CALL_TYPE", "==", "PHONEORDER")
        .where("CALL_TYPE_STATUS", "==", "REASSIGN")
        .get(),
      db.collection("PHONE_ORDERS")
        .where("PHONE_ORDER_STATUS", "==", "REASSIGN")
        .get(),
      db.collection("PHONE_ORDERS")
        .where("ACKNOWLEDGMENT_STATUS", "==", "REJECTED")
        .get(),
    ]);

    const stuckMap = new Map();

    careLogsSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (isOrderStuck(data)) stuckMap.set(doc.id, data);
    });

    phoneOrdersReassignSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (isOrderStuck(data)) stuckMap.set(doc.id, data);
    });

    phoneOrdersRejectedSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (isOrderStuck(data)) stuckMap.set(doc.id, data);
    });

    if (stuckMap.size === 0) {
      return { success: true, fixedCount: 0, message: "No stuck orders found." };
    }

    console.log(`[AUTO-FIX: ${triggerType}] 🔍 Found ${stuckMap.size} order(s) needing auto-fix. Processing...`);

    let fixedCount = 0;
    for (const [docId, data] of stuckMap.entries()) {
      try {
        await fixStuckOrder(docId, data);
        fixedCount++;
      } catch (err) {
        console.error(`[AUTO-FIX] ❌ Failed to fix ${docId}:`, err.message);
      }
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[AUTO-FIX: ${triggerType}] 🎉 Finished fixing ${fixedCount} order(s) in ${duration}s!`);
    return { success: true, fixedCount, durationSeconds: duration };
  } catch (error) {
    console.error(`[AUTO-FIX: ${triggerType}] ❌ Error:`, error.message);
    return { success: false, error: error.message };
  } finally {
    isFixInProgress = false;
  }
}

/**
 * Real-time listener: instantly fixes stuck orders as soon as they are modified in Firestore
 */
function startPhoneOrderAutoFixListener() {
  const db = admin.firestore();
  console.log("🚀 [AUTO-FIX] Starting real-time Firestore listeners for Phone Orders auto-fix...");

  // 1. Listen for CUSTOMER_CARE_LOGS with CALL_TYPE_STATUS == REASSIGN
  db.collection("CUSTOMER_CARE_LOGS")
    .where("CALL_TYPE", "==", "PHONEORDER")
    .where("CALL_TYPE_STATUS", "==", "REASSIGN")
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === "added" || change.type === "modified") {
            const data = change.doc.data();
            if (isOrderStuck(data)) {
              console.log(`[AUTO-FIX LISTENER] Detected stuck order in CUSTOMER_CARE_LOGS: ${change.doc.id}`);
              fixStuckOrder(change.doc.id, data).catch((e) =>
                console.error(`[AUTO-FIX LISTENER] Error fixing ${change.doc.id}:`, e.message)
              );
            }
          }
        });
      },
      (error) => {
        console.error("❌ [AUTO-FIX LISTENER] CUSTOMER_CARE_LOGS listener error:", error.message);
      }
    );

  // 2. Listen for PHONE_ORDERS with PHONE_ORDER_STATUS == REASSIGN
  db.collection("PHONE_ORDERS")
    .where("PHONE_ORDER_STATUS", "==", "REASSIGN")
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === "added" || change.type === "modified") {
            const data = change.doc.data();
            if (isOrderStuck(data)) {
              console.log(`[AUTO-FIX LISTENER] Detected stuck order in PHONE_ORDERS (REASSIGN): ${change.doc.id}`);
              fixStuckOrder(change.doc.id, data).catch((e) =>
                console.error(`[AUTO-FIX LISTENER] Error fixing ${change.doc.id}:`, e.message)
              );
            }
          }
        });
      },
      (error) => {
        console.error("❌ [AUTO-FIX LISTENER] PHONE_ORDERS REASSIGN listener error:", error.message);
      }
    );

  // 3. Listen for PHONE_ORDERS with ACKNOWLEDGMENT_STATUS == REJECTED
  db.collection("PHONE_ORDERS")
    .where("ACKNOWLEDGMENT_STATUS", "==", "REJECTED")
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === "added" || change.type === "modified") {
            const data = change.doc.data();
            if (isOrderStuck(data)) {
              console.log(`[AUTO-FIX LISTENER] Detected stuck order in PHONE_ORDERS (REJECTED): ${change.doc.id}`);
              fixStuckOrder(change.doc.id, data).catch((e) =>
                console.error(`[AUTO-FIX LISTENER] Error fixing ${change.doc.id}:`, e.message)
              );
            }
          }
        });
      },
      (error) => {
        console.error("❌ [AUTO-FIX LISTENER] PHONE_ORDERS REJECTED listener error:", error.message);
      }
    );
}

// Scheduled safety sweep: runs every 5 minutes to catch any edge cases or missed orders
const scheduledTask = cron.schedule("*/5 * * * *", () => {
  executePhoneOrderAutoFix("SCHEDULED_CRON").catch((e) =>
    console.error("[AUTO-FIX CRON] Error:", e.message)
  );
});

module.exports = {
  executePhoneOrderAutoFix,
  startPhoneOrderAutoFixListener,
  scheduledTask,
};
