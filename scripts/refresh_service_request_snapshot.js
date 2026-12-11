const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshServiceRequestSnapshot() {
  console.log("🚀 Starting Service Request Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated service requests into `service_request_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("SERVICE_REQUEST", "service_request_snapshot")}
    PARTITION BY service_date
    CLUSTER BY REGION, ROUTE_NUMBER, SERVICE_STATUS, COMPLAINT_TYPE
    AS
    WITH latest_service_requests AS (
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
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.CUSTOMER_REGION'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.REQUEST_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALL_TYPE_STATUS'), ''))) AS SERVICE_STATUS,
        COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), JSON_VALUE(data, '$.COMPLAINT_TITLE'), '') AS COMPLAINT_TYPE,
        COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '') AS COMPLAINT_BRIEF,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.ROLE'), ''))) AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.PICKED_UP_BY'), JSON_VALUE(data, '$.ADDED_ADMIN_NAME'), JSON_VALUE(data, '$.SALES_MAN'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.SERVICED_USER_NAME'), JSON_VALUE(data, '$.IN_PROGRESS_USER_NAME'), '') AS TECHNICIAN_NAME,
        COALESCE(JSON_VALUE(data, '$.PRODUCTS.PRODUCT_CATEGORY_NAME'), JSON_VALUE(data, '$.PRODUCT_CATEGORY_NAME'), JSON_VALUE(data, '$.PRODUCTS.CATEGORY'), JSON_VALUE(data, '$.PRODUCTS.SALE_TYPE'), '') AS COOLER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.PRODUCTS.PRODUCT_NAME'), JSON_VALUE(data, '$.PRODUCT_NAME'), '') AS PRODUCT_NAME,
        COALESCE(JSON_VALUE(data, '$.OUT_SIDE_COOLER_STATUS'), JSON_VALUE(data, '$.REQUEST_STATUS'), JSON_VALUE(data, '$.OUT_SIDE_COOLER'), '') AS STANDBY_STATUS,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SERIAL_NUMBER'), JSON_VALUE(data, '$.PRODUCTS.SERIAL_NUMBER'), '') AS SERIAL_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SERVICE_REQUEST_ID'), '') AS SERVICE_REQUEST_ID,
        COALESCE(JSON_VALUE(data, '$.ORDER_NUMBER'), '') AS ORDER_NUMBER,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS service_date_millis,
        COALESCE(
          SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64))),
          DATE(timestamp)
        ) AS service_date,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("SERVICE_REQUEST", "SERVICE_REQUEST_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
        AND (
          JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
          JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL OR
          JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL OR
          JSON_VALUE(data, '$.SERVICE_REQUEST_ID') IS NOT NULL
        )
    )
    SELECT * EXCEPT(rn)
    FROM latest_service_requests
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("SERVICE_REQUEST")).table("service_request_snapshot").getMetadata();
  console.log(`✅ service_request_snapshot created with ${meta.numRows} verified active service requests!`);

  // 3. Apply BigQuery Search Index
  console.log("\n🔍 Step 2: Applying Search Index `service_request_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS service_request_search_idx
    ON ${bqTable("SERVICE_REQUEST", "service_request_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      CUSTOMER_CODE,
      SERIAL_NUMBER,
      SERVICE_REQUEST_ID,
      ORDER_NUMBER,
      COMPLAINT_TYPE,
      BUILDING_NAME,
      STAFF_NAME
    );
  `;
  try {
    const [j2] = await bigquery.createQueryJob({ query: indexSql });
    await j2.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 4. Update `service_request_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 3: Updating `service_request_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("SERVICE_REQUEST", "service_request_search_live")} AS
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
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.CUSTOMER_REGION'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.REQUEST_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALL_TYPE_STATUS'), ''))) AS SERVICE_STATUS,
        COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), JSON_VALUE(data, '$.COMPLAINT_TITLE'), '') AS COMPLAINT_TYPE,
        COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '') AS COMPLAINT_BRIEF,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.ROLE'), ''))) AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.PICKED_UP_BY'), JSON_VALUE(data, '$.ADDED_ADMIN_NAME'), JSON_VALUE(data, '$.SALES_MAN'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.SERVICED_USER_NAME'), JSON_VALUE(data, '$.IN_PROGRESS_USER_NAME'), '') AS TECHNICIAN_NAME,
        COALESCE(JSON_VALUE(data, '$.PRODUCTS.PRODUCT_CATEGORY_NAME'), JSON_VALUE(data, '$.PRODUCT_CATEGORY_NAME'), JSON_VALUE(data, '$.PRODUCTS.CATEGORY'), JSON_VALUE(data, '$.PRODUCTS.SALE_TYPE'), '') AS COOLER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.PRODUCTS.PRODUCT_NAME'), JSON_VALUE(data, '$.PRODUCT_NAME'), '') AS PRODUCT_NAME,
        COALESCE(JSON_VALUE(data, '$.OUT_SIDE_COOLER_STATUS'), JSON_VALUE(data, '$.REQUEST_STATUS'), JSON_VALUE(data, '$.OUT_SIDE_COOLER'), '') AS STANDBY_STATUS,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SERIAL_NUMBER'), JSON_VALUE(data, '$.PRODUCTS.SERIAL_NUMBER'), '') AS SERIAL_NUMBER,
        COALESCE(JSON_VALUE(data, '$.SERVICE_REQUEST_ID'), '') AS SERVICE_REQUEST_ID,
        COALESCE(JSON_VALUE(data, '$.ORDER_NUMBER'), '') AS ORDER_NUMBER,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS service_date_millis,
        COALESCE(
          SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.PICKED_UP_TIMESTAMP._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64))),
          DATE(timestamp)
        ) AS service_date,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("SERVICE_REQUEST", "SERVICE_REQUEST_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
        AND (
          JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
          JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL OR
          JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL OR
          JSON_VALUE(data, '$.SERVICE_REQUEST_ID') IS NOT NULL
        )
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE,
        CUSTOMER_PHONE, PHONE_NUMBER, REGION, ROUTE_NUMBER, CUSTOMER_CATEGORY,
        SERVICE_STATUS, COMPLAINT_TYPE, COMPLAINT_BRIEF,
        ADDED_ADMIN_TYPE, STAFF_NAME, TECHNICIAN_NAME,
        COOLER_CATEGORY, PRODUCT_NAME, STANDBY_STATUS,
        LOCATION, BUILDING_NAME, BUILDING_NUMBER,
        SERIAL_NUMBER, SERVICE_REQUEST_ID, ORDER_NUMBER,
        service_date_millis, service_date,
        1 AS priority
      FROM ${bqTable("SERVICE_REQUEST", "service_request_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY service_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();
  console.log("🎉 `service_request_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshServiceRequestSnapshot().catch(console.error);
}

module.exports = { refreshServiceRequestSnapshot };
