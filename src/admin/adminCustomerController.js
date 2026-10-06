const { bigquery } = require("../bigquery");

// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.CUSTOMERS_FLAT_VIEW`";
const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customer_realtime_raw_latest`";
// const VIEW_REF = "`riviere-a1ff4.CUSTOMERS.customer_realtime_raw_changelog`";



/**
 * Controller: Search Customers via BigQuery View
 * Route: POST /api/admin/search-customers-bigquery
 */
async function searchCustomersBigQuery(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [searchCustomersBigQuery] INCOMING REQUEST");
  console.log("📦 Payload (req.body):", JSON.stringify(req.body, null, 2));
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
      customerCategoryQuery,
      customerType,
      customerTypeQuery,
      serviceDay,
      serviceDayQuery,
      customerStatus,
      status,
      statusQuery,
      buildingName,
      building,
      buildingNumber,
      customerLocation,
      location,
      staffType,
      staffTypeQuery,
      salesMan,
      salesManQuery,
      salesExecutive,
      salesExecutiveQuery,
      addedByName,
      addedBy,
      staffId,
      staff,
      section,
      customerPrice,
      price,
      vatCategory,
      customerVatCategory,
      taxCategory,
      foc,
      focQty,
      mFoc,
      mfoc,
      mFocQty,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      fromWhere,
      dsrBottles,
      dsrBottlesQuery,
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
    const rawCategory = customerCategory || customerCategoryQuery || "";
    const rawType = customerType || customerTypeQuery || "";
    const rawStatus = customerStatus || status || statusQuery || "";
    const rawServiceDay = serviceDay || serviceDayQuery || "";
    const rawBuilding = buildingName || building || "";
    const rawBuildingNumber = buildingNumber || "";
    const rawLocation = customerLocation || location || "";
    const rawStaffType = staffType || staffTypeQuery || "";
    const rawSalesMan = salesMan || salesManQuery || "";
    const rawSalesExecutive = salesExecutive || salesExecutiveQuery || "";
    const rawAddedBy = addedByName || addedBy || staff || "";
    const rawStaffId = staffId || "";
    const rawSection = section || "";
    const rawPrice = customerPrice !== undefined && customerPrice !== "" ? customerPrice : (price !== undefined && price !== "" ? price : "");
    const rawVatCategory = vatCategory || customerVatCategory || taxCategory || "";
    const rawFoc = foc !== undefined && foc !== "" ? foc : (focQty !== undefined && focQty !== "" ? focQty : "");
    const rawMFoc = mFoc !== undefined && mFoc !== "" ? mFoc : (mfoc !== undefined && mfoc !== "" ? mfoc : (mFocQty !== undefined && mFocQty !== "" ? mFocQty : ""));
    const rawDsr = dsrBottlesQuery !== undefined && dsrBottlesQuery !== "" ? dsrBottlesQuery : (dsrBottles !== undefined && dsrBottles !== "" ? dsrBottles : "");
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 20);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // ================= 1. MULTI-MODE TEXT SEARCH =================
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const rawQuery = String(rawQueryText).trim();
      const clean = rawQuery.toLowerCase();
      const words = clean.split(/\s+/).filter((w) => w.length > 0);

      params.cleanQuery = clean;
      params.searchPattern = `%${clean}%`;

      const searchClauses = [
        // A. Fast Prefix Matching (replaces heavy UNNEST on 387MB SEARCHABLE_FIELD)
        `CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,
        `BUILDING_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,
        `LOCATION_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,

        // B. Full Substring / Exact Text Match across key fields
        `CUSTOMER_NAME_LOWERCASE LIKE @searchPattern`,
        `LOWER(CUSTOMER_CODE) LIKE @searchPattern`,
        `CUSTOMER_PHONE LIKE @searchPattern`,
        `WHATSAPP_NUMBER LIKE @searchPattern`,
        `BUILDING_NAME_LOWERCASE LIKE @searchPattern`,
        `LOCATION_LOWERCASE LIKE @searchPattern`,
        `LOWER(ROOM_NUMBER) LIKE @searchPattern`,
        `LOWER(CUSTOMER_ID) LIKE @searchPattern`,

        // C. Two-stage Candidate Fuzzy Search (only compute Levenshtein on candidates sharing first 2 chars)
        `(LENGTH(@cleanQuery) >= 4 AND CUSTOMER_NAME_LOWERCASE LIKE CONCAT(SUBSTR(@cleanQuery, 1, 2), '%') AND EDIT_DISTANCE(CUSTOMER_NAME_LOWERCASE, @cleanQuery) <= 2)`,
        `(LENGTH(@cleanQuery) >= 4 AND BUILDING_NAME_LOWERCASE LIKE CONCAT(SUBSTR(@cleanQuery, 1, 2), '%') AND EDIT_DISTANCE(BUILDING_NAME_LOWERCASE, @cleanQuery) <= 2)`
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
            OR (LENGTH(@${'wordExact_' + idx}) >= 4 AND (
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(0)], @${'wordExact_' + idx}) <= 1 OR
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(1)], @${'wordExact_' + idx}) <= 1 OR
                EDIT_DISTANCE(SPLIT(CUSTOMER_NAME_LOWERCASE, ' ')[SAFE_OFFSET(2)], @${'wordExact_' + idx}) <= 1
            ))
          )`;
        });
        searchClauses.push(`(${wordConditions.join(" AND ")})`);
      }

      conditions.push(`(${searchClauses.join(" OR ")})`);
    }

    // ================= 2. FILTERS =================
    // Region
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      params.region = String(rawRegion).trim();
    }

    // Route
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`ROUTE_NUMBER = @routeNumber`);
      params.routeNumber = String(rawRoute).trim();
    }

    // Customer Category
    if (rawCategory && rawCategory !== "All" && rawCategory !== "Customer Category" && rawCategory !== "Customer Type" && String(rawCategory).trim() !== "") {
      conditions.push(`(
        LOWER(CUSTOMER_CATEGORY) = LOWER(@customerCategory)
        OR LOWER(CUSTOMER_CATEGORY) LIKE CONCAT('%', LOWER(@customerCategory), '%')
      )`);
      params.customerCategory = String(rawCategory).trim();
    }

    // Customer Type (Pet Bottle / Credit / One Time)
    if (rawType && rawType !== "All" && rawType !== "Customer Type" && String(rawType).trim() !== "") {
      const typeStr = String(rawType).trim();
      if (typeStr === 'Pet Bottle Customer') {
        conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
      } else if (typeStr === 'Credit Customer') {
        conditions.push(`UPPER(COALESCE(CREDIT_CUSTOMER, 'NO')) = 'YES'`);
      } else if (typeStr === 'One Time Customer') {
        conditions.push(`UPPER(COALESCE(ONE_TIME_CUSTOMER, 'NO')) = 'YES'`);
      }
    }

    // Customer Status
    if (rawStatus && rawStatus !== "All" && rawStatus !== "Status" && String(rawStatus).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_STATUS) = LOWER(@customerStatus)`);
      params.customerStatus = String(rawStatus).trim();
    }

    // Building Name
    if (rawBuilding && rawBuilding !== "All" && rawBuilding !== "Building Name" && String(rawBuilding).trim() !== "") {
      conditions.push(`BUILDING_NAME_LOWERCASE = LOWER(@buildingName)`);
      params.buildingName = String(rawBuilding).trim();
    }

    // Building Number
    if (rawBuildingNumber && rawBuildingNumber !== "All" && rawBuildingNumber !== "Building Number" && String(rawBuildingNumber).trim() !== "") {
      conditions.push(`BUILDING_NUMBER = @buildingNumber`);
      params.buildingNumber = String(rawBuildingNumber).trim();
    }

    // Location
    if (rawLocation && rawLocation !== "All" && rawLocation !== "Location" && String(rawLocation).trim() !== "") {
      conditions.push(`LOCATION_LOWERCASE = LOWER(@customerLocation)`);
      params.customerLocation = String(rawLocation).trim();
    }

    // Staff Type
    if (rawStaffType && rawStaffType !== "All" && rawStaffType !== "Staff Type" && String(rawStaffType).trim() !== "") {
      conditions.push(`LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)`);
      params.staffType = String(rawStaffType).trim();
    }

    // Added By / Sales Executive / Sales Man
    const staffMatchConditions = [];
    if (rawAddedBy && rawAddedBy !== "All" && String(rawAddedBy).trim() !== "") {
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@addedByParam)`);
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@addedByParam)`);
      params.addedByParam = String(rawAddedBy).trim();
    } else if (rawSalesExecutive && rawSalesExecutive !== "All" && rawSalesExecutive !== "Sales Executive" && String(rawSalesExecutive).trim() !== "") {
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesExecutiveParam)`);
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesExecutiveParam)`);
      params.salesExecutiveParam = String(rawSalesExecutive).trim();
    } else if (rawSalesMan && rawSalesMan !== "All" && rawSalesMan !== "Sales Man" && String(rawSalesMan).trim() !== "") {
      staffMatchConditions.push(`LOWER(SALES_MAN) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY_NAME) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(ADDED_BY) = LOWER(@salesManParam)`);
      staffMatchConditions.push(`LOWER(SALES_EXECUTIVE) = LOWER(@salesManParam)`);
      params.salesManParam = String(rawSalesMan).trim();
    }

    if (staffMatchConditions.length > 0) {
      conditions.push(`(${staffMatchConditions.join(" OR ")})`);
    }

    if (rawStaffId && rawStaffId !== "All" && String(rawStaffId).trim() !== "") {
      conditions.push(`(
        LOWER(ADDED_BY_NAME) = LOWER(@staffIdParam) OR
        LOWER(ADDED_BY) = LOWER(@staffIdParam)
      )`);
      params.staffIdParam = String(rawStaffId).trim();
    }

    // Section
    if (rawSection && rawSection !== "All" && rawSection !== "Section" && String(rawSection).trim() !== "") {
      conditions.push(`(SECTION = @section OR LOWER(SECTION) = LOWER(@section))`);
      params.section = String(rawSection).trim();
    }

    // Customer Price
    if (rawPrice !== "" && rawPrice !== null && rawPrice !== undefined) {
      const priceVal = parseFloat(rawPrice);
      if (!isNaN(priceVal)) {
        conditions.push(`SAFE_CAST(CUSTOMER_PRICE AS FLOAT64) = @customerPrice`);
        params.customerPrice = priceVal;
      }
    }

    // VAT Category
    if (rawVatCategory && rawVatCategory !== "All" && rawVatCategory !== "VAT Category" && String(rawVatCategory).trim() !== "") {
      conditions.push(`LOWER(CUSTOMER_TAX_CATEGORY) = LOWER(@vatCategory)`);
      params.vatCategory = String(rawVatCategory).trim();
    }

    // FOC
    if (rawFoc && rawFoc !== "All" && String(rawFoc).trim() !== "") {
      if (rawFoc === "FOC" || rawFoc === "Yes" || rawFoc === true || rawFoc === "true") {
        conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) > 0`);
      } else {
        const focVal = parseFloat(rawFoc);
        if (!isNaN(focVal)) {
          conditions.push(`SAFE_CAST(APPROVED_FOC_BOTTLES AS FLOAT64) = @focVal`);
          params.focVal = focVal;
        }
      }
    }

    // MFOC
    if (rawMFoc && rawMFoc !== "All" && String(rawMFoc).trim() !== "") {
      if (rawMFoc === "MFOC" || rawMFoc === "Yes" || rawMFoc === true || rawMFoc === "true") {
        conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) > 0`);
      } else {
        const mfocVal = parseFloat(rawMFoc);
        if (!isNaN(mfocVal)) {
          conditions.push(`SAFE_CAST(APPROVED_MARKETING_FOC_BOTTLES AS FLOAT64) = @mfocVal`);
          params.mfocVal = mfocVal;
        }
      }
    }

    // Pet Bottle Customer
    if (fromPetBottle === "Yes" || fromPetBottle === true || fromPetBottle === "true") {
      conditions.push(`UPPER(COALESCE(PET_BOTTLE_CUSTOMER, 'NO')) = 'YES'`);
    }

    // Pet Bottle FOC
    if (fromPetBottleFoc && fromPetBottleFoc !== "All" && fromPetBottleFoc !== "") {
      if (fromPetBottleFoc === "Yes" || fromPetBottleFoc === true || fromPetBottleFoc === "true") {
        conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) > 0`);
      } else {
        const pFoc = parseInt(fromPetBottleFoc, 10);
        if (!isNaN(pFoc)) {
          conditions.push(`SAFE_CAST(COALESCE(PET_BOTTLE_FOC_COUNT, 0) AS INT64) = @petBottleFocVal`);
          params.petBottleFocVal = pFoc;
        }
      }
    }

    // DSR Bottles
    if (rawDsr && rawDsr !== "All" && String(rawDsr).trim() !== "") {
      const dsrNum = parseInt(rawDsr, 10);
      if (!isNaN(dsrNum)) {
        conditions.push(`SAFE_CAST(DSR_BOTTLES AS INT64) = @dsrVal`);
        params.dsrVal = dsrNum;
      }
    }

    // Service Day (Delivery Day array contains)
    if (rawServiceDay && rawServiceDay !== "All" && rawServiceDay !== "Service Day" && String(rawServiceDay).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(DELIVERY_DAY) AS d WHERE LOWER(d) = LOWER(@serviceDay))`);
      params.serviceDay = String(rawServiceDay).trim();
    }

    // Call Type (Existing)
    if (fromWhere === "Existing") {
      conditions.push(`UPPER(COALESCE(CALL_TYPE, '')) = 'EXISTING CUSTOMER'`);
    }

    // Date Range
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

    console.log("🔍 [searchCustomersBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🔍 [searchCustomersBigQuery] Query parameters:", JSON.stringify(params, null, 2));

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

    const [[countRows, , countResp], [dataRows, , dataResp]] = await Promise.all([
      countJob.getQueryResults(),
      dataJob.getQueryResults(),
    ]);

    const countBytes = parseInt(countResp?.totalBytesProcessed || 0, 10);
    const dataBytes = parseInt(dataResp?.totalBytesProcessed || 0, 10);
    const totalBytes = countBytes + dataBytes;
    const mbProcessed = (totalBytes / (1024 * 1024)).toFixed(2);
    const isCacheHit = Boolean(countResp?.cacheHit && dataResp?.cacheHit);

    const totalCount = parseInt(countRows[0]?.total || 0, 10);
    const rows = dataRows || [];
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    console.log(`⏱️ [searchCustomersBigQuery] Execution completed in ${duration}ms`);
    console.log(`⚡ [searchCustomersBigQuery] Bytes Processed: ${mbProcessed} MB (${totalBytes} bytes)${isCacheHit ? " [CACHE HIT]" : ""} [Count: ${(countBytes/(1024*1024)).toFixed(2)} MB, Data: ${(dataBytes/(1024*1024)).toFixed(2)} MB]`);
    console.log(`📊 [searchCustomersBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
    if (rows.length > 0) {
      console.log("🎯 [searchCustomersBigQuery] First row preview:", JSON.stringify(rows[0], null, 2));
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