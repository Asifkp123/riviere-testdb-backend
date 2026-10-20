const cron = require("node-cron");
const { refreshCancelledDsrSnapshot } = require("../../scripts/refresh_cancelled_dsr_snapshot");

let isRefreshInProgress = false;

// Dynamically access clearCancelledDsrCache to avoid circular require issues
function getClearCacheFn() {
  try {
    const { clearCancelledDsrCache } = require("../admin/fetchCancelledDsrReportBigQuery");
    return clearCancelledDsrCache;
  } catch (e) {
    return null;
  }
}

/**
 * Daily Cancelled DSR Snapshot Auto-Refresh Cron Job
 * Schedule: 03:50 PM (15:50) every day - right after FOC request refresh (15:45)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "50 15 * * *"; // 15:50 = 03:50 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeCancelledDsrSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Cancelled DSR snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Cancelled DSR BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshCancelledDsrSnapshot();
    const clearCache = getClearCacheFn();
    if (typeof clearCache === "function") {
      clearCache();
      console.log("🧹 [CRON] In-memory Cancelled DSR cache invalidated!");
    }
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Cancelled DSR Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Cancelled DSR snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeCancelledDsrSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Cancelled DSR Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:50 PM GST (${TIMEZONE})`);

module.exports = {
  executeCancelledDsrSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
