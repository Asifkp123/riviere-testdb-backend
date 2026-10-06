const { bigquery } = require('../src/bigquery');

async function testRawLatestQuery() {
  const query = `
    WITH customer_base AS (
      SELECT
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), document_id) AS CUSTOMER_ID,
        JSON_VALUE(data, '$.CUSTOMER_CODE') AS CUSTOMER_CODE,
        JSON_VALUE(data, '$.CUSTOMER_NAME') AS CUSTOMER_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), '')) AS CUSTOMER_NAME_LOWERCASE,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.PHONE_NUMBER')) AS CUSTOMER_PHONE,
        JSON_VALUE(data, '$.WHATSAPP_NUMBER') AS WHATSAPP_NUMBER,
        JSON_VALUE(data, '$.BUILDING_NAME') AS BUILDING_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '')) AS BUILDING_NAME_LOWERCASE,
        JSON_VALUE(data, '$.BUILDING_NUMBER') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), JSON_VALUE(data, '$.CUSTOMER_LOCATION')) AS LOCATION,
        LOWER(COALESCE(JSON_VALUE(data, '$.LOCATION'), '')) AS LOCATION_LOWERCASE,
        JSON_VALUE(data, '$.ROOM_NUMBER') AS ROOM_NUMBER,
        JSON_VALUE(data, '$.FLOOR') AS FLOOR,
        JSON_VALUE(data, '$.REGION') AS REGION,
        LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), '')) AS REGION_LOWERCASE,
        JSON_VALUE(data, '$.ROUTE_NUMBER') AS ROUTE_NUMBER,
        JSON_VALUE(data, '$.CUSTOMER_CATEGORY') AS CUSTOMER_CATEGORY,
        JSON_VALUE(data, '$.CUSTOMER_STATUS') AS CUSTOMER_STATUS,
        SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_PRICE') AS FLOAT64) AS CUSTOMER_PRICE,
        JSON_VALUE(data, '$.ADDED_ADMIN_TYPE') AS ADDED_ADMIN_TYPE,
        JSON_VALUE(data, '$.ADDED_BY_NAME') AS ADDED_BY_NAME,
        JSON_VALUE(data, '$.ADDED_BY') AS ADDED_BY,
        JSON_VALUE(data, '$.SALES_MAN') AS SALES_MAN,
        JSON_VALUE(data, '$.SALES_EXECUTIVE') AS SALES_EXECUTIVE,
        JSON_VALUE_ARRAY(data, '$.DELIVERY_DAY') AS DELIVERY_DAY,
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64) AS ADDED_DATE_MILLIS,
        SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64))) AS added_date
      FROM \`riviere-a1ff4.CUSTOMERS.customer_realtime_raw_latest\`
    )
    SELECT *
    FROM customer_base
    WHERE ROUTE_NUMBER = '101'
    LIMIT 20
  `;

  try {
    const [job] = await bigquery.createQueryJob({ query, dryRun: true });
    const bytes = parseInt(job.metadata.statistics.totalBytesProcessed, 10);
    console.log(`[DRY RUN] customer_realtime_raw_latest: ${bytes} bytes (~${(bytes / (1024 * 1024)).toFixed(2)} MB / ${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB)`);
  } catch (e) {
    console.error("Dry run error:", e.message);
  }
}

testRawLatestQuery();
