const cron = require("node-cron");
const admin = require("../firebase");

const db = admin.firestore ? admin.firestore() : admin.db;

let isResetInProgress = false;

/**
 * Helper to get current day and formatted date in UAE timezone (Asia/Dubai)
 * @param {Date} [baseDate=new Date()]
 */
function getUaeDateTimeDetails(baseDate = new Date()) {
  const now = baseDate;

  // UAE Day of week (e.g., "Monday", "Tuesday", "Friday")
  const dayName = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dubai",
    weekday: "long",
  }).format(now);

  // UAE formatted date (e.g., "23/11/2026")
  const formattedDate = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(now);

  return { dayName, formattedDate };
}

/**
 * Helper to get start and end of current day in UAE timezone
 * @param {Date} [baseDate=new Date()]
 */
function getUaeDayTimestamps(baseDate = new Date()) {
  const now = baseDate;
  const uaeDateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const startOfDayUae = new Date(`${uaeDateStr}T00:00:00+04:00`);
  const endOfDayUae = new Date(`${uaeDateStr}T23:59:59.999+04:00`);
  return { startOfDayUae, endOfDayUae, uaeDateStr };
}

/**
 * Acquires a distributed lock for the specified UAE calendar day using a Firestore transaction.
 * Ensures only ONE execution succeeds across multiple Cloud Run instances or concurrent triggers.
 */
