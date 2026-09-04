# Firestore to BigQuery Data Export Pipeline

A step-by-step guide to extract documents from Cloud Firestore, export them into BigQuery changelog raw format CSV, stage them in Google Cloud Storage (GCS), and load them into BigQuery tables with schema validation.

---

## 🏗 Architecture & Data Flow

```text
               BIGQUERY PIPELINE
                      ↓
           Firestore Collection Data
                      ↓
       export_firestore_linux.py (or export_firestore.py)
                      ↓
             Exported CSV file (*_1.csv)
                      ↓
             Google Cloud Storage (GCS)
             gs://riviere-firestore-export/
                      ↓
          schema.json (Schema Validation)
                      ↓
          BigQuery Dataset (raw_changelog table)
                      ↓
                     DONE
```

---

## 📋 BigQuery Changelog Schema (`schema.json`)

The exported CSV matches BigQuery's Cloud Firestore changelog streaming format:

| Column Name | Data Type | Mode | Description |
| :--- | :--- | :--- | :--- |
| `timestamp` | `TIMESTAMP` | `REQUIRED` | Document creation / update UTC timestamp |
| `event_id` | `STRING` | `REQUIRED` | Unique UUID v4 for the operation event |
| `document_name` | `STRING` | `REQUIRED` | Full document resource path (`projects/<project>/databases/(default)/documents/<collection>/<docId>`) |
| `operation` | `STRING` | `REQUIRED` | Operation type (`CREATE`, `UPDATE`, `DELETE`) |
| `data` | `STRING` | `NULLABLE` | JSON serialized payload of the document |
| `old_data` | `STRING` | `NULLABLE` | Previous JSON payload (or duplicate of data for initial loads) |
| `document_id` | `STRING` | `NULLABLE` | Firestore Document ID |

```json
[
  { "name": "timestamp", "type": "TIMESTAMP", "mode": "REQUIRED" },
  { "name": "event_id", "type": "STRING", "mode": "REQUIRED" },
  { "name": "document_name", "type": "STRING", "mode": "REQUIRED" },
  { "name": "operation", "type": "STRING", "mode": "REQUIRED" },
  { "name": "data", "type": "STRING", "mode": "NULLABLE" },
  { "name": "old_data", "type": "STRING", "mode": "NULLABLE" },
  { "name": "document_id", "type": "STRING", "mode": "NULLABLE" }
]
```

---

## 🛠 Step-by-Step Procedure

### Prerequisites
1. **Google Cloud SDK (`gcloud`, `gsutil`, `bq`)** installed and authenticated:
   ```bash
   gcloud auth login
   gcloud auth application-default login
   ```
2. **Python 3.8+** installed with virtual environment enabled.
3. Install dependencies from `requirements.txt`:
   - **macOS / Linux:**
     ```bash
     pip3 install -r requirements.txt
     ```
   - **Windows:**
     ```cmd
     pip install -r requirements.txt
     ```

---

### Step 1: Export Firestore Collection to CSV

Run the exporter script to fetch collection documents, clean illegal characters, format into BigQuery raw changelog format, and generate the CSV.

#### Method A: Using Dynamic CLI Arguments (Recommended)
You can pass the **Collection Name** and optionally the **Output CSV Name**:

- **macOS / Linux:**
  ```bash
  # Syntax: python3 export_firestore_linux.py <COLLECTION_NAME> [OUTPUT_FILE.csv]
  python3 export_firestore_linux.py SERVICE_REQUEST SERVICE_REQUEST_1.csv
  python3 export_firestore_linux.py FOC_REQUESTS FOC_REQUESTS_1.csv
  python3 export_firestore_linux.py CASHIER_SETTLEMENT CASHIER_SETTLEMENT_1.csv
  ```

- **Windows (Command Prompt / PowerShell):**
  ```cmd
  python export_firestore.py SERVICE_REQUEST SERVICE_REQUEST_1.csv
  python export_firestore.py FOC_REQUESTS FOC_REQUESTS_1.csv
  python export_firestore.py CASHIER_SETTLEMENT CASHIER_SETTLEMENT_1.csv
  ```

---

### Step 2: Create Cloud Storage Bucket

Create the destination Google Cloud Storage bucket (if not already created) with the following recommended settings:

| Setting | Recommended Value |
| :--- | :--- |
| **Bucket Name** | `riviere-firestore-export` |
| **Location Type** | `Multi-region` |
| **Location** | `us` |
| **Storage Class** | `Standard` |
| **Hierarchical namespace** | Disabled |
| **Public access prevention** | Enforced / On |
| **Access control** | Uniform |
| **Object versioning** | Disabled |
| **Bucket retention** | Disabled |
| **Encryption** | Google-managed key |

#### Command to create via CLI:
- **macOS / Linux / Windows:**
  ```bash
  gsutil mb -p riviere-a1ff4 -c standard -l us -b on gs://riviere-firestore-export/
  ```

