import csv
from collections import Counter

with open('unused_340_indexes_detailed.csv', 'r', encoding='utf-8') as f:
    rows = list(csv.DictReader(f))

counts = Counter(r['collection'] for r in rows)
sizes = {}
for r in rows:
    c = r['collection']
    sizes[c] = sizes.get(c, 0) + float(r['size_mb'])

print(f"Total Unused Indexes: {len(rows)}")
print(f"Total Size: {sum(sizes.values()):.2f} MB (~{sum(sizes.values())/1024:.2f} GB)\n")

print(f"{'Collection':<30} | {'Count':<6} | {'Total Size (MB)':<15}")
print('-'*58)
for col, cnt in counts.most_common():
    print(f"{col:<30} | {cnt:<6} | {sizes[col]:<15.2f}")
