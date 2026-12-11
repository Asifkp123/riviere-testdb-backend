const { bigquery, bqDataset } = require("../bigquery");

let isMasterRefreshInProgress = false;

// 12 Snapshot Configurations
const SNAPSHOT_CONFIGS = [
  {
    key: "customers",
    name: "Customers",
    dataset: "CUSTOMERS",
    view: "customers_search_live",
    refreshFn: async () => {
      const { refreshCustomersSnapshot } = require("../../scripts/refresh_customers_snapshot");
      return await refreshCustomersSnapshot();
    },
  },
  {
    key: "reactive_customers",
    name: "Reactive Customers",
    dataset: "CUSTOMERS",
    view: "reactive_customers_search_live",
    refreshFn: async () => {
      const { refreshReactiveCustomersSnapshot } = require("../../scripts/refresh_reactive_customers_snapshot");
      return await refreshReactiveCustomersSnapshot();
    },
  },
  {
    key: "bills",
    name: "Bills & Consumption",
    dataset: "BILLS",
    view: "bills_search_live",
    refreshFn: async () => {
      const { refreshBillsSnapshot } = require("../../scripts/refresh_bills_snapshot");
      const res = await refreshBillsSnapshot();
      try {
        const { clearDepositCache } = require("../admin/fetchDepositReportBigQuery");
        if (typeof clearDepositCache === "function") {
          clearDepositCache();
          console.log("🧹 [MASTER CRON] Deposit cache invalidated!");
        }
      } catch (e) {}
      return res;
    },
  },
  {
    key: "service_agreements",
    name: "Service Agreements",
    dataset: "SERVICE_AGREEMENTS",
    view: "service_agreements_search_live",
    refreshFn: async () => {
      const { refreshServiceAgreementsSnapshot } = require("../../scripts/refresh_service_agreements_snapshot");
      return await refreshServiceAgreementsSnapshot();
    },
  },
  {
    key: "shifted_customers",
    name: "Shifted Customers",
    dataset: "CUSTOMER_CARE_LOGS",
    view: "shifted_customers_search_live",
    refreshFn: async () => {
      const { refreshShiftedCustomersSnapshot } = require("../../scripts/refresh_shifted_customers_snapshot");
      return await refreshShiftedCustomersSnapshot();
    },
  },
  {
    key: "enquiries",
    name: "Enquiries",
    dataset: "ENQUIRIES",
    view: "enquiries_search_live",
    refreshFn: async () => {
      const { refreshEnquiriesSnapshot } = require("../../scripts/refresh_enquiries_snapshot");
      return await refreshEnquiriesSnapshot();
    },
  },
  {
    key: "service_requests",
    name: "Service Requests",
    dataset: "SERVICE_REQUEST",
    view: "service_request_search_live",
    refreshFn: async () => {
      const { refreshServiceRequestSnapshot } = require("../../scripts/refresh_service_request_snapshot");
      return await refreshServiceRequestSnapshot();
    },
  },
  {
    key: "complaints",
    name: "Complaints",
    dataset: "CUSTOMER_CARE_LOGS",
    view: "complaints_search_live",
    refreshFn: async () => {
      const { refreshComplaintsSnapshot } = require("../../scripts/refresh_complaints_snapshot");
      return await refreshComplaintsSnapshot();
    },
  },
  {
    key: "lost_adjustments",
    name: "Lost Adjustments",
    dataset: "CUSTOMER_CARE_LOGS",
    view: "lost_adjustment_search_live",
    refreshFn: async () => {
      const { refreshLostAdjustmentSnapshot } = require("../../scripts/refresh_lost_adjustment_snapshot");
      return await refreshLostAdjustmentSnapshot();
    },
  },
  {
    key: "price_requests",
    name: "Price Requests",
    dataset: "WATER_PRICE_DISCOUNT_APPROVALS",
    view: "water_price_search_live",
    refreshFn: async () => {
      const { refreshPriceRequestSnapshot } = require("../../scripts/refresh_price_request_snapshot");
      return await refreshPriceRequestSnapshot();
    },
  },
  {
    key: "foc_requests",
    name: "FOC Requests",
    dataset: "FOC_REQUESTS",
    view: "foc_search_live",
    refreshFn: async () => {
      const { refreshFocRequestSnapshot } = require("../../scripts/refresh_foc_request_snapshot");
      return await refreshFocRequestSnapshot();
    },
  },
  {
    key: "cancelled_dsr",
    name: "Cancelled DSR",
    dataset: "CANCELLED_DSR",
    view: "cancelled_dsr_search_live",
    refreshFn: async () => {
      const { refreshCancelledDsrSnapshot } = require("../../scripts/refresh_cancelled_dsr_snapshot");
      return await refreshCancelledDsrSnapshot();
    },
  },
];

/**
 * Free metadata check ($0.00 BigQuery cost) to determine if a snapshot is stale (> 24 hours).
 */
