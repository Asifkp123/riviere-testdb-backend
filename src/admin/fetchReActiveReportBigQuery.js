const { bigquery } = require("../bigquery");

function pad2(n) {
    return n.toString().padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

function toInt(v, defaultVal = 0) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : defaultVal;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.CUSTOMERS_raw_latest\``;

/**
 * Fetch Re-Active Customer Report from BigQuery
 *
 * @param {Object} params
 * @param {string|Date} [params.inactiveStartDate]
 * @param {string|Date} [params.inactiveEndDate]
 * @param {string|Date} [params.reactiveStartDate]
 * @param {string|Date} [params.reactiveEndDate]
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.dateFilterType] - 'inactive' | 'reactive'
 * @param {string} [params.regionQuery]
 * @param {string} [params.region]
 * @param {string} [params.routeNumber]
 * @param {string} [params.routeQuery]
 * @param {string} [params.queryText]
 * @param {string} [params.searchTerm]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchReActiveReportBigQuery({
    inactiveStartDate,
    inactiveEndDate,
    reactiveStartDate,
    reactiveEndDate,
    startDate,
    endDate,
    dateFilterType,
    regionQuery,
    region,
    routeNumber,
    routeQuery,
    queryText,
    searchTerm,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    console.log("========== fetchReActiveReportBigQuery (BigQuery) ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    // Base condition: Must have REACTIVE_DATE or ACTIVE_DATE
    dynamicFilters += ` AND (
        (JSON_EXTRACT(data, '$.REACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.REACTIVE_DATE') != 'null') OR 
        (JSON_EXTRACT(data, '$.ACTIVE_DATE') IS NOT NULL AND JSON_EXTRACT(data, '$.ACTIVE_DATE') != 'null') OR
        JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') IS NOT NULL OR
        JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') IS NOT NULL
    )`;

    // Resolve date filters
    let effInactiveStart = inactiveStartDate;
    let effInactiveEnd = inactiveEndDate;
    let effReactiveStart = reactiveStartDate;
    let effReactiveEnd = reactiveEndDate;

    if (dateFilterType === 'inactive' && startDate && endDate) {
        effInactiveStart = startDate;
        effInactiveEnd = endDate;
    } else if (dateFilterType === 'reactive' && startDate && endDate) {
        effReactiveStart = startDate;
        effReactiveEnd = endDate;
    }

    // 1. INACTIVE DATE FILTER
    if (effInactiveStart && effInactiveEnd) {
        const start = toDateObj(effInactiveStart);
        const end = toDateObj(effInactiveEnd);
        if (start && end) {
            const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
            const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            const startTimestampSeconds = Math.floor(startMillis / 1000);
            const endTimestampSeconds = Math.floor(endMillis / 1000);

            queryParams.inactiveStartOfDay = startOfDay;
            queryParams.inactiveEndOfDay = endOfDay;
            queryParams.inactiveStartMillis = startMillis;
            queryParams.inactiveEndMillis = endMillis;
            queryParams.inactiveStartSeconds = startTimestampSeconds;
            queryParams.inactiveEndSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64) >= @inactiveStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE_MILLIS') AS INT64) <= @inactiveEndMillis)
              OR
              (JSON_VALUE(data, '$.INACTIVE_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64) >= @inactiveStartSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.INACTIVE_DATE._seconds') AS INT64) <= @inactiveEndSeconds)
              OR
              (JSON_VALUE(data, '$.INACTIVE_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.INACTIVE_DATE') >= @inactiveStartOfDay AND 
               JSON_VALUE(data, '$.INACTIVE_DATE') <= @inactiveEndOfDay)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME_MILLIS') AS INT64) >= @inactiveStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME_MILLIS') AS INT64) <= @inactiveEndMillis)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME._seconds') AS INT64) >= @inactiveStartSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME._seconds') AS INT64) <= @inactiveEndSeconds)
              OR
              (JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME') IS NOT NULL AND 
               JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME') >= @inactiveStartOfDay AND 
               JSON_VALUE(data, '$.CUSTOMER_INACTIVE_TIME') <= @inactiveEndOfDay)
            )`;
        }
    }

    // 2. RE-ACTIVE DATE FILTER
    if (effReactiveStart && effReactiveEnd) {
        const start = toDateObj(effReactiveStart);
        const end = toDateObj(effReactiveEnd);
        if (start && end) {
            const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
            const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            const startTimestampSeconds = Math.floor(startMillis / 1000);
            const endTimestampSeconds = Math.floor(endMillis / 1000);

            queryParams.reactiveStartOfDay = startOfDay;
            queryParams.reactiveEndOfDay = endOfDay;
            queryParams.reactiveStartMillis = startMillis;
            queryParams.reactiveEndMillis = endMillis;
            queryParams.reactiveStartSeconds = startTimestampSeconds;
            queryParams.reactiveEndSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64) >= @reactiveStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE_MILLIS') AS INT64) <= @reactiveEndMillis)
              OR
              (JSON_VALUE(data, '$.REACTIVE_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) >= @reactiveStartSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.REACTIVE_DATE._seconds') AS INT64) <= @reactiveEndSeconds)
              OR
              (JSON_VALUE(data, '$.REACTIVE_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.REACTIVE_DATE') >= @reactiveStartOfDay AND 
               JSON_VALUE(data, '$.REACTIVE_DATE') <= @reactiveEndOfDay)
              OR
              (JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64) >= @reactiveStartMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE_MILLIS') AS INT64) <= @reactiveEndMillis)
              OR
              (JSON_VALUE(data, '$.ACTIVE_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) >= @reactiveStartSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ACTIVE_DATE._seconds') AS INT64) <= @reactiveEndSeconds)
              OR
              (JSON_VALUE(data, '$.ACTIVE_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ACTIVE_DATE') >= @reactiveStartOfDay AND 
               JSON_VALUE(data, '$.ACTIVE_DATE') <= @reactiveEndOfDay)
            )`;
        }
    }

    // 3. REGION
    const reg = regionQuery || region;
    if (reg && reg !== "Region" && reg !== "All" && reg.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.REGION')) = @regionQueryLower OR
            LOWER(JSON_VALUE(data, '$.REGION_LOWERCASE')) = @regionQueryLower
        )`;
        queryParams.regionQueryLower = reg.trim().toLowerCase();
    }

    // 4. ROUTE NUMBER
    const rNo = routeNumber || routeQuery;
    if (rNo && rNo !== "Route" && rNo !== "All" && String(rNo).trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                WHERE JSON_VALUE(r) = @routeQuery
            )
        )`;
        queryParams.routeQuery = String(rNo).trim();
    }

    // 5. TEXT SEARCH (Customer Name, Phone, Code, ID)
    const qText = queryText || searchTerm;
    if (qText && String(qText).trim().length > 0) {
        const cleanQuery = String(qText).trim().toLowerCase();
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME_LOWERCASE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.CUSTOMER_PHONE_NUMBERS')) AS p 
                WHERE LOWER(JSON_VALUE(p)) LIKE @queryPattern
            )
        )`;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      WITH LatestCustomers AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          data
        FROM ${T_CUSTOMERS}
        WHERE (
            JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
            JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL
          )
          ${dynamicFilters}
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestCustomers
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestCustomers L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.REACTIVE_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.REACTIVE_DATE._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.ACTIVE_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ACTIVE_DATE._seconds') AS INT64) * 1000,
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_DATE_MILLIS') AS INT64),
        0
      ) DESC
      ${paginationClause}
    `;

    const bqOptions = {
        query: query,
        params: queryParams,
    };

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
            dataObj.CUSTOMER_ID = dataObj.CUSTOMER_ID || row.document_id;

            // Prioritize CUSTOMER_CODE over CUSTOMER_ID
            const custCode = (dataObj.CUSTOMER_CODE || "").toString().trim();
            const custId = (dataObj.CUSTOMER_ID || row.document_id || "").toString().trim();
            dataObj.CUSTOMER_CODE_ID = custCode.length > 0 ? custCode : custId;

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing customer row JSON: ", e);
        }
    }

    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM ${T_CUSTOMERS}
          WHERE (
              JSON_VALUE(data, '$.CUSTOMER_NAME') IS NOT NULL OR 
              JSON_VALUE(data, '$.CUSTOMER_ID') IS NOT NULL
            )
            ${dynamicFilters}
        `;
        const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
        if (countRows.length > 0) {
            totalCount = Number(countRows[0].total_count) || 0;
        }
    }

    const totalPages = Math.ceil(totalCount / limit) || 1;

    return {
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
    };
}

module.exports = fetchReActiveReportBigQuery;
