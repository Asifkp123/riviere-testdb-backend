import json

with open(r'd:\projects\riviere\firestore.indexes.json', 'r', encoding='utf-8') as f:
    local_data = json.load(f)

local_indexes = local_data.get('indexes', [])
print(f"Total local indexes: {len(local_indexes)}")

with open('bills_2025_58_indexes.json', 'r', encoding='utf-8') as f:
    bills_2025 = json.load(f)

matches = 0
found_list = []
not_found_list = []

for it in bills_2025:
    raw = it['raw_index']
    target_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in raw.get('fields', [])]
    found = False
    for l_idx in local_indexes:
        if l_idx.get('collectionGroup') == 'BILLS':
            l_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in l_idx.get('fields', [])]
            if target_fields == l_fields:
                found = True
                matches += 1
                break
    if found:
        found_list.append(it)
    else:
        not_found_list.append(it)

print(f"Matched in local firestore.indexes.json: {matches} / {len(bills_2025)}")
if not_found_list:
    print(f"Not found in local: {len(not_found_list)}")
    for nf in not_found_list:
        print(" -", nf['alphanumeric_id'], nf['fields_formatted'])