async function inspectSnapshotCutoffAge(dataset, view) {
  try {
    const [meta] = await bigquery.dataset(bqDataset(dataset)).table(view).getMetadata();
    const query = meta.view?.query || "";
    // Match cutoff timestamp in view definition
    const match = query.match(/timestamp\s*>=\s*(?:TIMESTAMP\s*)?['"]([^'"]+)['"]/i);
    if (match && match[1]) {
      const cutoffTime = new Date(match[1]).getTime();
      const ageHours = (Date.now() - cutoffTime) / (1000 * 60 * 60);
      return {
        cutoffTime: match[1],
        ageHours: parseFloat(ageHours.toFixed(1)),
        isStale: ageHours >= 24,
      };
    }
    // Fallback: check table last modified time
    if (meta.lastModifiedTime) {
      const modifiedTime = parseInt(meta.lastModifiedTime, 10);
      const ageHours = (Date.now() - modifiedTime) / (1000 * 60 * 60);
      return {
        cutoffTime: new Date(modifiedTime).toISOString(),
        ageHours: parseFloat(ageHours.toFixed(1)),
        isStale: ageHours >= 24,
      };
    }
  } catch (err) {
    return {
      cutoffTime: null,
      ageHours: null,
      isStale: true, // If view not found or unreadable, treat as needing refresh
      error: err.message,
    };
  }
  return { cutoffTime: null, ageHours: null, isStale: true };
}

/**
 * Sequential Master Runner: Runs all or selected snapshots one by one.
 * If onlyStale = true, skips any snapshot that has already been refreshed in the last 24h ($0 wasted).
 */
async function executeSequentialSnapshots({
  onlyStale = false,
  forceKeys = [],
  triggerType = "MANUAL",
} = {}) {
  if (isMasterRefreshInProgress) {
    console.warn(`⚠️ [MASTER CRON: ${triggerType}] Refresh already running! Skipping duplicate request.`);
    return { success: false, message: "Master snapshot refresh is already in progress" };
  }

  isMasterRefreshInProgress = true;
  const masterStart = Date.now();
  const uaeTime = new Date().toLocaleString("en-US", { timeZone: "Asia/Dubai" });

  console.log("\n=================================================================");
  console.log(`⏰ [MASTER CRON: ${triggerType}] STARTED at ${uaeTime} UAE Time`);
  console.log(`📋 Mode: ${onlyStale ? "Stale Catch-up Only (Low Cost)" : "Full Sequential Run"}`);
  console.log("=================================================================");

  const results = [];

  try {
    for (const cfg of SNAPSHOT_CONFIGS) {
      // If specific keys requested and this isn't one, skip
      if (forceKeys.length > 0 && !forceKeys.includes(cfg.key)) {
        continue;
      }

      // Check staleness if in onlyStale mode
      if (onlyStale && !forceKeys.includes(cfg.key)) {
        const check = await inspectSnapshotCutoffAge(cfg.dataset, cfg.view);
        if (!check.isStale && check.ageHours !== null) {
          // console.log(`⏭️ [MASTER CRON] ${cfg.name} is FRESH (${check.ageHours}h old). Skipping (Saved 100% cost).`);
          results.push({
            key: cfg.key,
            name: cfg.name,
            status: "SKIPPED_FRESH",
            ageHours: check.ageHours,
          });
          continue;
        }
      }

      console.log(`\n🚀 [MASTER CRON] Refreshing ${cfg.name} (${cfg.key})...`);
      const itemStart = Date.now();
      try {
        await cfg.refreshFn();
        const durationSec = ((Date.now() - itemStart) / 1000).toFixed(1);
        console.log(`✅ [MASTER CRON] ${cfg.name} finished in ${durationSec}s`);
        results.push({
          key: cfg.key,
          name: cfg.name,
          status: "SUCCESS",
          durationSeconds: parseFloat(durationSec),
        });
      } catch (err) {
        console.error(`❌ [MASTER CRON] ${cfg.name} failed:`, err.message);
        results.push({
          key: cfg.key,
          name: cfg.name,
          status: "FAILED",
          error: err.message,
        });
      }

      // 2-second buffer between snapshots to keep CPU/memory calm and avoid quota burst
      await new Promise((r) => setTimeout(r, 2000));
    }

    const totalSeconds = ((Date.now() - masterStart) / 1000).toFixed(1);
    console.log("\n=================================================================");
    console.log(`🎉 [MASTER CRON: ${triggerType}] Completed in ${totalSeconds}s!`);
    console.log(`📊 Summary: ${results.filter((r) => r.status === "SUCCESS").length} refreshed, ${results.filter((r) => r.status === "SKIPPED_FRESH").length} skipped fresh, ${results.filter((r) => r.status === "FAILED").length} failed`);
    console.log("=================================================================\n");

    return {
      success: true,
      durationSeconds: parseFloat(totalSeconds),
      totalProcessed: results.length,
      refreshedCount: results.filter((r) => r.status === "SUCCESS").length,
      skippedCount: results.filter((r) => r.status === "SKIPPED_FRESH").length,
      failedCount: results.filter((r) => r.status === "FAILED").length,
      details: results,
    };
  } finally {
    isMasterRefreshInProgress = false;
  }
}

/**
 * Startup Hook: Checks all 12 snapshots 30 seconds after server boots.
 * Only refreshes stale snapshots (> 24h old), keeping BigQuery costs minimal.
 */
function initStartupMasterCatchup() {
  setTimeout(async () => {
    console.log("\n🔍 [STARTUP CRON] Performing automated stale snapshot audit for all 12 tables...");
    try {
      await executeSequentialSnapshots({
        onlyStale: true,
        triggerType: "STARTUP_AUDIT",
      });
    } catch (err) {
      console.warn("⚠️ [STARTUP CRON] Audit encountered error:", err.message);
    }
  }, 30000); // 30 seconds post-boot
}

module.exports = {
  SNAPSHOT_CONFIGS,
  inspectSnapshotCutoffAge,
  executeSequentialSnapshots,
  initStartupMasterCatchup,
};
