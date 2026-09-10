const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_ROUTES = `\`${BQ_PROJECT}.ROUTES.ROUTES_raw_changelog\``;

async function fetchAdminRoutesBigQuery({
    regionQuery,
    routeQuery,
    searchQuery,
    page = 1,
    limit = 100
}) {
    console.log("=== fetchAdminRoutesBigQuery called ===");
    console.log("Input filters:", { regionQuery, routeQuery, searchQuery, page, limit });

    const parsedLimit = parseInt(limit);
    const offset = (parseInt(page) - 1) * parsedLimit;

    let whereClauses = [];
    let queryParams = {};

    // 1. Build where clauses based on JSON extracted filters
    if (regionQuery && regionQuery !== 'All') {
        whereClauses.push(`LOWER(JSON_VALUE(data, '$.REGION_NAME')) = LOWER(@regionQuery)`);
        queryParams.regionQuery = regionQuery;
    }

    if (routeQuery && routeQuery !== 'All' && routeQuery !== 'Route') {
        whereClauses.push(`LOWER(JSON_VALUE(data, '$.ROUTE_NO')) = LOWER(@routeQuery)`);
        queryParams.routeQuery = routeQuery;
    }

    if (searchQuery) {
        const search = `%${searchQuery.toLowerCase()}%`;
        whereClauses.push(`(
            LOWER(JSON_VALUE(data, '$.ROUTE_NO')) LIKE @search OR
            LOWER(JSON_VALUE(data, '$.ROUTE_NAME')) LIKE @search OR
            LOWER(JSON_VALUE(data, '$.REGION_NAME')) LIKE @search
        )`);
        queryParams.search = search;
    }

    const whereString = whereClauses.length > 0 
        ? `AND ${whereClauses.join(' AND ')}` 
        : '';

    console.log("Where string:", whereString);
    console.log("Query params:", queryParams);

    // 2. Query to resolve route doubling issue and fetch latest state
    const baseQuery = `
        WITH LatestRoutesRaw AS (
            SELECT 
                SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
                ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data,
                ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS latest_op
            FROM ${T_ROUTES}
            GROUP BY document_name
        ),
        ActiveRoutes AS (
            SELECT document_id, data
            FROM LatestRoutesRaw
            WHERE latest_op != 'DELETE'
            ${whereString}
        ),
        DeduplicatedRoutes AS (
            SELECT *,
            ROW_NUMBER() OVER(PARTITION BY JSON_VALUE(data, '$.ROUTE_NO') ORDER BY JSON_VALUE(data, '$.ADDED_DATE') DESC) as rn
            FROM ActiveRoutes
        )
        SELECT document_id, data FROM DeduplicatedRoutes WHERE rn = 1
    `;

    // 3. Count query for total pagination items
    const countQuery = `SELECT COUNT(*) as total FROM (${baseQuery})`;
    console.log("Executing count query...");
    const [countResult] = await bigquery.query({
        query: countQuery,
        params: queryParams
    });
    const totalCount = parseInt(countResult[0]?.total || 0, 10);
    const totalPages = Math.ceil(totalCount / parsedLimit);

    // 4. Fetch paginated data
    const dataQuery = `
        ${baseQuery}
        ORDER BY JSON_VALUE(data, '$.ADDED_DATE') DESC
        LIMIT ${parsedLimit} OFFSET ${offset}
    `;

    console.log("Executing data query...");
    const [rows] = await bigquery.query({
        query: dataQuery,
        params: queryParams
    });

    console.log(`Fetched ${rows.length} rows.`);

    const parsedData = rows.map(row => {
        try {
            return JSON.parse(row.data);
        } catch (e) {
            console.error("Error parsing row data:", e);
            return {};
        }
    });

    return {
        success: true,
        totalCount: totalCount,
        totalPages: totalPages,
        currentPage: parseInt(page),
        data: parsedData
    };
}

module.exports = fetchAdminRoutesBigQuery;
