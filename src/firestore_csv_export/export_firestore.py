import firebase_admin
from firebase_admin import credentials, firestore
import pandas as pd
from datetime import datetime, time
import pytz
import re
import uuid
import json


cred = credentials.Certificate(r"C:\Users\hp\Downloads\riviere-a1ff4-firebase-adminsdk-yv9hk-6ac52971b8.json")
# cred = credentials.Certificate("/Users/mac/Downloads/rahmaniyalatest-firebase-adminsdk-ntwrl-92f47f156c.json")
# cred = credentials.Certificate("/Users/mac/Downloads/knmapp-dbf25-firebase-adminsdk-fbsvc-21d41c8dbd.json")
firebase_admin.initialize_app(cred)

db = firestore.client()

# Define your time zone
india_tz = pytz.timezone("Asia/Kolkata")

# Get today's 10:00 AM in local time and convert to UTC
today = datetime.now(india_tz).date()
cutoff_datetime_local = datetime.combine(today, time(10, 0, 0))
cutoff_datetime_utc = cutoff_datetime_local.astimezone(pytz.utc)

print(f"Fetching records before {cutoff_datetime_utc} (UTC)")

# Firestore query
registrations_ref = db.collection("CUSTOMER_CARE_LOGS")
# .where("TYPE", "==", "Ward Admin").where("STATUS", "==","ACTIVE")


# Pagination setup
batch_size = 1000
last_doc = None
all_data = []

# Function to clean strings (remove illegal Excel chars)
def clean_string(s):
    if isinstance(s, str):
        # Remove all non-printable control chars except tab, newline, carriage return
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
                # Convert Firestore timestamps to India time
                time_val = value.astimezone(india_tz).replace(tzinfo=None)
                cleaned_data[key] = str(time_val)
                if key == "ADDED_TIME":
                    added_time = f"{value.astimezone(pytz.utc).strftime('%Y-%m-%d %H:%M:%S.%f')} UTC"
            else:
                cleaned_data[key] = clean_string(value)
                
        if added_time is None:
            added_time = f"{datetime.now(pytz.utc).strftime('%Y-%m-%d %H:%M:%S.%f')} UTC"

        doc_name = f"projects/riviere-a1ff4/databases/(default)/documents/CUSTOMER_CARE_LOGS/{doc.id}"
        
        row_data = {
            "timestamp": added_time,
            "event_id": str(uuid.uuid4()),
            "document_name": doc_name,
            "operation": "CREATE",
            #  "data": json.dumps(cleaned_data),
            # "old_data": json.dumps(cleaned_data),
            "data": json.dumps(cleaned_data, default=str),
            "old_data": json.dumps(cleaned_data, default=str),
            "document_id": doc.id
        }
        all_data.append(row_data)
    last_doc = docs[-1]
    print(f"Fetched {len(all_data)} documents so far...")
    
# Export to Excel
df = pd.DataFrame(all_data)
excel_file = "CUSTOMER_CARE_LOGS_1.csv"
df.to_csv(excel_file, index=False)

print(f"\nExported {len(all_data)} records to {excel_file}")

# SELECT event_id
# FROM `riviere-a1ff4.STAFF_DETAILS.STAFF_DETAILS_raw_changelog`
# WHERE operation = "CREATE";