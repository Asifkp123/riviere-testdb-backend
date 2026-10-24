import json

with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

stage1 = [it for it in items if it['collection'] == 'CUSTOMERS' and 'SEARCHABLE_FIELD' in it['fields_formatted']]

print(f"Stage 1 index count: {len(stage1)}")
total_size = sum(it['size_mb'] for it in stage1)
print(f"Total Size: {total_size:,.2f} MB ({total_size/1024:.2f} GB)\n")

for i, it in enumerate(stage1, 1):
    gb = it['size_mb'] / 1024
    print(f"--- Index {i} ---")
    print(f"Alphanumeric ID : {it['alphanumeric_id']}")
    print(f"Numeric ID      : {it['index_id']}")
    print(f"Size            : {it['size_mb']:,.2f} MB ({gb:.2f} GB)")
    print(f"Last Used Time  : {it['last_known_usage_time']}")
    print(f"Index Entry Cnt : {it['doc_count']:,}")
    print(f"Indexed Fields  : {it['fields_formatted']}")
    print(f"Resource Name   : {it['raw_index'].get('name')}")
    print()

# Save them to a stage 1 file for execution
with open('customers_stage1_5_indexes.json', 'w', encoding='utf-8') as f:
    json.dump(stage1, f, indent=2)

with open('customers_stage1_ids.txt', 'w', encoding='utf-8') as f:
    for it in stage1:
        f.write(it['alphanumeric_id'] + '\n')
