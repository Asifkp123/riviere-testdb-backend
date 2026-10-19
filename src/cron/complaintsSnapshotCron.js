const cron = require("node-cron");
const { refreshComplaintsSnapshot } = require("../../scripts/refresh_complaints_snapshot");

let isRefreshInProgress = false;

/**
 * Daily Complaints Snapshot Auto-Refresh Cron Job
 * Schedule: 03:30 PM (15:30) every day - right after service requests refresh (15:25)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "30 15 * * *"; // 15:30 = 03:30 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeComplaintsSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Complaints snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Complaints BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshComplaintsSnapshot();
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Complaints Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Complaints snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeComplaintsSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Complaints Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:30 PM GST (${TIMEZONE})`);

module.exports = {
  executeComplaintsSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
