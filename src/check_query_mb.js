// check_query_mb.js
// Usage: node check_query_mb.js
// This does a DRY RUN — BigQuery estimates the bytes it WOULD scan,
// without actually executing the query or charging for it.

const { BigQuery } = require("@google-cloud/bigquery");
const bigquery = new BigQuery();

async function checkMB(label, sql, params, types) {
  const [job] = await bigquery.createQueryJob({
    query: sql,
    params,
    types,
    useLegacySql: false,
    dryRun: true, // <-- key part: estimates only, never actually runs
  });

  const bytes = Number(job.metadata.statistics.query.totalBytesProcessed);
  const mb = (bytes / (1024 * 1024)).toFixed(2);
  const gb = (bytes / (1024 * 1024 * 1024)).toFixed(4);

  console.log(`${label} | Estimated scan: ${mb} MB (${gb} GB)`);
  return bytes;
}

async function main() {
  // ---- Example: paste any of your queries here with real sample values ----

  await checkMB(
    "Q0 STOCKS",
    `SELECT data FROM \`riviere-a1ff4.STOCKS.STOCKS_raw_changelog\`
     WHERE document_id = @routeId AND operation != 'DELETE'
     ORDER BY timestamp DESC
     LIMIT 1`,
    { routeId: "Route1757319805607" }
  );

  await checkMB(
    "Q1-Q4 MERGED STOCK_TRANSFER",
    `SELECT data FROM \`riviere-a1ff4.STOCK_TRANSFER.STOCK_TRANSFER_raw_changelog\`
     WHERE operation != 'DELETE'
     AND JSON_VALUE(data, '$.REGION_ID') = @regionId
     AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
     AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
    {
      regionId: "1757318619480000",
      routeNumber: "9048",
      startDate: "2026-09-19 00:00:00",
      endDate: "2026-09-19 23:59:59",
    }
  );

  // add more queries here the same way...
}

main().catch((err) => {
  console.error("DRY RUN ERROR:", err.message);
});