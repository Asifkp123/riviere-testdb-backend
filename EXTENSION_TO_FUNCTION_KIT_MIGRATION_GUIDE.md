# Firebase Extensions to Function Kit Migration Guide

> **Project:** `riviere-a1ff4`  
> **Target Package:** `@firebase-function-kits/firestore-bigquery-export`  
> **Deprecated System:** `firebase/firestore-bigquery-export` (Retiring March 31, 2027)  
> **Status:** Live & Production Ready for `CUSTOMERS` sync; Multi-instance architecture established for all remaining extensions.

---

## 1. Executive Summary

Firebase Extensions will be officially retired on **March 31, 2027**. The official replacement from the Firebase/Google Cloud team is **Firebase Function Kits** (`@firebase-function-kits/firestore-bigquery-export`).

### Key Differences & Benefits

| Feature | Deprecated Firebase Extension | New Firebase Function Kit |
| :--- | :--- | :--- |
| **Hosting Model** | Black-box managed Cloud Run instances | First-class Cloud Functions in your repository |
| **Code Ownership** | Managed via Firebase Extensions dashboard | Full source code in `functions/index.js` |
| **Configuration** | UI prompts stored in Firebase backend | Transparent version-controlled `.env` file |
| **Runtime** | 1st Gen & 2nd Gen hybrid | 2nd Gen Cloud Functions on Node.js 22 |
| **Multi-Collection Support**| Requires installing separate extension instances | One codebase exports multiple functions via factory |
| **Downtime / Risk** | Hard uninstalls can cause data loss | Can run in parallel with 0 downtime and 0 data loss |

---

## 2. Implemented Multi-Instance Architecture

To allow seamless migration of all collections without `.env` variable collisions or code clutter, we established a **Multi-Instance Factory Pattern** in `functions/index.js`.

### Architecture Diagram

```text
[Flutter Client App]
         │
         ▼ (Document Writes)
[Cloud Firestore: Database (default)]
         │
         ├────────────────────────────────────────┬────────────────────────────────────────┐
         ▼                                        ▼                                        ▼
[CUSTOMERS Collection]                 [STAFF_DETAILS Collection]               [Any Other Collection]
         │                                        │                                        │
         ▼ (onDocumentWritten)                    ▼ (onDocumentWritten)                    ▼ (onDocumentWritten)
customer_fsexportbigquery              staff_fsexportbigquery                   custom_fsexportbigquery
(Instance 1)                           (Instance 2)                             (Instance N)
         │                                        │                                        │
         ▼                                        ▼                                        ▼
[BigQuery: riviere-a1ff4]              [BigQuery: riviere-a1ff4]               [BigQuery: riviere-a1ff4]
  ├── customer_realtime_raw_changelog    ├── staff_details_raw_changelog         ├── <prefix>_raw_changelog
  └── customer_realtime_raw_latest       └── staff_details_raw_latest            └── <prefix>_raw_latest
```

---

## 3. Inventory of Discovered Extensions in `riviere-a1ff4`

The following active extension instances were discovered during project inspection:

### A. BigQuery Export Extensions (`firebase/firestore-bigquery-export`)

| Firestore Collection | Active Extension Instance | BigQuery Target Dataset | Status |
| :--- | :--- | :--- | :--- |
| `CUSTOMERS/{id}` | `firestore-bigquery-export-ycyn` | `CUSTOMERS` (`customer_realtime`) | **Migrated** (Function Kit `customer_fsexportbigquery` active) |
| `STAFF_DETAILS/{id}` | `firestore-bigquery-export-staff` | `STAFF_DETAILS` (`staff_optimized`) | **Configured** (Function Kit `staff_fsexportbigquery` ready for deploy) |
| `STOCKS/{stockId}/STOCK_TRANSFER/{id}` | `firestore-bigquery-export-jpm8` | `STOCKS` | Pending future cutover |
| `BUILDINGS/{id}` | `firestore-bigquery-export-5vaf` | `BUILDINGS` | Pending future cutover |
| `COUPONS/{id}` | `firestore-bigquery-export-vlyd` | `COUPONS` | Pending future cutover |
| `CREDIT_SETTLEMENT/{id}` | `firestore-bigquery-export-i3p8` | `CREDIT_SETTLEMENT` | Pending future cutover |
| `TRANSACTIONS/{id}` | `firestore-bigquery-export-re42` | `TRANSACTIONS` | Pending future cutover |
| `BULK_CHANGE/{id}` | `firestore-bigquery-export-7wzy` | `BULK_CHANGE` | Pending future cutover |
| `FLOOR_NUMBERS/{id}` | `firestore-bigquery-export-80t8` | `FLOOR_NUMBERS` | Pending future cutover |
| `OTHERCALL/{id}` | `firestore-bigquery-export-6wr7` | `OTHERCALL` | Pending future cutover |
| `MARK VACATION/{id}` | `firestore-bigquery-export-hdxy` | `MARK_VACATION` | Pending future cutover |
| `CUSTOMER_CARE_LOGS/{id}` | `firestore-bigquery-export-n7v0` | `CUSTOMER_CARE_LOGS` | Pending future cutover |
| `SHIFT_LOCATION_REQUEST/{id}` | `firestore-bigquery-export-xxl3` | `SHIFT_LOCATION_REQUEST` | Pending future cutover |
| `SHORTAGE_OR_EXCESS/{id}` | `firestore-bigquery-export-boxy` | `SHORTAGE_OR_EXCESS` | Pending future cutover |
| `SAMPLE_CONTACT/{id}` | `firestore-bigquery-export-zlic` | `SAMPLE_CONTACT` | Pending future cutover |
| `FIRESTORE_LOGS/{id}` | `firestore-bigquery-export-do8y` | `FIRESTORE_LOGS` | Pending future cutover |
| `ROOM_NUMBERS/{id}` | `firestore-bigquery-export-3ymx` | `ROOM_NUMBERS` | Pending future cutover |
| `LAST_BILL_STOCK/{id}` | `firestore-bigquery-export-v1r2` | `LAST_BILL_STOCK` | Pending future cutover |

