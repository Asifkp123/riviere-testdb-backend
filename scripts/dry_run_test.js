const { bigquery } = require("../src/bigquery");

async function test() {
  const views = [
    "customer_realtime_hybrid_live",
    "customer_realtime_optimized",
    "CUSTOMERS_FLAT_VIEW",
    "customers_search_live",
  ];
  for (const v of views) {
    try {
      const q = `SELECT * FROM \`riviere-a1ff4.CUSTOMERS.${v}\` WHERE CUSTOMER_NAME_LOWERCASE LIKE '%som raj%'`;
      const [job] = await bigquery.createQueryJob({ query: q, dryRun: true });
      console.log(v, "bytes:", job.metadata.statistics.totalBytesProcessed, (Number(job.metadata.statistics.totalBytesProcessed)/1024/1024).toFixed(4), "MB");
    } catch (e) {
      console.log(v, "error:", e.message);
    }
  }
}

test().catch(console.error);
