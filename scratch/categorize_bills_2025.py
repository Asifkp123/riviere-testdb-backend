import json
from collections import defaultdict

with open('bills_2025_58_indexes.json', 'r', encoding='utf-8') as f:
    bills = json.load(f)

categories = {
    'payment_breakdown': [],     # CASH, CARD, COUPON, CREDIT, TOTAL_SALES_AMOUNT
    'bottle_metrics': [],        # RETURN_BOTTLES, DSR_BOTTLES
    'date_asc_old_sorting': [],  # ADDED_BY_DATE (ASCENDING) - old sorting
    'deprecated_admin_filters': [] # other staff/region/customer combinations
}

for it in bills:
    ff = it['fields_formatted']
    if any(k in ff for k in ['CARD', 'CASH', 'COUPON', 'CREDIT', 'TOTAL_SALES_AMOUNT', 'GRAND_TOTAL']):
        categories['payment_breakdown'].append(it)
    elif any(k in ff for k in ['RETURN_BOTTLES', 'DSR_BOTTLES']):
        categories['bottle_metrics'].append(it)
    elif 'ADDED_BY_DATE (ASCENDING)' in ff:
        categories['date_asc_old_sorting'].append(it)
    else:
        categories['deprecated_admin_filters'].append(it)

print("--- CATEGORY BREAKDOWN FOR 58 BILLS INDEXES ---")
for cat, lst in categories.items():
    size = sum(x['size_mb'] for x in lst)
    print(f"{cat:25}: {len(lst):2} indexes | {size:8.2f} MB ({size/1024:.2f} GB)")

print("\nDetailed list by category:")
for cat, lst in categories.items():
    print(f"\n=== {cat.upper()} ({len(lst)} indexes) ===")
    lst.sort(key=lambda x: x['size_mb'], reverse=True)
    for i, x in enumerate(lst, 1):
        print(f" {i:2}. {x['size_mb']:7.2f} MB | {x['alphanumeric_id']} | Last used: {x['last_known_usage_time']} | {x['fields_formatted']}")
