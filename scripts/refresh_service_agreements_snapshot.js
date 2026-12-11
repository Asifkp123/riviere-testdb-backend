const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshServiceAgreementsSnapshot() {
  console.log("🚀 Starting Service Agreements Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated service agreements into `service_agreements_snapshot_refreshed`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("SERVICE_AGREEMENTS", "service_agreements_snapshot_refreshed")}
    PARTITION BY added_date
    CLUSTER BY ROUTE_NUMBER, REGION, AGREEMENT_TYPE, CUSTOMER_CATEGORY
    AS
    WITH latest_agreements AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS AGREEMENT_ID,
        COALESCE(JSON_VALUE(data, '$.BILL_ID'), '') AS BILL_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), JSON_VALUE(data, '$.customerId'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), JSON_VALUE(data, '$.customerCode'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.customerPhone'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.EMAIL_ID'), JSON_VALUE(data, '$.customerEmail'), JSON_VALUE(data, '$.email'), '') AS EMAIL_ID,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), JSON_VALUE(data, '$.buildingName'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), JSON_VALUE(data, '$.buildingNumber'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_ID'), '') AS BUILDING_ID,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), JSON_VALUE(data, '$.roomNumber'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), JSON_VALUE(data, '$.floorNumber'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.STREET'), JSON_VALUE(data, '$.streetName'), JSON_VALUE(data, '$.ADDRESS'), '') AS STREET,
        COALESCE(JSON_VALUE(data, '$.LANDMARK'), '') AS LANDMARK,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), '') AS AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.addedByName'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '') AS ADDED_BY_ID,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_PHONE'), '') AS ADDED_BY_PHONE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_DATE'), JSON_VALUE(data, '$.ADDED_DATE'), '') AS ADDED_BY_DATE,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_DATE'))),
          0
        ) AS ADDED_BY_DATE_MILLIS,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.REQUIRED_BOTTLES') AS INT64), 0) AS REQUIRED_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.RETURN_AMOUNT') AS FLOAT64), 0.0) AS RETURN_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_AMOUNT') AS FLOAT64), 0.0) AS CANCELLED_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_PRICE') AS FLOAT64), 0.0) AS TOTAL_PRICE,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_BILL_AMOUNT') AS FLOAT64), 0.0) AS TOTAL_BILL_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64), 0.0) AS GRAND_TOTAL,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_REMARKS'), '') AS CANCELLED_REMARKS,
        COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO') AS PET_BOTTLE_CUSTOMER,
        COALESCE(JSON_VALUE(data, '$.CREDIT_CUSTOMER'), 'NO') AS CREDIT_CUSTOMER,
        COALESCE(JSON_QUERY(data, '$.FIVE_GALLON_BOTTLE'), '') AS FIVE_GALLON_BOTTLE,
        COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '') AS PRODUCTS,
        COALESCE(JSON_QUERY(data, '$.PET_BOTTLE_PRODUCTS'), '') AS PET_BOTTLE_PRODUCTS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_IDS'), []) AS PRODUCT_IDS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.DELIVERY_DAY'), []) AS DELIVERY_DAY,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PAYMENT_TYPE'), []) AS PAYMENT_TYPE,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("SERVICE_AGREEMENTS", "SERVICE_AGREEMENTS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
    )
    SELECT * EXCEPT(rn)
    FROM latest_agreements
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("SERVICE_AGREEMENTS")).table("service_agreements_snapshot_refreshed").getMetadata();
  console.log(`✅ service_agreements_snapshot_refreshed created with ${meta.numRows} verified agreements!`);

  // 3. Atomically replace base table (Zero Downtime)
  console.log("\n🔄 Step 2: Atomically replacing `service_agreements_snapshot` with fresh partitioned table...");
  const swapSql = `
    CREATE OR REPLACE TABLE ${bqTable("SERVICE_AGREEMENTS", "service_agreements_snapshot")}
    PARTITION BY added_date
    CLUSTER BY ROUTE_NUMBER, REGION, AGREEMENT_TYPE, CUSTOMER_CATEGORY
    AS
    SELECT * FROM ${bqTable("SERVICE_AGREEMENTS", "service_agreements_snapshot_refreshed")};
  `;
  const [j2] = await bigquery.createQueryJob({ query: swapSql });
  await j2.getQueryResults();

  // Clean up refreshed temp table
  await bigquery.dataset(bqDataset("SERVICE_AGREEMENTS")).table("service_agreements_snapshot_refreshed").delete();
  console.log("✅ `service_agreements_snapshot` successfully replaced!");

  // 4. Re-apply BigQuery Search Index
  console.log("\n🔍 Step 3: Re-applying Search Index `service_agreements_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS service_agreements_search_idx
    ON ${bqTable("SERVICE_AGREEMENTS", "service_agreements_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      AGREEMENT_ID,
      BILL_ID,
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

  // 5. Update `service_agreements_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 4: Updating `service_agreements_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("SERVICE_AGREEMENTS", "service_agreements_search_live")} AS
    WITH recent_changelog_latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        document_name,
        timestamp,
        operation,
        data AS raw_data,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_ID'), SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)]) AS AGREEMENT_ID,
        COALESCE(JSON_VALUE(data, '$.BILL_ID'), '') AS BILL_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), JSON_VALUE(data, '$.customerId'), '') AS CUSTOMER_ID,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CODE'), JSON_VALUE(data, '$.customerCode'), '') AS CUSTOMER_CODE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.customerPhone'), JSON_VALUE(data, '$.PHONE_NUMBER'), '') AS CUSTOMER_PHONE,
        COALESCE(JSON_VALUE(data, '$.EMAIL_ID'), JSON_VALUE(data, '$.customerEmail'), JSON_VALUE(data, '$.email'), '') AS EMAIL_ID,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), JSON_VALUE(data, '$.buildingName'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), JSON_VALUE(data, '$.buildingNumber'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.BUILDING_ID'), '') AS BUILDING_ID,
        COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), JSON_VALUE(data, '$.roomNumber'), '') AS ROOM_NUMBER,
        COALESCE(JSON_VALUE(data, '$.FLOOR'), JSON_VALUE(data, '$.floorNumber'), '') AS FLOOR,
        COALESCE(JSON_VALUE(data, '$.STREET'), JSON_VALUE(data, '$.streetName'), JSON_VALUE(data, '$.ADDRESS'), '') AS STREET,
        COALESCE(JSON_VALUE(data, '$.LANDMARK'), '') AS LANDMARK,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.REGION_ID'), '') AS REGION_ID,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.route'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), '') AS CUSTOMER_CATEGORY,
        COALESCE(JSON_VALUE(data, '$.AGREEMENT_TYPE'), '') AS AGREEMENT_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), '') AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.addedByName'), '') AS ADDED_BY_NAME,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_ID'), '') AS ADDED_BY_ID,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_PHONE'), '') AS ADDED_BY_PHONE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY_DATE'), JSON_VALUE(data, '$.ADDED_DATE'), '') AS ADDED_BY_DATE,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_BY_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_DATE'))),
          0
        ) AS ADDED_BY_DATE_MILLIS,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_BY_DATE'), 1, 10)),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.ADDED_DATE'), 1, 10)),
          DATE(timestamp)
        ) AS added_date,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.REQUIRED_BOTTLES') AS INT64), 0) AS REQUIRED_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.DSR_BOTTLES') AS INT64), 0) AS DSR_BOTTLES,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.RETURN_AMOUNT') AS FLOAT64), 0.0) AS RETURN_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.CANCELLED_AMOUNT') AS FLOAT64), 0.0) AS CANCELLED_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_PRICE') AS FLOAT64), 0.0) AS TOTAL_PRICE,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.TOTAL_BILL_AMOUNT') AS FLOAT64), 0.0) AS TOTAL_BILL_AMOUNT,
        COALESCE(SAFE_CAST(JSON_VALUE(data, '$.GRAND_TOTAL') AS FLOAT64), 0.0) AS GRAND_TOTAL,
        COALESCE(JSON_VALUE(data, '$.CANCELLED_REMARKS'), '') AS CANCELLED_REMARKS,
        COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO') AS PET_BOTTLE_CUSTOMER,
        COALESCE(JSON_VALUE(data, '$.CREDIT_CUSTOMER'), 'NO') AS CREDIT_CUSTOMER,
        COALESCE(JSON_QUERY(data, '$.FIVE_GALLON_BOTTLE'), '') AS FIVE_GALLON_BOTTLE,
        COALESCE(JSON_QUERY(data, '$.PRODUCTS'), '') AS PRODUCTS,
        COALESCE(JSON_QUERY(data, '$.PET_BOTTLE_PRODUCTS'), '') AS PET_BOTTLE_PRODUCTS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PRODUCT_IDS'), []) AS PRODUCT_IDS,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.DELIVERY_DAY'), []) AS DELIVERY_DAY,
        IFNULL(JSON_EXTRACT_STRING_ARRAY(data, '$.PAYMENT_TYPE'), []) AS PAYMENT_TYPE,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("SERVICE_AGREEMENTS", "SERVICE_AGREEMENTS_raw_changelog")}
      WHERE timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        document_id, document_name, timestamp, operation, raw_data,
        AGREEMENT_ID, BILL_ID, CUSTOMER_ID, CUSTOMER_CODE, CUSTOMER_NAME, CUSTOMER_NAME_LOWERCASE,
        CUSTOMER_PHONE, EMAIL_ID, BUILDING_NAME, BUILDING_NUMBER, BUILDING_ID,
        ROOM_NUMBER, FLOOR, STREET, LANDMARK, REGION, REGION_ID, ROUTE_NUMBER,
        CUSTOMER_CATEGORY, AGREEMENT_TYPE, ADDED_ADMIN_TYPE, ADDED_BY_NAME,
        ADDED_BY_ID, ADDED_BY_PHONE, ADDED_BY_DATE, ADDED_BY_DATE_MILLIS,
        added_date, REQUIRED_BOTTLES, DSR_BOTTLES, RETURN_AMOUNT, CANCELLED_AMOUNT,
        TOTAL_PRICE, TOTAL_BILL_AMOUNT, GRAND_TOTAL, CANCELLED_REMARKS,
        PET_BOTTLE_CUSTOMER, CREDIT_CUSTOMER, FIVE_GALLON_BOTTLE, PRODUCTS,
        PET_BOTTLE_PRODUCTS, PRODUCT_IDS, DELIVERY_DAY, PAYMENT_TYPE,
        1 AS priority
      FROM ${bqTable("SERVICE_AGREEMENTS", "service_agreements_snapshot")}
      
      UNION ALL
      
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY added_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j4] = await bigquery.createQueryJob({ query: updateViewSql });
  await j4.getQueryResults();
  console.log("🎉 `service_agreements_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshServiceAgreementsSnapshot().catch(console.error);
}

module.exports = { refreshServiceAgreementsSnapshot };
