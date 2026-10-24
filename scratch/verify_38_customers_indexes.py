import json
import os
import re

with open('used_2025_or_earlier_227_indexes.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

cust_indexes = [it for it in items if it['collection'] == 'CUSTOMERS']

print(f"Total CUSTOMERS indexes to verify: {len(cust_indexes)}")

# Let's inspect each index and its fields
# Extract field names and modes
for i, idx in enumerate(cust_indexes, 1):
    raw = idx['raw_index']
    fields = []
    for f in raw.get('fields', []):
        fp = f.get('fieldPath', '')
        if fp == '__name__':
            continue
        order = f.get('order') or f.get('arrayConfig', '')
        fields.append((fp, order))
    idx['parsed_fields'] = fields

# Now let's scan all .dart and .js files in the project for queries on CUSTOMERS
code_files = []
for root, _, files in os.walk(r'd:\projects\riviere\lib'):
    for f in files:
        if f.endswith('.dart'):
            code_files.append(os.path.join(root, f))

for root, _, files in os.walk(r'd:\projects\rivierabackend\src'):
    for f in files:
        if f.endswith('.js'):
            code_files.append(os.path.join(root, f))

print(f"Total code files scanned: {len(code_files)}")

# Check each of the 38 indexes:
# Why was each created?
# Category 1: SEARCHABLE_FIELD (CONTAINS) -> 5 indexes (~34 GB)
# Category 2: Lowercase full text search fields (BUILDING_NAME_LOWERCASE, etc.) -> 5 indexes
# Category 3: Deprecated admin filters (combinations of CUSTOMER_STATUS, REGION, ROUTE_NUMBER, ADDED_DATE) -> 15 indexes
# Category 4: Specialized filters (CREDIT_CUSTOMER, ENQUIRY_STATUS, ADDED_ADMIN_TYPE, etc.) -> 13 indexes

categories = {
    'searchable_field': [],
    'lowercase_search': [],
    'admin_status_filter': [],
    'specialized_filter': []
}

for idx in cust_indexes:
    field_names = [f[0] for f in idx['parsed_fields']]
    if 'SEARCHABLE_FIELD' in field_names:
        categories['searchable_field'].append(idx)
    elif any('LOWERCASE' in fn for fn in field_names):
        categories['lowercase_search'].append(idx)
    elif any(fn in ['ADDED_ADMIN_TYPE', 'CREDIT_CUSTOMER', 'ENQUIRY_STATUS', 'DELIVERY_DAY', 'VACATION_FROM'] for fn in field_names):
        categories['specialized_filter'].append(idx)
    else:
        categories['admin_status_filter'].append(idx)

print("\n--- CATEGORY BREAKDOWN ---")
for cat, lst in categories.items():
    total_size = sum(x['size_mb'] for x in lst)
    print(f"{cat:25}: {len(lst):2} indexes | {total_size:10.2f} MB ({total_size/1024:.2f} GB)")
