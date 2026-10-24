import csv
from collections import Counter

csv_path = 'composite_index_stats_riviere.csv'

with open(csv_path, 'r', encoding='utf-8') as f:
    reader = csv.DictReader(f)
    rows = list(reader)

total = len(rows)
never_used = [r for r in rows if not r.get('last_known_usage_time')]
used = [r for r in rows if r.get('last_known_usage_time')]

print("==================================================")
print("  RIVIERE COMPOSITE INDEX USAGE ANALYSIS (READ-ONLY)")
print("==================================================")
print(f"Total Composite Indexes tracked: {total}")
print(f"Used Indexes (with last_known_usage_time): {len(used)}")
print(f"NEVER Used Indexes (last_known_usage_time is empty): {len(never_used)}")

total_bytes_never_used = sum(int(r.get('bytes', 0)) for r in never_used)
total_bytes_used = sum(int(r.get('bytes', 0)) for r in used)

print(f"Storage consumed by USED indexes: {total_bytes_used / (1024*1024):.2f} MB")
print(f"Storage consumed by UNUSED indexes: {total_bytes_never_used / (1024*1024):.2f} MB ({total_bytes_never_used / (1024*1024*1024):.2f} GB)")

never_used_kinds = Counter(r['kind_name'] for r in never_used)
print("\nTop Collections with UNUSED Indexes:")
for k, v in never_used_kinds.most_common(15):
    print(f"  - {k}: {v} unused indexes")

if used:
    print("\nUsed Indexes Breakdown:")
    used_kinds = Counter(r['kind_name'] for r in used)
    for k, v in used_kinds.most_common(10):
        print(f"  - {k}: {v} active indexes")
else:
    print("\nNotice: No indexes have recorded usage in this tracking window.")
