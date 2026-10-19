const cron = require("node-cron");
const { refreshBillsSnapshot } = require("../../scripts/refresh_bills_snapshot");

let isRefreshInProgress = false;

// Dynamically access clearDepositCache to avoid circular dependencies
function getClearCacheFn() {
  try {
    const { clearDepositCache } = require("../admin/fetchDepositReportBigQuery");
    return clearDepositCache;
  } catch (e) {
    return null;
  }
}

/**
 * Daily Bills / Customer Consumption Snapshot Auto-Refresh Cron Job
 * Schedule: 03:10 PM (15:10) every day - right after service agreements snapshot refresh (15:05)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "10 15 * * *"; // 15:10 = 03:10 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeBillsSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Bills snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Bills / Customer Consumption BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshBillsSnapshot();

    const clearDeposit = getClearCacheFn();
    if (typeof clearDeposit === "function") {
      clearDeposit();
      console.log("🧹 [CRON] In-memory Deposit Report cache invalidated!");
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Bills Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Bills snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeBillsSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Bills / Customer Consumption Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:10 PM GST (${TIMEZONE})`);

module.exports = {
  executeBillsSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
