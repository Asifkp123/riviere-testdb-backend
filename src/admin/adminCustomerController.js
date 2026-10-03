const { bigquery } = require("../bigquery");

const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.CUSTOMERS_FLAT_VIEW`";

/**
 * Controller: Search Customers via BigQuery View
 * Route: POST /api/admin/search-customers-bigquery
 */
async function searchCustomersBigQuery(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [searchCustomersBigQuery] INCOMING REQUEST");
  console.log("📥 Payload (req.body):", JSON.stringify(req.body, null, 2));
  console.log("=======================================================");

  try {
    const {
      queryText = "",
      searchTerm,
      query,
      region,
      regionQuery,
      routeNumber,
      route,
      routeQuery,
      customerCategory,
      customerType,
      customerTypeQuery,
      serviceDay,
      serviceDayQuery,
      customerStatus,
      status,
      statusQuery,
      buildingName,
      buildingNumber,
      customerLocation,
      location,
      staffType,
      staffTypeQuery,
      salesMan,
      salesExecutive,
      startDate,
      fromDate,
      endDate,
      toDate,
      page = 0,
      pageSize = 20,
    } = req.body;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawRegion = region || regionQuery || "";
    const rawRoute = routeNumber || route || routeQuery || "";
    const rawCategory = customerCategory || customerType || customerTypeQuery || "";
    const rawStatus = customerStatus || status || statusQuery || "";
    const rawServiceDay = serviceDay || serviceDayQuery || "";
    const rawLocation = customerLocation || location || "";
    const rawStaffType = staffType || staffTypeQuery || "";
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 20);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // ================= 1. MULTI-MODE SEARCH =================
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const rawQuery = String(rawQueryText).trim();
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
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    if (rawCategory && rawCategory !== "All" && rawCategory !== "Customer Type" && String(rawCategory).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)`);
      params.customerCategory = String(rawCategory).trim();
    }

    if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && String(rawStatus).trim() !== "") {
      conditions.push(`CUSTOMER_STATUS = @customerStatus`);
      params.customerStatus = String(rawStatus).trim();
    }

    if (buildingName && buildingName !== "All" && buildingName !== "Building Name" && String(buildingName).trim() !== "") {
      conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
      params.buildingName = String(buildingName).trim();
    }

    if (buildingNumber && buildingNumber !== "All" && buildingNumber !== "Building Number" && String(buildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(buildingNumber).trim();
    }

    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
      conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
      params.customerLocation = String(rawLocation).trim();
    }

    if (rawStaffType && rawStaffType !== "All" && rawStaffType !== "Staff Type" && String(rawStaffType).trim() !== "") {
      conditions.push(`LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)`);
      params.staffType = String(rawStaffType).trim();
    }

    if (salesMan && salesMan !== "All" && salesMan !== "Sales Man" && String(salesMan).trim() !== "") {
      conditions.push(`LOWER(SALES_MAN) = LOWER(@salesMan)`);
      params.salesMan = String(salesMan).trim();
    }

    if (salesExecutive && salesExecutive !== "All" && salesExecutive !== "Sales Executive" && String(salesExecutive).trim() !== "") {
      conditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesExecutive)`);
      params.salesExecutive = String(salesExecutive).trim();
    }

    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
    }

    if (rawStart && rawEnd) {
      conditions.push(`ADDED_DATE_MILLIS >= @startMillis AND ADDED_DATE_MILLIS <= @endMillis`);
      params.startMillis = new Date(rawStart).getTime();
      params.endMillis = new Date(rawEnd).getTime();
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // ================= 3. QUERIES =================
    const countSql = `SELECT COUNT(1) AS total FROM ${VIEW_REF} ${whereClause}`;
    const dataSql = `
      SELECT 
        CUSTOMER_ID,
        CUSTOMER_CODE,
        CUSTOMER_NAME,
        CUSTOMER_PHONE,
        WHATSAPP_NUMBER,
        BUILDING_NAME,
        BUILDING_NUMBER,
        BUILDING_ID,
        BUILDING_LOCATION,
        LOCATION,
        ROOM_NUMBER,
        FLOOR,
        REGION,
        ROUTE_NUMBER,
        CUSTOMER_CATEGORY,
        CUSTOMER_STATUS,
        VACATION_STATUS,
        DND_STATUS,
        ENQUIRY_STATUS,
        FOLLOWUP_STATUS,
        DELIVERY_DAY,
        CUSTOMER_PRICE,
        CUSTOMER_TAX_CATEGORY,
        VAT_AMOUNT,
        REQUIRED_BOTTLES,
        DSR_BOTTLES,
        EMAIL_ID,
        STREET_NAME,
        MAIN_ROAD,
        LAND_MARK,
        REMARKS,
        SECTION,
        PET_BOTTLE_CUSTOMER,
        ONE_TIME_CUSTOMER,
        CREDIT_CUSTOMER,
        APPROVED_FOC_BOTTLES,
        APPROVED_MARKETING_FOC_BOTTLES,
        CUSTOMER_JOINED_DATE,
        CUSTOMER_PHONE_NUMBERS,
        LATITUDE,
        LONGITUDE,
        ADDED_ADMIN_TYPE,
        COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '') AS ADDED_BY_NAME,
        COALESCE(NULLIF(ADDED_BY, ''), NULLIF(ADDED_BY_NAME, ''), '') AS ADDED_BY,
        COALESCE(NULLIF(SALES_MAN, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_MAN,
        COALESCE(NULLIF(SALES_EXECUTIVE, ''), NULLIF(ADDED_BY_NAME, ''), '') AS SALES_EXECUTIVE,
        ADDED_DATE_MILLIS AS ADDED_DATE
      FROM ${VIEW_REF}
      ${whereClause}
      ${rawQueryText && String(rawQueryText).trim().length > 0 ? `
        ORDER BY 
          CASE 
            WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 1
            WHEN CUSTOMER_NAME_LOWERCASE LIKE @searchPattern THEN 2
            WHEN CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%') THEN 3
            ELSE 4 
          END ASC,
          ADDED_DATE_MILLIS DESC
      ` : 'ORDER BY ADDED_DATE_MILLIS DESC'}
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

    console.log("🛠️ [searchCustomersBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🛠️ [searchCustomersBigQuery] Query parameters:", JSON.stringify(params, null, 2));

    // ===== MB MEMORY / BYTES PROCESSED LOGS (no logic change) =====
    const memBefore = process.memoryUsage();
    console.log("🧠 [searchCustomersBigQuery] Node.js Memory BEFORE queries:", {
      rss_MB: (memBefore.rss / 1024 / 1024).toFixed(2),
      heapUsed_MB: (memBefore.heapUsed / 1024 / 1024).toFixed(2),
      heapTotal_MB: (memBefore.heapTotal / 1024 / 1024).toFixed(2),
      external_MB: (memBefore.external / 1024 / 1024).toFixed(2),
    });

    // Run count query with job stats
    const [countJob] = await bigquery.createQueryJob({ query: countSql, params });
    const [countResult] = await countJob.getQueryResults();
    const countBytesProcessed = Number(countJob.metadata?.statistics?.query?.totalBytesProcessed || 0);
    const countBytesBilled = Number(countJob.metadata?.statistics?.query?.totalBytesBilled || 0);
    console.log("📊 [searchCustomersBigQuery] COUNT Query MB stats:", {
      totalBytesProcessed: countBytesProcessed,
      totalBytesProcessed_MB: (countBytesProcessed / 1024 / 1024).toFixed(4),
      totalBytesBilled: countBytesBilled,
      totalBytesBilled_MB: (countBytesBilled / 1024 / 1024).toFixed(4),
      slotMs: countJob.metadata?.statistics?.query?.totalSlotMs || "N/A",
    });

    // Run data query with job stats
    const [dataJob] = await bigquery.createQueryJob({ query: dataSql, params });
    const [dataResult] = await dataJob.getQueryResults();
    const dataBytesProcessed = Number(dataJob.metadata?.statistics?.query?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(dataJob.metadata?.statistics?.query?.totalBytesBilled || 0);
    console.log("📊 [searchCustomersBigQuery] DATA Query MB stats:", {
      totalBytesProcessed: dataBytesProcessed,
      totalBytesProcessed_MB: (dataBytesProcessed / 1024 / 1024).toFixed(4),
      totalBytesBilled: dataBytesBilled,
      totalBytesBilled_MB: (dataBytesBilled / 1024 / 1024).toFixed(4),
      slotMs: dataJob.metadata?.statistics?.query?.totalSlotMs || "N/A",
    });

    const totalBytesProcessed = countBytesProcessed + dataBytesProcessed;
    const totalBytesBilled = countBytesBilled + dataBytesBilled;
    console.log("📊 [searchCustomersBigQuery] TOTAL BigQuery MB for both queries:", {
      totalBytesProcessed_MB: (totalBytesProcessed / 1024 / 1024).toFixed(4),
      totalBytesBilled_MB: (totalBytesBilled / 1024 / 1024).toFixed(4),
    });

    const memAfter = process.memoryUsage();
    console.log("🧠 [searchCustomersBigQuery] Node.js Memory AFTER queries:", {
      rss_MB: (memAfter.rss / 1024 / 1024).toFixed(2),
      heapUsed_MB: (memAfter.heapUsed / 1024 / 1024).toFixed(2),
      heapTotal_MB: (memAfter.heapTotal / 1024 / 1024).toFixed(2),
      external_MB: (memAfter.external / 1024 / 1024).toFixed(2),
      delta_heapUsed_MB: ((memAfter.heapUsed - memBefore.heapUsed) / 1024 / 1024).toFixed(2),
    });
    // ===== END MB LOGS =====

    const totalCount = parseInt(countResult[0]?.total || 0, 10);
    const rows = dataResult || [];
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    console.log(`✅ [searchCustomersBigQuery] Execution completed in ${duration}ms`);
    console.log(`📊 [searchCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
    if (rows.length > 0) {
      console.log("📄 [searchCustomersBigQuery] First row preview:", JSON.stringify(rows[0], null, 2));
    } else {
      console.log("⚠️ [searchCustomersBigQuery] 0 rows matched the query and filters.");
    }
    console.log("=======================================================\n");

    return res.status(200).json({
      success: true,
      totalCount,
      totalPages,
      currentPage: pageInt,
      data: rows,
      customersList: rows,
      results: rows,
    });
  } catch (error) {
    console.error("❌ [searchCustomersBigQuery] BigQuery Customer Search Error:", error);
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