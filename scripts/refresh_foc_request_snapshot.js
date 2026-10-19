const { bigquery } = require("../src/bigquery");

async function refreshFocRequestSnapshot() {
  console.log("🚀 Starting FOC Request (FOC, Marketing FOC, Pet Bottle FOC) Snapshot Refresh...");

  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // Helper function to build snapshot SQL
  function buildSnapshotSql(dataset, rawTable, snapshotTable) {
    return `
      CREATE OR REPLACE TABLE \`riviere-a1ff4.${dataset}.${snapshotTable}\`
      PARTITION BY added_date
      CLUSTER BY REGION, ROUTE_NUMBER, STATUS, STAFF_TYPE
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
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
          COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS PHONE_NUMBER,
          COALESCE(JSON_VALUE(data, '$.WHATSAPP_NUMBER'), JSON_VALUE(data, '$.CUSTOMER_WHATSAP'), '') AS WHATSAPP_NUMBER,
          COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
          COALESCE(JSON_VALUE(data, '$.REGION_NAME'), JSON_VALUE(data, '$.REGION'), '') AS REGION_NAME,
          COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
          COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
          COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
          COALESCE(JSON_VALUE(data, '$.ROUTE_ID'), '') AS ROUTE_ID,
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.APPROVAL_STATUS'), JSON_VALUE(data, '$.FOC_STATUS'), 'PENDING'))) AS STATUS,
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.JOB_ROLE'), JSON_VALUE(data, '$.ROLE'), ''))) AS STAFF_TYPE,
          COALESCE(
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.STAFF')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_STAFF_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.addedByName')), ''),
            ''
          ) AS STAFF_NAME,
          COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
          COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
          COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,

          COALESCE(
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME.seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE.seconds') AS INT64))),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.REQUESTED_TIME'), 1, 10)),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_DATE'), 1, 10)),
            DATE(timestamp)
          ) AS added_date,

          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
            SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64) * 1000,
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) * 1000,
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.REQUESTED_TIME'))),
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_DATE'))),
            UNIX_MILLIS(timestamp)
          ) AS added_millis,

          ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
        FROM \`riviere-a1ff4.${dataset}.${rawTable}\`
        WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
      )
      SELECT * EXCEPT(rn)
      FROM latest_logs
      WHERE rn = 1 AND operation != 'DELETE'
    `;
  }

  // Helper function to build live view SQL
  function buildLiveViewSql(dataset, rawTable, snapshotTable, liveView) {
    return `
      CREATE OR REPLACE VIEW \`riviere-a1ff4.${dataset}.${liveView}\` AS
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
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
          COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS PHONE_NUMBER,
          COALESCE(JSON_VALUE(data, '$.WHATSAPP_NUMBER'), JSON_VALUE(data, '$.CUSTOMER_WHATSAP'), '') AS WHATSAPP_NUMBER,
          COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
          COALESCE(JSON_VALUE(data, '$.REGION_NAME'), JSON_VALUE(data, '$.REGION'), '') AS REGION_NAME,
          COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
          COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
          COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
          COALESCE(JSON_VALUE(data, '$.ROUTE_ID'), '') AS ROUTE_ID,
          COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.APPROVAL_STATUS'), JSON_VALUE(data, '$.FOC_STATUS'), 'PENDING'))) AS STATUS,
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.JOB_ROLE'), JSON_VALUE(data, '$.ROLE'), ''))) AS STAFF_TYPE,
          COALESCE(
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.STAFF_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.STAFF')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_BY')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.ADDED_STAFF_NAME')), ''),
            NULLIF(TRIM(JSON_VALUE(data, '$.addedByName')), ''),
            ''
          ) AS STAFF_NAME,
          COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
          COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
          COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,

          COALESCE(
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME.seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64))),
            SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE.seconds') AS INT64))),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.REQUESTED_TIME'), 1, 10)),
            SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_DATE'), 1, 10)),
            DATE(timestamp)
          ) AS added_date,

          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
            SAFE_CAST(JSON_VALUE(data, '$.REQUESTED_TIME._seconds') AS INT64) * 1000,
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE._seconds') AS INT64) * 1000,
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.REQUESTED_TIME'))),
            UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_DATE'))),
            UNIX_MILLIS(timestamp)
          ) AS added_millis,
          2 AS priority,
          ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
        FROM \`riviere-a1ff4.${dataset}.${rawTable}\`
        WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
          AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
      ),
      recent_live AS (
        SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
      ),
      base AS (
        SELECT *, 1 AS priority
        FROM \`riviere-a1ff4.${dataset}.${snapshotTable}\`
      ),
      combined AS (
        SELECT * FROM base
        UNION ALL
        SELECT * FROM recent_live
      )
      SELECT * EXCEPT(priority, operation)
      FROM combined
      QUALIFY ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY priority DESC) = 1
         AND operation != 'DELETE'
    `;
  }

  // 1. Regular FOC
  console.log("\n📦 Step 1: Baking `foc_request_snapshot`...");
  const focSnapshotSql = buildSnapshotSql("FOC_REQUESTS", "FOC_REQUESTS_raw_changelog", "foc_request_snapshot");
  const [j1] = await bigquery.createQueryJob({ query: focSnapshotSql });
  await j1.getQueryResults();
  const [meta1] = await bigquery.dataset("FOC_REQUESTS").table("foc_request_snapshot").getMetadata();
  console.log(`✅ foc_request_snapshot created with ${meta1.numRows} verified active records!`);

  // Search Index for Regular FOC
  try {
    console.log("🔍 Creating Search Index `foc_search_idx`...");
    const focIdxSql = `
      CREATE SEARCH INDEX IF NOT EXISTS foc_search_idx
      ON \`riviere-a1ff4.FOC_REQUESTS.foc_request_snapshot\`(
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        CUSTOMER_ID,
        CUSTOMER_CODE,
        REGION,
        ROUTE_NUMBER,
        STAFF_NAME,
        BUILDING_NAME
      )
    `;
    const [jIdx1] = await bigquery.createQueryJob({ query: focIdxSql });
    await jIdx1.getQueryResults();
    console.log("✅ Search Index active on foc_request_snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index (FOC):", err.message);
  }

  // Live View for Regular FOC
  console.log("🌐 Updating `foc_search_live` view...");
  const focViewSql = buildLiveViewSql("FOC_REQUESTS", "FOC_REQUESTS_raw_changelog", "foc_request_snapshot", "foc_search_live");
  const [jView1] = await bigquery.createQueryJob({ query: focViewSql });
  await jView1.getQueryResults();
  console.log("✅ `foc_search_live` view ready!");

  // 2. Marketing FOC (MFOC)
  console.log("\n📦 Step 2: Baking `marketing_foc_snapshot`...");
  const mfocSnapshotSql = buildSnapshotSql("MARKETING_FOC_REQUESTS", "MARKETING_FOC_REQUESTS_raw_changelog", "marketing_foc_snapshot");
  const [j2] = await bigquery.createQueryJob({ query: mfocSnapshotSql });
  await j2.getQueryResults();
  const [meta2] = await bigquery.dataset("MARKETING_FOC_REQUESTS").table("marketing_foc_snapshot").getMetadata();
  console.log(`✅ marketing_foc_snapshot created with ${meta2.numRows} verified active records!`);

  // Search Index for Marketing FOC
  try {
    console.log("🔍 Creating Search Index `mfoc_search_idx`...");
    const mfocIdxSql = `
      CREATE SEARCH INDEX IF NOT EXISTS mfoc_search_idx
      ON \`riviere-a1ff4.MARKETING_FOC_REQUESTS.marketing_foc_snapshot\`(
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        CUSTOMER_ID,
        CUSTOMER_CODE,
        REGION,
        ROUTE_NUMBER,
        STAFF_NAME,
        BUILDING_NAME
      )
    `;
    const [jIdx2] = await bigquery.createQueryJob({ query: mfocIdxSql });
    await jIdx2.getQueryResults();
    console.log("✅ Search Index active on marketing_foc_snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index (Marketing FOC):", err.message);
  }

  // Live View for Marketing FOC
  console.log("🌐 Updating `marketing_foc_search_live` view...");
  const mfocViewSql = buildLiveViewSql("MARKETING_FOC_REQUESTS", "MARKETING_FOC_REQUESTS_raw_changelog", "marketing_foc_snapshot", "marketing_foc_search_live");
  const [jView2] = await bigquery.createQueryJob({ query: mfocViewSql });
  await jView2.getQueryResults();
  console.log("✅ `marketing_foc_search_live` view ready!");

  // 3. Pet Bottle FOC
  console.log("\n📦 Step 3: Baking `petbottle_foc_snapshot`...");
  const petSnapshotSql = buildSnapshotSql("PETBOTTLE_FOC_REQUESTS", "PETBOTTLE_FOC_REQUESTS_raw_changelog", "petbottle_foc_snapshot");
  const [j3] = await bigquery.createQueryJob({ query: petSnapshotSql });
  await j3.getQueryResults();
  const [meta3] = await bigquery.dataset("PETBOTTLE_FOC_REQUESTS").table("petbottle_foc_snapshot").getMetadata();
  console.log(`✅ petbottle_foc_snapshot created with ${meta3.numRows} verified active records!`);

  // Search Index for Pet Bottle FOC
  try {
    console.log("🔍 Creating Search Index `petbottle_foc_search_idx`...");
    const petIdxSql = `
      CREATE SEARCH INDEX IF NOT EXISTS petbottle_foc_search_idx
      ON \`riviere-a1ff4.PETBOTTLE_FOC_REQUESTS.petbottle_foc_snapshot\`(
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        CUSTOMER_ID,
        CUSTOMER_CODE,
        REGION,
        ROUTE_NUMBER,
        STAFF_NAME,
        BUILDING_NAME
      )
    `;
    const [jIdx3] = await bigquery.createQueryJob({ query: petIdxSql });
    await jIdx3.getQueryResults();
    console.log("✅ Search Index active on petbottle_foc_snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index (Pet Bottle FOC):", err.message);
  }

  // Live View for Pet Bottle FOC
  console.log("🌐 Updating `petbottle_foc_search_live` view...");
  const petViewSql = buildLiveViewSql("PETBOTTLE_FOC_REQUESTS", "PETBOTTLE_FOC_REQUESTS_raw_changelog", "petbottle_foc_snapshot", "petbottle_foc_search_live");
  const [jView3] = await bigquery.createQueryJob({ query: petViewSql });
  await jView3.getQueryResults();
  console.log("✅ `petbottle_foc_search_live` view ready!");

  console.log("\n🎉 ALL FOC SNAPSHOT TABLES, SEARCH INDEXES, AND LIVE VIEWS READY!\n");
  return {
    focRows: meta1.numRows,
    mfocRows: meta2.numRows,
    petbottleRows: meta3.numRows,
    cutoff: currentUtcTimestamp,
  };
}

if (require.main === module) {
  refreshFocRequestSnapshot()
    .then((res) => {
      console.log("Refresh completed successfully:", res);
      process.exit(0);
    })
    .catch((err) => {
      console.error("❌ Refresh failed:", err);
      process.exit(1);
    });
}

module.exports = { refreshFocRequestSnapshot };