---

## 4. Step-by-Step Instructions: Migrating Any Remaining Extension

Whenever you are ready to migrate any remaining extension, follow these exact 5 steps:

### Step 1: Add Scoped Environment Variables in `functions/.env`

Open `functions/.env` (and `functions/.env.riviere-a1ff4`) and add the parameters for the new collection using the collection prefix convention:

```env
# Example: Adding Staff Details Sync
STAFF_COLLECTION_PATH=STAFF_DETAILS
STAFF_DATASET_ID=STAFF_DETAILS
STAFF_TABLE_ID=staff_details
```

For subcollections with wildcards (e.g. Stock Transfers):
```env
STOCK_TRANSFER_COLLECTION_PATH=STOCKS/{stockId}/STOCK_TRANSFER/{documentId}
STOCK_TRANSFER_DATASET_ID=STOCKS
STOCK_TRANSFER_TABLE_ID=stock_transfer
```

### Step 2: Add the Export in `functions/index.js`

Call `createBigQuerySyncTrigger` with 4 lines:

```javascript
/**
 * 2. STAFF DETAILS SYNC
 */
exports.staff_fsexportbigquery = createBigQuerySyncTrigger({
  collectionPath: process.env.STAFF_COLLECTION_PATH || "STAFF_DETAILS",
  datasetId: process.env.STAFF_DATASET_ID || "STAFF_DETAILS",
  tableId: process.env.STAFF_TABLE_ID || "staff_details",
  region: "us-west1",
});
```

Don't forget to add it to `module.exports`:
```javascript
module.exports = {
  createBigQuerySyncTrigger,
  customer_fsexportbigquery: exports.customer_fsexportbigquery,
  staff_fsexportbigquery: exports.staff_fsexportbigquery,
};
```

### Step 3: Validate Locally with Linting and Dry-Run

Run these commands from `d:\projects\riviere`:
```powershell
# In d:\projects\riviere\functions
npm run lint

# In d:\projects\riviere
firebase deploy --only functions:staff_fsexportbigquery --dry-run --project riviere-a1ff4
```

### Step 4: Deploy Only the New Function

Deploy only that specific function so other functions and live services remain untouched:
```powershell
firebase deploy --only functions:staff_fsexportbigquery --force --project riviere-a1ff4
```

### Step 5: Verify Live Synchronization

Check Cloud Logging to ensure events are flowing:
```powershell
gcloud functions logs read staff_fsexportbigquery --region us-west1 --project riviere-a1ff4 --limit=10
```

Verify the newest rows in BigQuery:
```sql
SELECT timestamp, event_id, document_name, operation
FROM `riviere-a1ff4.STAFF_DETAILS.staff_details_raw_changelog`
ORDER BY timestamp DESC
LIMIT 5;
```

---

## 5. Safe Decommission & Rollback Policy

### Zero-Downtime Rule (Parallel Run)
- Never uninstall an old extension before deploying and validating the new Function Kit.
- When both run simultaneously, BigQuery handles duplicates safely because events share identical `event_id` and `timestamp`. The `_raw_latest` views deduplicate seamlessly using window functions (`ROW_NUMBER()`).

### Decommissioning Old Extensions (Only When Ready)
Once you have verified that the new Function Kit has been operating normally for several days or weeks, you can decommission the old extension:
```powershell
firebase ext:uninstall <instance-id> --project riviere-a1ff4
```

### Rollback Procedure (If Needed)
If a new Function Kit ever encounters an unexpected error:
1. Delete only that specific function:
   ```powershell
   firebase functions:delete <function_name> --region us-west1 --project riviere-a1ff4
   ```
2. The legacy Firebase Extension will continue running unaffected, ensuring 0 dropped writes.
