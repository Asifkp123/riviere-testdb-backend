import json
from collections import defaultdict

with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

by_col = defaultdict(lambda: {'count': 0, 'size_mb': 0})
total_mb = sum(it['size_mb'] for it in items)
print(f"Remaining 2025 Unused Indexes: {len(items)}")
print(f"Remaining Size: {total_mb:,.2f} MB ({total_mb/1024:.2f} GB)\n")

for it in items:
    by_col[it['collection']]['count'] += 1
    by_col[it['collection']]['size_mb'] += it['size_mb']

sorted_cols = sorted(by_col.items(), key=lambda x: x[1]['size_mb'], reverse=True)
for col, d in sorted_cols:
    mb = d['size_mb']
    gb = mb / 1024
    print(f"{col:30} | Count: {d['count']:3} | Size: {mb:10.2f} MB ({gb:5.2f} GB)")
