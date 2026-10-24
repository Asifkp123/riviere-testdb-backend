import csv
from google.cloud import datastore
import sys

# Explicitly use riviere-a1ff4 project
PROJECT_ID = 'riviere-a1ff4'
IGNORE_INDEX_BYTES = False

def get_datastore_client():
    """Initializes and returns a Datastore client."""
    try:
        print(f"Connecting to Datastore for project: {PROJECT_ID}...")
        client = datastore.Client(project=PROJECT_ID)
        # Test query to ensure connection and permissions
        list(client.query(kind='__Stat_Kind__').fetch(limit=1))
        print("Connected successfully!")
        return client
    except Exception as e:
        print(f"Error creating Datastore client: {e}")
        print("Please ensure you have authenticated with gcloud auth application-default login")
        print("And that the account has sufficient permissions (e.g., Cloud Datastore Owner).")
        sys.exit(1)

def get_index_stats(client, stat_kind):
    """Fetches index statistics for the given stat kind."""
    print(f"Fetching stats for {stat_kind}...")
    query = client.query(kind=stat_kind)
    stats = []
    for entity in query.fetch():
        stats.append(entity)
    print(f"Found {len(stats)} stat entities for {stat_kind}.")
    return stats

def analyze_builtin_indexes(stats):
    """Analyzes built-in index stats."""
    index_data = {}
    for stat in stats:
        kind_name = stat.get('kind_name')
        property_name = stat.get('property_name')
        if not kind_name or not property_name:
            continue

        index_name = f"{kind_name}.{property_name}"
        index_data.setdefault(index_name, {'bytes': 0, 'count': 0, 'timestamp': None})

        index_data[index_name]['bytes'] += stat.get('builtin_index_bytes', 0)
        index_data[index_name]['count'] += stat.get('builtin_index_count', 0)
        if stat.get('timestamp'):
            index_data[index_name]['timestamp'] = stat['timestamp']

    return sorted(index_data.items(), key=lambda item: item[1]['bytes'], reverse=True)

def analyze_composite_indexes(stats):
    """Analyzes composite index stats."""
    index_data = {}
    for stat in stats:
        index_id = stat.get('index_id')
        if not index_id:
            continue

        index_data.setdefault(index_id, {
            'alphanumeric_id': stat.get('alphanumeric_id', ''),
            'kind_name': stat.get('kind_name'),
            'bytes': 0,
            'count': 0,
            'timestamp': None,
            'last_known_usage_time': None,
            'stat_tracked_since_time': None
        })
        index_data[index_id]['bytes'] += stat.get('bytes', 0)
        index_data[index_id]['count'] += stat.get('count', 0)
        if stat.get('timestamp'):
            index_data[index_id]['timestamp'] = stat['timestamp']
        if stat.get('last_known_usage_time'):
            index_data[index_id]['last_known_usage_time'] = stat['last_known_usage_time']
        if stat.get('stat_tracked_since_time'):
            index_data[index_id]['stat_tracked_since_time'] = stat['stat_tracked_since_time']

    return sorted(index_data.items(), key=lambda item: item[1]['bytes'], reverse=True)

def write_csv(filename, headers, data, key_header):
    """Writes data to a CSV file."""
    with open(filename, 'w', newline='', encoding='utf-8') as csvfile:
        writer = csv.DictWriter(csvfile, fieldnames=headers, extrasaction='ignore')
        writer.writeheader()
        for key, values in data:
            row = {key_header: key}
            row.update(values)
            writer.writerow(row)
    print(f"Report written to {filename}")

def main():
    """Main function to generate index stats reports."""
    client = get_datastore_client()

    # Built-in Indexes
    builtin_stats = get_index_stats(client, '__Stat_Kind_BuiltinIndex__')
    analyzed_builtin = analyze_builtin_indexes(builtin_stats)
    builtin_headers = ['IndexName', 'bytes', 'count', 'timestamp']
    if IGNORE_INDEX_BYTES:
        builtin_headers = ['IndexName', 'count', 'timestamp']
    try:
        write_csv('builtin_index_stats_riviere.csv', builtin_headers, analyzed_builtin, 'IndexName')
    except Exception as e:
        print(f"Notice on writing builtin csv: {e}")

    # Composite Indexes
    composite_stats = get_index_stats(client, '__Stat_Kind_CompositeIndex__')
    if composite_stats and len(composite_stats) > 0:
        print(f"Sample composite stat properties: {list(composite_stats[0].keys())}")
        print(f"Sample composite stat entity: {composite_stats[0]}")
    analyzed_composite = analyze_composite_indexes(composite_stats)
    composite_headers = ['IndexId', 'alphanumeric_id', 'kind_name', 'bytes', 'count', 'timestamp', 'last_known_usage_time', 'stat_tracked_since_time']
    if IGNORE_INDEX_BYTES:
        composite_headers = ['IndexId', 'alphanumeric_id', 'kind_name', 'count', 'timestamp', 'last_known_usage_time', 'stat_tracked_since_time']
    write_csv('composite_index_stats_riviere.csv', composite_headers, analyzed_composite, 'IndexId')

    print("\nIndex Statistics Reports Generated.")
    if IGNORE_INDEX_BYTES:
         print("NOTE: Index byte sizes were not included in the report.")
    print("The CSV files contain index size and usage information, sorted by size.")
    print("Review these files to identify large or unused indexes for potential optimization.")

if __name__ == '__main__':
    main()
