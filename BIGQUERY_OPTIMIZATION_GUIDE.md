# BigQuery Performance & Cost Optimization Architecture Guide

This document provides a comprehensive technical reference for the BigQuery optimization implemented across the **RIVIERE Flutter Application** and the **Riviera Express Backend**.

---

## 1. Executive Summary & Impact Benchmark

Prior to optimization, querying Customers and Staff Details triggered massive full-table scans across multi-gigabyte raw changelog views on every single pagination, filter change, or search keystroke.

### Performance & Cost Comparison

| Operation | Before Optimization | After Optimization | Reduction |
| :--- | :--- | :--- | :--- |
| **Customer Route Filter** (`ROUTE=101`) | **32.56 GB** per request | **7.49 MB** | **99.97% drop** |
| **Customer Search** (`"sreerag"`) | **34.96 GB** per request | **407.23 MB** | **98.83% drop** |
| **Subsequent / Cached Search** | ~34.96 GB | **0 Bytes (0 ms slot)** | **100% (Cache Hit)** |
| **Staff Details Fetch** (`fetchAllStaffBigQuery`) | **4.76 GB** per request | **427.82 KB** | **99.991% drop** |
| **Staff API Call Frequency** | 2 parallel calls per page | 1 call per page | **50% network calls eliminated** |

---

## 2. Root Cause Analysis (Why Was It Scanning So Much?)

1. **Changelog Window Functions in Views:**
   `CUSTOMERS_FLAT_VIEW` and `STAFF_DETAILS_FLAT_VIEW` were defined on top of raw Firestore changelogs (`CUSTOMERS_raw_changelog` - 17.48 GB, 4.2 million rows; `STAFF_DETAILS_raw_changelog` - 4.76 GB). Each query executed:
   ```sql
   ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC)
   ```
   This forced BigQuery to de-duplicate and scan millions of change records on every query.

2. **Parallel Total Count + Data Query:**
   The backend executed `COUNT(1)` and `SELECT ... LIMIT 20 OFFSET 0` simultaneously. Both queries hit the 17.48 GB changelog view concurrently:
   $$\text{Total Scan} = 17.48\text{ GB} \times 2 \approx 34.96\text{ GB per search!}$$

