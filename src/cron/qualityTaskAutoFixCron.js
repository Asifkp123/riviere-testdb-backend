const admin = require("../firebase");

let isFixInProgress = false;

/**
 * Checks if a Quality or Replacement task has been assigned to a route / handled by Sales Manager
 * but has CALL_TYPE_STATUS == 'REQUESTED' or 'PENDING'.
 */
function isQualityTaskNeedingApproval(data) {
  if (!data) return false;

  const callType = String(data.CALL_TYPE || "").trim().toLowerCase();
  const mainIssue = String(data.MAIN_ISSUE || "").trim().toLowerCase();
  const subIssue = String(data.SUB_ISSUE || "").trim().toLowerCase();
  const complaintTypes = String(data.COMPLAINT_TYPES || "").trim().toLowerCase();

  const isQualityOrReplacement =
    callType === "quality" ||
    callType === "replacement" ||
    mainIssue === "quality" ||
    mainIssue === "replacement" ||
    subIssue.includes("quality") ||
    complaintTypes.includes("quality") ||
    complaintTypes.includes("replacement");

  if (!isQualityOrReplacement) return false;

  const callTypeStatus = String(data.CALL_TYPE_STATUS || "").trim().toUpperCase();
  const calledStatus = String(data.CALLED_STATUS || "").trim().toUpperCase();
  const isCompleted = data.IS__TASK_COMPLETED === true || calledStatus === "COMPLETED";

  // Already completed or already approved -> nothing to fix
  if (isCompleted || callTypeStatus === "APPROVED") {
    return false;
  }

  // Check if assigned to Route or handled by Sales Manager
  const assignedTo = String(data.ASSIGNED_TO || "").trim();
  const assignedRoute = String(data.ASSIGNED_ROUTE || "").trim();
  const assignedBy = String(data.ASSIGNED_BY || "").trim().toLowerCase();
  const requestedTypeName = String(data.REQUESTED_TYPE_NAME || "").trim().toLowerCase();
  const role = String(data.ROLE || "").trim().toLowerCase();

  const hasRoute = assignedRoute !== "" && assignedRoute !== "0" && assignedRoute !== "-";
  const isAssignedBySM =
    assignedBy.includes("sales manager") ||
    requestedTypeName.includes("sales manager") ||
    role.includes("sales manager") ||
    Boolean(data.SALES_MANAGER_ID);

  return (
    (hasRoute || assignedTo === "Route" || isAssignedBySM) &&
    (callTypeStatus === "REQUESTED" || callTypeStatus === "PENDING" || callTypeStatus === "")
  );
}

/**
 * Atomically marks the task as APPROVED across collections
 */
async function fixQualityTask(docId, data) {
  const db = admin.firestore();
  const activeLogId = String(data.ACTIVE_LOG_ID || "");
  const targetIds = new Set([docId]);
  if (activeLogId) targetIds.add(activeLogId);

  const updateData = {
    CALL_TYPE_STATUS: "APPROVED",
    APPROVED_STATUS: "APPROVED",
    APK_AUTO_APPROVED_AT: admin.firestore.FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  for (const id of targetIds) {
    if (id) {
      batch.set(db.collection("CUSTOMER_CARE_LOGS").doc(id), updateData, { merge: true });
      batch.set(db.collection("CUSTOMER_LOGS").doc(id), updateData, { merge: true });
      batch.set(db.collection("SERVICE_REQUEST").doc(id), updateData, { merge: true });
    }
  }

  await batch.commit();
  console.log(
    `[QUALITY AUTO-FIX] ✅ Auto-approved Quality/Replacement task #${docId} (Route: ${data.ASSIGNED_ROUTE || "N/A"}) -> Visible & clickable in Salesman APK`
  );
}

/**
 * Scans Firestore on startup for any existing Quality tasks needing approval
 */
async function executeQualityTaskAutoFix(triggerType = "MANUAL_TRIGGER") {
  if (isFixInProgress) return { success: false, message: "Already in progress" };
  isFixInProgress = true;
  const db = admin.firestore();

  try {
    const snap = await db
      .collection("CUSTOMER_CARE_LOGS")
      .where("CALL_TYPE_STATUS", "in", ["REQUESTED", "PENDING"])
      .get();

    let fixedCount = 0;
    for (const doc of snap.docs) {
      const data = doc.data();
      if (isQualityTaskNeedingApproval(data)) {
        await fixQualityTask(doc.id, data);
        fixedCount++;
      }
    }

    if (fixedCount > 0) {
      console.log(`[QUALITY AUTO-FIX: ${triggerType}] 🎉 Fixed ${fixedCount} Quality/Replacement task(s)`);
    } else {
      console.log(`[QUALITY AUTO-FIX: ${triggerType}] ℹ️ No stuck Quality/Replacement tasks found.`);
    }
    return { success: true, fixedCount };
  } catch (err) {
    console.error(`[QUALITY AUTO-FIX: ${triggerType}] ❌ Error:`, err.message);
    return { success: false, error: err.message };
  } finally {
    isFixInProgress = false;
  }
}

/**
 * Real-time Firestore listener
 */
function startQualityTaskAutoFixListener() {
  const db = admin.firestore();
  console.log("🚀 [QUALITY AUTO-FIX] Starting real-time Firestore listener for Quality tasks auto-approval...");

  db.collection("CUSTOMER_CARE_LOGS")
    .where("CALL_TYPE_STATUS", "in", ["REQUESTED", "PENDING"])
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === "added" || change.type === "modified") {
            const data = change.doc.data();
            if (isQualityTaskNeedingApproval(data)) {
              console.log(`[QUALITY AUTO-FIX LISTENER] Detected Quality/Replacement task needing approval: ${change.doc.id}`);
              fixQualityTask(change.doc.id, data).catch((e) =>
                console.error(`[QUALITY AUTO-FIX LISTENER] Error fixing ${change.doc.id}:`, e.message)
              );
            }
          }
        });
      },
      (error) => {
        console.error("❌ [QUALITY AUTO-FIX LISTENER] Error:", error.message);
      }
    );
}

module.exports = {
  isQualityTaskNeedingApproval,
  fixQualityTask,
  executeQualityTaskAutoFix,
  startQualityTaskAutoFixListener,
};
