import glob, re, csv

with open('unused_340_indexes_detailed.csv', 'r', encoding='utf-8') as f:
    target_unused = [r for r in csv.DictReader(f) if r['collection'] not in ('BILLS', 'CUSTOMERS', 'CUSTOMER_CARE_LOGS')]

dart_files = [f for f in glob.glob('d:/projects/riviere/lib/**/*.dart', recursive=True) if 'FORTESTING' not in f]
js_files = glob.glob('d:/projects/rivierabackend/src/**/*.js', recursive=True)

matches_found = []
for item in target_unused:
    col = item['collection']
    alpha = item['alphanumeric_id']
    fields_raw = item['fields_formatted']
    fnames = [re.sub(r'\(.*?\)', '', f).strip() for f in fields_raw.split(',')]
    
    code_blocks = []
    for fpath in dart_files + js_files:
        try:
            with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                lines = f.readlines()
            clean_lines = [l for l in lines if not l.strip().startswith('//') and not l.strip().startswith('/*')]
            content = ''.join(clean_lines)
            if col in content:
                pat = r'collection\([\'"]' + col + r'[\'"]\)((\.[a-zA-Z0-9_]+\([^)]*\))+)'
                matches = re.finditer(pat, content)
                for m in matches:
                    rel = fpath.replace('d:/projects/riviere/', '').replace('d:/projects/rivierabackend/', '')
                    code_blocks.append((rel, m.group(0)))
        except Exception:
            pass

    matching_queries = []
    for rel, q in code_blocks:
        all_match = True
        for fn in fnames:
            if fn not in q:
                all_match = False
                break
        if all_match:
            matching_queries.append((rel, q))
    
    if matching_queries:
        matches_found.append((col, alpha, len(matching_queries), matching_queries[0]))

print(f"Total tested: {len(target_unused)}")
print(f"Indexes with query matches in code: {len(matches_found)}")
for col, alpha, cnt, sample in matches_found:
    print(f"  [{col}] [{alpha}] Matches: {cnt} -> {sample[0]}: {' '.join(sample[1].split())[:120]}")
