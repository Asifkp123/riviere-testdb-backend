import json

with open(r'd:\projects\riviere\firestore.indexes.json', 'r', encoding='utf-8') as f:
    local = json.load(f)

local_indexes = local.get('indexes', [])
print(f"Total local indexes: {len(local_indexes)}")

with open('customers_stage1_5_indexes.json', 'r', encoding='utf-8') as f:
    stage1 = json.load(f)

matches = 0
for it in stage1:
    raw = it['raw_index']
    target_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in raw.get('fields', [])]
    found = False
    for l_idx in local_indexes:
        if l_idx.get('collectionGroup') == 'CUSTOMERS':
            l_fields = [(f.get('fieldPath'), f.get('order') or f.get('arrayConfig')) for f in l_idx.get('fields', [])]
            if target_fields == l_fields:
                found = True
                matches += 1
                break
    status = "FOUND in local JSON" if found else "NOT FOUND"
    print(f"{it['alphanumeric_id']}: {status}")

print(f"\nMatches: {matches} / {len(stage1)}")