---

### Step 3: Navigate to Workspace Folder

- **macOS / Linux:**
  ```bash
  cd /Users/ktmohammedsaliq/Desktop/Spine/rivierabackend
  ```
- **Windows:**
  ```cmd
  cd C:\Users\hp\AndroidStudioProjects\rivere_bakend1\rivierabackend
  ```

---

### Step 4: Upload CSV to Google Cloud Storage

Upload the generated CSV file into the bucket.

- **macOS / Linux:**
  ```bash
  # Upload single file:
  gsutil cp "./SERVICE_REQUEST_1.csv" "gs://riviere-firestore-export/"

  # Or upload multiple files:
  gsutil cp SERVICE_REQUEST_1.csv FOC_REQUESTS_1.csv MARKETING_FOC_REQUESTS_1.csv "gs://riviere-firestore-export/"
  ```

- **Windows (CMD):**
  ```cmd
  gsutil cp "C:\Users\hp\AndroidStudioProjects\rivere_bakend1\rivierabackend\SERVICE_REQUEST_1.csv" "gs://riviere-firestore-export/"
  ```

- **Windows (PowerShell):**
  ```powershell
  gsutil cp .\SERVICE_REQUEST_1.csv "gs://riviere-firestore-export/"
  ```

---

### Step 5: Verify Files in Cloud Storage

Confirm the file exists in the bucket before loading into BigQuery.

- **macOS / Linux / Windows:**
  ```bash
  gsutil ls gs://riviere-firestore-export/
  ```
*(Or navigate to Google Cloud Console → **Cloud Storage** → **Buckets** → `riviere-firestore-export` to check).*

---

### Step 6: Load CSV into BigQuery Table

Load the CSV into the corresponding BigQuery changelog table using the provided schema.

> ℹ️ **Table Naming Convention**:  
> In BigQuery Firestore streaming/raw tables, tables are typically named:  
> `<DATASET_NAME>.<COLLECTION_NAME>_raw_changelog`

#### 🍏 macOS / Linux (`zsh` / `bash`):
```bash
bq --project_id=riviere-a1ff4 load \
  --source_format=CSV \
  --skip_leading_rows=1 \
  --schema="./src/firestore_csv_export/schema.json" \
  --replace=false \
  DATASET_NAME.service_request_raw_changelog \
  "gs://riviere-firestore-export/SERVICE_REQUEST_1.csv"
```

#### 🪟 Windows (Command Prompt - `cmd.exe`):
```cmd
bq --project_id=riviere-a1ff4 load ^
  --source_format=CSV ^
  --skip_leading_rows=1 ^
  --schema="src\firestore_csv_export\schema.json" ^
  --replace=false ^
  DATASET_NAME.service_request_raw_changelog ^
  "gs://riviere-firestore-export/SERVICE_REQUEST_1.csv"
```

#### 🔷 Windows (PowerShell):
```powershell
bq --project_id=riviere-a1ff4 load `
  --source_format=CSV `
  --skip_leading_rows=1 `
  --schema="src\firestore_csv_export\schema.json" `
  --replace=false `
  DATASET_NAME.service_request_raw_changelog `
  "gs://riviere-firestore-export/SERVICE_REQUEST_1.csv"
```

---

## 💡 Quick Reference: Common Collections

| Firestore Collection | CSV Filename | Target BigQuery Table |
| :--- | :--- | :--- |
| `SERVICE_REQUEST` | `SERVICE_REQUEST_1.csv` | `<DATASET>.service_request_raw_changelog` |
| `FOC_REQUESTS` | `FOC_REQUESTS_1.csv` | `<DATASET>.foc_requests_raw_changelog` |
| `MARKETING_FOC_REQUESTS` | `MARKETING_FOC_REQUESTS_1.csv` | `<DATASET>.marketing_foc_requests_raw_changelog` |
| `PETBOTTLE_FOC_REQUESTS` | `PETBOTTLE_FOC_REQUESTS_1.csv` | `<DATASET>.petbottle_foc_requests_raw_changelog` |
| `CASHIER_SETTLEMENT` | `CASHIER_SETTLEMENT_1.csv` | `<DATASET>.cashier_settlement_raw_changelog` |

---

## 🔍 Troubleshooting

1. **`schema.json` Path Not Found:**
   Ensure the path is relative to your working directory or provide an absolute path.
2. **Date Parsing / UTF-8 Errors in BigQuery:**
   Ensure strings do not contain non-printable control characters (handled automatically by `clean_string()` in the Python script).
3. **Missing Authentication / Permissions:**
   Ensure your Google Cloud account or service account has:
   - `Storage Object Creator / Admin` for Google Cloud Storage.
   - `BigQuery Data Editor` and `BigQuery Job User` for BigQuery.
