const cron = require("node-cron");
const { refreshSnapshot } = require("../../scripts/refresh_customers_snapshot");
const { clearCustomerSearchCache } = require("../admin/adminCustomerController");
const { clearCustomerCareAdvSearchCache } = require("../customer_care/customer_care_customers_adv_search");

let isRefreshInProgress = false;

/**
 * Customer Snapshot Auto-Refresh Cron Job
 * Schedule: 03:00 AM & 03:00 PM (every 12 hours) to keep changelog delta minimal and queries lightning fast
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "0 3,15 * * *"; // 03:00 AM & 03:00 PM UAE Time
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
    try {
      clearCustomerSearchCache();
      clearCustomerCareAdvSearchCache();
    } catch (cErr) {
      console.warn("⚠️ [CRON] Failed to clear customer search cache:", cErr.message);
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

const { bigquery, bqDataset } = require("../bigquery");

async function checkAndCatchUpIfStale() {
  try {
    const [view] = await bigquery.dataset(bqDataset("CUSTOMERS")).table("customers_search_live").getMetadata();
    const viewQuery = view.view?.query || "";
    const match = viewQuery.match(/timestamp\s*>=\s*TIMESTAMP\s*['"]([^'"]+)['"]/i);
    if (match && match[1]) {
      const cutoffTime = new Date(match[1]).getTime();
      const ageHours = (Date.now() - cutoffTime) / (1000 * 60 * 60);
      console.log(`🔍 [CRON CATCHUP CHECK] Current customer snapshot cutoff is ${ageHours.toFixed(1)} hours old (${match[1]})`);
      if (ageHours >= 12) {
        console.log(`⚠️ [CRON CATCHUP CHECK] Snapshot is ${ageHours.toFixed(1)}h old (> 12h)! Triggering automatic catchup refresh...`);
        executeCustomerSnapshotRefresh("STARTUP_STALE_CATCHUP");
      } else {
        console.log(`✅ [CRON CATCHUP CHECK] Snapshot is fresh (${ageHours.toFixed(1)}h old). No catchup needed.`);
      }
    }
  } catch (err) {
    console.warn("⚠️ [CRON CATCHUP CHECK] Could not inspect view cutoff:", err.message);
  }
}

// Run catch-up check 15 seconds after server startup (non-blocking)
setTimeout(checkAndCatchUpIfStale, 15000);

module.exports = {
  executeCustomerSnapshotRefresh,
  checkAndCatchUpIfStale,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
