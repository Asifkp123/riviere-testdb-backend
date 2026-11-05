# BigQuery Hybrid Optimization Architecture Guide (A-to-Z Blueprint)

This document is the **master blueprint** for building high-performance, ultra-low-cost, 100% real-time data pipelines in BigQuery across the **RIVIERE** backend and applications.

---

## 1. The Core Architecture: The 3-Pillar Hybrid Pattern

Instead of scanning massive, multi-gigabyte raw changelog tables on every query, we use a **3-Pillar Hybrid Model**:

```mermaid
flowchart TD
    subgraph Firestore ["Cloud Firestore (Real-Time Writes)"]
        FS[Client Writes / Updates / Deletes]
    end

    subgraph Streaming ["Pillar 1: Real-Time Stream"]
        CF["Cloud Function Kit<br/>(@firebase-function-kits)"]
        CL["Raw Changelog Table<br/>(example_raw_changelog)<br/>PARTITION BY DATE(timestamp)"]
    end

    subgraph Snapshot ["Pillar 2: Pre-Baked Base"]
        CRON["Daily Cron (3:00 PM)<br/>masterSnapshotRunner.js"]
        SNAP["Snapshot Table<br/>(example_snapshot)<br/>Deduplicated & Indexed"]
    end

    subgraph Hybrid ["Pillar 3: The Unified View"]
        VIEW["Live Hybrid View<br/>(example_search_live)<br/>Snapshot (99.9%) + Changelog Delta (0.1%)"]
    end

    subgraph Consumption ["App Backend & Frontend"]
        API["Node.js Backend / BigQuery API<br/>COUNT(1) OVER() + In-Memory LRU Cache"]
        APP["Flutter Web App / Admin Dashboard"]
    end

    FS -->|onDocumentWritten| CF
    CF -->|Stream Insert| CL
    CL -->|Cutoff Delta| VIEW
    SNAP -->|Static Baseline| VIEW
    VIEW -->|Daily Refresh| CRON
    CRON -->|Atomically Replaces| SNAP
    VIEW -->|Ultra-Fast Queries| API
    API -->|Instant Response| APP
```

### The 3 Pillars Explained

| Component | Table Name Format | Purpose | Optimization |
| :--- | :--- | :--- | :--- |
| **Pillar 1: Raw Changelog** | `<module>_raw_changelog` | Stores every Firestore write/delete as a streaming event log. | `PARTITION BY DATE(timestamp)` + `CLUSTER BY document_id`. |
| **Pillar 2: Snapshot** | `<module>_snapshot` | Pre-baked, deduplicated static table of all finalized records up to yesterday. | `PARTITION BY RANGE_BUCKET(...)` or `DATE(...)` + Search Index. |
| **Pillar 3: Hybrid View** | `<module>_search_live` | **The ONLY table/view queried by the app!** Merges Snapshot + today's real-time delta. | Deduplicates via `QUALIFY ROW_NUMBER() = 1`. Scans < 10–50 MB! |

---

## 2. A-to-Z Step-by-Step Implementation Guide (Using `EXAMPLE`)

Follow these exact steps to optimize **ANY new collection** (e.g. `BILLS`, `STOCK`, `PRODUCTS`, `CUSTOMERS`, or `EXAMPLE`).

### Step 1: Real-Time Cloud Function Trigger (`functions/index.js`)

In `d:\projects\riviere\functions\index.js`, add your collection trigger:

```javascript
/**
 * EXAMPLE COLLECTION SYNC TRIGGER
 * Target Table: riviere-a1ff4.EXAMPLE.example_raw_changelog
 */
exports.example_fsexportbigquery = createBigQuerySyncTrigger({
  collectionPath: "EXAMPLE",
  datasetId: "EXAMPLE",
  tableId: "example",
  region: "us-west1",
});
```

