const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshBillsSnapshot() {
  console.log("🚀 Starting Bills Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated bills into `bills_snapshot_refreshed`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("BILLS", "bills_snapshot_refreshed")}
    PARTITION BY bill_date
    CLUSTER BY ROUTE_NUMBER, REGION, STATUS, AGREEMENT_TYPE
    AS
    WITH latest_bills AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.BILL_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS BILL_ID,
        COALESCE(JSON_VALUE(data, '$.BILL_NUMBER'), '') AS BILL_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), JSON_VALUE(data, '$.customerId'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), JSON_VALUE(data, '$.customerCode'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.customerPhone'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS PHONE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), JSON_VALUE(data, '$.buildingName'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), JSON_VALUE(data, '$.buildingNumber'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.STREET_NAME'), JSON_VALUE(data, '$.ADDRESS'), '') AS STREET_NAME,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.STATUS'), '') AS STATUS,
        COALESCE(JSON_VALUE(data, '$.TYPE'), '') AS TYPE,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), '') AS AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.SERVICE_AGREEMENT_TYPE'), '') AS SERVICE_AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '') AS ADDED_BY_ID,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_DATE'), JSON_VALUE(data, '$.ADDED_DATE'), '') AS ADDED_BY_DATE,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS ADDED_BY_DATE_MILLIS,
        COALESCE(
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS bill_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) * 1000,
          0
        ) AS JOINED_DATE_MILLIS,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE._seconds') AS INT64) * 1000,
          0
        ) AS PURCHASE_DATE_MILLIS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.DELIVERY_DAY'), []) AS DELIVERY_DAY,
        COALESCE(JSON_VALUE(data, '$.CONSUMPTION_STATUS'), '') AS CONSUMPTION_STATUS,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS INT64), 0) AS FILLED_FIVE_GALLON_BOTTLE,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.TOTAL_COUNT') AS INT64), 0) AS FIVE_GALLON_TOTAL_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64), 0.0) AS GRAND_TOTAL,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_AMOUNT') AS FLOAT64), 0.0) AS TOTAL_AMOUNT,
        COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO') AS PET_BOTTLE_CUSTOMER,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) AS PET_BOTTLE_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FOC_BOTTLES') AS INT64), 0) AS FOC_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.M_FOC_BOTTLES') AS INT64), 0) AS M_FOC_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.COUPON_COUNT') AS INT64), 0) AS COUPON_COUNT,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_CATEGORIES'), []) AS PRODUCT_CATEGORIES,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_IDS'), []) AS PRODUCT_IDS,
        COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '') AS PRODUCTS,
        COALESCE(JSON_QUERY(data, '$.FIVE_GALLON_BOTTLE'), '') AS FIVE_GALLON_BOTTLE,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PAYMENT_TYPE'), []) AS PAYMENT_TYPE,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("BILLS", "BILLS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_bills
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("BILLS")).table("bills_snapshot_refreshed").getMetadata();
  console.log(`✅ bills_snapshot_refreshed created with ${meta.numRows} verified bills!`);

  // 3. Atomically replace base table (Zero Downtime)
  console.log("\n🔄 Step 2: Atomically replacing `bills_snapshot` with fresh partitioned table...");
  const swapSql = `
    CREATE OR REPLACE TABLE ${bqTable("BILLS", "bills_snapshot")}
    PARTITION BY bill_date
    CLUSTER BY ROUTE_NUMBER, REGION, STATUS, AGREEMENT_TYPE
    AS
    SELECT * FROM ${bqTable("BILLS", "bills_snapshot_refreshed")};
  `;
  const [j2] = await bigquery.createQueryJob({ query: swapSql });
  await j2.getQueryResults();

  // Clean up refreshed temp table
  await bigquery.dataset(bqDataset("BILLS")).table("bills_snapshot_refreshed").delete();
  console.log("✅ `bills_snapshot` successfully replaced!");

  // 4. Re-apply BigQuery Search Index
  console.log("\n🔍 Step 3: Re-applying Search Index `bills_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS bills_search_idx
    ON ${bqTable("BILLS", "bills_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      BILL_ID,
      BILL_NUMBER,
      BUILDING_NAME,
      ADDED_BY_NAME
    );
  `;
  try {
    const [j3] = await bigquery.createQueryJob({ query: indexSql });
    await j3.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 5. Update `bills_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 4: Updating `bills_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("BILLS", "bills_search_live")} AS
    WITH recent_changelog_latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.BILL_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS BILL_ID,
        COALESCE(JSON_VALUE(data, '$.BILL_NUMBER'), '') AS BILL_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), JSON_VALUE(data, '$.customerId'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), JSON_VALUE(data, '$.customerCode'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.customerPhone'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS PHONE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), JSON_VALUE(data, '$.buildingName'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), JSON_VALUE(data, '$.buildingNumber'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        COALESCE(JSON_VALUE(data, '$.STREET_NAME'), JSON_VALUE(data, '$.ADDRESS'), '') AS STREET_NAME,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.STATUS'), '') AS STATUS,
        COALESCE(JSON_VALUE(data, '$.TYPE'), '') AS TYPE,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), '') AS AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.SERVICE_AGREEMENT_TYPE'), '') AS SERVICE_AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '') AS ADDED_BY_ID,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_DATE'), JSON_VALUE(data, '$.ADDED_DATE'), '') AS ADDED_BY_DATE,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS ADDED_BY_DATE_MILLIS,
        COALESCE(
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(SAFE.TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS bill_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.JOINED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_JOINED_DATE._seconds') AS INT64) * 1000,
          0
        ) AS JOINED_DATE_MILLIS,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.PURCHASE_DATE._seconds') AS INT64) * 1000,
          0
        ) AS PURCHASE_DATE_MILLIS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.DELIVERY_DAY'), []) AS DELIVERY_DAY,
        COALESCE(JSON_VALUE(data, '$.CONSUMPTION_STATUS'), '') AS CONSUMPTION_STATUS,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS INT64), 0) AS FILLED_FIVE_GALLON_BOTTLE,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.TOTAL_COUNT') AS INT64), 0) AS FIVE_GALLON_TOTAL_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64), 0.0) AS GRAND_TOTAL,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_AMOUNT') AS FLOAT64), 0.0) AS TOTAL_AMOUNT,
        COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO') AS PET_BOTTLE_CUSTOMER,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.PET_BOTTLE_FOC_COUNT') AS INT64), 0) AS PET_BOTTLE_FOC_COUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.FOC_BOTTLES') AS INT64), 0) AS FOC_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.M_FOC_BOTTLES') AS INT64), 0) AS M_FOC_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.COUPON_COUNT') AS INT64), 0) AS COUPON_COUNT,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_CATEGORIES'), []) AS PRODUCT_CATEGORIES,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_IDS'), []) AS PRODUCT_IDS,
        COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '') AS PRODUCTS,
        COALESCE(JSON_QUERY(data, '$.FIVE_GALLON_BOTTLE'), '') AS FIVE_GALLON_BOTTLE,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PAYMENT_TYPE'), []) AS PAYMENT_TYPE,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("BILLS", "BILLS_raw_changelog")}
      WHERE timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        BILL_ID, BILL_NUMBER, CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE,
        CUSTOMER_PHONE, PHONE_NUMBER, BUILDING_NAME, BUILDING_NUMBER, LOCATION,
        STREET_NAME, ROOM_NUMBER, FLOOR, REGION, ROUTE_NUMBER, CUSTOMER_CATEGORY,
        STATUS, TYPE, AGREEMENT_TYPE, SERVICE_AGREEMENT_TYPE, ADDED_ADMIN_TYPE,
        ADDED_BY_NAME, ADDED_BY_ID, ADDED_BY_DATE, ADDED_BY_DATE_MILLIS,
        bill_date, JOINED_DATE_MILLIS, PURCHASE_DATE_MILLIS, DELIVERY_DAY,
        CONSUMPTION_STATUS, FILLED_FIVE_GALLON_BOTTLE, FIVE_GALLON_TOTAL_COUNT,
        DSR_BOTTLES, GRAND_TOTAL, TOTAL_AMOUNT, PET_BOTTLE_CUSTOMER,
        PET_BOTTLE_FOC_COUNT, FOC_BOTTLES, M_FOC_BOTTLES, COUPON_COUNT,
        PRODUCT_CATEGORIES, PRODUCT_IDS, PRODUCTS, FIVE_GALLON_BOTTLE, PAYMENT_TYPE,
        1 AS priority
      FROM ${bqTable("BILLS", "bills_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY bill_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j4] = await bigquery.createQueryJob({ query: updateViewSql });
  await j4.getQueryResults();
  console.log("🎉 `bills_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshBillsSnapshot().catch(console.error);
}

module.exports = { refreshBillsSnapshot };
