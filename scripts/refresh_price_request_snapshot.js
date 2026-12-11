const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshPriceRequestSnapshot() {
  console.log("🚀 Starting Price Request (Water & Pet Bottle) Snapshot Refresh...");

  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // =========================================================================
  // 1. WATER PRICE DISCOUNT APPROVALS
  // =========================================================================
  console.log("\n📦 Step 1: Baking latest deduplicated Water Price Approvals into `water_price_snapshot`...");
  const waterSnapshotSql = `
    CREATE OR REPLACE TABLE ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "water_price_snapshot")}
    PARTITION BY added_date
    CLUSTER BY REGION, ROUTE_NUMBER, APPROVAL_STATUS, STAFF_TYPE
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
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.STATUS_ADMIN'), 'PENDING'))) AS APPROVAL_STATUS,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), ''))) AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), JSON_VALUE(data, '$.ADDED_STAFF_NAME'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,

        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.SALE_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE.seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.SALE_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.SALE_DATE_MILLI') AS INT64),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.SALE_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS added_millis,

        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "WATER_PRICE_DISCOUNT_APPROVALS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: waterSnapshotSql });
  await j1.getQueryResults();
  const [meta1] = await bigquery.dataset(bqDataset("WATER_PRICE_DISCOUNT_APPROVALS")).table("water_price_snapshot").getMetadata();
  console.log(`✅ water_price_snapshot created with ${meta1.numRows} verified active records!`);

  // Search Index for Water Price
  console.log("\n🔍 Step 2: Applying Search Index `water_price_search_idx`...");
  const waterIdxSql = `
    CREATE SEARCH INDEX IF NOT EXISTS water_price_search_idx
    ON ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "water_price_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      CUSTOMER_CODE,
      REGION,
      ROUTE_NUMBER,
      STAFF_NAME,
      BUILDING_NAME
    );
  `;
  try {
    const [jIdx1] = await bigquery.createQueryJob({ query: waterIdxSql });
    await jIdx1.getQueryResults();
    console.log("✅ Search Index active on water_price_snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index (Water):", err.message);
  }

  // Live View for Water Price
  console.log("\n🌐 Step 3: Updating `water_price_search_live` view with new cutoff timestamp...");
  const waterViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "water_price_search_live")} AS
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
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.STATUS_ADMIN'), 'PENDING'))) AS APPROVAL_STATUS,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), ''))) AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), JSON_VALUE(data, '$.ADDED_STAFF_NAME'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,

        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.SALE_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE.seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.SALE_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.SALE_DATE_MILLI') AS INT64),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.SALE_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS added_millis,
        2 AS priority,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "WATER_PRICE_DISCOUNT_APPROVALS_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    base AS (
      SELECT *, 1 AS priority
      FROM ${bqTable("WATER_PRICE_DISCOUNT_APPROVALS", "water_price_snapshot")}
    ),
    combined AS (
      SELECT * FROM base
      UNION ALL
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j2] = await bigquery.createQueryJob({ query: waterViewSql });
  await j2.getQueryResults();
  console.log("🎉 `water_price_search_live` view updated! Changelog delta is now 0 MB!");

  // =========================================================================
  // 2. PETBOTTLE PRICE DISCOUNT APPROVALS
  // =========================================================================
  console.log("\n📦 Step 4: Baking latest deduplicated Pet Bottle Price Approvals into `petbottle_price_snapshot`...");
  const petSnapshotSql = `
    CREATE OR REPLACE TABLE ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "petbottle_price_snapshot")}
    PARTITION BY added_date
    CLUSTER BY REGION, ROUTE_NUMBER, STAFF_TYPE, STAFF_NAME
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
        COALESCE(JSON_VALUE(data, '$.WHATSAPP_NUMBER'), '') AS WHATSAPP_NUMBER,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.REGION_NAME'), JSON_VALUE(data, '$.REGION'), '') AS REGION_NAME,
        COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.ROUTE_ID'), '') AS ROUTE_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), ''))) AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), JSON_VALUE(data, '$.ADDED_STAFF_NAME'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        JSON_QUERY(data, '$.PRODUCTS') AS PRODUCTS,

        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS added_millis,

        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "PETBOTTLE_PRICE_DISCOUNT_APPROVALS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j3] = await bigquery.createQueryJob({ query: petSnapshotSql });
  await j3.getQueryResults();
  const [meta2] = await bigquery.dataset(bqDataset("PETBOTTLE_PRICE_DISCOUNT_APPROVALS")).table("petbottle_price_snapshot").getMetadata();
  console.log(`✅ petbottle_price_snapshot created with ${meta2.numRows} verified active records!`);

  // Search Index for Pet Bottle
  console.log("\n🔍 Step 5: Applying Search Index `petbottle_price_search_idx`...");
  const petIdxSql = `
    CREATE SEARCH INDEX IF NOT EXISTS petbottle_price_search_idx
    ON ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "petbottle_price_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      CUSTOMER_CODE,
      REGION,
      ROUTE_NUMBER,
      STAFF_NAME,
      BUILDING_NAME
    );
  `;
  try {
    const [jIdx2] = await bigquery.createQueryJob({ query: petIdxSql });
    await jIdx2.getQueryResults();
    console.log("✅ Search Index active on petbottle_price_snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index (Petbottle):", err.message);
  }

  // Live View for Pet Bottle
  console.log("\n🌐 Step 6: Updating `petbottle_price_search_live` view with new cutoff timestamp...");
  const petViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "petbottle_price_search_live")} AS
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
        COALESCE(JSON_VALUE(data, '$.WHATSAPP_NUMBER'), '') AS WHATSAPP_NUMBER,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.REGION_NAME'), JSON_VALUE(data, '$.REGION'), '') AS REGION_NAME,
        COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.ROUTE_ID'), '') AS ROUTE_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), ''))) AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), JSON_VALUE(data, '$.ADDED_STAFF_NAME'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        JSON_QUERY(data, '$.PRODUCTS') AS PRODUCTS,

        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLI') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS added_millis,
        2 AS priority,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "PETBOTTLE_PRICE_DISCOUNT_APPROVALS_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    base AS (
      SELECT *, 1 AS priority
      FROM ${bqTable("PETBOTTLE_PRICE_DISCOUNT_APPROVALS", "petbottle_price_snapshot")}
    ),
    combined AS (
      SELECT * FROM base
      UNION ALL
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j4] = await bigquery.createQueryJob({ query: petViewSql });
  await j4.getQueryResults();
  console.log("🎉 `petbottle_price_search_live` view updated! Changelog delta is now 0 MB!");
  console.log("\n✨ Price Request Snapshots and Live Views successfully refreshed!");
}

if (require.main === module) {
  refreshPriceRequestSnapshot().catch(console.error);
}

module.exports = { refreshPriceRequestSnapshot };
