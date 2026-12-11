const { bigquery, bqDataset, bqTable } = require("../src/bigquery");

async function refreshComplaintsSnapshot() {
  console.log("🚀 Starting Complaints Snapshot Refresh...");

  // 1. Get current UTC timestamp for clean cutoff
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Create new partitioned snapshot from changelog up to cutoff
  console.log("\n📦 Step 1: Baking latest deduplicated complaints into `complaints_snapshot`...");
  const createSql = `
    CREATE OR REPLACE TABLE ${bqTable("CUSTOMER_CARE_LOGS", "complaints_snapshot")}
    PARTITION BY complaint_date
    CLUSTER BY REGION, ROUTE_NUMBER, STATUS, MAIN_ISSUE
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
        COALESCE(JSON_VALUE(data, '$.TICKET_ID'), '') AS TICKET_ID,
        COALESCE(JSON_VALUE(data, '$.ORDER_NUMBER'), '') AS ORDER_NUMBER,
        COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), JSON_VALUE(data, '$.COMPLAINT_TITLE'), JSON_VALUE(data, '$.COMPLAINT_CATEGORY'), '') AS MAIN_ISSUE,
        COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '') AS COMPLAINT_BRIEF,
        COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), '') AS CALL_TYPE,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE_STATUS'), JSON_VALUE(data, '$.COMPLAINT_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALLED_STATUS'), JSON_VALUE(data, '$.status'), ''))) AS CALL_TYPE_STATUS,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.COMPLAINT_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALL_TYPE_STATUS'), JSON_VALUE(data, '$.CALLED_STATUS'), ''))) AS STATUS,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.CUSTOMER_REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), JSON_VALUE(data, '$.routeNumber'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.ASSIGNED_TO'), JSON_VALUE(data, '$.ROLE'), JSON_VALUE(data, '$.staff'), ''))) AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ASSIGNED_TO'), '') AS ASSIGNED_TO,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_NAME'), JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.salesExecutive'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')) AS log_date,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64)))
        ) AS created_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS created_millis,
        COALESCE(
          SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          DATE(timestamp)
        ) AS complaint_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS complaint_date_millis,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE timestamp <= TIMESTAMP('${currentUtcTimestamp}')
        AND (
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) IN ('TICKET', 'QUALITY', 'SERVICE ISSUE', 'EQUIPMENT ISSUE', 'SUPPORT AGENT', 'REPLACEMENT', 'OTHER', 'COMPLAINT', 'CUSTOMER COMPLAINT', 'MAINTENANCE')
          OR JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL
          OR JSON_VALUE(data, '$.COMPLAINT_BRIEF') IS NOT NULL
          OR JSON_VALUE(data, '$.TICKET_ID') IS NOT NULL
        )
    )
    SELECT * EXCEPT(rn)
    FROM latest_logs
    WHERE rn = 1 AND operation != 'DELETE'
  `;

  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  const [meta] = await bigquery.dataset(bqDataset("CUSTOMER_CARE_LOGS")).table("complaints_snapshot").getMetadata();
  console.log(`✅ complaints_snapshot created with ${meta.numRows} verified active complaints!`);

  // 3. Apply BigQuery Search Index
  console.log("\n🔍 Step 2: Applying Search Index `complaints_search_idx`...");
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS complaints_search_idx
    ON ${bqTable("CUSTOMER_CARE_LOGS", "complaints_snapshot")}(
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_ID,
      CUSTOMER_CODE,
      TICKET_ID,
      MAIN_ISSUE,
      COMPLAINT_BRIEF,
      BUILDING_NAME,
      ASSIGNED_TO
    );
  `;
  try {
    const [j2] = await bigquery.createQueryJob({ query: indexSql });
    await j2.getQueryResults();
    console.log("✅ Search Index active on fresh snapshot!");
  } catch (err) {
    console.warn("⚠️ Note on Search Index:", err.message);
  }

  // 4. Update `complaints_search_live` view with new cutoff timestamp
  console.log("\n🌐 Step 3: Updating `complaints_search_live` view with new cutoff timestamp...");
  const updateViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("CUSTOMER_CARE_LOGS", "complaints_search_live")} AS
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
        COALESCE(JSON_VALUE(data, '$.TICKET_ID'), '') AS TICKET_ID,
        COALESCE(JSON_VALUE(data, '$.ORDER_NUMBER'), '') AS ORDER_NUMBER,
        COALESCE(JSON_VALUE(data, '$.MAIN_ISSUE'), JSON_VALUE(data, '$.COMPLAINT_TITLE'), JSON_VALUE(data, '$.COMPLAINT_CATEGORY'), '') AS MAIN_ISSUE,
        COALESCE(JSON_VALUE(data, '$.COMPLAINT_BRIEF'), '') AS COMPLAINT_BRIEF,
        COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), '') AS CALL_TYPE,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE_STATUS'), JSON_VALUE(data, '$.COMPLAINT_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALLED_STATUS'), JSON_VALUE(data, '$.status'), ''))) AS CALL_TYPE_STATUS,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.COMPLAINT_STATUS'), JSON_VALUE(data, '$.STATUS'), JSON_VALUE(data, '$.CALL_TYPE_STATUS'), JSON_VALUE(data, '$.CALLED_STATUS'), ''))) AS STATUS,
        COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.CUSTOMER_REGION'), JSON_VALUE(data, '$.region'), '') AS REGION,
        COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.ROUTE'), JSON_VALUE(data, '$.route'), JSON_VALUE(data, '$.routeNumber'), '') AS ROUTE_NUMBER,
        COALESCE(JSON_VALUE(data, '$.CUSTOMER_CATEGORY'), JSON_VALUE(data, '$.CUSTOMER_TYPE'), JSON_VALUE(data, '$.customerType'), '') AS CUSTOMER_CATEGORY,
        UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE'), JSON_VALUE(data, '$.ASSIGNED_TO'), JSON_VALUE(data, '$.ROLE'), JSON_VALUE(data, '$.staff'), ''))) AS ADDED_ADMIN_TYPE,
        COALESCE(JSON_VALUE(data, '$.ASSIGNED_TO'), '') AS ASSIGNED_TO,
        COALESCE(JSON_VALUE(data, '$.ADDED_ADMIN_NAME'), JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.STAFF_NAME'), JSON_VALUE(data, '$.salesExecutive'), '') AS STAFF_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), '') AS BUILDING_NAME,
        COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), '') AS BUILDING_NUMBER,
        COALESCE(JSON_VALUE(data, '$.LOCATION'), '') AS LOCATION,
        SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')) AS log_date,
        COALESCE(
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64)))
        ) AS created_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS created_millis,
        COALESCE(
          SAFE.PARSE_DATE('%Y-%m-%d', JSON_VALUE(data, '$.DATE')),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64))),
          SAFE.DATE(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64))),
          SAFE.PARSE_DATE('%Y-%m-%d', SUBSTR(JSON_VALUE(data, '$.CREATED_AT'), 1, 10)),
          DATE(timestamp)
        ) AS complaint_date,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.TIME_MILLIS') AS INT64),
          SAFE_CAST(JSON_VALUE(data, '$.CREATED_AT._seconds') AS INT64) * 1000,
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.CREATED_AT'))),
          UNIX_MILLIS(SAFE.TIMESTAMP(JSON_VALUE(data, '$.DATE'))),
          SAFE_CAST(SUBSTR(ARRAY_REVERSE(SPLIT(document_name, '/'))[SAFE_OFFSET(0)], 1, 13) AS INT64),
          UNIX_MILLIS(timestamp)
        ) AS complaint_date_millis,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "CUSTOMER_CARE_LOGS_raw_changelog")}
      WHERE _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP '${currentUtcTimestamp}', INTERVAL 1 HOUR)
        AND timestamp >= TIMESTAMP '${currentUtcTimestamp}'
        AND (
          UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.CALL_TYPE'), ''))) IN ('TICKET', 'QUALITY', 'SERVICE ISSUE', 'EQUIPMENT ISSUE', 'SUPPORT AGENT', 'REPLACEMENT', 'OTHER', 'COMPLAINT', 'CUSTOMER COMPLAINT', 'MAINTENANCE')
          OR JSON_VALUE(data, '$.MAIN_ISSUE') IS NOT NULL
          OR JSON_VALUE(data, '$.COMPLAINT_BRIEF') IS NOT NULL
          OR JSON_VALUE(data, '$.TICKET_ID') IS NOT NULL
        )
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    base AS (
      SELECT *, 1 AS priority
      FROM ${bqTable("CUSTOMER_CARE_LOGS", "complaints_snapshot")}
    ),
    combined AS (
      SELECT * FROM base
      UNION ALL
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY complaint_date, document_id ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;

  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();
  console.log("🎉 `complaints_search_live` view updated with fresh cutoff! Changelog delta is now 0 MB!");
}

if (require.main === module) {
  refreshComplaintsSnapshot().catch(console.error);
}

module.exports = { refreshComplaintsSnapshot };
