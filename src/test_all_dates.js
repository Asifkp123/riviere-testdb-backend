const { BigQuery } = require("@google-cloud/bigquery");
const admin = require("firebase-admin");
const path = require("path");
const fs = require("fs");

const serviceAccountPath = path.join(__dirname, "../serviceAccountKey.json");
if (!admin.apps.length) {
  if (fs.existsSync(serviceAccountPath)) {
    admin.initializeApp({ credential: admin.credential.cert(serviceAccountPath) });
  } else {
    admin.initializeApp({ projectId: "riviere-a1ff4" });
  }
}
const db = admin.firestore();
const bigquery = new BigQuery({
  projectId: "riviere-a1ff4",
  keyFilename: fs.existsSync(serviceAccountPath) ? serviceAccountPath : undefined
});

async function run() {
  console.log("=== COMPARING FIRESTORE VS BIGQUERY ACROSS DATE RANGES ===\n");

  const ranges = [
    { name: "Today", from: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()), to: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 23, 59, 59) },
    { name: "Yesterday", from: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1), to: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1, 23, 59, 59) },
    { name: "Past 7 Days", from: new Date(new Date().getTime() - 7 * 86400000), to: new Date() },
    { name: "No Date Filter (ALL)", from: null, to: null },
  ];

  for (const range of ranges) {
    const startDateStr = range.from ? range.from.toISOString() : "";
    const endDateStr = range.to ? range.to.toISOString() : "";

    // 1. Firestore query
    let fsQuery = db.collection("CUSTOMER_CARE_LOGS");
    if (range.from) fsQuery = fsQuery.where("EFFECTIVE_DATE", ">=", admin.firestore.Timestamp.fromDate(range.from));
    if (range.to) fsQuery = fsQuery.where("EFFECTIVE_DATE", "<=", admin.firestore.Timestamp.fromDate(range.to));
    const fsSnap = await fsQuery.get();
    const fsCount = fsSnap.docs.filter(doc => {
      const d = doc.data();
      if (d.CALL_TYPE === "MARK VACATION") return d.VACATION_STATUS === "ON_VACATION";
      return true;
    }).length;

    // 2. BigQuery SQL
    const BQ_PROJECT = "riviere-a1ff4";
    const T_LOGS = `${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog`;

    const sqlQuery = `
      WITH latest_logs AS (
        SELECT
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM \`${T_LOGS}\`
      ),
      filtered_logs AS (
        SELECT
          document_id,
          data,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
            SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
          ) AS EFFECTIVE_TS
        FROM latest_logs
        WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
          AND (
            (@callType = 'ALL' AND (
              COALESCE(UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))), '') != 'MARK VACATION'
              OR (UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'MARK VACATION' AND UPPER(TRIM(JSON_VALUE(data, '$.VACATION_STATUS'))) = 'ON_VACATION')
            ))
            OR (@callType IN ('Pending', '') AND TRUE)
            OR (@callType = 'MARK VACATION' AND (
              UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = 'MARK VACATION' AND UPPER(TRIM(JSON_VALUE(data, '$.VACATION_STATUS'))) = 'ON_VACATION'
            ))
            OR (@callType NOT IN ('ALL', 'Pending', '', 'MARK VACATION') AND UPPER(TRIM(JSON_VALUE(data, '$.CALL_TYPE'))) = UPPER(@callType))
          )
          AND (
            (@startDate IS NULL OR @startDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
            ) >= SAFE_CAST(@startDate AS TIMESTAMP))
            AND
            (@endDate IS NULL OR @endDate = '' OR COALESCE(
              SAFE_CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE') AS TIMESTAMP),
              SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.EFFECTIVE_DATE._seconds') AS INT64))
            ) <= SAFE_CAST(@endDate AS TIMESTAMP))
          )
      )
      SELECT COUNT(1) as total_count FROM filtered_logs
    `;

    const [bqRows] = await bigquery.query({
      query: sqlQuery,
      params: { callType: 'ALL', startDate: startDateStr, endDate: endDateStr }
    });

    const bqCount = bqRows.length > 0 ? Number(bqRows[0].total_count || 0) : 0;
    const matchStr = fsCount === bqCount ? "✅ MATCH" : "❌ MISMATCH";

    console.log(`Range: ${range.name.padEnd(20)} | Firestore: ${fsCount.toString().padEnd(6)} | BigQuery: ${bqCount.toString().padEnd(6)} | ${matchStr}`);
  }
}

run().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
