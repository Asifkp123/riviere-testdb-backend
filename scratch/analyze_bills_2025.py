import json
import csv
from collections import defaultdict, Counter
from datetime import datetime

# 1. Load 2025 BILLS indexes
with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

bills_2025 = [it for it in items if it['collection'] == 'BILLS']
print(f"Total 2025 BILLS indexes: {len(bills_2025)}")
total_mb = sum(it['size_mb'] for it in bills_2025)
print(f"Total Size: {total_mb:,.2f} MB ({total_mb/1024:.2f} GB)\n")

# 2. Check 2026 active BILLS indexes from stats
with open('composite_index_stats_riviere.csv', 'r', encoding='utf-8') as f:
    stats = list(csv.DictReader(f))

bills_2026 = []
for r in stats:
    if r.get('kind_name') == 'BILLS':
        ts = r.get('last_known_usage_time')
        if ts:
            try:
                dt = datetime.fromisoformat(ts.replace('Z', '+00:00'))
                if dt.year == 2026:
                    bills_2026.append((dt, r))
            except Exception:
                pass

print(f"Active 2026 BILLS indexes: {len(bills_2026)}")
active_mb = sum(int(r['bytes']) for dt, r in bills_2026) / (1024*1024)
print(f"Active 2026 BILLS Size: {active_mb:,.2f} MB ({active_mb/1024:.2f} GB)\n")

# 3. Monthly distribution of 2025 BILLS indexes
months = Counter()
for it in bills_2025:
    ts = it['last_known_usage_time']
    dt = datetime.strptime(ts, '%Y-%m-%d %H:%M:%S')
    months[dt.strftime('%Y-%m')] += 1

print("--- Monthly Usage Timeline in 2025 ---")
for m in sorted(months.keys()):
    print(f"  {m}: {months[m]} indexes")

# 4. Check field count distribution
fc = Counter(it['field_count'] for it in bills_2025)
print("\n--- Field Count Breakdown ---")
for k in sorted(fc.keys()):
    print(f"  {k} fields: {fc[k]} indexes")

# 5. Top largest 2025 BILLS indexes
bills_2025.sort(key=lambda x: x['size_mb'], reverse=True)
print("\n--- Top 15 Largest 2025 BILLS Indexes ---")
for i, it in enumerate(bills_2025[:15], 1):
    print(f"{i:2}. {it['size_mb']:8.2f} MB | {it['alphanumeric_id']} | Last used: {it['last_known_usage_time']} | Fields: {it['fields_formatted']}")

# Save detailed json and txt for BILLS
with open('bills_2025_58_indexes.json', 'w', encoding='utf-8') as f:
    json.dump(bills_2025, f, indent=2)

with open('bills_2025_ids.txt', 'w', encoding='utf-8') as f:
    for it in bills_2025:
        f.write(it['alphanumeric_id'] + '\n')
