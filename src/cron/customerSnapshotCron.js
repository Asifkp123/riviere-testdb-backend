const cron = require("node-cron");
const { refreshSnapshot } = require("../../scripts/refresh_customers_snapshot");
const { refreshReactiveCustomersSnapshot } = require("../../scripts/refresh_reactive_customers_snapshot");

let isRefreshInProgress = false;

// Dynamically access clearReActiveReportCache to avoid circular dependencies
function getClearCacheFn() {
  try {
    const { clearReActiveReportCache } = require("../admin/fetchReActiveReportBigQuery");
    return clearReActiveReportCache;
  } catch (e) {
    return null;
  }
}

/**
 * Daily Customer Snapshot Auto-Refresh Cron Job
 * Schedule: 03:00 PM (15:00) every day - right before heavy evening searches
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "0 15 * * *"; // 15:00 = 03:00 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeCustomerSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Snapshot refresh already in progress! Skipping duplicate execution.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Customers BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshSnapshot();

    // Also refresh Re-Active Customers snapshot
    try {
      await refreshReactiveCustomersSnapshot();
      const clearCache = getClearCacheFn();
      if (typeof clearCache === "function") clearCache();
    } catch (err) {
      console.error("⚠️ Failed to refresh Re-Active Customers snapshot in cron:", err);
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Customers Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeCustomerSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Customer Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:00 PM GST (${TIMEZONE})`);

module.exports = {
  executeCustomerSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
