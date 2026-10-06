const { bigquery } = require("../bigquery");

function pad2(n) {
    return n.toString().padStart(2, "0");
}

function toInt(v, defaultVal = 0) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : defaultVal;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_STAFFS = `\`${BQ_PROJECT}.STAFF_DETAILS.STAFF_DETAILS_raw_changelog\``;

async function fetchAllStaffBigQuery({
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    route,
    staffRoleQuery,
    staffRole,
    statusQuery,
    status,
    queryText,
    searchTerm,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    console.log("========== fetchAllStaffBigQuery (BigQuery) ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = { limit, offset };

    // 1. REGION (Supports String, List<String>/Array, and comma-separated values)
    const reg = regionQuery || region;
    if (reg && reg !== "Region" && reg !== "All" && reg.trim().length > 0) {
        const cleanRegLower = reg.trim().toLowerCase();
        const regEscaped = cleanRegLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        dynamicFilters += ` AND (
            TRIM(LOWER(JSON_VALUE(data, '$.STAFF_REGION'))) = @regionQueryLower OR
            TRIM(LOWER(JSON_VALUE(data, '$.REGION'))) = @regionQueryLower OR
            TRIM(LOWER(JSON_VALUE(data, '$.STAFF_REGION_ID'))) = @regionQueryLower OR
            TRIM(LOWER(JSON_VALUE(data, '$.REGION_ID'))) = @regionQueryLower OR
            EXISTS (
                SELECT 1 
                FROM UNNEST(COALESCE(JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION'), [])) AS r 
                WHERE LOWER(TRIM(r)) = @regionQueryLower
            ) OR
            EXISTS (
                SELECT 1 
                FROM UNNEST(COALESCE(JSON_EXTRACT_STRING_ARRAY(data, '$.REGION'), [])) AS r 
                WHERE LOWER(TRIM(r)) = @regionQueryLower
            ) OR
            EXISTS (
                SELECT 1 
                FROM UNNEST(COALESCE(JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION_ID'), [])) AS r 
                WHERE LOWER(TRIM(r)) = @regionQueryLower
            ) OR
            EXISTS (
                SELECT 1 
                FROM UNNEST(COALESCE(JSON_EXTRACT_STRING_ARRAY(data, '$.REGION_ID'), [])) AS r 
                WHERE LOWER(TRIM(r)) = @regionQueryLower
            ) OR
            REGEXP_CONTAINS(
                LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_REGION'), JSON_EXTRACT(data, '$.STAFF_REGION'), ''))
                , CONCAT('(^|[^a-zA-Z0-9])', @regionQueryRegex, '([^a-zA-Z0-9]|$)')
            )
        )`;
        queryParams.regionQueryLower = cleanRegLower;
        queryParams.regionQueryRegex = regEscaped;
    }

    // 2. ROUTE NUMBER (Safely parses String OR Array without crashing)
    const rNo = routeNumber || routeQuery || route;
    if (rNo && rNo !== "Route" && rNo !== "All" && String(rNo).trim().length > 0) {
        dynamicFilters += ` AND (
            TRIM(JSON_VALUE(data, '$.STAFF_ROUTE')) = @routeQuery OR
            REGEXP_CONTAINS(JSON_EXTRACT(data, '$.STAFF_ROUTE'), CONCAT('"(?i)', @routeQuery, '"'))
        )`;
        queryParams.routeQuery = String(rNo).trim();
    }

    // 3. STAFF ROLE / DESIGNATION (Added TRIM for safety)
    const role = staffRoleQuery || staffRole;
    if (role && role !== "All" && role.trim().length > 0) {
        dynamicFilters += ` AND TRIM(LOWER(JSON_VALUE(data, '$.STAFF_JOB_ROLE'))) = @staffRoleLower`;
        queryParams.staffRoleLower = role.trim().toLowerCase();
    }

    // 4. STATUS (Active / Vacation)
    const stat = statusQuery || status;
    if (stat && stat !== "All" && stat.trim().length > 0) {
        const upper = stat.trim().toUpperCase();
        if (upper === 'ACTIVE') {
            dynamicFilters += " AND (UPPER(COALESCE(JSON_VALUE(data, '$.ACTIVE_STATUS'), 'YES')) = 'YES' AND UPPER(COALESCE(JSON_VALUE(data, '$.VACATION_STATUS'), 'NO')) != 'ON VACATION')";
        } else if (upper === 'VACATION' || upper === 'ON VACATION' || upper === 'ONVACATION') {
            dynamicFilters += " AND UPPER(JSON_VALUE(data, '$.VACATION_STATUS')) = 'ON VACATION'";
        } else if (upper === 'INACTIVE') {
            dynamicFilters += " AND UPPER(JSON_VALUE(data, '$.ACTIVE_STATUS')) = 'NO'";
        }
    }

    // 5. TEXT SEARCH (Name, ID, Phone)
    const qText = queryText || searchTerm;
    if (qText && String(qText).trim().length > 0) {
        const cleanQuery = String(qText).trim().toLowerCase();
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.STAFF_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.FIRST_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.LAST_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.USER_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.STAFF_EMPLOYEE_ID')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.STAFF_PHONE_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.STAFF_WHATSAPP_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.STAFF_EMIRATES_ID')) LIKE @queryPattern
        )`;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    // Fix: We must find the absolute latest data row first, then apply dynamic filters on the result!
    const query = `
      WITH LatestStaffRaw AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data,
          ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS latest_op
        FROM ${T_STAFFS}
        GROUP BY document_name
      ),
      LatestStaff AS (
        SELECT document_id, data
        FROM LatestStaffRaw
        WHERE latest_op != 'DELETE'
          AND (
            JSON_VALUE(data, '$.STAFF_NAME') IS NOT NULL OR 
            JSON_VALUE(data, '$.STAFF_EMPLOYEE_ID') IS NOT NULL
          )
          ${dynamicFilters}
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestStaff
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestStaff L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
        0
      ) DESC
      ${paginationClause}
    `;

    const bqOptions = { query: query, params: queryParams };
    const [rows] = await bigquery.query(bqOptions);

    let totalCount = 0;
    const resultList = [];

    for (const row of rows) {
        if (totalCount === 0 && row.total_count) {
            totalCount = Number(row.total_count) || 0;
        }
        if (!row.data) continue;
        try {
            const dataObj = JSON.parse(row.data);
            dataObj.id = row.document_id;
            dataObj.STAFF_ID = dataObj.STAFF_ID || row.document_id;
            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing staff row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT 1
            FROM (
              SELECT 
                ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data,
                ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS latest_op
              FROM ${T_STAFFS}
              GROUP BY document_name
            )
            WHERE latest_op != 'DELETE'
              AND (
                JSON_VALUE(data, '$.STAFF_NAME') IS NOT NULL OR 
                JSON_VALUE(data, '$.STAFF_EMPLOYEE_ID') IS NOT NULL
              )
              ${dynamicFilters}
          )
        `;
        const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
        if (countRows.length > 0) {
            totalCount = Number(countRows[0].total_count) || 0;
        }
    }

    const totalPages = Math.ceil(totalCount / limit) || 1;

    return {
        success: true,
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
    };
}

module.exports = fetchAllStaffBigQuery;