> [!IMPORTANT]
> The Cloud Function kit automatically appends `_raw_changelog` to `tableId`. Setting `tableId: "example"` writes to `example_raw_changelog`.

---

### Step 2: Create the Partitioned Changelog Table (`example_raw_changelog`)

Run this DDL in BigQuery to create the streaming changelog table:

```sql
CREATE TABLE IF NOT EXISTS `riviere-a1ff4.EXAMPLE.example_raw_changelog`
(
  timestamp TIMESTAMP NOT NULL,
  event_id STRING NOT NULL,
  document_name STRING NOT NULL,
  operation STRING NOT NULL,
  data STRING,
  old_data STRING,
  document_id STRING
)
PARTITION BY DATE(timestamp)
CLUSTER BY document_id;
```

> [!WARNING]
> **CRITICAL GOTCHA TO AVOID:**
> NEVER partition a streaming changelog table on a custom business field like `added_date`. The Cloud Function kit does **not** populate custom fields on raw ingestion. If you partition on `added_date`, all streaming writes will go into the `__NULL__` partition, causing 3+ GB scans! Always partition on `DATE(timestamp)`.

---

### Step 3: Create the Initial Snapshot Table (`example_snapshot`)

The snapshot stores deduplicated, finalized records:

```sql
CREATE OR REPLACE TABLE `riviere-a1ff4.EXAMPLE.example_snapshot`
PARTITION BY RANGE_BUCKET(REGION_BUCKET, GENERATE_ARRAY(0, 100, 1))
CLUSTER BY ROUTE_NUMBER, STATUS
AS
SELECT
  document_id AS ID,
  JSON_VALUE(data, '$.NAME') AS NAME,
  LOWER(JSON_VALUE(data, '$.NAME')) AS NAME_LOWERCASE,
  JSON_VALUE(data, '$.PHONE') AS PHONE,
  JSON_VALUE(data, '$.REGION') AS REGION,
  LOWER(JSON_VALUE(data, '$.REGION')) AS REGION_LOWERCASE,
  JSON_VALUE(data, '$.ROUTE_NUMBER') AS ROUTE_NUMBER,
  JSON_VALUE(data, '$.STATUS') AS STATUS,
  SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) AS CREATED_DATE_MILLIS,
  MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.REGION'), ''))))), 100) AS REGION_BUCKET
FROM `riviere-a1ff4.EXAMPLE.example_raw_changelog`
QUALIFY ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) = 1
        AND operation != 'DELETE';
```

#### Re-Apply BigQuery Search Index:
```sql
CREATE SEARCH INDEX IF NOT EXISTS example_search_idx
ON `riviere-a1ff4.EXAMPLE.example_snapshot`(
  NAME,
  PHONE,
  ID
);
```

---

### Step 4: Create the Live Hybrid View (`example_search_live`)

This view combines the static Snapshot with real-time changelog events that occurred **since the snapshot cutoff timestamp**:

```sql
CREATE OR REPLACE VIEW `riviere-a1ff4.EXAMPLE.example_search_live` AS
WITH recent_changelog_latest AS (
  SELECT
    document_id AS ID,
    JSON_VALUE(data, '$.NAME') AS NAME,
    LOWER(JSON_VALUE(data, '$.NAME')) AS NAME_LOWERCASE,
    JSON_VALUE(data, '$.PHONE') AS PHONE,
    JSON_VALUE(data, '$.REGION') AS REGION,
    LOWER(JSON_VALUE(data, '$.REGION')) AS REGION_LOWERCASE,
    JSON_VALUE(data, '$.ROUTE_NUMBER') AS ROUTE_NUMBER,
    JSON_VALUE(data, '$.STATUS') AS STATUS,
    SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) AS CREATED_DATE_MILLIS,
    MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.REGION'), ''))))), 100) AS REGION_BUCKET,
    operation,
    2 AS priority,
    ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
  FROM `riviere-a1ff4.EXAMPLE.example_raw_changelog`
  WHERE timestamp >= TIMESTAMP '2026-10-27 11:00:00 UTC'
),
recent_live AS (
  SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
),
combined AS (
  SELECT 
    ID, NAME, NAME_LOWERCASE, PHONE, REGION, REGION_LOWERCASE,
    ROUTE_NUMBER, STATUS, CREATED_DATE_MILLIS, REGION_BUCKET,
    'INSERT' AS operation,
    1 AS priority
  FROM `riviere-a1ff4.EXAMPLE.example_snapshot`
  
  UNION ALL
  
  SELECT * FROM recent_live
)
SELECT * EXCEPT(priority, operation)
FROM combined
QUALIFY ROW_NUMBER() OVER (PARTITION BY ID ORDER BY priority DESC) = 1
        AND operation != 'DELETE';
```

