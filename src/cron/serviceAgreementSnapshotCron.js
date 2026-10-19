const cron = require("node-cron");
const { refreshServiceAgreementsSnapshot } = require("../../scripts/refresh_service_agreements_snapshot");

let isRefreshInProgress = false;

// Dynamically access cache invalidation helpers to avoid circular dependencies
function getClearCacheFns() {
  const fns = [];
  try {
    const { clearAgreementCache } = require("../admin/fetchServiceAgreementsBigQuery");
    if (typeof clearAgreementCache === "function") fns.push(clearAgreementCache);
  } catch (e) {}
  try {
    const { clearPerformanceReportCache } = require("../admin/fetchPerformanceReportBigQuery");
    if (typeof clearPerformanceReportCache === "function") fns.push(clearPerformanceReportCache);
  } catch (e) {}
  return fns;
}

/**
 * Daily Service Agreements Snapshot Auto-Refresh Cron Job
 * Schedule: 03:05 PM (15:05) every day - right after customer snapshot refresh
 * Timezone: Asia/Dubai (Gulf Standard Time / UAE Time)
 */
const CRON_SCHEDULE = "5 15 * * *"; // 15:05 = 03:05 PM UAE Time
const TIMEZONE = "Asia/Dubai";

async function executeServiceAgreementSnapshotRefresh(triggerType = "SCHEDULED_CRON") {
  if (isRefreshInProgress) {
    console.warn(`⚠️ [CRON: ${triggerType}] Service Agreements snapshot refresh already in progress! Skipping duplicate.`);
    return { success: false, message: "Refresh already in progress" };
  }

  isRefreshInProgress = true;
  const startTime = Date.now();
  const uaeTimeStr = new Date().toLocaleString("en-US", { timeZone: TIMEZONE });
  console.log("\n=================================================================");
  console.log(`⏰ [CRON: ${triggerType}] TRIGGERED at ${uaeTimeStr} (UAE Time)`);
  console.log("🚀 Starting Daily Service Agreements BigQuery Snapshot Refresh...");
  console.log("=================================================================");

  try {
    await refreshServiceAgreementsSnapshot();
    
    // Invalidate in-memory caches
    const clearFns = getClearCacheFns();
    clearFns.forEach((fn) => {
      try { fn(); } catch (err) {}
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 [CRON: ${triggerType}] Service Agreements Snapshot Refresh SUCCEEDED in ${duration}s!`);
    console.log("=================================================================\n");
    return { success: true, durationSeconds: duration };
  } catch (error) {
    console.error(`❌ [CRON: ${triggerType}] Service Agreements snapshot refresh failed:`, error);
    return { success: false, error: error.message };
  } finally {
    isRefreshInProgress = false;
  }
}

// Initialize Cron Schedule
const scheduledTask = cron.schedule(CRON_SCHEDULE, () => {
  executeServiceAgreementSnapshotRefresh("SCHEDULED_CRON");
}, {
  scheduled: true,
  timezone: TIMEZONE
});

console.log(`🕒 [CRON] Daily Service Agreements Snapshot Auto-Refresh registered: "${CRON_SCHEDULE}" at 03:05 PM GST (${TIMEZONE})`);

module.exports = {
  executeServiceAgreementSnapshotRefresh,
  scheduledTask,
  CRON_SCHEDULE,
  TIMEZONE,
};
