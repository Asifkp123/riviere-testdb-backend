const cron = require("node-cron");
const { refreshEnquiriesSnapshot } = require("../../scripts/refresh_enquiries_snapshot");

let isRefreshInProgress = false;

/**
 * Daily Enquiries Snapshot Auto-Refresh Cron Job
 * Schedule: 03:20 PM (15:20) every day - right after shifted customers refresh (15:15)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "20 15 * * *"; // 15:20 = 03:20 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeEnquiriesSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Enquiries snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Enquiries BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshEnquiriesSnapshot();
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Enquiries Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Enquiries snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeEnquiriesSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Enquiries Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:20 PM GST (${TIMEZONE})`);

module.exports = {
  executeEnquiriesSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