> [!NOTE]
> **How Real-Time Accuracy is Guaranteed:**
> 1. If an existing record was modified in Firestore, `priority = 2` (recent change) supersedes `priority = 1` (snapshot).
> 2. If a record was deleted, `operation != 'DELETE'` filters it out immediately.
> 3. If a new record was inserted, it appears in `recent_live` with 0-second lag!

---

### Step 5: Daily Snapshot Auto-Refresh Script (`scripts/refresh_example_snapshot.js`)

Create a refresh runner in `d:\projects\rivierabackend\scripts\refresh_example_snapshot.js`:

```javascript
const { bigquery } = require("../src/bigquery");

async function refreshExampleSnapshot() {
  console.log("🚀 Starting Example Snapshot Refresh...");

  // 1. Mark cutoff timestamp
  const currentUtcTimestamp = new Date().toISOString().replace("T", " ").replace("Z", "").slice(0, 19) + " UTC";
  console.log(`⏱️ Setting new snapshot cutoff timestamp: ${currentUtcTimestamp}`);

  // 2. Atomically bake the entire live view into the snapshot table
  const createSql = `
    CREATE OR REPLACE TABLE \`riviere-a1ff4.EXAMPLE.example_snapshot\`
    PARTITION BY RANGE_BUCKET(REGION_BUCKET, GENERATE_ARRAY(0, 100, 1))
    CLUSTER BY ROUTE_NUMBER, STATUS
    AS
    SELECT * FROM \`riviere-a1ff4.EXAMPLE.example_search_live\`
  `;
  const [j1] = await bigquery.createQueryJob({ query: createSql });
  await j1.getQueryResults();

  // 3. Re-apply Search Index
  const indexSql = `
    CREATE SEARCH INDEX IF NOT EXISTS example_search_idx
    ON \`riviere-a1ff4.EXAMPLE.example_snapshot\`(NAME, PHONE, ID);
  `;
  const [j2] = await bigquery.createQueryJob({ query: indexSql });
  await j2.getQueryResults();

  // 4. Update the live view with the fresh cutoff timestamp
  const updateViewSql = `
    CREATE OR REPLACE VIEW \`riviere-a1ff4.EXAMPLE.example_search_live\` AS
    WITH recent_changelog_latest AS (
      SELECT
        document_id AS ID,
        JSON_VALUE(data, '$.NAME') AS NAME,
        LOWER(JSON_VALUE(data, '$.NAME')) AS NAME_LOWERCASE,
        JSON_VALUE(data, '$.PHONE') AS PHONE,
        JSON_VALUE(data, '$.REGION') AS REGION,
        LOWER(JSON_VALUE(data, '$.REGION')) AS REGION_LOWERCASE,
        JSON_VALUE(data, '$.ROUTE_NUMBER') AS ROUTE_NUMBER,
        JSON_VALUE(data, '$.STATUS') AS STATUS,
        SAFE_CAST(JSON_VALUE(data, '$.CREATED_DATE_MILLIS') AS INT64) AS CREATED_DATE_MILLIS,
        MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.REGION'), ''))))), 100) AS REGION_BUCKET,
        operation,
        2 AS priority,
        ROW_NUMBER() OVER(PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM \`riviere-a1ff4.EXAMPLE.example_raw_changelog\`
      WHERE timestamp >= TIMESTAMP '${currentUtcTimestamp}'
    ),
    recent_live AS (
      SELECT * EXCEPT(rn) FROM recent_changelog_latest WHERE rn = 1
    ),
    combined AS (
      SELECT 
        ID, NAME, NAME_LOWERCASE, PHONE, REGION, REGION_LOWERCASE,
        ROUTE_NUMBER, STATUS, CREATED_DATE_MILLIS, REGION_BUCKET,
        'INSERT' AS operation,
        1 AS priority
      FROM \`riviere-a1ff4.EXAMPLE.example_snapshot\`
      UNION ALL
      SELECT * FROM recent_live
    )
    SELECT * EXCEPT(priority, operation)
    FROM combined
    QUALIFY ROW_NUMBER() OVER (PARTITION BY ID ORDER BY priority DESC) = 1
            AND operation != 'DELETE';
  `;
  const [j3] = await bigquery.createQueryJob({ query: updateViewSql });
  await j3.getQueryResults();

  console.log("✅ Example Snapshot refreshed & View cutoff reset! Changelog delta is now 0 MB!");
}