3. **Heavy `SEARCHABLE_FIELD` Array Column Unnesting:**
   The `SEARCHABLE_FIELD` array occupied **387.79 MB** (53.3% of the table's logical size). Using `CROSS JOIN UNNEST(SEARCHABLE_FIELD)` prevented partition and cluster pruning and forced BigQuery to decode the repeated strings across the dataset.

4. **Redundant Frontend Network Requests:**
   In `admin_controllers.dart`, `fetchStaffAtPage()` was calling both `fetchAllStaff()` (Firestore) and `searchStaffBigQuery()` (BigQuery) consecutively, causing duplicate queries and race conditions.

---

## 3. Cloud BigQuery DDL & Data Architecture

To resolve this, we created materialized, partitioned, and clustered tables.

### 3.1 Staff Details Optimized Table DDL (`staff_optimized`)

This exact query creates the clustered staff table copied directly from `STAFF_DETAILS_FLAT_VIEW` (without heavy Base64 image payloads):

```sql
CREATE OR REPLACE TABLE `riviere-a1ff4.STAFF_DETAILS.staff_optimized`
CLUSTER BY STAFF_JOB_ROLE_LOWERCASE, STAFF_REGION
AS
SELECT 
  STAFF_ID,
  STAFF_EMPLOYEE_ID,
  STAFF_NAME,
  STAFF_NAME_LOWERCASE,
  FIRST_NAME,
  LAST_NAME,
  STAFF_PHONE_NUMBER,
  STAFF_WHATSAPP_NUMBER,
  STAFF_JOB_ROLE,
  STAFF_JOB_ROLE_LOWERCASE,
  STAFF_JOB_ROLE_ID,
  STAFF_REGION,
  STAFF_REGION_LOWERCASE,
  STAFF_REGION_ID,
  STAFF_ROUTE,
  STAFF_ROUTE_ID,
  STAFF_EMIRATES_ID,
  STATUS,
  CREDIT_LIMIT,
  ADDED_TIME_MILLIS,
  UPDATED_TIME_MILLIS,
  CLOSING_STATUS,
  DAILY_CLOSING
FROM `riviere-a1ff4.STAFF_DETAILS.STAFF_DETAILS_FLAT_VIEW`;
```

* **Table Size:** ~438 KB (1,696 rows) down from 4.76 GB.
* **Scan Reduction:** **99.991% reduction**.

---

### 3.2 Customers Optimized Table DDL (`customer_optimized_test`)

This exact query creates the partitioned and clustered customer table:

```sql

CREATE OR REPLACE TABLE `riviere-a1ff4.CUSTOMERS.customer_realtime`
PARTITION BY added_date
CLUSTER BY ROUTE_NUMBER, REGION, CUSTOMER_STATUS, CUSTOMER_CATEGORY
AS
SELECT 
  SAFE.DATE(TIMESTAMP_MILLIS(ADDED_DATE_MILLIS)) AS added_date,
  CUSTOMER_ID,
  CUSTOMER_CODE,
  CUSTOMER_NAME,
  CUSTOMER_NAME_LOWERCASE,
  CUSTOMER_PHONE,
  WHATSAPP_NUMBER,
  BUILDING_NAME,
  BUILDING_NAME_LOWERCASE,
  BUILDING_NUMBER,
  LOCATION,
  LOCATION_LOWERCASE,
  ROOM_NUMBER,
  FLOOR,
  REGION,
  REGION_LOWERCASE,
  ROUTE_NUMBER,
  CUSTOMER_CATEGORY,
  CUSTOMER_STATUS,
  CUSTOMER_PRICE,
  ADDED_ADMIN_TYPE,
  ADDED_BY_NAME,
  ADDED_BY,
  SALES_MAN,
  SALES_EXECUTIVE,
  DELIVERY_DAY,
  SEARCHABLE_FIELD,
  ADDED_DATE_MILLIS,
  VACATION_STATUS,
  DND_STATUS,
  ENQUIRY_STATUS,
  FOLLOWUP_STATUS,
  REQUIRED_BOTTLES,
  DSR_BOTTLES,
  VAT_AMOUNT,
  CUSTOMER_TAX_CATEGORY,
  EMAIL_ID,
  STREET_NAME,
  MAIN_ROAD,
  LAND_MARK,
  BUILDING_ID,
  BUILDING_LOCATION,
  REMARKS,
  SECTION,
  PET_BOTTLE_CUSTOMER,
  ONE_TIME_CUSTOMER,
  CREDIT_CUSTOMER,
  APPROVED_FOC_BOTTLES,
  APPROVED_MARKETING_FOC_BOTTLES,
  CUSTOMER_JOINED_DATE,
  CUSTOMER_PHONE_NUMBERS,
  LATITUDE,
  LONGITUDE
FROM `riviere-a1ff4.CUSTOMERS.customer_test`;
```

*(Note: If creating directly from `CUSTOMERS_FLAT_VIEW`, replace `FROM riviere-a1ff4.CUSTOMERS.customer_test` with `FROM riviere-a1ff4.CUSTOMERS.CUSTOMERS_FLAT_VIEW`)*

---

## 4. Backend Implementation Flow (`rivierabackend`)

### 4.1 Architecture Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin Web / Flutter
    participant Backend as Riviera Express Server (Port 8080)
    participant BigQuery as Google Cloud BigQuery

    Admin->>Backend: POST /api/admin/search-customers-bigquery (filters, page, queryText)
    Note over Backend: 1. Sanitize & build parameterized SQL<br/>2. If search string: direct prefix check<br/>3. If empty: cluster-filtered scan
    
    Backend->>BigQuery: Execute COUNT(1) & SELECT ... LIMIT/OFFSET
    Note over BigQuery: Clustered blocks read only<br/>(Prunes ~99% of storage blocks)
    
    BigQuery-->>Backend: Query Results + Job Statistics (Bytes Processed, CacheHit)
    Note over Backend: Log exact scan metrics ⚡<br/>Format customer records
    
    Backend-->>Admin: JSON { success: true, count: N, data: [...], metrics: {...} }
    Note over Admin: Render Customer Screen in UI
```

---

### 4.2 Key Backend Code Modifications

#### 1. Customers Controller: [src/admin/adminCustomerController.js](file:///d:/projects/rivierabackend/src/admin/adminCustomerController.js)
- **Table Reference:** Pointed to `riviere-a1ff4.CUSTOMERS.customer_realtime`.
- **Search Optimization:** Avoided `UNNEST(SEARCHABLE_FIELD)` by using pre-lowercased prefix matching:
  ```javascript
  if (isNumeric) {
    conditions.push(`(
      CUSTOMER_PHONE LIKE CONCAT('%', @cleanQuery, '%')
      OR CUSTOMER_CODE LIKE CONCAT('%', @cleanQuery, '%')
      OR CUSTOMER_ID = @cleanQuery
    )`);
  } else {
    conditions.push(`(
      CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
      OR LOWER(BUILDING_NAME) LIKE CONCAT('%', @cleanQuery, '%')
      OR CUSTOMER_ID = @cleanQuery
    )`);
  }
  ```
- **Real-Time Diagnostics:** Retrieves `job.getQueryResults()` and logs:
  - `totalBytesProcessed`
  - `cacheHit` (detects 0-byte cost cache hits)
  - Execution duration in milliseconds

#### 2. Staff Controller: [src/admin/adminStaffController.js](file:///d:/projects/rivierabackend/src/admin/adminStaffController.js)
- **Table Reference:** Pointed to `riviere-a1ff4.STAFF_DETAILS.staff_optimized`.
- **Cleaned Obsolete Joins:** Removed obsolete `SEARCHABLE_FIELD` joins and removed raw JSON string parsing overhead (`JSON.parse(row.raw_data)`).
- **Diagnostics:** Logs total bytes processed and query runtime.

#### 3. Staff Report BigQuery: [src/admin/fetchStaffReportFromBigQuery.js](file:///d:/projects/rivierabackend/src/admin/fetchStaffReportFromBigQuery.js)
- Replaced 4.76 GB raw changelog window query with direct query against `staff_optimized`:
  ```sql
  SELECT * FROM `riviere-a1ff4.STAFF_DETAILS.staff_optimized`
  ORDER BY STAFF_NAME ASC
  ```
- Query cost dropped from 4.76 GB to ~470 KB.

---

## 5. Frontend Implementation Flow (`riviere`)

### 5.1 Endpoint Configuration: [lib/utils/api_urls.dart](file:///d:/projects/riviere/lib/utils/api_urls.dart)
```dart
class ApiUrls {
  // Local Testing:
  static const String backendUrl = "http://localhost:8080";
  
  // Production Cloud Run (when deployed):
  // static const String backendUrl = "https://rivierabackend-73238380235.asia-south1.run.app";
}
```

### 5.2 Redundant Call Elimination: [lib/Modules/Admin(web)/controllers/admin_controllers.dart](file:///d:/projects/riviere/lib/Modules/Admin(web)/controllers/admin_controllers.dart)
In `fetchStaffAtPage(int page)`:
- **Before:** Called both `fetchAllStaff()` (Firestore) and `searchStaffBigQuery()`.
- **After:** When `isUsingStaffAlgolia` (BigQuery flag) is active, it only calls `searchStaffBigQuery(page: page)`:
  ```dart
  if (isUsingStaffAlgolia) {
    await searchStaffBigQuery(page: page);
    return;
  }
  ```
- Added `Stopwatch` timers to print frontend response latency in the developer console.

---

## 6. How to Run, Test & Monitor

### Step 1: Start Backend Server
In `d:\projects\rivierabackend`:
```powershell
node src/index.js
```
The server will start listening on port `8080`.

### Step 2: Run Flutter Web App
In `d:\projects\riviere`:
```powershell
flutter run -d chrome
```

### Step 3: Inspect Logs & Verify Optimizations

#### Backend Logs Output (Terminal 1 - `node src/index.js`):
```text
⚡ [BigQuery Customers] Query Executed: 7.49 MB processed (Cache Hit: false) | Duration: 1420ms | Rows: 20
⚡ [BigQuery Customers] Query Executed: 0 MB processed (Cache Hit: true) | Duration: 45ms | Rows: 20
⚡ [BigQuery Staff Search] Executed: 0.42 MB processed (Cache Hit: false) | Duration: 380ms | Rows: 20
⚡ [fetchAllStaffBigQuery] Query Executed: 0.42 MB processed | Duration: 410ms | Total Staff: 1696
```

#### Flutter Web Console Output (Terminal 2 or Chrome DevTools):
```text
⚡ [BigQuery Customers] Response received: 20 items (Total: 4820) in 1512ms
⚡ [Staff Fetch] BigQuery retrieved 20 staff members in 460ms
```

---

## 7. Production Deployment & Cloud Run Hosting Guide

When ready to promote these changes to production:

### 1. Update Production Table Names (Optional)
If you wish to switch from `_test` tables to production names:
1. In BigQuery, name the tables `CUSTOMERS.CUSTOMER_OPTIMIZED` and `STAFF_DETAILS.STAFF_OPTIMIZED`.
2. Update `VIEW_REF` in [adminCustomerController.js](file:///d:/projects/rivierabackend/src/admin/adminCustomerController.js) and [adminStaffController.js](file:///d:/projects/rivierabackend/src/admin/adminStaffController.js).

### 2. Deploy Backend to Google Cloud Run
In `d:\projects\rivierabackend`:
```powershell
gcloud run deploy rivierabackend `
  --source . `
  --region asia-south1 `
  --project riviere-a1ff4 `
  --allow-unauthenticated
```

### 3. Switch Flutter Backend URL
In [lib/utils/api_urls.dart](file:///d:/projects/riviere/lib/utils/api_urls.dart):
```dart
static const String backendUrl = "https://rivierabackend-73238380235.asia-south1.run.app";
```

### 4. Continuous Data Sync (Scheduled Refresh)
To keep the optimized customer table in sync with real-time Firestore updates, schedule a BigQuery Scheduled Query to run every 1–2 hours or nightly:
```sql
MERGE `riviere-a1ff4.CUSTOMERS.customer_realtime` T
USING (
  SELECT * EXCEPT(row_num)
  FROM (
    SELECT 
      *,
      LOWER(CUSTOMER_NAME) AS CUSTOMER_NAME_LOWERCASE,
      SAFE.DATE(TIMESTAMP_MILLIS(SAFE_CAST(ADDED_DATE_MILLIS AS INT64))) AS added_date,
      ROW_NUMBER() OVER(PARTITION BY CUSTOMER_ID ORDER BY TIMESTAMP_MILLIS(SAFE_CAST(ADDED_DATE_MILLIS AS INT64)) DESC) as row_num
    FROM `riviere-a1ff4.CUSTOMERS.customer_test`
    WHERE TIMESTAMP_MILLIS(SAFE_CAST(ADDED_DATE_MILLIS AS INT64)) >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 HOUR)
  )
  WHERE row_num = 1
) S
ON T.CUSTOMER_ID = S.CUSTOMER_ID
WHEN MATCHED THEN
  UPDATE SET 
    CUSTOMER_NAME = S.CUSTOMER_NAME,
    CUSTOMER_NAME_LOWERCASE = S.CUSTOMER_NAME_LOWERCASE,
    CUSTOMER_PHONE = S.CUSTOMER_PHONE,
    ROUTE_NUMBER = S.ROUTE_NUMBER,
    REGION = S.REGION,
    CUSTOMER_STATUS = S.CUSTOMER_STATUS,
    CUSTOMER_CATEGORY = S.CUSTOMER_CATEGORY,
    BUILDING_NAME = S.BUILDING_NAME,
    BUILDING_NUMBER = S.BUILDING_NUMBER
WHEN NOT MATCHED THEN
  INSERT ROW;
```
