const cron = require("node-cron");
const { refreshFocRequestSnapshot } = require("../../scripts/refresh_foc_request_snapshot");

let isRefreshInProgress = false;

// Dynamically access clearFocRequestCache to avoid circular require issues
function getClearCacheFn() {
  try {
    const { clearFocRequestCache } = require("../admin/fetchFocRequestReportBigQuery");
    return clearFocRequestCache;
  } catch (e) {
    return null;
  }
}

/**
 * Daily FOC Request (Regular FOC, Marketing FOC, Pet Bottle FOC) Snapshot Auto-Refresh Cron Job
 * Schedule: 03:45 PM (15:45) every day - right after price request refresh (15:40)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "45 15 * * *"; // 15:45 = 03:45 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeFocRequestSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] FOC Request snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily FOC Request (FOC, Marketing FOC, Pet Bottle) BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshFocRequestSnapshot();
    const clearCache = getClearCacheFn();
    if (typeof clearCache === "function") {
      clearCache();
      console.log("🧹 [CRON] In-memory FOC Request cache invalidated!");
    }
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] FOC Request Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] FOC Request snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeFocRequestSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily FOC Request Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:45 PM GST (${TIMEZONE})`);

module.exports = {
  executeFocRequestSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
