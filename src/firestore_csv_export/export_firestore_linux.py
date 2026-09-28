import os
import sys
import firebase_admin
from firebase_admin import credentials, firestore
import pandas as pd
from datetime import datetime, time
import pytz
import re
import uuid
import json

# Locate serviceAccountKey.json dynamically relative to this script
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_ACCOUNT_KEY = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "..", "serviceAccountKey.json"))

if not os.path.exists(SERVICE_ACCOUNT_KEY):
    if os.path.exists("serviceAccountKey.json"):
        SERVICE_ACCOUNT_KEY = "serviceAccountKey.json"
    else:
        raise FileNotFoundError(f"serviceAccountKey.json not found at {SERVICE_ACCOUNT_KEY}")

cred = credentials.Certificate(SERVICE_ACCOUNT_KEY)
firebase_admin.initialize_app(cred)

db = firestore.client()

# Collection name (defaults to FOC_REQUESTS, can be passed as 1st CLI argument)
collection_name = sys.argv[1] if len(sys.argv) > 1 else "PETBOTTLE_PRICE_DISCOUNT_APPROVALS"
# Output CSV file (defaults to <COLLECTION_NAME>_1.csv, can be passed as 2nd CLI argument)
output_file = sys.argv[2] if len(sys.argv) > 2 else f"{collection_name}_1.csv"

# Define your time zone
india_tz = pytz.timezone("Asia/Kolkata")

# Get today's 10:00 AM in local time and convert to UTC
today = datetime.now(india_tz).date()
cutoff_datetime_local = datetime.combine(today, time(10, 0, 0))
cutoff_datetime_utc = cutoff_datetime_local.astimezone(pytz.utc)

print(f"Exporting collection: {collection_name}")
print(f"Output file: {output_file}")
print(f"Fetching records before {cutoff_datetime_utc} (UTC)")

# Firestore query
registrations_ref = db.collection(collection_name)

# Pagination setup
batch_size = 1000
last_doc = None
all_data = []

# Function to clean strings (remove illegal Excel chars)
def clean_string(s):
    if isinstance(s, str):
        return re.sub(r"[\x00-\x08\x0B-\x0C\x0E-\x1F]", "", s)
    return s

while True:
    query = registrations_ref.limit(batch_size)
    if last_doc:
        query = query.start_after(last_doc)
    docs = list(query.stream())
    if not docs:
        break
    for doc in docs:
        doc_data = doc.to_dict()
        cleaned_data = {}
        added_time = None
        for key, value in doc_data.items():
            if isinstance(value, datetime):
                time_val = value.astimezone(india_tz).replace(tzinfo=None)
                cleaned_data[key] = str(time_val)
                if key == "ADDED_TIME":
                    added_time = f"{value.astimezone(pytz.utc).strftime('%Y-%m-%d %H:%M:%S.%f')} UTC"
            else:
                cleaned_data[key] = clean_string(value)

        if added_time is None:
            added_time = f"{datetime.now(pytz.utc).strftime('%Y-%m-%d %H:%M:%S.%f')} UTC"

        doc_name = f"projects/riviere-a1ff4/databases/(default)/documents/{collection_name}/{doc.id}"

        row_data = {
            "timestamp": added_time,
            "event_id": str(uuid.uuid4()),
            "document_name": doc_name,
            "operation": "CREATE",
            "data": json.dumps(cleaned_data, default=str),
            "old_data": json.dumps(cleaned_data, default=str),
            "document_id": doc.id,
        }
        all_data.append(row_data)
    last_doc = docs[-1]
    print(f"Fetched {len(all_data)} documents so far...")

# Export to CSV
df = pd.DataFrame(all_data)
df.to_csv(output_file, index=False)

print(f"\nExported {len(all_data)} records to {output_file}")