module.exports = { refreshExampleSnapshot };
```

Register this runner in [masterSnapshotRunner.js](file:///d:/projects/rivierabackend/src/cron/masterSnapshotRunner.js) to execute automatically every day at 3:00 PM GST.

---

### Step 6: Backend Query Best Practices (`controller.js`)

In your Node.js endpoint, always adhere to these rules:

```javascript
// 1. Single-Pass Window Count (NO separate COUNT(1) query!)
const query = `
  SELECT 
    ID, NAME, PHONE, REGION, ROUTE_NUMBER, STATUS,
    COUNT(1) OVER() AS TOTAL_RECORDS_COUNT
  FROM \`riviere-a1ff4.EXAMPLE.example_search_live\`
  WHERE (
    SEARCH((NAME, PHONE, ID), @searchIndexQuery)
    OR NAME_LOWERCASE LIKE @searchPattern
    OR PHONE LIKE @searchPattern
  )
  AND REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)
  AND (REGION = @region OR REGION_LOWERCASE = LOWER(@region))
  ORDER BY CREATED_DATE_MILLIS DESC
  LIMIT @limitInt OFFSET @offsetInt
`;

// 2. In-Memory LRU Caching (60 seconds)
const cacheKey = JSON.stringify(req.body);
const cached = getFromCache(cacheKey);
if (cached) return res.json(cached);

// 3. Execute & Cache
const [rows] = await bigquery.query({ query, params });
const response = {
  success: true,
  totalCount: rows.length > 0 ? rows[0].TOTAL_RECORDS_COUNT : 0,
  data: rows
};
setInCache(cacheKey, response);
return res.json(response);
```

---

## 3. Performance & Cost Optimization Checklist

Before pushing any new BigQuery query or table to production, verify each item:

- [x] **No Duplicate Count Queries:** Use `COUNT(1) OVER() AS TOTAL_RECORDS_COUNT` in the main query. Eliminates 50% of BigQuery costs.
- [x] **No Full Table Scans:** Use `SEARCH(...)` with BigQuery Search Indexes on text searches.
- [x] **Partition Pruning:** 
  - Date-based tables: Filter with `date_column BETWEEN @start AND @end`.
  - Region-based tables: Filter with `REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(...)), 100)`.
- [x] **Streaming Partition Spec:** Raw changelog tables MUST be partitioned by `DATE(timestamp)` to match Firebase Function Kit streaming.
- [x] **LRU Cache Active:** 60-second in-memory LRU cache on backend endpoints for 0 ms, 0 MB repeated keystrokes.
