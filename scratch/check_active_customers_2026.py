import csv
from datetime import datetime

with open('composite_index_stats_riviere.csv', 'r', encoding='utf-8') as f:
    stats = list(csv.DictReader(f))

cust_2026 = []
for r in stats:
    if r.get('kind_name') == 'CUSTOMERS':
        ts = r.get('last_known_usage_time')
        if ts:
            try:
                dt = datetime.fromisoformat(ts.replace('Z', '+00:00'))
                if dt.year == 2026:
                    cust_2026.append((dt, r))
            except Exception:
                pass

print(f"Total CUSTOMERS indexes used in 2026: {len(cust_2026)}")
total_mb = sum(int(r['bytes']) for dt, r in cust_2026) / (1024*1024)
print(f"Total Size of 2026 active CUSTOMERS indexes: {total_mb:.2f} MB ({total_mb/1024:.2f} GB)")

cust_2026.sort(key=lambda x: x[0], reverse=True)
print("\nSample 10 most recently used CUSTOMERS indexes in 2026:")
for dt, r in cust_2026[:10]:
    b = int(r['bytes']) / (1024*1024)
    print(f"  {r['alphanumeric_id']} | Last used: {dt.strftime('%Y-%m-%d %H:%M:%S')} | Size: {b:8.2f} MB")
