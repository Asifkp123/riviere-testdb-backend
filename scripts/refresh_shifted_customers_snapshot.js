const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshShiftedCustomersSnapshot() {
  console.log("🚀 Starting Shifted Customers Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated shifted customers into `shifted_customers_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("CUSTOMER_CARE_LOGS", "shifted_customers_snapshot")}
    PARTITION BY shift_date
    CLUSTER BY REGION, SHIFTED_REGION, ROUTE, SHIFTED_ROUTE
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
        COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS PHONE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) AS BUILDING_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_BUILDING_NAME'), '') AS SHIFTED_BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_BUILDING_NUMBER'), '') AS SHIFTED_BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_FLOOR'), '') AS SHIFTED_FLOOR,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_ROOM_NUMBER'), '') AS SHIFTED_ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTING_LOCATION'), '') AS SHIFTING_LOCATION,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_REGION'), JSON_VALUE(data, '$.shiftedRegion'), '') AS SHIFTED_REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_ROUTE'), JSON_VALUE(data, '$.shiftedRoute'), '') AS SHIFTED_ROUTE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.staff'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.salesExecutive'), JSON_VALUE(data, '$.STAFF_NAME'), '') AS ADDED_BY_NAME,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS CREATED_AT_MILLIS,
        COALESCE(
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          DATE(timestamp)
        ) AS shift_date,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'SHIFT_LOCATION'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("CUSTOMER_CARE_LOGS")).table("shifted_customers_snapshot").getMetadata();
  console.log(`✅ shifted_customers_snapshot created with ${meta.numRows} verified completed shifted customer logs!`);

  // 3. Apply BigQuery Search Index
  console.log("\n🔍 Step 2: Applying Search Index `shifted_customers_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS shifted_customers_search_idx
    ON ${bqTable("CUSTOMER_CARE_LOGS", "shifted_customers_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      BUILDING_NAME,
      SHIFTED_BUILDING_NAME,
      SHIFTING_LOCATION,
      ADDED_BY_NAME
    );
  `;
  try {
    const [j2] = await bigquery.createQueryJob({ query: indexSql });
    await j2.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 4. Update `shifted_customers_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 3: Updating `shifted_customers_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("CUSTOMER_CARE_LOGS", "shifted_customers_search_live")} AS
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
        COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS PHONE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) AS BUILDING_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_BUILDING_NAME'), '') AS SHIFTED_BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_BUILDING_NUMBER'), '') AS SHIFTED_BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_FLOOR'), '') AS SHIFTED_FLOOR,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_ROOM_NUMBER'), '') AS SHIFTED_ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SHIFTING_LOCATION'), '') AS SHIFTING_LOCATION,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_REGION'), JSON_VALUE(data, '$.shiftedRegion'), '') AS SHIFTED_REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), '') AS ROUTE,
        COALESCE(JSON_VALUE(data, '$.SHIFTED_ROUTE'), JSON_VALUE(data, '$.shiftedRoute'), '') AS SHIFTED_ROUTE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.staff'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.salesExecutive'), JSON_VALUE(data, '$.STAFF_NAME'), '') AS ADDED_BY_NAME,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS CREATED_AT_MILLIS,
        COALESCE(
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          DATE(timestamp)
        ) AS shift_date,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) = 'SHIFT_LOCATION'
        AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALLED_STATUS'), ''))) = 'COMPLETED'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE,
        CUSTOMER_PHONE, PHONE_NUMBER, BUILDING_NAME, BUILDING_NAME_LOWERCASE,
        BUILDING_NUMBER, FLOOR, ROOM_NUMBER, SHIFTED_BUILDING_NAME, SHIFTED_BUILDING_NUMBER,
        SHIFTED_FLOOR, SHIFTED_ROOM_NUMBER, SHIFTING_LOCATION,
        REGION, SHIFTED_REGION, ROUTE, SHIFTED_ROUTE,
        CUSTOMER_CATEGORY, ADDED_ADMIN_TYPE, ADDED_BY_NAME,
        CREATED_AT_MILLIS, shift_date,
        1 AS priority
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "shifted_customers_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY shift_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();
  console.log("🎉 `shifted_customers_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshShiftedCustomersSnapshot().catch(console.error);
}

module.exports = { refreshShiftedCustomersSnapshot };
