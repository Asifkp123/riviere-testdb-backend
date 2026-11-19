const cron = require("node-cron");
const admin = require("../firebase");

const db = admin.firestore ? admin.firestore() : admin.db;

let isResetInProgress = false;

/**
 * Executes daily driver inspection reset:
 * - Finds all active drivers in STAFF_DETAILS (and DRIVERS collection if present)
 * - Updates VEHICLE_INSPECTION = false
 * - Updates INSPECTION_DATE = null
 */
async function executeDriverInspectionReset(triggerType = "SCHEDULED_CRON") {
  if (isResetInProgress) {
    return { success: false, message: "Reset already in progress" };
  }

  isResetInProgress = true;
  let totalUpdated = 0;

  try {
    // 1. Reset active drivers in STAFF_DETAILS (Primary collection for Drivers in Riviere)
    let lastStaffDoc = null;

    while (true) {
      let query = db
        .collection("STAFF_DETAILS")
        .where("STAFF_JOB_ROLE", "in", ["Driver"])
        .where("STATUS", "in", ["ACTIVE"])
        .orderBy(admin.firestore.FieldPath.documentId())
        .limit(400);

      if (lastStaffDoc) {
        query = query.startAfter(lastStaffDoc);
      }

      const snapshot = await query.get();

      if (snapshot.empty) {
        break;
      }

      const batch = db.batch();

      snapshot.docs.forEach((doc) => {
        batch.update(doc.ref, {
          VEHICLE_INSPECTION: false,
          INSPECTION_DATE: null,
        });
      });

      await batch.commit();

      totalUpdated += snapshot.size;
      lastStaffDoc = snapshot.docs[snapshot.docs.length - 1];

      if (snapshot.size < 400) {
        break;
      }
    }

    // 2. Compatibility / Fallback: Reset active drivers in DRIVERS collection if exists
    let lastDriverDoc = null;

    while (true) {
      let query = db
        .collection("DRIVERS")
        .where("STATUS", "in", ["ACTIVE"])
        .orderBy(admin.firestore.FieldPath.documentId())
        .limit(400);

      if (lastDriverDoc) {
        query = query.startAfter(lastDriverDoc);
      }

      const snapshot = await query.get();

      if (snapshot.empty) {
        break;
      }

      const batch = db.batch();

      snapshot.docs.forEach((doc) => {
        batch.update(doc.ref, {
          VEHICLE_INSPECTION: false,
          INSPECTION_DATE: null,
        });
      });

      await batch.commit();

      totalUpdated += snapshot.size;
      lastDriverDoc = snapshot.docs[snapshot.docs.length - 1];

      if (snapshot.size < 400) {
        break;
      }
    }

    const mem = process.memoryUsage();
    console.log("good morning");
    console.log("Updated doc count:", totalUpdated);
    console.log(`Memory used: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB (RSS: ${(mem.rss / 1024 / 1024).toFixed(2)} MB)`);

    return { success: true, totalUpdated };
  } catch (error) {
    console.error("Reset failed:", error);
    return { success: false, error: error.message };
  } finally {
    isResetInProgress = false;
  }
}
let scheduledTask = null;

function startDriverInspectionResetCron() {
  if (!scheduledTask) {
    scheduledTask = cron.schedule(
   "1 0 * * *",
      async () => {
        await executeDriverInspectionReset("SCHEDULED_CRON");
      },
      {
        scheduled: true,
        timezone: "Asia/Dubai",
      }
    );
  }
  return scheduledTask;
}

startDriverInspectionResetCron.startDriverInspectionResetCron = startDriverInspectionResetCron;
startDriverInspectionResetCron.executeDriverInspectionReset = executeDriverInspectionReset;
startDriverInspectionResetCron.scheduledTask = scheduledTask;

module.exports = startDriverInspectionResetCron;
module.exports.startDriverInspectionResetCron = startDriverInspectionResetCron;
module.exports.executeDriverInspectionReset = executeDriverInspectionReset;
module.exports.scheduledTask = scheduledTask;
