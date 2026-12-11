const { bigquery, bqTable } = require("../src/bigquery");

async function setupStaffOptimized() {
  console.log("🚀 Step 1: Creating `staff_optimized_raw_changelog` table...");
  const createTableSql = `
    CREATE TABLE IF NOT EXISTS ${bqTable("STAFF_DETAILS", "staff_optimized_raw_changelog")} (
      timestamp TIMESTAMP,
      event_id STRING,
      document_name STRING,
      operation STRING,
      data STRING,
      old_data STRING,
      document_id STRING
    )
    PARTITION BY DATE(timestamp)
    CLUSTER BY document_id;
  `;
  await bigquery.query({ query: createTableSql });
  console.log("✅ `staff_optimized_raw_changelog` table ready.");

  console.log("🚀 Step 2: Checking existing row count in `staff_optimized_raw_changelog`...");
  const [countRes] = await bigquery.query({
    query: `SELECT COUNT(1) AS cnt FROM ${bqTable("STAFF_DETAILS", "staff_optimized_raw_changelog")}`
  });
  const currentCount = parseInt(countRes[0]?.cnt || 0, 10);
  console.log(`Current rows in changelog: ${currentCount}`);

  if (currentCount === 0) {
    console.log("🚀 Step 3: Seeding latest staff snapshot from `STAFF_DETAILS_raw_changelog`...");
    const seedSql = `
      INSERT INTO ${bqTable("STAFF_DETAILS", "staff_optimized_raw_changelog")} (
        timestamp,
        event_id,
        document_name,
        operation,
        data,
        old_data,
        document_id
      )
      WITH LatestStaff AS (
        SELECT
          timestamp,
          event_id,
          document_name,
          operation,
          data,
          old_data,
          document_id,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM ${bqTable("STAFF_DETAILS", "STAFF_DETAILS_raw_changelog")}
      )
      SELECT
        timestamp,
        event_id,
        document_name,
        operation,
        data,
        old_data,
        document_id
      FROM LatestStaff
      WHERE rn = 1 AND operation != 'DELETE';
    `;
    const [job] = await bigquery.createQueryJob({ query: seedSql });
    await job.getQueryResults();
    console.log("✅ Seeding completed successfully.");
  } else {
    console.log("ℹ️ Changelog already contains data, skipping seed.");
  }

  console.log("🚀 Step 4: Creating real-time deduplicating VIEW `staff_optimized`...");
  const createViewSql = `
    CREATE OR REPLACE VIEW ${bqTable("STAFF_DETAILS", "staff_optimized")} AS
    WITH LatestStaff AS (
      SELECT 
        document_id,
        data,
        operation,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("STAFF_DETAILS", "staff_optimized_raw_changelog")}
    )
    SELECT 
      document_id AS STAFF_ID,
      document_id AS document_name,
      JSON_VALUE(data, '$.STAFF_EMPLOYEE_ID') AS STAFF_EMPLOYEE_ID,
      JSON_VALUE(data, '$.STAFF_NAME') AS STAFF_NAME,
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NAME_LOWERCASE'), JSON_VALUE(data, '$.STAFF_NAME'), '')) AS STAFF_NAME_LOWERCASE,
      JSON_VALUE(data, '$.FIRST_NAME') AS FIRST_NAME,
      JSON_VALUE(data, '$.LAST_NAME') AS LAST_NAME,
      JSON_VALUE(data, '$.STAFF_PHONE_NUMBER') AS STAFF_PHONE_NUMBER,
      JSON_VALUE(data, '$.STAFF_WHATSAPP_NUMBER') AS STAFF_WHATSAPP_NUMBER,
      JSON_VALUE(data, '$.STAFF_JOB_ROLE') AS STAFF_JOB_ROLE,
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_JOB_ROLE'), '')) AS STAFF_JOB_ROLE_LOWERCASE,
      JSON_VALUE(data, '$.STAFF_JOB_ROLE_ID') AS STAFF_JOB_ROLE_ID,
      JSON_VALUE(data, '$.STAFF_REGION') AS STAFF_REGION,
      LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_REGION_LOWERCASE'), JSON_VALUE(data, '$.STAFF_REGION'), '')) AS STAFF_REGION_LOWERCASE,
      JSON_VALUE(data, '$.STAFF_REGION_ID') AS STAFF_REGION_ID,
      JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_ROUTE') AS STAFF_ROUTE,
      JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_ROUTE_ID') AS STAFF_ROUTE_ID,
      JSON_VALUE(data, '$.STAFF_EMIRATES_ID') AS STAFF_EMIRATES_ID,
      COALESCE(JSON_VALUE(data, '$.STATUS'), 'ACTIVE') AS STATUS,
      SAFE_CAST(JSON_VALUE(data, '$.CREDIT_LIMIT') AS FLOAT64) AS CREDIT_LIMIT,
      JSON_EXTRACT_STRING_ARRAY(data, '$.SEARCHABLE_FIELD') AS SEARCHABLE_FIELD,
      COALESCE(
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_TIME._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_TIME') AS INT64),
        0
      ) AS ADDED_TIME_MILLIS,
      COALESCE(
        SAFE_CAST(JSON_VALUE(data, '$.UPDATED_TIME._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(data, '$.UPDATED_TIME') AS INT64),
        0
      ) AS UPDATED_TIME_MILLIS,
      JSON_VALUE(data, '$.CLOSING_STATUS') AS CLOSING_STATUS,
      JSON_VALUE(data, '$.DAILY_CLOSING') AS DAILY_CLOSING
    FROM LatestStaff
    WHERE rn = 1 
      AND operation != 'DELETE' 
      AND (JSON_VALUE(data, '$.STAFF_NAME') IS NOT NULL OR JSON_VALUE(data, '$.STAFF_ID') IS NOT NULL);
  `;
  await bigquery.query({ query: createViewSql });
  console.log("✅ `staff_optimized` VIEW created successfully.");

  console.log("🚀 Step 5: Validating `staff_optimized` query...");
  const [testRows, , testResp] = await bigquery.query({
    query: `SELECT STAFF_ID, STAFF_NAME, STAFF_JOB_ROLE, STAFF_REGION FROM ${bqTable("STAFF_DETAILS", "staff_optimized")} LIMIT 5`
  });
  console.log("Sample rows returned from `staff_optimized`:", testRows);
  console.log("Bytes processed:", testResp?.totalBytesProcessed, "bytes (~" + (testResp?.totalBytesProcessed / 1024).toFixed(2) + " KB)");
}

setupStaffOptimized().catch((err) => console.error("Setup failed:", err));
