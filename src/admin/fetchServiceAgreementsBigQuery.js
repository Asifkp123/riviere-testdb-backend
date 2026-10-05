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
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.SERVICE_AGREEMENTS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} [params.regionQuery]
 * @param {string} [params.salesManQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.serviceDayQuery]
 * @param {string} [params.routeNumber]
 * @param {string} [params.productName]
 * @param {string} [params.staffType]
 * @param {string} [params.serviceAgreementType]
 * @param {string} [params.searchText] - Full-text search term
 * @param {number|string} [params.page] - 0-indexed page number
 * @param {number|string} [params.pageSize] - items per page
 */
async function fetchServiceAgreementsBigQuery({
    startDate,
    endDate,
    regionQuery,
    salesManQuery,
    customerCategoryQuery,
    customerTypeQuery,
    serviceDayQuery,
    routeNumber,
    productName,
    staffType,
    serviceAgreementType,
    searchText,
    page = 0,
    pageSize = 100,
    isExport = false,
}) {
    console.log("========== fetchServiceAgreementsBigQuery (Full-Text Search & Pagination) ==========");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const currentPage = Math.max(0, toInt(page, 0));
    const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 100));
    const offset = isExport ? 0 : currentPage * limit;

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    const startTimestampSeconds = Math.floor(startMillis / 1000);
    const endTimestampSeconds = Math.floor(endMillis / 1000);

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    let dynamicFilters = "";
    const queryParams = {
        startOfDay,
        endOfDay,
        startMillis,
        endMillis,
        startTimestampSeconds,
        endTimestampSeconds,
        limit,
        offset,
    };

    if (serviceAgreementType && serviceAgreementType.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.AGREEMENT_TYPE') = @serviceAgreementType";
        queryParams.serviceAgreementType = serviceAgreementType.trim();
    }

    if (routeNumber && routeNumber !== "Route" && routeNumber.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber";
        queryParams.routeNumber = routeNumber.trim();
    }

    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.REGION') = @regionQuery";
        queryParams.regionQuery = regionQuery.trim();
    }

    if (salesManQuery && salesManQuery !== "Salesman" && salesManQuery.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.ADDED_BY_NAME') = @salesManQuery";
        queryParams.salesManQuery = salesManQuery.trim();
    }

    if (customerCategoryQuery && customerCategoryQuery !== "Customer Category" && customerCategoryQuery.trim().length > 0) {
        dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerCategoryQuery)";
        queryParams.customerCategoryQuery = customerCategoryQuery.trim();
    }

    if (customerTypeQuery && customerTypeQuery !== "Customer Type" && customerTypeQuery.trim().length > 0) {
        const ct = customerTypeQuery.trim().toLowerCase();
        if (ct === "pet customer") {
            dynamicFilters += " AND UPPER(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO')) = 'YES'";
        } else if (ct === "credit customer") {
            dynamicFilters += " AND UPPER(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO')) != 'YES' AND UPPER(COALESCE(JSON_VALUE(data, '$.CREDIT_CUSTOMER'), 'NO')) = 'YES'";
        } else if (ct === "one time customer" || ct === "one-time customer") {
            dynamicFilters += ` AND UPPER(COALESCE(JSON_VALUE(data, '$.PET_BOTTLE_CUSTOMER'), 'NO')) != 'YES' 
                AND UPPER(COALESCE(JSON_VALUE(data, '$.CREDIT_CUSTOMER'), 'NO')) != 'YES' 
                AND (
                    REGEXP_CONTAINS(COALESCE(JSON_QUERY(data, '$.PRODUCTS'), ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"') OR
                    REGEXP_CONTAINS(COALESCE(JSON_QUERY(data, '$.PET_BOTTLE_PRODUCTS'), ''), r'(?i)"PLAN"\\s*:\\s*"One[\\s-]*Time"')
                )`;
        } else {
            dynamicFilters += " AND LOWER(JSON_VALUE(data, '$.CUSTOMER_CATEGORY')) = LOWER(@customerTypeQuery)";
            queryParams.customerTypeQuery = customerTypeQuery.trim();
        }
    }

    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
        dynamicFilters += " AND JSON_VALUE(data, '$.ADDED_ADMIN_TYPE') = @staffType";
        queryParams.staffType = staffType.trim();
    }

    if (serviceDayQuery && serviceDayQuery !== "Service Day" && serviceDayQuery.trim().length > 0) {
        dynamicFilters += ` AND EXISTS(
            SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.DELIVERY_DAY')) AS day 
            WHERE JSON_VALUE(day) = @serviceDayQuery
        )`;
        queryParams.serviceDayQuery = serviceDayQuery.trim();
    }

    if (productName && productName !== "Products" && productName.trim().length > 0) {
        dynamicFilters += ` AND (
            JSON_VALUE(data, '$.PRODUCT_IDS') = @productName OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.PRODUCT_IDS')) AS p 
                WHERE JSON_VALUE(p) = @productName
            )
        )`;
        queryParams.productName = productName.trim();
    }

    const searchTerm = (searchText || "").trim();
    if (searchTerm.length > 0) {
        dynamicFilters += ` AND (
            LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_NAME'), JSON_VALUE(data, '$.customerName'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_PHONE'), JSON_VALUE(data, '$.customerPhone'), JSON_VALUE(data, '$.PHONE_NUMBER'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.CUSTOMER_ID'), JSON_VALUE(data, '$.customerId'), JSON_VALUE(data, '$.CUSTOMER_CODE'), JSON_VALUE(data, '$.customerCode'), JSON_VALUE(data, '$.objectID'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.SERVICE_AGREEMENT_ID'), JSON_VALUE(data, '$.serviceAgreementId'), JSON_VALUE(data, '$.AGREEMENT_ID'), JSON_VALUE(data, '$.BILL_ID'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.EMAIL_ID'), JSON_VALUE(data, '$.customerEmail'), JSON_VALUE(data, '$.email'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.ADDRESS'), JSON_VALUE(data, '$.streetName'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NAME'), JSON_VALUE(data, '$.buildingName'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.BUILDING_NUMBER'), JSON_VALUE(data, '$.buildingNumber'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.ROOM_NUMBER'), JSON_VALUE(data, '$.roomNumber'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.FLOOR'), JSON_VALUE(data, '$.floorNumber'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), JSON_VALUE(data, '$.addedByName'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), JSON_VALUE(data, '$.route'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.REGION'), JSON_VALUE(data, '$.region'), '')) LIKE @searchPattern OR
            LOWER(COALESCE(JSON_VALUE(data, '$.REMARKS'), JSON_VALUE(data, '$.remark'), JSON_VALUE(data, '$.REMARK'), JSON_VALUE(data, '$.CANCELLED_REMARKS'), JSON_VALUE(data, '$.CANCELLED_REASON'), JSON_VALUE(data, '$.REASON'), JSON_VALUE(data, '$.NOTES'), '')) LIKE @searchPattern OR
            EXISTS(
                SELECT 1 FROM UNNEST(JSON_EXTRACT_ARRAY(data, '$.SEARCHABLE_FIELD')) AS sf
                WHERE LOWER(JSON_VALUE(sf)) LIKE @searchPattern
            ) OR
            LOWER(document_name) LIKE @searchPattern
        )`;
        queryParams.searchPattern = `%${searchTerm.toLowerCase()}%`;
    }

    const query = `
      WITH FilteredAgreements AS (
        SELECT 
          SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
          data,
          COALESCE(
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64),
            SAFE_CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) * 1000,
            0
          ) AS added_millis
        FROM ${T_SERVICE}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND (
            (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
            OR
            (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
             JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND 
             JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
            OR 
            (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
             CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
          )
          ${dynamicFilters}
        QUALIFY ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) = 1
          AND operation != 'DELETE'
      )
      SELECT 
        document_id,
        data,
        COUNT(1) OVER() AS total_count
      FROM FilteredAgreements
      ORDER BY added_millis DESC
      LIMIT @limit OFFSET @offset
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
            resultList.push(dataObj);
        } catch (e) {
            console.error("Error parsing row JSON: ", e);
        }
    }

    // Only query count separately if offset was beyond range and rows came back empty
    if (rows.length === 0 && offset > 0) {
        const countQuery = `
          SELECT COUNT(1) AS total_count
          FROM (
            SELECT document_name
            FROM ${T_SERVICE}
            WHERE timestamp >= TIMESTAMP('${timestampLimit}')
              AND (
                (JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') IS NOT NULL AND 
                 CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) >= @startMillis AND 
                 CAST(JSON_VALUE(data, '$.ADDED_BY_DATE_MILLIS') AS INT64) <= @endMillis)
                OR
                (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND 
                 JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND 
                 JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
                OR 
                (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
                 CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
                 CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
              )
              ${dynamicFilters}
            QUALIFY ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) = 1
              AND operation != 'DELETE'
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

module.exports = fetchServiceAgreementsBigQuery;
