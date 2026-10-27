const cron = require("node-cron");
const admin = require("../firebase");
const { sendPhoneOrderNotificationBackend } = require("../notifications/notificationTrigger");

/**
 * Daily Effective Date Notification Dispatcher Cron Job
 * Schedule: 12:00 AM (00:00) Midnight every day
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time, UTC+4)
 */
const CRON_SCHEDULE = "0 0 * * *"; // 12:00 AM Midnight UAE Time
const TIMEZONE = "Asia/Dubai";

let isDispatchInProgress = false;

/**
 * Helper to convert any Firestore date (Timestamp, Date, or String)
 * into a normalized "YYYY-MM-DD" string in the UAE timezone.
 */
function toUAEDateString(val) {
  if (!val) return null;
  try {
    let dateObj = null;

    if (val && typeof val.toDate === "function") {
      // Firestore Timestamp
      dateObj = val.toDate();
    } else if (val instanceof Date) {
      dateObj = val;
    } else if (typeof val === "string") {
      const trimmed = val.trim();
      // Handle standard "YYYY-MM-DD" prefixes directly
      const match = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (match) {
        const y = match[1];
        const m = match[2].padStart(2, "0");
        const d = match[3].padStart(2, "0");
        return `${y}-${m}-${d}`;
      }
      // Handle DD/MM/YYYY or DD-MM-YYYY
      const altMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      if (altMatch) {
        const d = altMatch[1].padStart(2, "0");
        const m = altMatch[2].padStart(2, "0");
        const y = altMatch[3];
        return `${y}-${m}-${d}`;
      }
      dateObj = new Date(trimmed);
    } else if (typeof val === "number") {
      dateObj = new Date(val);
    }

    if (dateObj && !isNaN(dateObj.getTime())) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(dateObj); // Returns "YYYY-MM-DD"
    }
  } catch (err) {
    // Parsing error ignored, will return null
  }
  return null;
}

/**
 * Gets today's calendar date in UAE timezone formatted as "YYYY-MM-DD"
 */
function getTodayUAEDateString() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Main function: executes the notification dispatch for all tasks whose
 * EFFECTIVE_DATE matches today in the UAE timezone.
 */