async function acquireDailyLock(uaeDateStr, triggerType, options = {}) {
  const { force = false } = options;
  const lockRef = db.collection("CRON_LOCKS").doc(`ROUTE_INSPECTION_RESET_${uaeDateStr}`);

  return await db.runTransaction(async (transaction) => {
    const doc = await transaction.get(lockRef);

    if (doc.exists && !force) {
      const data = doc.data() || {};

      // If already successfully completed for today, block duplicate execution
      if (data.STATUS === "COMPLETED") {
        return {
          acquired: false,
          reason: "ALREADY_COMPLETED",
          message: `Route inspection reset already successfully executed for UAE date ${uaeDateStr}.`,
          lockData: data,
        };
      }

      // If IN_PROGRESS, check for stale lock (> 10 minutes)
      if (data.STATUS === "IN_PROGRESS") {
        const lockedAtMs = data.LOCKED_AT_MS || (data.LOCKED_AT?.toMillis ? data.LOCKED_AT.toMillis() : 0);
        const lockAgeMs = Date.now() - lockedAtMs;
        const STALE_LOCK_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

        if (lockAgeMs < STALE_LOCK_TIMEOUT_MS) {
          return {
            acquired: false,
            reason: "IN_PROGRESS",
            message: `Route inspection reset for ${uaeDateStr} is currently in progress by instance ${data.INSTANCE_ID || "unknown"} (lock age: ${Math.round(lockAgeMs / 1000)}s).`,
            lockData: data,
          };
        }
        console.warn(`⚠️ [Route Inspection Reset] Lock for ${uaeDateStr} was IN_PROGRESS for >10m. Considering stale and taking over lock.`);
      }
    }

    const instanceId = process.env.K_REVISION || process.env.HOSTNAME || `inst_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    transaction.set(
      lockRef,
      {
        DATE: uaeDateStr,
        STATUS: "IN_PROGRESS",
        LOCKED_AT: admin.firestore.FieldValue.serverTimestamp(),
        LOCKED_AT_MS: Date.now(),
        TRIGGER_TYPE: triggerType,
        INSTANCE_ID: instanceId,
        UPDATED_AT: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { acquired: true, instanceId };
  });
}

/**
 * Releases or updates the distributed daily lock status
 */
async function releaseDailyLock(uaeDateStr, status, summary = {}) {
  const lockRef = db.collection("CRON_LOCKS").doc(`ROUTE_INSPECTION_RESET_${uaeDateStr}`);
  const updateData = {
    STATUS: status,
    UPDATED_AT: admin.firestore.FieldValue.serverTimestamp(),
    ...summary,
  };
  if (status === "COMPLETED") {
    updateData.COMPLETED_AT = admin.firestore.FieldValue.serverTimestamp();
    updateData.ERROR = null;
  } else if (status === "FAILED") {
    updateData.FAILED_AT = admin.firestore.FieldValue.serverTimestamp();
  }
  await lockRef.set(updateData, { merge: true });
}

/**
 * Executes daily route inspection reset and pending inspection creation:
 * 1. Acquires a Firestore distributed lock using a transaction for the UAE day (Asia/Dubai).
 * 2. Pre-fetches today's DAILY_ROUTE_INSPECTION records to preserve existing driver progress.
 * 3. Resets VEHICLE_INSPECTION = false and INSPECTION_DATE = null for routes not yet inspected today.
 * 4. Creates a daily pending inspection record in DAILY_ROUTE_INSPECTION using doc IDs (`${safeRoute}_${Date.now()}`).
 * 5. Safe against server restarts, Cloud Run cold starts, and concurrent multi-instance triggers.
 */
async function executeRouteInspectionReset(triggerType = "SCHEDULED_CRON", options = {}) {
  const { force = false, dateOverride = null } = options;

  if (isResetInProgress && !force) {
    return { success: false, message: "Reset already in progress in this process" };
  }

  const baseDateForDetails = dateOverride ? new Date(`${dateOverride}T12:00:00+04:00`) : new Date();
  const { startOfDayUae, endOfDayUae, uaeDateStr: computedDateStr } = getUaeDayTimestamps(baseDateForDetails);
  const uaeDateStr = dateOverride || computedDateStr;
  const { dayName, formattedDate } = getUaeDateTimeDetails(baseDateForDetails);

  // 1. Acquire distributed lock using Firestore transaction
  let lockResult;
  try {
    lockResult = await acquireDailyLock(uaeDateStr, triggerType, { force });
  } catch (lockError) {
    console.error(`[Route Inspection Reset] Failed to acquire daily lock for ${uaeDateStr}:`, lockError);
    return { success: false, error: `Failed to acquire lock: ${lockError.message}` };
  }

  if (!lockResult.acquired) {
    console.log(`ℹ️ [Route Inspection Reset] (${triggerType}) Skipped: ${lockResult.message}`);
    return {
      success: true,
      alreadyExecuted: lockResult.reason === "ALREADY_COMPLETED",
      skipped: true,
      reason: lockResult.reason,
      message: lockResult.message,
    };
  }

  isResetInProgress = true;
  let totalProcessed = 0;
  let totalDailyCreated = 0;
  let totalDailyPreserved = 0;
  let totalRoutesReset = 0;
  let totalRoutesPreserved = 0;

  try {
    // 2. Fetch existing daily inspections for this UAE calendar day to prevent overwriting existing driver inspection progress
    const existingDailyMap = new Map();

    // Query by DATE field (deterministic string)
    try {
      const dateQuerySnap = await db
        .collection("DAILY_ROUTE_INSPECTION")
        .where("DATE", "==", uaeDateStr)
        .get();

      dateQuerySnap.forEach((docSnap) => {
        const data = docSnap.data() || {};
        existingDailyMap.set(docSnap.id, data);
        const rNum = String(data.ROUTE || "").trim();
        const rId = String(data.ROUTE_ID || "").trim();
        if (rNum) existingDailyMap.set(`route_${rNum}`, data);
        if (rId) existingDailyMap.set(`routeId_${rId}`, data);
      });
    } catch (e) {
      // Optional query fallback
    }

    // Also query by CREATED_AT timestamp range for today (for docs created without DATE field)
    try {
      const timeQuerySnap = await db
        .collection("DAILY_ROUTE_INSPECTION")
        .where("CREATED_AT", ">=", admin.firestore.Timestamp.fromDate(startOfDayUae))
        .where("CREATED_AT", "<=", admin.firestore.Timestamp.fromDate(endOfDayUae))
        .get();

      timeQuerySnap.forEach((docSnap) => {
        const data = docSnap.data() || {};
        existingDailyMap.set(docSnap.id, data);
        const rNum = String(data.ROUTE || "").trim();
        const rId = String(data.ROUTE_ID || "").trim();
        if (rNum) existingDailyMap.set(`route_${rNum}`, data);
        if (rId) existingDailyMap.set(`routeId_${rId}`, data);
      });
    } catch (e) {
      // Index fallback
    }

    let lastDoc = null;

    // 3. Process all routes in chunks (max 200 routes per batch = 400 operations, below Firestore's 500 limit)
    while (true) {
      let query = db
        .collection("ROUTES")
        .orderBy(admin.firestore.FieldPath.documentId())
        .limit(200);

      if (lastDoc) {
        query = query.startAfter(lastDoc);
      }

      const snapshot = await query.get();

      if (snapshot.empty) {
        break;
      }

      const batch = db.batch();

      snapshot.docs.forEach((doc) => {
        const data = doc.data() || {};
        const routeNumber = String(
          data.ROUTE_NO ?? data.ROUTE ?? data.ROUTE_NAME ?? doc.id
        ).trim();
        const routeDocId = String(data.ROUTE_ID ?? doc.id).trim();
        const regionName = String(data.REGION_NAME ?? data.REGION ?? "").trim();
        const regionId = String(data.REGION_ID ?? data.REGIONS_ID ?? "").trim();

        const safeRoute = (routeNumber || routeDocId).replace(/[\/\s]+/g, "-");
        // Document ID: route + milliseconds timestamp
        const uniqueId = `${safeRoute}_${Date.now()}`;

        // Check if an inspection record already exists for this route today
        const existingInspection =
          existingDailyMap.get(uniqueId) ||
          existingDailyMap.get(`route_${routeNumber}`) ||
          existingDailyMap.get(`routeId_${routeDocId}`);

        const isAlreadyCompletedToday =
          existingInspection &&
          String(existingInspection.STATUS || "").trim().toLowerCase() === "completed";

        const isRouteInspectedToday =
          data.VEHICLE_INSPECTION === true &&
          String(data.INSPECTION_DATE || "").trim() === formattedDate;

        // 1. Reset inspection status on the route in ROUTES collection:
        // Do NOT overwrite if inspection was already completed today by driver
        if (isAlreadyCompletedToday || isRouteInspectedToday) {
          totalRoutesPreserved++;
        } else {
          batch.set(
            doc.ref,
            {
              VEHICLE_INSPECTION: false,
              INSPECTION_DATE: null,
            },
            { merge: true }
          );
          totalRoutesReset++;
        }

        // 2. Create daily pending inspection record in DAILY_ROUTE_INSPECTION collection
        const dailyDocRef = db.collection("DAILY_ROUTE_INSPECTION").doc(uniqueId);

        if (existingInspection) {
          // Already exists for today - preserve it safely without overwriting driver progress
          totalDailyPreserved++;
        } else {
          // Create new daily pending inspection record
          const dailyInspectionRecord = {
            ID: uniqueId,
            DAY: dayName,
            DATE: uaeDateStr,
            INSPECTION_DATE: null,
            REGION: regionName,
            ROUTE: routeNumber,
            ROUTE_ID: routeDocId,
            REGIONS_ID: regionId,
            REGION_ID: regionId,
            STATUS: "Pending",
            STAFF_ID: "",
            STAFF_NAME: "",
            VEHICLE_NUMBER: "",
            PASSED_COUNT: 0,
            FAILED_COUNT: 0,
            FLEET_CHECKLIST_ITEMS: [],
            EXTRA_COMMENTS: "",
            DRIVER_NOTE: "",
            // Stored in UAE timezone (UTC+4)
            CREATED_AT: admin.firestore.Timestamp.fromDate(
              dateOverride
                ? new Date(`${dateOverride}T00:01:00+04:00`)
                : new Date(Date.now() + 4 * 60 * 60 * 1000)
            ),
            UPDATED_AT: null,
          };

          batch.set(dailyDocRef, dailyInspectionRecord);
          totalDailyCreated++;
        }
      });

      await batch.commit();

      totalProcessed += snapshot.size;
      lastDoc = snapshot.docs[snapshot.docs.length - 1];

      if (snapshot.size < 200) {
        break;
      }
    }

    // 4. Mark lock as successfully completed for today
    await releaseDailyLock(uaeDateStr, "COMPLETED", {
      TOTAL_ROUTES_PROCESSED: totalProcessed,
      TOTAL_ROUTES_RESET: totalRoutesReset,
      TOTAL_ROUTES_PRESERVED: totalRoutesPreserved,
      TOTAL_PENDING_CREATED: totalDailyCreated,
      TOTAL_DAILY_PRESERVED: totalDailyPreserved,
    });

    const mem = process.memoryUsage();
    console.log(
      `[Route Inspection Reset] (${triggerType}) Successfully completed for ${uaeDateStr}: Processed=${totalProcessed}, Reset=${totalRoutesReset}, Preserved=${totalRoutesPreserved}, PendingCreated=${totalDailyCreated}, PendingPreserved=${totalDailyPreserved}.`
    );
    console.log(
      `Memory used: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB (RSS: ${(mem.rss / 1024 / 1024).toFixed(2)} MB)`
    );

    return {
      success: true,
      date: uaeDateStr,
      totalRoutesProcessed: totalProcessed,
      totalRoutesUpdated: totalRoutesReset,
      totalRoutesReset,
      totalRoutesPreserved,
      totalPendingCreated: totalDailyCreated,
      totalDailyPreserved,
      totalUpdated: totalRoutesReset,
    };
  } catch (error) {
    console.error(`Route inspection reset failed for ${uaeDateStr}:`, error);
    try {
      await releaseDailyLock(uaeDateStr, "FAILED", {
        ERROR: error.message,
      });
    } catch (e) {
      console.error("[Route Inspection Reset] Failed to set lock status to FAILED:", e);
    }
    return { success: false, error: error.message };
  } finally {
    isResetInProgress = false;
  }
}

let scheduledTask = null;

/**
 * Initializes and starts the scheduled cron job.
 * Runs daily at 12:01 AM (00:01) UAE Time (Asia/Dubai).
 */
function startRouteInspectionResetCron() {
  if (!scheduledTask) {
    scheduledTask = cron.schedule(
      "1 0 * * *",
      async () => {
        await executeRouteInspectionReset("SCHEDULED_CRON");
      },
      {
        scheduled: true,
        timezone: "Asia/Dubai",
      }
    );
    console.log("⏰ [Route Inspection Reset] Cron job scheduled for 12:01 AM UAE Time (Asia/Dubai).");
  }
  return scheduledTask;
}

/**
 * Startup catch-up helper:
 * If the server was OFF at 12:01 AM and starts later, automatically checks if today's reset has executed.
 * If not, executes the reset immediately. Safe against multiple Cloud Run instances.
 */
async function initStartupRouteInspectionCatchup() {
  try {
    const { uaeDateStr } = getUaeDayTimestamps();
    const lockRef = db.collection("CRON_LOCKS").doc(`ROUTE_INSPECTION_RESET_${uaeDateStr}`);
    const lockDoc = await lockRef.get();

    if (lockDoc.exists) {
      const lockData = lockDoc.data() || {};
      if (lockData.STATUS === "COMPLETED") {
        console.log(`✅ [Route Inspection Reset] (STARTUP_CATCHUP) Already successfully completed for UAE date ${uaeDateStr}. Skipping.`);
        return { success: true, alreadyExecuted: true, message: "Already executed today" };
      }
    }

    console.log(`⏰ [Route Inspection Reset] (STARTUP_CATCHUP) No completed reset record for UAE date ${uaeDateStr}. Executing startup catch-up...`);
    return await executeRouteInspectionReset("STARTUP_CATCHUP");
  } catch (error) {
    console.error("⚠️ [Route Inspection Reset] Startup catch-up check failed:", error.message);
    return { success: false, error: error.message };
  }
}

// Function name aliases for backward compatibility with existing imports
const startDriverInspectionResetCron = startRouteInspectionResetCron;
const executeDriverInspectionReset = executeRouteInspectionReset;

// Attach functions and backward-compatible aliases to the main function object
startRouteInspectionResetCron.startRouteInspectionResetCron = startRouteInspectionResetCron;
startRouteInspectionResetCron.executeRouteInspectionReset = executeRouteInspectionReset;
startRouteInspectionResetCron.startDriverInspectionResetCron = startDriverInspectionResetCron;
startRouteInspectionResetCron.executeDriverInspectionReset = executeDriverInspectionReset;
startRouteInspectionResetCron.initStartupRouteInspectionCatchup = initStartupRouteInspectionCatchup;
startRouteInspectionResetCron.getUaeDateTimeDetails = getUaeDateTimeDetails;
startRouteInspectionResetCron.getUaeDayTimestamps = getUaeDayTimestamps;
startRouteInspectionResetCron.acquireDailyLock = acquireDailyLock;
startRouteInspectionResetCron.releaseDailyLock = releaseDailyLock;
Object.defineProperty(startRouteInspectionResetCron, "scheduledTask", {
  get: () => scheduledTask,
  configurable: true,
});

// Module exports preserving all existing exports and backward-compatible aliases
module.exports = startRouteInspectionResetCron;
module.exports.startRouteInspectionResetCron = startRouteInspectionResetCron;
module.exports.executeRouteInspectionReset = executeRouteInspectionReset;
module.exports.startDriverInspectionResetCron = startDriverInspectionResetCron;
module.exports.executeDriverInspectionReset = executeDriverInspectionReset;
module.exports.initStartupRouteInspectionCatchup = initStartupRouteInspectionCatchup;
module.exports.getUaeDateTimeDetails = getUaeDateTimeDetails;
module.exports.getUaeDayTimestamps = getUaeDayTimestamps;
module.exports.acquireDailyLock = acquireDailyLock;
module.exports.releaseDailyLock = releaseDailyLock;
Object.defineProperty(module.exports, "scheduledTask", {
  get: () => scheduledTask,
  configurable: true,
});
