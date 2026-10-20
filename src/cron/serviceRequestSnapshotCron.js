const cron = require("node-cron");
const { refreshServiceRequestSnapshot } = require("../../scripts/refresh_service_request_snapshot");

let isRefreshInProgress = false;

/**
 * Daily Service Request Snapshot Auto-Refresh Cron Job
 * Schedule: 03:25 PM (15:25) every day - right after enquiries refresh (15:20)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "25 15 * * *"; // 15:25 = 03:25 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeServiceRequestSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Service Request snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Service Request BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshServiceRequestSnapshot();
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Service Request Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Service Request snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeServiceRequestSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Service Request Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:25 PM GST (${TIMEZONE})`);

module.exports = {
  executeServiceRequestSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
