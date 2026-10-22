import json
import csv
import re

# Load live indexes
try:
    with open('firestore_indexes_live.json', 'r', encoding='utf-8') as f:
        live_indexes = json.load(f)
except Exception:
    with open('firestore_indexes_live.json', 'r', encoding='utf-16') as f:
        live_indexes = json.load(f)

# Build map: index_id -> index details
live_index_map = {}
for idx in live_indexes:
    name = idx.get('name', '')
    # Extract alphanumeric id from name: .../indexes/<ID>
    idx_id = name.split('/')[-1] if name else ''
    if idx_id:
        live_index_map[idx_id] = idx

# Load stats CSV
with open('composite_index_stats_riviere.csv', 'r', encoding='utf-8') as f:
    reader = csv.DictReader(f)
    stats = list(reader)

# Filter 340 unused indexes (last_known_usage_time is empty)
unused_stats = [r for r in stats if not r.get('last_known_usage_time')]

print(f"Total stats rows: {len(stats)}")
print(f"Total unused in stats: {len(unused_stats)}")

matched_unused = []
unmatched = []

for r in unused_stats:
    alpha_id = r.get('alphanumeric_id')
    live_idx = live_index_map.get(alpha_id)
    
    if live_idx:
        # Format fields
        field_strs = []
        for field in live_idx.get('fields', []):
            f_path = field.get('fieldPath', '')
            if f_path == '__name__':
                continue
            f_mode = field.get('order') or field.get('arrayConfig', '')
            field_strs.append(f"{f_path} ({f_mode})")
        
        collection = live_idx.get('name', '').split('/collectionGroups/')[1].split('/')[0] if '/collectionGroups/' in live_idx.get('name', '') else r.get('kind_name', '')
        
        matched_unused.append({
            'alphanumeric_id': alpha_id,
            'index_id': r.get('IndexId'),
            'collection': collection,
            'fields_formatted': ", ".join(field_strs),
            'field_count': len(field_strs),
            'bytes': int(r.get('bytes', 0)),
            'size_mb': round(int(r.get('bytes', 0)) / (1024 * 1024), 3),
            'doc_count': r.get('count', 0),
            'stat_tracked_since': r.get('stat_tracked_since_time', ''),
            'raw_index': live_idx
        })
    else:
        unmatched.append(r)

print(f"Successfully matched: {len(matched_unused)}")
print(f"Unmatched: {len(unmatched)}")

# Sort by collection, then size_mb descending
matched_unused.sort(key=lambda x: (x['collection'], -x['size_mb']))

# Write detailed CSV
csv_headers = ['collection', 'fields_formatted', 'size_mb', 'doc_count', 'field_count', 'alphanumeric_id', 'index_id', 'stat_tracked_since']
with open('unused_340_indexes_detailed.csv', 'w', newline='', encoding='utf-8') as f:
    writer = csv.DictWriter(f, fieldnames=csv_headers, extrasaction='ignore')
    writer.writeheader()
    for item in matched_unused:
        writer.writerow(item)

# Also save raw JSON for safety
with open('unused_340_indexes_detailed.json', 'w', encoding='utf-8') as f:
    json.dump(matched_unused, f, indent=2)

print("Saved report to unused_340_indexes_detailed.csv and unused_340_indexes_detailed.json")
