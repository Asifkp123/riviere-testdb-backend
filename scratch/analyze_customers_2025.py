import json

with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

cust = [it for it in items if it['collection'] == 'CUSTOMERS']
print(f"Total CUSTOMERS indexes in 2025 set: {len(cust)}")
total_mb = sum(it['size_mb'] for it in cust)
print(f"Total Size: {total_mb:.2f} MB ({total_mb/1024:.2f} GB)")

search_indexes = [it for it in cust if 'SEARCHABLE_FIELD' in it['fields_formatted']]
non_search_indexes = [it for it in cust if 'SEARCHABLE_FIELD' not in it['fields_formatted']]

print(f"\nSearch indexes (with SEARCHABLE_FIELD array-contains): {len(search_indexes)}")
search_mb = sum(it['size_mb'] for it in search_indexes)
print(f"  Search indexes Size: {search_mb:.2f} MB ({search_mb/1024:.2f} GB)")

print(f"\nNon-search indexes: {len(non_search_indexes)}")
non_search_mb = sum(it['size_mb'] for it in non_search_indexes)
print(f"  Non-search indexes Size: {non_search_mb:.2f} MB ({non_search_mb/1024:.2f} GB)")

print("\n==================== SEARCH INDEXES ====================")
for i, it in enumerate(search_indexes, 1):
    print(f"{i:2}. {it['size_mb']:9.2f} MB | Last used: {it['last_known_usage_time']} | Fields: {it['fields_formatted']}")

print("\n==================== NON-SEARCH INDEXES ====================")
for i, it in enumerate(non_search_indexes, 1):
    print(f"{i:2}. {it['size_mb']:9.2f} MB | Last used: {it['last_known_usage_time']} | Fields: {it['fields_formatted']}")
