const { bigquery } = require("../src/bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";

async function refreshReactiveCustomersSnapshot() {
  console.log("🚀 Starting Re-Active Customers Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new clustered snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated re-active customers into `reactive_customers_snapshot_refreshed`...");
  const createSql = `
    CREATE OR REPLACE TABLE \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_snapshot_refreshed\`
    CLUSTER BY REGION, ROUTE_NUMBER
    AS
    WITH latest_docs AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.REGION'), '') AS REGION,
        LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) AS REGION_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        -- Sort timestamp derivation
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE[0]._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          0
        ) AS sort_timestamp,
        -- Reactive timestamp derivation
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE[0]._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) * 1000,
          0
        ) AS reactive_timestamp,
        -- Inactive timestamp derivation
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME._seconds') AS INT64) * 1000,
          0
        ) AS inactive_timestamp,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM \`${BQ_PROJECT}.CUSTOMERS.CUSTOMERS_raw_changelog\`
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
        AND (
          (JSON_EXTRACT(data, '$.REACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.REACTIVE_DATE') != 'null') OR 
          (JSON_EXTRACT(data, '$.ACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.ACTIVE_DATE') != 'null') OR
          JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') IS NOT NULL OR
          JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') IS NOT NULL
        )
    )
    SELECT * EXCEPT(rn)
    FROM latest_docs
    WHERE rn = 1 AND operation != 'DELETE';
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset("CUSTOMERS").table("reactive_customers_snapshot_refreshed").getMetadata();
  console.log(`✅ reactive_customers_snapshot_refreshed created with ${meta.numRows} verified reactive customers!`);

  // 3. Atomically replace base table
  console.log("\n🔄 Step 2: Atomically replacing `reactive_customers_snapshot` with fresh clustered table...");
  const swapSql = `
    CREATE OR REPLACE TABLE \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_snapshot\`
    CLUSTER BY REGION, ROUTE_NUMBER
    AS
    SELECT * FROM \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_snapshot_refreshed\`;
  `;
  const [j2] = await bigquery.createQueryJob({ query: swapSql });
  await j2.getQueryResults();

  // Clean up temp refreshed table
  await bigquery.dataset("CUSTOMERS").table("reactive_customers_snapshot_refreshed").delete();
  console.log("✅ `reactive_customers_snapshot` successfully replaced!");

  // 4. Create BigQuery Search Index
  console.log("\n🔍 Step 3: Re-applying Search Index `reactive_customers_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS reactive_customers_search_idx
    ON \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_snapshot\`(
      CUSTOMER_NAME,
      CUSTOMER_CODE,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      REGION,
      ROUTE_NUMBER,
      BUILDING_NAME,
      LOCATION
    );
  `;
  try {
    const [j3] = await bigquery.createQueryJob({ query: indexSql });
    await j3.getQueryResults();
    console.log("✅ Search Index active on reactive customers snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 5. Create / Update `reactive_customers_search_live` view
  console.log("\n🌐 Step 4: Updating `reactive_customers_search_live` hybrid view...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_search_live\` AS
    WITH recent_changelog_latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.REGION'), '') AS REGION,
        LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) AS REGION_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE[0]._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          0
        ) AS sort_timestamp,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE[0]._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) * 1000,
          0
        ) AS reactive_timestamp,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME._seconds') AS INT64) * 1000,
          0
        ) AS inactive_timestamp,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM \`${BQ_PROJECT}.CUSTOMERS.CUSTOMERS_raw_changelog\`
      WHERE timestamp >= TIMESTAMP('${currentUtcTimestamp}')
        AND (
          (JSON_EXTRACT(data, '$.REACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.REACTIVE_DATE') != 'null') OR 
          (JSON_EXTRACT(data, '$.ACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.ACTIVE_DATE') != 'null') OR
          JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') IS NOT NULL OR
          JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') IS NOT NULL
        )
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE, CUSTOMER_PHONE,
        REGION, REGION_LOWERCASE, ROUTE_NUMBER, LOCATION, BUILDING_NAME, BUILDING_NUMBER,
        FLOOR, ROOM_NUMBER, sort_timestamp, reactive_timestamp, inactive_timestamp,
        1 AS priority
      FROM \`${BQ_PROJECT}.CUSTOMERS.reactive_customers_snapshot\`
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j4] = await bigquery.createQueryJob({ query: updateViewSql });
  await j4.getQueryResults();
  console.log("🎉 `reactive_customers_search_live` view updated with fresh cutoff! Delta is now 0 MB!");
}

if (require.main === module) {
  refreshReactiveCustomersSnapshot()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { refreshReactiveCustomersSnapshot };
