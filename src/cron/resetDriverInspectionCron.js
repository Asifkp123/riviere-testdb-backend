const cron = require("node-cron");
const admin = require("../firebase");

const db = admin.firestore ? admin.firestore() : admin.db;

let isResetInProgress = false;

/**
 * Helper to get current day and formatted date in UAE timezone (Asia/Dubai)
 */
function getUaeDateTimeDetails() {
  const now = new Date();

  // UAE Day of week (e.g., "Monday", "Tuesday", "Friday")
  const dayName = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dubai",
    weekday: "long",
  }).format(now);

  // UAE formatted date (e.g., "20/11/2026")
  const formattedDate = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(now);

  return { dayName, formattedDate };
}

/**
 * Executes daily route inspection reset and pending inspection creation:
 * 1. Resets VEHICLE_INSPECTION = false and INSPECTION_DATE = null for all documents in ROUTES collection.
 * 2. Creates a daily pending inspection record in DAILY_ROUTE_INSPECTION for every route.
 */
async function executeRouteInspectionReset(triggerType = "SCHEDULED_CRON") {
  if (isResetInProgress) {
    return { success: false, message: "Reset already in progress" };
  }

  isResetInProgress = true;
  let totalProcessed = 0;
  let totalDailyCreated = 0;

  try {
    const { dayName, formattedDate } = getUaeDateTimeDetails();
    const nowMs = Date.now();
    let lastDoc = null;

    // Process all routes in chunks (max 200 routes per batch = 400 operations, below Firestore's 500 limit)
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

      snapshot.docs.forEach((doc, idx) => {
        const data = doc.data() || {};
        const routeNumber = String(
          data.ROUTE_NO ?? data.ROUTE ?? data.ROUTE_NAME ?? doc.id
        ).trim();
        const routeDocId = String(data.ROUTE_ID ?? doc.id).trim();
        const regionName = String(data.REGION_NAME ?? data.REGION ?? "").trim();
        const regionId = String(data.REGION_ID ?? data.REGIONS_ID ?? "").trim();

        const safeRoute = (routeNumber || routeDocId).replace(/[\/\s]+/g, "-");
        // Unique document ID: route and dateandtime millisecond
        const uniqueId = `${safeRoute}_${nowMs + totalProcessed + idx}`;

        // 1. Reset inspection status on the route in ROUTES collection
        batch.set(
          doc.ref,
          {
            VEHICLE_INSPECTION: false,
            INSPECTION_DATE: null,
          },
          { merge: true }
        );

        // 2. Create daily pending inspection record in DAILY_ROUTE_INSPECTION collection
        const dailyDocRef = db.collection("DAILY_ROUTE_INSPECTION").doc(uniqueId);
        const dailyInspectionRecord = {
          ID: uniqueId,
          DAY: dayName,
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
          FLEET_CHECK_ITEMS: [],
          DRIVER_NOTE: "",
          CREATED_AT: admin.firestore.FieldValue.serverTimestamp(),
          UPDATED_AT: null,
        };

        batch.set(dailyDocRef, dailyInspectionRecord);
      });

      await batch.commit();

      totalProcessed += snapshot.size;
      totalDailyCreated += snapshot.size;
      lastDoc = snapshot.docs[snapshot.docs.length - 1];

      if (snapshot.size < 200) {
        break;
      }
    }

    const mem = process.memoryUsage();
    console.log(`[Route Inspection Reset] (${triggerType}) Successfully reset ${totalProcessed} routes and created ${totalDailyCreated} daily pending inspection records.`);
    console.log(`Memory used: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB (RSS: ${(mem.rss / 1024 / 1024).toFixed(2)} MB)`);

    return {
      success: true,
      totalRoutesUpdated: totalProcessed,
      totalPendingCreated: totalDailyCreated,
      totalUpdated: totalProcessed,
    };
  } catch (error) {
    console.error("Route inspection reset failed:", error);
    return { success: false, error: error.message };
  } finally {
    isResetInProgress = false;
  }
}

let scheduledTask = null;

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
  }
  return scheduledTask;
}

// Function name aliases for backward compatibility with existing imports
const startDriverInspectionResetCron = startRouteInspectionResetCron;
const executeDriverInspectionReset = executeRouteInspectionReset;

startRouteInspectionResetCron.startRouteInspectionResetCron = startRouteInspectionResetCron;
startRouteInspectionResetCron.executeRouteInspectionReset = executeRouteInspectionReset;
startRouteInspectionResetCron.startDriverInspectionResetCron = startDriverInspectionResetCron;
startRouteInspectionResetCron.executeDriverInspectionReset = executeDriverInspectionReset;
startRouteInspectionResetCron.scheduledTask = scheduledTask;

module.exports = startRouteInspectionResetCron;
module.exports.startRouteInspectionResetCron = startRouteInspectionResetCron;
module.exports.executeRouteInspectionReset = executeRouteInspectionReset;
module.exports.startDriverInspectionResetCron = startDriverInspectionResetCron;
module.exports.executeDriverInspectionReset = executeDriverInspectionReset;
module.exports.scheduledTask = scheduledTask;
