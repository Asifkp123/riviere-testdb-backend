const cron = require("node-cron");
const { refreshReactiveCustomersSnapshot } = require("../../scripts/refresh_reactive_customers_snapshot");

let isRefreshInProgress = false;

// Dynamically access clearReActiveReportCache to avoid circular require issues
function getClearCacheFn() {
  try {
    const { clearReActiveReportCache } = require("../admin/fetchReActiveReportBigQuery");
    return clearReActiveReportCache;
  } catch (e) {
    return null;
  }
}

/**
 * Daily Re-Active Customers Snapshot Auto-Refresh Cron Job
 * Schedule: 03:55 PM (15:55) every day - right after Cancelled DSR refresh (15:50)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "55 15 * * *"; // 15:55 = 03:55 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeReactiveCustomersSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Re-Active Customers snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Re-Active Customers BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshReactiveCustomersSnapshot();
    const clearCache = getClearCacheFn();
    if (typeof clearCache === "function") {
      clearCache();
      console.log("🧹 [CRON] In-memory Re-Active Report cache invalidated!");
    }
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Re-Active Customers Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Re-Active Customers snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeReactiveCustomersSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Re-Active Customers Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:55 PM GST (${TIMEZONE})`);

module.exports = {
  executeReactiveCustomersSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
