import json
import shutil
import subprocess
import os

PROJECT_ID = 'riviere-a1ff4'

# 1. Load stage 1 indexes
with open('customers_stage1_5_indexes.json', 'r', encoding='utf-8') as f:
    stage1 = json.load(f)

alpha_ids = [it['alphanumeric_id'] for it in stage1]
print(f"Target Stage 1 indexes to delete: {len(alpha_ids)}")
for idx in stage1:
    print(f" - {idx['alphanumeric_id']} ({idx['size_mb']:,.2f} MB) -> {idx['fields_formatted']}")

# 2. Backup local firestore.indexes.json
local_indexes_path = r'd:\projects\riviere\firestore.indexes.json'
backup_path = r'd:\projects\riviere\firestore.indexes.backup_stage1_2026_10_23.json'
shutil.copyfile(local_indexes_path, backup_path)
print(f"\nCreated local backup at: {backup_path}")

# 3. Delete from Google Cloud Firestore
success_deleted = []
failed_deleted = []

for idx_id in alpha_ids:
    cmd = [
        'gcloud', 'firestore', 'indexes', 'composite', 'delete',
        idx_id,
        f'--project={PROJECT_ID}',
        '--database=(default)',
        '--quiet'
    ]
    print(f"\nDeleting {idx_id} from Cloud Firestore...")
    res = subprocess.run(cmd, capture_output=True, text=True, shell=True)
    if res.returncode == 0:
        print(f" Successfully deleted {idx_id} from cloud.")
        success_deleted.append(idx_id)
    else:
        print(f"❌ Failed to delete {idx_id}: {res.stderr}")
        failed_deleted.append((idx_id, res.stderr))

print(f"\nCloud Deletion Summary: {len(success_deleted)} deleted, {len(failed_deleted)} failed.")

# 4. Remove from local firestore.indexes.json
with open(local_indexes_path, 'r', encoding='utf-8') as f:
    local_data = json.load(f)

orig_count = len(local_data.get('indexes', []))
stage1_field_signatures = []
for it in stage1:
    raw = it['raw_index']
    target_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in raw.get('fields', [])]
    stage1_field_signatures.append(target_fields)

new_indexes = []
removed_count = 0
for l_idx in local_data.get('indexes', []):
    if l_idx.get('collectionGroup') == 'CUSTOMERS':
        l_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in l_idx.get('fields', [])]
        if l_fields in stage1_field_signatures:
            removed_count += 1
            continue
    new_indexes.append(l_idx)

local_data['indexes'] = new_indexes
with open(local_indexes_path, 'w', encoding='utf-8') as f:
    json.dump(local_data, f, indent=2)

print(f"Updated local firestore.indexes.json: {orig_count} -> {len(new_indexes)} (Removed {removed_count})")

# 5. Update used_2025_or_earlier_227_indexes.json and .csv
with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    remaining_227 = json.load(f)

remaining_after = [it for it in remaining_227 if it['alphanumeric_id'] not in success_deleted]

with open('used_2025_or_earlier_227_indexes.json', 'w', encoding='utf-8') as f:
    json.dump(remaining_after, f, indent=2)

import csv
csv_headers = ['collection', 'fields_formatted', 'size_mb', 'last_known_usage_time', 'doc_count', 'field_count', 'alphanumeric_id', 'index_id']
with open('used_2025_or_earlier_227_indexes.csv', 'w', newline='', encoding='utf-8') as f:
    writer = csv.DictWriter(f, fieldnames=csv_headers, extrasaction='ignore')
    writer.writeheader()
    for item in remaining_after:
        writer.writerow(item)

print(f"Updated remaining 2025 unused tracking: {len(remaining_227)} -> {len(remaining_after)} remaining.")