async function executeEffectiveDateNotificationDispatch(triggerType = "SCHEDULED_CRON") {
  if (isDispatchInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Effective Date notification dispatch already in progress! Skipping duplicate.`);
    return { success: false, message: "Dispatch already in progress" };
  }

  isDispatchInProgress = true;
  const startTime = Date.now();
  const todayUAE = getTodayUAEDateString();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });

  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log(`🚀 Dispatching Effective Date Notifications for: ${todayUAE}`);
  console.log("=================================================================");

  const db = admin.firestore();
  let totalProcessed = 0;
  let successCount = 0;
  let failureCount = 0;

  try {
    // -------------------------------------------------------------------------
    // 1. Process CUSTOMER_CARE_PENDING_TASKS
    // -------------------------------------------------------------------------
    console.log(`🔎 [CRON] Checking CUSTOMER_CARE_PENDING_TASKS...`);
    const pendingTasksSnap = await db.collection("CUSTOMER_CARE_PENDING_TASKS").get();

    for (const doc of pendingTasksSnap.docs) {
      const data = doc.data();

      // Skip already notified documents
      if (data.NOTIFICATION_SENT === true) {
        continue;
      }

      // Resolve effective date
      const effectiveDateStr =
        toUAEDateString(data.EFFECTIVE_DATE) ||
        toUAEDateString(data.DELIVERY_DATE) ||
        toUAEDateString(data.SHIFTING_DATE) ||
        toUAEDateString(data.SERVICE_REQUEST_DATE) ||
        toUAEDateString(data.RETURN_DATE);

      if (effectiveDateStr === todayUAE) {
        totalProcessed++;
        const routeNo = (data.ROUTE_NUMBER || data.ROUTE || data.ASSIGNED_ROUTE || "").toString();
        const routeId = (data.ROUTE_ID || data.SHIFTED_ROUTE_ID || "").toString();
        const customerName = data.CUSTOMER_NAME || data.NAME || "Customer";
        const customerId = data.CUSTOMER_ID || data.customerId || "";
        const callType = data.CALL_TYPE || "TASK";

        console.log(`📢 [CRON] Task matched: DocID=${doc.id}, CallType=${callType}, Route=${routeNo}, Customer=${customerName}`);

        let targetStaffIds = [];
        if (Array.isArray(data.ASSIGNED_STAFF_ID)) {
          targetStaffIds = data.ASSIGNED_STAFF_ID;
        } else if (data.ASSIGNED_STAFF_ID) {
          targetStaffIds = [data.ASSIGNED_STAFF_ID];
        } else if (Array.isArray(data.ASSIGNED_EXECUTIVE_STAFF_ID)) {
          targetStaffIds = data.ASSIGNED_EXECUTIVE_STAFF_ID;
        }

        const targetRole = data.ROLE || (targetStaffIds.length > 0 ? "Staff" : "Driver/Salesman");

        const req = {
          body: {
            customerId,
            customerName,
            routeNo,
            routeId,
            selectedStaffIds: targetStaffIds,
            targetRole,
            assignedByName: data.ADDED_BY_NAME || "Customer Care",
            notificationTitle: `Today's ${callType}: ${customerName}`,
            notificationType: callType === "PHONE_ORDER" ? "PHONE_ORDER" : "TICKET",
            callType,
            mainIssue: data.MAIN_ISSUE || data.COMPLAINT_BRIEF || `Task scheduled for today`,
            subIssue: data.SUB_ISSUE || "",
            bottleCount: data.FIVE_GALLON_BOTTLE || data.DSR_BOTTLES || 0,
            deliveryDate: data.DELIVERY_DATE || todayUAE,
          },
        };

        const res = {
          status: () => ({
            json: (payload) => payload,
          }),
        };

        try {
          await sendPhoneOrderNotificationBackend(req, res);
          await doc.ref.update({
            NOTIFICATION_SENT: true,
            NOTIFICATION_SENT_AT: admin.firestore.FieldValue.serverTimestamp(),
          });
          successCount++;
        } catch (taskErr) {
          console.error(`❌ [CRON] Error notifying for task doc ${doc.id}:`, taskErr);
          failureCount++;
        }
      }
    }

    // -------------------------------------------------------------------------
    // 2. Process PHONE_ORDERS (if not already handled in CUSTOMER_CARE_PENDING_TASKS)
    // -------------------------------------------------------------------------
    console.log(`🔎 [CRON] Checking PHONE_ORDERS...`);
    const phoneOrdersSnap = await db
      .collection("PHONE_ORDERS")
      .where("PHONE_ORDER_STATUS", "in", ["PENDING", "Pending"])
      .get();

    for (const doc of phoneOrdersSnap.docs) {
      const data = doc.data();

      if (data.NOTIFICATION_SENT === true) {
        continue;
      }

      const effectiveDateStr =
        toUAEDateString(data.EFFECTIVE_DATE) ||
        toUAEDateString(data.DELIVERY_DATE) ||
        toUAEDateString(data.ORDER_BY_DATE);

      if (effectiveDateStr === todayUAE) {
        totalProcessed++;
        const routeNo = (data.ROUTE_NUMBER || data.ROUTE || data.ASSIGNED_ROUTE || "").toString();
        const routeId = (data.ROUTE_ID || "").toString();
        const customerName = data.CUSTOMER_NAME || data.NAME || "Customer";
        const customerId = data.CUSTOMER_ID || data.customerId || "";

        console.log(`📢 [CRON] Phone Order matched: DocID=${doc.id}, Route=${routeNo}, Customer=${customerName}`);

        const req = {
          body: {
            customerId,
            customerName,
            routeNo,
            routeId,
            selectedStaffIds: Array.isArray(data.ASSIGNED_STAFF_ID) ? data.ASSIGNED_STAFF_ID : [],
            targetRole: "Driver/Salesman",
            assignedByName: data.ADDED_BY_NAME || "Customer Care",
            notificationTitle: "New Phone Order Placed",
            notificationType: "PHONE_ORDER",
            callType: "PHONE_ORDER",
            mainIssue: "Phone Order scheduled for today",
            bottleCount: data.FIVE_GALLON_BOTTLE || 0,
            deliveryDate: data.DELIVERY_DATE || todayUAE,
          },
        };

        const res = {
          status: () => ({
            json: (payload) => payload,
          }),
        };

        try {
          await sendPhoneOrderNotificationBackend(req, res);
          await doc.ref.update({
            NOTIFICATION_SENT: true,
            NOTIFICATION_SENT_AT: admin.firestore.FieldValue.serverTimestamp(),
          });
          successCount++;
        } catch (orderErr) {
          console.error(`❌ [CRON] Error notifying for phone order doc ${doc.id}:`, orderErr);
          failureCount++;
        }
      }
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log("=================================================================");
    console.log(`🎉 [CRON: ${triggerType}] Effective Date Notification Run COMPLETED in ${duration}s`);
    console.log(`📊 Summary: Matched Today=${totalProcessed}, Sent=${successCount}, Errors=${failureCount}`);
    console.log("=================================================================\n");

    return {
      success: true,
      durationSeconds: duration,
      matched: totalProcessed,
      sent: successCount,
      errors: failureCount,
    };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Effective Date Notification job failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isDispatchInProgress = false;
  }
}

// Initialize Cron Schedule at 12:00 AM Midnight UAE Time
const scheduledTask = cron.schedule(
  CRON_SCHEDULE,
  () => {
    executeEffectiveDateNotificationDispatch("SCHEDULED_CRON");
  },
  {
    scheduled: true,
    timezone: TIMEZONE,
  }
);

console.log(`🕒 [CRON] Daily Effective Date Notification Auto-Dispatcher registered: "${CRON_SCHEDULE}" at 12:00 AM (Midnight) GST (${TIMEZONE})`);

module.exports = {
  executeEffectiveDateNotificationDispatch,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
