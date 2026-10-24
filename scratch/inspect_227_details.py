import json
from collections import Counter
from datetime import datetime

with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

months = Counter()
for item in items:
    ts = item['last_known_usage_time']
    dt = datetime.strptime(ts, '%Y-%m-%d %H:%M:%S')
    months[dt.strftime('%Y-%m')] += 1

print("--- Monthly Usage Timeline (Last Used Month) ---")
for m in sorted(months.keys()):
    print(f"  {m}: {months[m]} indexes")

print("\n--- Top 15 Largest Indexes in this 227 set ---")
items.sort(key=lambda x: x['size_mb'], reverse=True)
for i, it in enumerate(items[:15], 1):
    mb_str = f"{it['size_mb']:10.2f} MB"
    print(f"{i:2}. [{it['collection']:18}] {mb_str} | Last used: {it['last_known_usage_time']} | Fields: {it['fields_formatted']}")

print("\n--- Field Count Breakdown ---")
fc = Counter(it['field_count'] for it in items)
for k in sorted(fc.keys()):
    print(f"  {k} fields: {fc[k]} indexes")
