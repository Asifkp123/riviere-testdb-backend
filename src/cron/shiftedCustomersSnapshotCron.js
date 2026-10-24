const cron = require("node-cron");
const { refreshShiftedCustomersSnapshot } = require("../../scripts/refresh_shifted_customers_snapshot");

let isRefreshInProgress = false;

/**
 * Daily Shifted Customers Snapshot Auto-Refresh Cron Job
 * Schedule: 03:15 PM (15:15) every day - right after bills snapshot refresh (15:10)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "15 15 * * *"; // 15:15 = 03:15 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeShiftedCustomersSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Shifted Customers snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Shifted Customers BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshShiftedCustomersSnapshot();
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Shifted Customers Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Shifted Customers snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeShiftedCustomersSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Shifted Customers Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:15 PM GST (${TIMEZONE})`);

module.exports = {
  executeShiftedCustomersSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
