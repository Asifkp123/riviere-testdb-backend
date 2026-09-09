const { bigquery } = require("../bigquery");

const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.CUSTOMERS_FLAT_VIEW`";

/**
 * Controller: Search Customers via BigQuery View
 * Route: POST /api/admin/search-customers-bigquery
 */
async function searchCustomersBigQuery(req, res) {
  try {
    const {
      queryText = "",
      region,
      routeNumber,
      customerCategory,
      serviceDay,
      customerStatus,
      buildingName,
      buildingNumber,
      customerLocation,
      staffType,
      salesMan,
      salesExecutive,
      startDate,
      endDate,
      page = 0,
      pageSize = 20,
    } = req.body;

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 20);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // ================= 1. MULTI-MODE SEARCH =================
    if (queryText && queryText.trim().length > 0) {
      const rawQuery = queryText.trim();
      const clean = rawQuery.toLowerCase();
      const words = clean.split(/\s+/).filter((w) => w.length > 0);

      params.cleanQuery = clean;
      params.searchPattern = `%${clean}%`;

      const searchClauses = [
        // A. Prefix / N-Gram Autocomplete (via Firestore SEARCHABLE_FIELD)
        `EXISTS (SELECT 1 FROM UNNEST(SEARCHABLE_FIELD) AS s WHERE LOWER(s) = @cleanQuery)`,

        // B. Full Substring / Exact Text Match across key fields
        `CUSTOMER_NAME_LOWERCASE LIKE @searchPattern`,
        `LOWER(CUSTOMER_CODE) LIKE @searchPattern`,
        `CUSTOMER_PHONE LIKE @searchPattern`,
        `WHATSAPP_NUMBER LIKE @searchPattern`,
        `BUILDING_NAME_LOWERCASE LIKE @searchPattern`,
        `LOCATION_LOWERCASE LIKE @searchPattern`,
        `LOWER(ROOM_NUMBER) LIKE @searchPattern`,
        `LOWER(CUSTOMER_ID) LIKE @searchPattern`,

        // C. Fuzzy / Typo Search (Levenshtein Distance <= 2 for queries >= 4 chars)
        `(LENGTH(@cleanQuery) >= 4 AND EDIT_DISTANCE(CUSTOMER_NAME_LOWERCASE, @cleanQuery) <= 2)`,
        `(LENGTH(@cleanQuery) >= 4 AND EDIT_DISTANCE(BUILDING_NAME_LOWERCASE, @cleanQuery) <= 2)`
      ];

      // D. Multi-word Search: If user searches "Saliem Jewellery" or "Bilal Khan", match all words
      if (words.length > 1) {
        const wordConditions = words.map((word, idx) => {
          const paramName = `word_${idx}`;
          params[paramName] = `%${word}%`;
          params[`wordExact_${idx}`] = word;
          return `(
            CUSTOMER_NAME_LOWERCASE LIKE @${paramName}
            OR BUILDING_NAME_LOWERCASE LIKE @${paramName}
            OR LOCATION_LOWERCASE LIKE @${paramName}
            OR LOWER(CUSTOMER_CODE) LIKE @${paramName}
            OR (LENGTH(@${`wordExact_${idx}`}) >= 4 AND (
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(0)], @${`wordExact_${idx}`}) <= 1 OR
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(1)], @${`wordExact_${idx}`}) <= 1 OR
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(2)], @${`wordExact_${idx}`}) <= 1
            ))
          )`;
        });
        searchClauses.push(`(${wordConditions.join(" AND ")})`);
      }

      conditions.push(`(${searchClauses.join(" OR ")})`);
    }

    // ================= 2. FILTERS =================
    if (region && region !== "All" && region !== "Region" && region.trim() !== "") {
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = region.trim();
    }

    if (routeNumber && routeNumber !== "All" && routeNumber !== "Route" && String(routeNumber).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(routeNumber).trim();
    }

    if (customerCategory && customerCategory !== "All" && customerCategory !== "Customer Type" && customerCategory.trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)`);
      params.customerCategory = customerCategory.trim();
    }

    if (customerStatus && customerStatus !== "All" && customerStatus !== "Status" && customerStatus.trim() !== "") {
      conditions.push(`CUSTOMER_STATUS = @customerStatus`);
      params.customerStatus = customerStatus.trim();
    }

    if (buildingName && buildingName !== "All" && buildingName !== "Building Name" && buildingName.trim() !== "") {
      conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
      params.buildingName = buildingName.trim();
    }

    if (buildingNumber && buildingNumber !== "All" && buildingNumber !== "Building Number" && String(buildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(buildingNumber).trim();
    }

    if (customerLocation && customerLocation !== "All" && customerLocation !== "Location" && customerLocation.trim() !== "") {
      conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
      params.customerLocation = customerLocation.trim();
    }

    if (staffType && staffType !== "All" && staffType !== "Staff Type" && staffType.trim() !== "") {
      conditions.push(`LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)`);
      params.staffType = staffType.trim();
    }

    if (salesMan && salesMan !== "All" && salesMan !== "Sales Man" && salesMan.trim() !== "") {
      conditions.push(`LOWER(SALES_MAN) = LOWER(@salesMan)`);
      params.salesMan = salesMan.trim();
    }

    if (salesExecutive && salesExecutive !== "All" && salesExecutive !== "Sales Executive" && salesExecutive.trim() !== "") {
      conditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesExecutive)`);
      params.salesExecutive = salesExecutive.trim();
    }

    if (serviceDay && serviceDay !== "All" && serviceDay !== "Service Day" && serviceDay.trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = serviceDay.trim();
    }

    if (startDate && endDate) {
      conditions.push(`ADDED_DATE_MILLIS >= @startMillis AND ADDED_DATE_MILLIS <= @endMillis`);
      params.startMillis = new Date(startDate).getTime();
      params.endMillis = new Date(endDate).getTime();
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // ================= 3. QUERIES =================
    const countSql = `SELECT COUNT(1) AS total FROM ${VIEW_REF} ${whereClause}`;
    const dataSql = `
      SELECT 
        CUSTOMER_ID,
         CUSTOMER_CODE,   
        CUSTOMER_CODE,
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        WHATSAPP_NUMBER,
        BUILDING_NAME,
        BUILDING_NUMBER,
        LOCATION,
        ROOM_NUMBER,
        FLOOR,
        REGION,
        ROUTE_NUMBER,
        CUSTOMER_CATEGORY,
        CUSTOMER_STATUS,
        DELIVERY_DAY,
         CUSTOMER_PRICE,
        ADDED_DATE_MILLIS AS ADDED_DATE
      FROM ${VIEW_REF}
      ${whereClause}
      ORDER BY ADDED_DATE_MILLIS DESC
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

    const [countResult, dataResult] = await Promise.all([
      bigquery.query({ query: countSql, params }),
      bigquery.query({ query: dataSql, params }),
    ]);

    const totalCount = parseInt(countResult[0][0]?.total || 0, 10);
    const rows = dataResult[0] || [];
    const totalPages = Math.ceil(totalCount / limitInt) || 1;

    return res.status(200).json({
      success: true,
      totalCount,
      totalPages,
      currentPage: pageInt,
      data: rows,
    });
  } catch (error) {
    console.error("❌ BigQuery Customer Search Error:", error);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Failed to search customers via BigQuery",
        error: error.message,
      });
    }
  }
}

module.exports = {
  searchCustomersBigQuery,
};
