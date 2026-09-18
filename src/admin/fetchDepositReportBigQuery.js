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
const T_BILLS = `\`${BQ_PROJECT}.BILLS.BILLS_raw_changelog\``;

/**
 * Fetch Deposit Report data from BigQuery with server-side filters & pagination.
 *
 * @param {Object} params
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 * @param {string} [params.regionQuery]
 * @param {string} [params.routeQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDay]
 * @param {string} [params.staffType]
 * @param {string} [params.staffName]
 * @param {string} [params.buildingName]
 * @param {string} [params.buildingNumber]
 * @param {string} [params.location]
 * @param {string} [params.queryText]
 * @param {number|string} [params.page]
 * @param {number|string} [params.pageSize]
 * @param {boolean} [params.isExport]
 */
async function fetchDepositReportBigQuery({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDay,
    staffType,
    staffName,
    buildingName,
    buildingNumber,
    location,
    queryText,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    console.log("========== fetchDepositReportBigQuery ==========");

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = Math.max(1, toInt(pageSize, 50));
    const offset = currentPage * limit;

    let dynamicFilters = "";
    const queryParams = {
        limit,
        offset,
    };

    let timestampLimit = "2020-01-01 00:00:00 UTC";

    // 1. DATE RANGE (BILL / ACTIVE DATE)
    if (startDate && endDate) {
        const start = toDateObj(startDate);
        const end = toDateObj(endDate);
        if (start && end) {
            const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
            const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

            const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
            const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

            const startTimestampSeconds = Math.floor(startMillis / 1000);
            const endTimestampSeconds = Math.floor(endMillis / 1000);

            const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
            timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

            queryParams.startOfDay = startOfDay;
            queryParams.endOfDay = endOfDay;
            queryParams.startMillis = startMillis;
            queryParams.endMillis = endMillis;
            queryParams.startTimestampSeconds = startTimestampSeconds;
            queryParams.endTimestampSeconds = endTimestampSeconds;

            dynamicFilters += ` AND (
              (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
              OR
              (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND 
               JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
              OR 
              (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
               SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
            )`;
        }
    }

    // 2. ROUTE
    if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.ROUTE_NUMBER')) AS r 
                WHERE JSON_VALUE(r) = @routeQuery
            )
        )`;
        queryParams.routeQuery = routeQuery.trim();
    }

    // 3. REGION
    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.REGION') = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    // 4. CUSTOMER TYPE
    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.CUSTOMER_CATEGORY') = @customerTypeQuery";
        queryParams.customerTypeQuery = customerTypeQuery.trim();
    }

    // 5. STAFF TYPE
    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        const cleanType = staffType.trim().toLowerCase();
        if (cleanType === 'salesman' || cleanType === 'sales man') {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('salesman', 'sales man')";
        } else if (cleanType === 'salesexecutive' || cleanType === 'sales executive') {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('salesexecutive', 'sales executive')";
        } else if (cleanType === 'driver') {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = 'driver'";
        } else if (cleanType === 'customer care' || cleanType === 'customercare') {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) IN ('customer care', 'customercare')";
        } else {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.ADDED_ADMIN_TYPE')) = LOWER(@staffType)";
            queryParams.staffType = staffType.trim();
        }
    }

    // 6. STAFF NAME
    if (staffName && staffName.trim().length > 0) {
        dynamicFilters += " AND (LOWER(TRIM(JSON_VALUE(data, '$.ADDED_BY_NAME'))) = @staffNameLower OR LOWER(TRIM(JSON_VALUE(data, '$.CUSTOMER_NAME'))) = @staffNameLower)";
        queryParams.staffNameLower = staffName.trim().toLowerCase();
    }

    // 7. SERVICE DAY
    if (serviceDay && serviceDay !== "Service Day" && serviceDay.trim().length > 0) {
        dynamicFilters += ` AND EXISTS(
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
            WHERE JSON_VALUE(day) = @serviceDay
        )`;
        queryParams.serviceDay = serviceDay.trim();
    }

    // 8. LOCATION
    if (location && location.trim().length > 0) {
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.LOCATION')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.STREET_NAME')) LIKE @locationPattern OR
            LOWER(JSON_VALUE(data, '$.ADDRESS')) LIKE @locationPattern
        )`;
        queryParams.locationPattern = `%${location.trim().toLowerCase()}%`;
    }

    // 9. BUILDING NAME
    if (buildingName && buildingName.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @buildingNamePattern";
        queryParams.buildingNamePattern = `%${buildingName.trim().toLowerCase()}%`;
    }

    // 10. BUILDING NUMBER
    if (buildingNumber && buildingNumber.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.BUILDING_NUMBER') = @buildingNumber OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.BUILDING_NUMBER')) AS bn 
                WHERE JSON_VALUE(bn) = @buildingNumber
            )
        )`;
        queryParams.buildingNumber = buildingNumber.trim();
    }

    // 11. TEXT SEARCH (Customer ID, Name, Phone, Building, Bill Number)
    if (queryText && queryText.trim().length > 0) {
        const cleanQuery = queryText.trim().toLowerCase();
        dynamicFilters += ` AND (
            LOWER(JSON_VALUE(data, '$.CUSTOMER_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_PHONE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.PHONE_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_ID')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.CUSTOMER_CODE')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BILL_NUMBER')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NAME')) LIKE @queryPattern OR
            LOWER(JSON_VALUE(data, '$.BUILDING_NUMBER')) LIKE @queryPattern
        )`;
        queryParams.queryPattern = `%${cleanQuery}%`;
    }

    const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

    const query = `
      WITH LatestBills AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${T_BILLS}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND (JSON_VALUE(data, '$.STATUS') = 'COMPLETED' OR UPPER(JSON_VALUE(data, '$.STATUS')) = 'COMPLETED')
          AND (
            JSON_VALUE(data, '$.AGREEMENT_TYPE') IN ('NEW', 'EXTRA') OR
            UPPER(JSON_VALUE(data, '$.AGREEMENT_TYPE')) IN ('NEW', 'EXTRA') OR
            JSON_VALUE(data, '$.agreementType') IN ('NEW', 'EXTRA')
          )
          AND (
            SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.DEPOSIT') AS INT64) > 0 OR
            SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.deposit') AS INT64) > 0 OR
            SAFE_CAST(JSON_VALUE(data, '$.fiveGallonBottle.deposit') AS INT64) > 0
          )
          ${dynamicFilters}
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      ),
      TotalCount AS (
        SELECT COUNT(1) AS total_count FROM LatestBills
      )
      SELECT 
        L.document_id,
        L.data,
        T.total_count
      FROM LatestBills L
      CROSS JOIN TotalCount T
      ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
        SAFE_CAST(JSON_VALUE(L.data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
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

            // Ensure ADDED_BY_DATE is an integer millisecond timestamp so Flutter's (ts is int) parses it directly
            if (dataObj.ADDED_BY_DATE && typeof dataObj.ADDED_BY_DATE === "object") {
                if (dataObj.ADDED_BY_DATE._seconds !== undefined) {
                    dataObj.ADDED_BY_DATE = Math.trunc(dataObj.ADDED_BY_DATE._seconds * 1000);
                } else if (dataObj.ADDED_BY_DATE.seconds !== undefined) {
                    dataObj.ADDED_BY_DATE = Math.trunc(dataObj.ADDED_BY_DATE.seconds * 1000);
                }
            } else if (typeof dataObj.ADDED_BY_DATE === "string") {
                const parsed = Date.parse(dataObj.ADDED_BY_DATE);
                if (!isNaN(parsed)) {
                    dataObj.ADDED_BY_DATE = parsed;
                }
            } else if (!dataObj.ADDED_BY_DATE && dataObj.ADDED_BY_DATE_MILLIS) {
                dataObj.ADDED_BY_DATE = Math.trunc(Number(dataObj.ADDED_BY_DATE_MILLIS));
            }

            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing deposit bill row JSON: ", e);
        }
    }

    // Fallback count query if page returned 0 rows but total count is needed
    if (rows.length === 0 && !isExport) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT 1
            FROM ${T_BILLS}
            WHERE timestamp >= TIMESTAMP('${timestampLimit}')
              AND (JSON_VALUE(data, '$.STATUS') = 'COMPLETED' OR UPPER(JSON_VALUE(data, '$.STATUS')) = 'COMPLETED')
              AND (
                JSON_VALUE(data, '$.AGREEMENT_TYPE') IN ('NEW', 'EXTRA') OR
                UPPER(JSON_VALUE(data, '$.AGREEMENT_TYPE')) IN ('NEW', 'EXTRA') OR
                JSON_VALUE(data, '$.agreementType') IN ('NEW', 'EXTRA')
              )
              AND (
                SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.DEPOSIT') AS INT64) > 0 OR
                SAFE_CAST(JSON_VALUE(data, '$.FIVE_GALLON_BOTTLE.deposit') AS INT64) > 0 OR
                SAFE_CAST(JSON_VALUE(data, '$.fiveGallonBottle.deposit') AS INT64) > 0
              )
              ${dynamicFilters}
            GROUP BY document_name
            HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
          )
        `;
        const [countRows] = await bigquery.query({ query: countQuery, params: queryParams });
        if (countRows.length > 0) {
            totalCount = Number(countRows[0].total_count) || 0;
        }
    }

    const totalPages = Math.ceil(totalCount / limit);

    return {
        data: resultList,
        totalCount,
        totalPages,
        currentPage,
        pageSize: limit,
    };
}

module.exports = fetchDepositReportBigQuery;
module.exports.fetchDepositReportBigQuery = fetchDepositReportBigQuery;
