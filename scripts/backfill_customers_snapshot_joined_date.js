const { bigquery, bqTable } = require("../src/bigquery");

async function backfillJoinedDates() {
  console.log("🚀 Starting backfill of CUSTOMER_JOINED_DATE, ADDED_BY_DATE, and INACTIVE_DATE in `customers_snapshot`...");

  // Ensure INACTIVE_DATE column exists in customers_snapshot before updating
  await bigquery.createQueryJob({
    query: `ALTER TABLE ${bqTable("CUSTOMERS", "customers_snapshot")} ADD COLUMN IF NOT EXISTS INACTIVE_DATE STRING`,
  }).then(([j]) => j.getQueryResults());

  const updateSql = `
    UPDATE ${bqTable("CUSTOMERS", "customers_snapshot")} s
    SET
      CUSTOMER_JOINED_DATE = COALESCE(
        IF(JSON_VALUE(r.data, "$.JOINED_DATE._seconds") IS NOT NULL,
           CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(r.data, "$.JOINED_DATE._seconds") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.CUSTOMER_JOINED_DATE._seconds") IS NOT NULL,
           CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(r.data, "$.CUSTOMER_JOINED_DATE._seconds") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.JOINED_DATE_MILLIS") IS NOT NULL,
           CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(r.data, "$.JOINED_DATE_MILLIS") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.CUSTOMER_JOINED_DATE_MILLIS") IS NOT NULL,
           CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(r.data, "$.CUSTOMER_JOINED_DATE_MILLIS") AS INT64)) AS STRING),
           NULL),
        NULLIF(JSON_VALUE(r.data, "$.JOINED_DATE"), ""),
        NULLIF(JSON_VALUE(r.data, "$.CUSTOMER_JOINED_DATE"), ""),
        s.CUSTOMER_JOINED_DATE
      ),
      ADDED_BY_DATE = COALESCE(
        NULLIF(s.ADDED_BY_DATE, ""),
        IF(JSON_VALUE(r.data, "$.ADDED_BY_DATE._seconds") IS NOT NULL,
           CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_BY_DATE._seconds") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.ADDED_DATE._seconds") IS NOT NULL,
           CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_DATE._seconds") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.ADDED_BY_DATE_MILLIS") IS NOT NULL AND SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_BY_DATE_MILLIS") AS INT64) > 0,
           CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_BY_DATE_MILLIS") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.ADDED_DATE_MILLIS") IS NOT NULL AND SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_DATE_MILLIS") AS INT64) > 0,
           CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(r.data, "$.ADDED_DATE_MILLIS") AS INT64)) AS STRING),
           NULL),
        IF(r.ADDED_DATE_MILLIS IS NOT NULL AND r.ADDED_DATE_MILLIS > 0,
           CAST(TIMESTAMP_MILLIS(r.ADDED_DATE_MILLIS) AS STRING),
           NULL),
        NULLIF(JSON_VALUE(r.data, "$.ADDED_BY_DATE"), ""),
        NULLIF(JSON_VALUE(r.data, "$.ADDED_DATE"), ""),
        ""
      ),
      INACTIVE_DATE = COALESCE(
        NULLIF(s.INACTIVE_DATE, ""),
        IF(JSON_VALUE(r.data, "$.INACTIVE_DATE._seconds") IS NOT NULL,
           CAST(TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(r.data, "$.INACTIVE_DATE._seconds") AS INT64)) AS STRING),
           NULL),
        IF(JSON_VALUE(r.data, "$.INACTIVE_DATE_MILLIS") IS NOT NULL AND SAFE_CAST(JSON_VALUE(r.data, "$.INACTIVE_DATE_MILLIS") AS INT64) > 0,
           CAST(TIMESTAMP_MILLIS(SAFE_CAST(JSON_VALUE(r.data, "$.INACTIVE_DATE_MILLIS") AS INT64)) AS STRING),
           NULL),
        NULLIF(JSON_VALUE(r.data, "$.INACTIVE_DATE"), ""),
        ""
      )
    FROM ${bqTable("CUSTOMERS", "customer_realtime_raw_latest")} r
    WHERE s.CUSTOMER_ID = r.CUSTOMER_ID
      AND (
        s.CUSTOMER_JOINED_DATE IS NULL OR s.CUSTOMER_JOINED_DATE = ""
        OR s.ADDED_BY_DATE IS NULL OR s.ADDED_BY_DATE = ""
        OR s.INACTIVE_DATE IS NULL OR s.INACTIVE_DATE = ""
      )
  `;

  console.log("⏳ Running BigQuery UPDATE query...");
  const [job] = await bigquery.createQueryJob({ query: updateSql });
  const [rows] = await job.getQueryResults();
  console.log("✅ Backfill completed successfully!");
}

backfillJoinedDates()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Backfill failed:", err);
    process.exit(1);
  });
