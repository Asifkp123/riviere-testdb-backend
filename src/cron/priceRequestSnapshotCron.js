const cron = require("node-cron");
const { refreshPriceRequestSnapshot } = require("../../scripts/refresh_price_request_snapshot");
const { clearPriceRequestCache } = require("../admin/fetchPriceRequestReportBigQuery");

let isRefreshInProgress = false;

/**
 * Daily Price Request (Water & Pet Bottle) Snapshot Auto-Refresh Cron Job
 * Schedule: 03:40 PM (15:40) every day - right after lost adjustment refresh (15:35)
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "40 15 * * *"; // 15:40 = 03:40 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executePriceRequestSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Price Request snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Price Request (Water & Pet Bottle) BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshPriceRequestSnapshot();
    if (typeof clearPriceRequestCache === "function") {
      clearPriceRequestCache();
      console.log("🧹 [CRON] In-memory Price Request cache invalidated!");
    }
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Price Request Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Price Request snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executePriceRequestSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Price Request Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:40 PM GST (${TIMEZONE})`);

module.exports = {
  executePriceRequestSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
