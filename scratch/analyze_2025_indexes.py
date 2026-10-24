import csv
import json
from datetime import datetime
from collections import defaultdict

# 1. Load stats
with open('composite_index_stats_riviere.csv', 'r', encoding='utf-8') as f:
    stats = list(csv.DictReader(f))

used_2025_or_earlier = []
for r in stats:
    ts_str = r.get('last_known_usage_time')
    if ts_str:
        try:
            dt = datetime.fromisoformat(ts_str.replace('Z', '+00:00'))
            if dt.year <= 2025:
                used_2025_or_earlier.append((dt, r))
        except Exception:
            pass

print(f"Total indexes with last_known_usage_time <= 2025: {len(used_2025_or_earlier)}")

# 2. Match with live index JSON
try:
    with open('firestore_indexes_live.json', 'r', encoding='utf-8') as f:
        live_indexes = json.load(f)
except Exception:
    with open('firestore_indexes_live.json', 'r', encoding='utf-16') as f:
        live_indexes = json.load(f)

live_map = {}
for idx in live_indexes:
    name = idx.get('name', '')
    idx_id = name.split('/')[-1] if name else ''
    if idx_id:
        live_map[idx_id] = idx

# 3. Analyze collections, bytes, doc counts
by_collection = defaultdict(lambda: {'count': 0, 'bytes': 0, 'indexes': []})
total_bytes = 0

matched = []
unmatched = []

for dt, r in used_2025_or_earlier:
    alpha_id = r.get('alphanumeric_id')
    live_idx = live_map.get(alpha_id)
    b = int(r.get('bytes', 0))
    total_bytes += b
    
    col = r.get('kind_name', 'UNKNOWN')
    by_collection[col]['count'] += 1
    by_collection[col]['bytes'] += b
    
    field_strs = []
    if live_idx:
        for f in live_idx.get('fields', []):
            fp = f.get('fieldPath', '')
            if fp == '__name__':
                continue
            mode = f.get('order') or f.get('arrayConfig', '')
            field_strs.append(f"{fp} ({mode})")
        matched_info = {
            'collection': col,
            'alphanumeric_id': alpha_id,
            'index_id': r.get('IndexId'),
            'last_known_usage_time': dt.strftime('%Y-%m-%d %H:%M:%S'),
            'bytes': b,
            'size_mb': round(b / (1024 * 1024), 3),
            'doc_count': int(r.get('count', 0)),
            'fields_formatted': ", ".join(field_strs),
            'field_count': len(field_strs),
            'raw_index': live_idx
        }
        by_collection[col]['indexes'].append(matched_info)
        matched.append(matched_info)
    else:
        unmatched.append((col, alpha_id, dt, b))

print(f"Matched with index definitions: {len(matched)}")
print(f"Unmatched: {len(unmatched)}")
print(f"Total Size: {total_bytes / (1024*1024):.2f} MB ({total_bytes / (1024*1024*1024):.2f} GB)")

print("\n--- Breakdown by Collection ---")
sorted_cols = sorted(by_collection.items(), key=lambda x: x[1]['bytes'], reverse=True)
for col, data in sorted_cols:
    mb = data['bytes'] / (1024*1024)
    gb = data['bytes'] / (1024*1024*1024)
    print(f"{col:32} | Count: {data['count']:3} | Size: {mb:10.2f} MB ({gb:5.2f} GB)")

# Save detailed CSV and JSON for all 227 indexes
matched.sort(key=lambda x: (x['collection'], -x['size_mb']))
csv_headers = ['collection', 'fields_formatted', 'size_mb', 'last_known_usage_time', 'doc_count', 'field_count', 'alphanumeric_id', 'index_id']
with open('used_2025_or_earlier_227_indexes.csv', 'w', newline='', encoding='utf-8') as f:
    writer = csv.DictWriter(f, fieldnames=csv_headers, extrasaction='ignore')
    writer.writeheader()
    for item in matched:
        writer.writerow(item)

with open('used_2025_or_earlier_227_indexes.json', 'w', encoding='utf-8') as f:
    json.dump(matched, f, indent=2)

print("\nSaved detailed list to used_2025_or_earlier_227_indexes.csv and used_2025_or_earlier_227_indexes.json")
