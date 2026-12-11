const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshEnquiriesSnapshot() {
  console.log("🚀 Starting Enquiries Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated enquiries into `enquiries_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("ENQUIRIES", "enquiries_snapshot")}
    PARTITION BY enquiry_date
    CLUSTER BY REGION, ROUTE_NUMBER, CUSTOMER_CATEGORY, ENQUIRY_STATUS
    AS
    WITH latest_enquiries AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.ENQUIRY_ID'), '') AS ENQUIRY_ID,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ENQUIRY_STATUS'), ''))) AS ENQUIRY_STATUS,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.staff'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.salesExecutive'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.staffName'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), JSON_VALUE(data, '$.BUILDING_LOCATION'), '') AS LOCATION,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ONE_TIME_CUSTOMER'), ''))) AS ONE_TIME_CUSTOMER,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), ''))) AS PET_BOTTLE_CUSTOMER,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) AS PET_BOTTLE_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS INT64), 0) AS EXTRA_APPROVED_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES') AS INT64), 0) AS NUMBER_OF_MARKETING_FOC_BOTTLES,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(timestamp)
        ) AS enquiry_date_millis,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          DATE(timestamp)
        ) AS enquiry_date,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("ENQUIRIES", "ENQUIRIES_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_enquiries
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("ENQUIRIES")).table("enquiries_snapshot").getMetadata();
  console.log(`✅ enquiries_snapshot created with ${meta.numRows} verified active enquiries!`);

  // 3. Apply BigQuery Search Index
  console.log("\n🔍 Step 2: Applying Search Index `enquiries_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS enquiries_search_idx
    ON ${bqTable("ENQUIRIES", "enquiries_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      ENQUIRY_ID,
      BUILDING_NAME,
      LOCATION,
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

  // 4. Update `enquiries_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 3: Updating `enquiries_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("ENQUIRIES", "enquiries_search_live")} AS
    WITH recent_changelog_latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.ENQUIRY_ID'), '') AS ENQUIRY_ID,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ENQUIRY_STATUS'), ''))) AS ENQUIRY_STATUS,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.staff'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.salesExecutive'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.staffName'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), JSON_VALUE(data, '$.BUILDING_LOCATION'), '') AS LOCATION,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ONE_TIME_CUSTOMER'), ''))) AS ONE_TIME_CUSTOMER,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), ''))) AS PET_BOTTLE_CUSTOMER,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) AS PET_BOTTLE_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS INT64), 0) AS EXTRA_APPROVED_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.NUMBER_OF_MARKETING_FOC_BOTTLES') AS INT64), 0) AS NUMBER_OF_MARKETING_FOC_BOTTLES,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(timestamp)
        ) AS enquiry_date_millis,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ENQUIRY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          DATE(timestamp)
        ) AS enquiry_date,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("ENQUIRIES", "ENQUIRIES_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        CUSTOMER_ID, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE,
        CUSTOMER_PHONE, ENQUIRY_ID,
        REGION, ROUTE_NUMBER, CUSTOMER_CATEGORY, ENQUIRY_STATUS,
        ADDED_ADMIN_TYPE, ADDED_BY_NAME,
        BUILDING_NAME, BUILDING_NUMBER, LOCATION,
        ONE_TIME_CUSTOMER, PET_BOTTLE_CUSTOMER,
        PET_BOTTLE_FOC_COUNT, EXTRA_APPROVED_FOC_COUNT, NUMBER_OF_MARKETING_FOC_BOTTLES,
        enquiry_date_millis, enquiry_date,
        1 AS priority
      FROM ${bqTable("ENQUIRIES", "enquiries_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY enquiry_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();
  console.log("🎉 `enquiries_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshEnquiriesSnapshot().catch(console.error);
}

module.exports = { refreshEnquiriesSnapshot };
