const cron = require("node-cron");
const { refreshLostAdjustmentSnapshot } = require("../../scripts/refresh_lost_adjustment_snapshot");
const { clearLostAdjustmentCache } = require("../admin/fetchLostAdjustmentReportBigQuery");

let isRefreshInProgress = false;

/**
 * Daily Lost Adjustment Snapshot Auto-Refresh Cron Job
 * Schedule: 03:35 PM (15:35) every day - right after complaints refresh (15:30)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "35 15 * * *"; // 15:35 = 03:35 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeLostAdjustmentSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Lost Adjustment snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Lost Adjustment BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshLostAdjustmentSnapshot();
    if (typeof clearLostAdjustmentCache === "function") {
      clearLostAdjustmentCache();
      console.log("🧹 [CRON] In-memory Lost Adjustment cache invalidated!");
    }
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Lost Adjustment Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Lost Adjustment snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeLostAdjustmentSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Lost Adjustment Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:35 PM GST (${TIMEZONE})`);

module.exports = {
  executeLostAdjustmentSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
