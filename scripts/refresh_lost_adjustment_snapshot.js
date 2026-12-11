const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshLostAdjustmentSnapshot() {
  console.log("🚀 Starting Lost Adjustment Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated lost adjustment records into `lost_adjustment_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("CUSTOMER_CARE_LOGS", "lost_adjustment_snapshot")}
    PARTITION BY adjustment_date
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
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_BY_TYPE'), JSON_VALUE(data, '$.USER_TYPE'), '') AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.SALES_EXECUTIVE'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') AS LOST_PRODUCTS_NOT_GIVEN,
        JSON_QUERY(data, '$.LOST_PRODUCTS') AS LOST_PRODUCTS,
        JSON_QUERY(data, '$.PRODUCTS') AS PRODUCTS,
        COALESCE(JSON_VALUE(data, '$.PRODUCT_NAME'), '') AS PRODUCT_NAME,
        COALESCE(JSON_VALUE(data, '$.DELIVERY_DAY'), JSON_VALUE(data, '$.DELIVERY_DAYS'), JSON_VALUE(data, '$.SERVICE_DAY'), JSON_VALUE(data, '$.SERVICE_DAYS'), '') AS SERVICE_DAYS,
        
        SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.DATE'), 1, 10)) AS log_date,
        
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.DATE'), 1, 10)),
          DATE(timestamp)
        ) AS adjustment_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS adjustment_millis,

        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.FROM'), ''))) = 'LOST_ADJUSTMENT'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'LOSTADJUSTMENT'
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') IS NOT NULL
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') != '{}'
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("CUSTOMER_CARE_LOGS")).table("lost_adjustment_snapshot").getMetadata();
  console.log(`✅ lost_adjustment_snapshot created with ${meta.numRows} verified active records!`);

  // 3. Apply BigQuery Search Index
  console.log("\n🔍 Step 2: Applying Search Index `lost_adjustment_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS lost_adjustment_search_idx
    ON ${bqTable("CUSTOMER_CARE_LOGS", "lost_adjustment_snapshot")}(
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
    const [j2] = await bigquery.createQueryJob({ query: indexSql });
    await j2.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 4. Update `lost_adjustment_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 3: Updating `lost_adjustment_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("CUSTOMER_CARE_LOGS", "lost_adjustment_search_live")} AS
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
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.REGION_NAME'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.STAFF_TYPE'), JSON_VALUE(data, '$.ADDED_BY_TYPE'), JSON_VALUE(data, '$.USER_TYPE'), '') AS STAFF_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.SALES_EXECUTIVE'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.ADDED_BY'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') AS LOST_PRODUCTS_NOT_GIVEN,
        JSON_QUERY(data, '$.LOST_PRODUCTS') AS LOST_PRODUCTS,
        JSON_QUERY(data, '$.PRODUCTS') AS PRODUCTS,
        COALESCE(JSON_VALUE(data, '$.PRODUCT_NAME'), '') AS PRODUCT_NAME,
        COALESCE(JSON_VALUE(data, '$.DELIVERY_DAY'), JSON_VALUE(data, '$.DELIVERY_DAYS'), JSON_VALUE(data, '$.SERVICE_DAY'), JSON_VALUE(data, '$.SERVICE_DAYS'), '') AS SERVICE_DAYS,
        
        SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.DATE'), 1, 10)) AS log_date,
        
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.DATE'), 1, 10)),
          DATE(timestamp)
        ) AS adjustment_date,

        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT.seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS adjustment_millis,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.FROM'), ''))) = 'LOST_ADJUSTMENT'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'LOSTADJUSTMENT'
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') IS NOT NULL
        AND JSON_QUERY(data, '$.LOST_PRODUCTS_NOT_GIVEN') != '{}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    base AS (
      SELECT *, 1 AS priority
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "lost_adjustment_snapshot")}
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

  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();
  console.log("🎉 `lost_adjustment_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshLostAdjustmentSnapshot().catch(console.error);
}

module.exports = { refreshLostAdjustmentSnapshot };
