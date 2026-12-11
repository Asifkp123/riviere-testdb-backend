const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshCancelledDsrSnapshot() {
  console.log("🚀 Starting Cancelled DSR BigQuery Snapshot Refresh...");

  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // Step 1: Create Partitioned and Clustered Base Snapshot Table
  console.log("\n📦 Step 1: Baking `cancelled_dsr_snapshot` from raw changelog...");
  const snapshotSql = `
    CREATE OR REPLACE TABLE ${bqTable("CANCELLED_DSR", "cancelled_dsr_snapshot")}
    PARTITION BY cancelled_date
    CLUSTER BY REGION, ROUTE, CANCELLED_STAFF_TYPE, CANCELLED_REASON
    AS
    WITH latest_logs AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.REGION'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_TYPE,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_STAFF_TYPE'), JSON_VALUE(data, '$.CANCELLED_STAFF_ROLE'), '') AS CANCELLED_STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_STAFF'), '') AS CANCELLED_STAFF,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_REASON'), JSON_VALUE(data, '$.CANCEL_REASON'), '') AS CANCELLED_REASON,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FOLLOWUP_STAFF'), '') AS FOLLOWUP_STAFF,
        JSON_EXTRACT(data, '$.SERVICE_DAY') AS SERVICE_DAY_RAW,
        COALESCE(JSON_VALUE(data, '$.SERVICE_DAY'), '') AS SERVICE_DAY,

        COALESCE(
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE._seconds') AS INT64)), 'Asia/Dubai'),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE_MILLIS') AS INT64)), 'Asia/Dubai'),
          SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(data, '$.CANCELLED_DATE')), 'Asia/Dubai'),
          SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.CANCELLED_DATE')), 'Asia/Dubai'),
          DATE(timestamp, 'Asia/Dubai')
        ) AS cancelled_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE_MILLIS') AS INT64),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(data, '$.CANCELLED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.CANCELLED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS cancelled_millis,

        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("CANCELLED_DSR", "CANCELLED_DSR_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: snapshotSql });
  await j1.getQueryResults();
  const [meta1] = await bigquery.dataset(bqDataset("CANCELLED_DSR")).table("cancelled_dsr_snapshot").getMetadata();
  console.log(`✅ \`cancelled_dsr_snapshot\` created with ${meta1.numRows} verified active records!`);

  // Step 2: Create Search Index
  console.log("\n🔍 Step 2: Creating Search Index `cancelled_dsr_search_idx`...");
  try {
    const idxSql = `
      CREATE SEARCH INDEX IF NOT EXISTS cancelled_dsr_search_idx
      ON ${bqTable("CANCELLED_DSR", "cancelled_dsr_snapshot")}(
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        CUSTOMER_ID,
        CUSTOMER_CODE,
        REGION,
        ROUTE,
        CANCELLED_STAFF,
        BUILDING_NAME,
        LOCATION
      )
    `;
    const [jIdx] = await bigquery.createQueryJob({ query: idxSql });
    await jIdx.getQueryResults();
    console.log("✅ Search Index active on `cancelled_dsr_snapshot`!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // Step 3: Create Hybrid Live View
  console.log("\n🌐 Step 3: Updating `cancelled_dsr_search_live` view...");
  const liveViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("CANCELLED_DSR", "cancelled_dsr_search_live")} AS
    WITH recent_changelog_latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.REGION'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_TYPE,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_STAFF_TYPE'), JSON_VALUE(data, '$.CANCELLED_STAFF_ROLE'), '') AS CANCELLED_STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_STAFF'), '') AS CANCELLED_STAFF,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_REASON'), JSON_VALUE(data, '$.CANCEL_REASON'), '') AS CANCELLED_REASON,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FOLLOWUP_STAFF'), '') AS FOLLOWUP_STAFF,
        JSON_EXTRACT(data, '$.SERVICE_DAY') AS SERVICE_DAY_RAW,
        COALESCE(JSON_VALUE(data, '$.SERVICE_DAY'), '') AS SERVICE_DAY,

        COALESCE(
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE._seconds') AS INT64)), 'Asia/Dubai'),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE_MILLIS') AS INT64)), 'Asia/Dubai'),
          SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(data, '$.CANCELLED_DATE')), 'Asia/Dubai'),
          SAFE.DATE(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.CANCELLED_DATE')), 'Asia/Dubai'),
          DATE(timestamp, 'Asia/Dubai')
        ) AS cancelled_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_DATE_MILLIS') AS INT64),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%dT%H:%M:%E*SZ', JSON_VALUE(data, '$.CANCELLED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.CANCELLED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS cancelled_millis,
        2 AS priority,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("CANCELLED_DSR", "CANCELLED_DSR_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    base AS (
      SELECT *, 1 AS priority
      FROM ${bqTable("CANCELLED_DSR", "cancelled_dsr_snapshot")}
    ),
    combined AS (
      SELECT * FROM base
      UNION ALL
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY cancelled_date, document_id ORDER BY priority DESC) = 1
       AND operation != 'DELETE'
  `;

  const [jView] = await bigquery.createQueryJob({ query: liveViewSql });
  await jView.getQueryResults();
  console.log("✅ `cancelled_dsr_search_live` view ready!");

  console.log("\n🎉 CANCELLED DSR SNAPSHOT & LIVE VIEW REFRESH COMPLETE!\n");
  return {
    rows: meta1.numRows,
    cutoff: currentUtcTimestamp,
  };
}

if (require.main === module) {
  refreshCancelledDsrSnapshot()
    .then((res) => {
      console.log("Refresh completed successfully:", res);
      process.exit(0);
    })
    .catch((err) => {
      console.error("❌ Refresh failed:", err);
      process.exit(1);
    });
}

module.exports = { refreshCancelledDsrSnapshot };
