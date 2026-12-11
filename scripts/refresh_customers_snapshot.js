const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshSnapshot() {
  console.log("🚀 Starting Customers Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Atomically bake all latest customers directly into customers_snapshot
  console.log("\n📦 Step 1: Atomically baking all latest customers into `customers_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("CUSTOMERS", "customers_snapshot")}
    PARTITION BY RANGE_BUCKET(REGION_BUCKET, GENERATE_ARRAY(0, 100, 1))
    CLUSTER BY ROUTE_NUMBER, CUSTOMER_STATUS, CUSTOMER_CATEGORY
    AS
    SELECT 
      *
    FROM ${bqTable("CUSTOMERS", "customers_search_live")}
  `;
  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("CUSTOMERS")).table("customers_snapshot").getMetadata();
  console.log(`✅ customers_snapshot updated with ${meta.numRows} verified customers!`);

  // 4. Re-apply BigQuery Search Index
  console.log("\n🔍 Step 3: Re-applying Search Index `customer_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS customer_search_idx
    ON ${bqTable("CUSTOMERS", "customers_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      WHATSAPP_NUMBER,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      BUILDING_NAME,
      LOCATION
    );
  `;
  try {
    const [j3] = await bigquery.createQueryJob({ query: indexSql });
    await j3.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (indexErr) {
    console.warn("⚠️ Search index creation skipped or quota reached (continuing to Step 4):", indexErr.message);
  }

  // 5. Update `customers_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 4: Updating `customers_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("CUSTOMERS", "customers_search_live")} AS
    WITH recent_changelog_latest AS (
      SELECT
        COALESCE(document_id, CUSTOMER_ID, JSON_VALUE(data, '$.CUSTOMER_ID')) AS CUSTOMER_ID,
        COALESCE(CUSTOMER_CODE, JSON_VALUE(data, '$.CUSTOMER_CODE'), '') AS CUSTOMER_CODE,
        COALESCE(CUSTOMER_NAME, JSON_VALUE(data, '$.CUSTOMER_NAME'), '') AS CUSTOMER_NAME,
        COALESCE(CUSTOMER_NAME_LOWERCASE, LOWER(COALESCE(CUSTOMER_NAME, JSON_VALUE(data, '$.CUSTOMER_NAME'))), '') AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(CUSTOMER_PHONE, JSON_VALUE(data, '$.CUSTOMER_PHONE'), '') AS CUSTOMER_PHONE,
        COALESCE(WHATSAPP_NUMBER, JSON_VALUE(data, '$.WHATSAPP_NUMBER'), '') AS WHATSAPP_NUMBER,
        COALESCE(BUILDING_NAME, JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(BUILDING_NAME_LOWERCASE, LOWER(COALESCE(BUILDING_NAME, JSON_VALUE(data, '$.BUILDING_NAME'))), '') AS BUILDING_NAME_LOWERCASE,
        COALESCE(BUILDING_NUMBER, JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(BUILDING_ID, JSON_VALUE(data, '$.BUILDING_ID'), '') AS BUILDING_ID,
        COALESCE(BUILDING_LOCATION, JSON_VALUE(data, '$.BUILDING_LOCATION'), '') AS BUILDING_LOCATION,
        COALESCE(LOCATION, JSON_VALUE(data, '$.LOCATION'), '-') AS LOCATION,
        COALESCE(LOCATION_LOWERCASE, LOWER(COALESCE(LOCATION, JSON_VALUE(data, '$.LOCATION'))), '-') AS LOCATION_LOWERCASE,
        COALESCE(ROOM_NUMBER, JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(FLOOR, JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(REGION, JSON_VALUE(data, '$.REGION'), '') AS REGION,
        COALESCE(REGION_LOWERCASE, LOWER(COALESCE(REGION, JSON_VALUE(data, '$.REGION'))), '') AS REGION_LOWERCASE,
        COALESCE(ROUTE_NUMBER, JSON_VALUE(data, '$.ROUTE_NUMBER'), '') AS ROUTE_NUMBER,
        COALESCE(CUSTOMER_CATEGORY, JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        COALESCE(CUSTOMER_STATUS, JSON_VALUE(data, '$.CUSTOMER_STATUS'), '') AS CUSTOMER_STATUS,
        COALESCE(VACATION_STATUS, JSON_VALUE(data, '$.VACATION_STATUS'), '') AS VACATION_STATUS,
        COALESCE(DND_STATUS, JSON_VALUE(data, '$.DND_STATUS'), '') AS DND_STATUS,
        COALESCE(ENQUIRY_STATUS, JSON_VALUE(data, '$.ENQUIRY_STATUS'), '') AS ENQUIRY_STATUS,
        COALESCE(FOLLOWUP_STATUS, JSON_VALUE(data, '$.FOLLOWUP_STATUS'), '') AS FOLLOWUP_STATUS,
        IF(ARRAY_LENGTH(DELIVERY_DAY) > 0, DELIVERY_DAY, JSON_EXTRACT_STRING_ARRAY(data, '$.DELIVERY_DAY')) AS DELIVERY_DAY,
        COALESCE(CUSTOMER_PRICE, SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_PRICE') AS FLOAT64), 0.0) AS CUSTOMER_PRICE,
        COALESCE(CUSTOMER_TAX_CATEGORY, JSON_VALUE(data, '$.CUSTOMER_TAX_CATEGORY'), '') AS CUSTOMER_TAX_CATEGORY,
        COALESCE(VAT_AMOUNT, SAFE_CAST(JSON_VALUE(data, '$.VAT_AMOUNT') AS FLOAT64), 0.0) AS VAT_AMOUNT,
        COALESCE(REQUIRED_BOTTLES, SAFE_CAST(JSON_VALUE(data, '$.REQUIRED_BOTTLES') AS INT64), 0) AS REQUIRED_BOTTLES,
        COALESCE(DSR_BOTTLES, SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
        COALESCE(EMAIL_ID, JSON_VALUE(data, '$.EMAIL_ID'), '') AS EMAIL_ID,
        COALESCE(STREET_NAME, JSON_VALUE(data, '$.STREET_NAME'), '') AS STREET_NAME,
        COALESCE(MAIN_ROAD, JSON_VALUE(data, '$.MAIN_ROAD'), '') AS MAIN_ROAD,
        COALESCE(LAND_MARK, JSON_VALUE(data, '$.LAND_MARK'), '') AS LAND_MARK,
        COALESCE(REMARKS, JSON_VALUE(data, '$.REMARKS'), '') AS REMARKS,
        COALESCE(SECTION, JSON_VALUE(data, '$.SECTION'), '') AS SECTION,
        COALESCE(PET_BOTTLE_CUSTOMER, JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO') AS PET_BOTTLE_CUSTOMER,
        COALESCE(ONE_TIME_CUSTOMER, JSON_VALUE(data, '$.ONE_TIME_CUSTOMER'), 'NO') AS ONE_TIME_CUSTOMER,
        COALESCE(CREDIT_CUSTOMER, JSON_VALUE(data, '$.CREDIT_CUSTOMER'), 'NO') AS CREDIT_CUSTOMER,
        COALESCE(APPROVED_FOC_BOTTLES, JSON_VALUE(data, '$.APPROVED_FOC_BOTTLES'), '0') AS APPROVED_FOC_BOTTLES,
        COALESCE(APPROVED_MARKETING_FOC_BOTTLES, JSON_VALUE(data, '$.APPROVED_MARKETING_FOC_BOTTLES'), '0') AS APPROVED_MARKETING_FOC_BOTTLES,
        COALESCE(
          IF(JSON_VALUE(data, '$.JOINED_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') IS NOT NULL,
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') IS NOT NULL,
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64)) AS STRING),
             NULL),
          NULLIF(JSON_VALUE(data, '$.JOINED_DATE'), ''),
          NULLIF(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE'), ''),
          CUSTOMER_JOINED_DATE,
          ''
        ) AS CUSTOMER_JOINED_DATE,
        COALESCE(
          IF(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') IS NOT NULL AND SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64) > 0,
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64)) AS STRING),
             NULL),
          NULLIF(JSON_VALUE(data, '$.INACTIVE_DATE'), ''),
          ''
        ) AS INACTIVE_DATE,
        COALESCE(JSON_VALUE(data, '$.CURRENT_WEEKLY_CONSUMPTION'), '') AS CURRENT_WEEKLY_CONSUMPTION,
        COALESCE(
          NULLIF(SAFE_CAST(added_date AS STRING), ''),
          IF(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL,
             CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) > 0,
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64)) AS STRING),
             NULL),
          IF(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') IS NOT NULL AND SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) > 0,
             CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64)) AS STRING),
             NULL),
          IF(ADDED_DATE_MILLIS IS NOT NULL AND ADDED_DATE_MILLIS > 0,
             CAST(TIMESTAMP_MILLIS(ADDED_DATE_MILLIS) AS STRING),
             NULL),
          NULLIF(JSON_VALUE(data, '$.ADDED_BY_DATE'), ''),
          NULLIF(JSON_VALUE(data, '$.ADDED_DATE'), ''),
          ''
        ) AS ADDED_BY_DATE,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          ADDED_DATE_MILLIS,
          0
        ) AS ADDED_BY_DATE_MILLIS,
        IF(ARRAY_LENGTH(CUSTOMER_PHONE_NUMBERS) > 0, CUSTOMER_PHONE_NUMBERS, JSON_EXTRACT_STRING_ARRAY(data, '$.CUSTOMER_PHONE_NUMBERS')) AS CUSTOMER_PHONE_NUMBERS,
        LATITUDE,
        LONGITUDE,
        COALESCE(ADDED_ADMIN_TYPE, JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(JSON_VALUE(data, '$.ADDED_BY_NAME'), ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '') AS ADDED_BY_NAME,
        COALESCE(NULLIF(ADDED_BY, ''), NULLIF(JSON_VALUE(data, '$.ADDED_BY'), ''), '') AS ADDED_BY,
        COALESCE(NULLIF(SALES_MAN, ''), NULLIF(JSON_VALUE(data, '$.SALES_MAN'), ''), '') AS SALES_MAN,
        COALESCE(NULLIF(SALES_EXECUTIVE, ''), NULLIF(JSON_VALUE(data, '$.SALES_EXECUTIVE'), ''), '') AS SALES_EXECUTIVE,
        COALESCE(
          ADDED_DATE_MILLIS,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          0
        ) AS ADDED_DATE_MILLIS,
        MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(COALESCE(REGION, JSON_VALUE(data, '$.REGION'), ''))))), 100) AS REGION_BUCKET,
        COALESCE(JSON_VALUE(data, '$.EXISTING_CUSTOMER'), 'NO') AS EXISTING_CUSTOMER,
        COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), '') AS CALL_TYPE,
        operation,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("CUSTOMERS", "customer_realtime_raw_changelog")}
      WHERE timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE, CUSTOMER_PHONE, WHATSAPP_NUMBER,
        BUILDING_NAME, BUILDING_NAME_LOWERCASE, BUILDING_NUMBER, BUILDING_ID, BUILDING_LOCATION,
        LOCATION, LOCATION_LOWERCASE, ROOM_NUMBER, FLOOR, REGION, REGION_LOWERCASE, ROUTE_NUMBER,
        CUSTOMER_CATEGORY, CUSTOMER_STATUS, VACATION_STATUS, DND_STATUS, ENQUIRY_STATUS, FOLLOWUP_STATUS,
        DELIVERY_DAY, CUSTOMER_PRICE, CUSTOMER_TAX_CATEGORY, VAT_AMOUNT, REQUIRED_BOTTLES, DSR_BOTTLES,
        EMAIL_ID, STREET_NAME, MAIN_ROAD, LAND_MARK, REMARKS, SECTION, PET_BOTTLE_CUSTOMER,
        ONE_TIME_CUSTOMER, CREDIT_CUSTOMER, APPROVED_FOC_BOTTLES, APPROVED_MARKETING_FOC_BOTTLES,
        CUSTOMER_JOINED_DATE, INACTIVE_DATE, CURRENT_WEEKLY_CONSUMPTION, ADDED_BY_DATE, ADDED_BY_DATE_MILLIS,
        CUSTOMER_PHONE_NUMBERS, LATITUDE, LONGITUDE, ADDED_ADMIN_TYPE, ADDED_BY_NAME, ADDED_BY,
        SALES_MAN, SALES_EXECUTIVE, ADDED_DATE_MILLIS, REGION_BUCKET,
        'NO' AS EXISTING_CUSTOMER, '' AS CALL_TYPE,
        'INSERT' AS operation,
        1 AS priority
      FROM ${bqTable("CUSTOMERS", "customers_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY CUSTOMER_ID ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j4] = await bigquery.createQueryJob({ query: updateViewSql });
  await j4.getQueryResults();
  console.log("🎉 `customers_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

// Run directly if invoked via CLI
if (require.main === module) {
  refreshSnapshot().catch(console.error);
}

module.exports = { refreshSnapshot, refreshCustomersSnapshot: refreshSnapshot };
