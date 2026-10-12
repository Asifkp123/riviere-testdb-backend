const { bigquery } = require("../bigquery");

// const VIEW_REF = "`riviere-a1ff4.STAFF_DETAILS.STAFF_DETAILS_FLAT_VIEW`";
// const VIEW_REF = "`riviere-a1ff4.STAFF_DETAILS.staff_optimized_test`";
const VIEW_REF = "`riviere-a1ff4.STAFF_DETAILS.staff_optimized`";


/**
 * Controller: Search Staff via BigQuery View
 * Route: POST /api/admin/search-staff-bigquery
 */
async function searchStaffBigQuery(req, res) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [searchStaffBigQuery] INCOMING REQUEST");
  console.log("📥 Payload (req.body):", JSON.stringify(req.body, null, 2));
  console.log("=======================================================");

  try {
    const {
      // Query text aliases
      queryText = "",
      searchTerm,
      query,

      // Region aliases
      staffRegion,
      region,
      regionQuery,

      // Job role / staff type aliases
      staffJobRole,
      staffType,
      jobRole,
      staffTypeQuery,

      // Status aliases
      status,
      statusQuery,

      // Route aliases
      staffRoute,
      route,
      routeNumber,
      routeQuery,

      // Pagination
      page = 0,
      pageSize = 20,
    } = req.body;

    const rawQueryText = queryText || searchTerm || query || "";
    const rawRegion = staffRegion || region || regionQuery || "";
    const rawJobRole = staffJobRole || staffType || jobRole || staffTypeQuery || "";
    const rawStatus = status || statusQuery || "";
    const rawRoute = staffRoute || route || routeNumber || routeQuery || "";

    const pageInt = Math.max(0, parseInt(page, 10) || 0);
    const limitInt = Math.max(1, parseInt(pageSize, 10) || 20);
    const offsetInt = pageInt * limitInt;

    const conditions = [];
    const params = {};

    // ================= 1. MULTI-MODE SEARCH =================
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const clean = String(rawQueryText).trim().toLowerCase();
      const words = clean.split(/\s+/).filter((w) => w.length > 0);

      params.cleanQuery = clean;
      params.searchPattern = `%${clean}%`;

      const searchClauses = [
        // A. Fast Prefix & Substring Match across key fields
        `STAFF_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')`,
        `STAFF_NAME_LOWERCASE LIKE @searchPattern`,
        `LOWER(STAFF_EMPLOYEE_ID) LIKE @searchPattern`,
        `STAFF_PHONE_NUMBER LIKE @searchPattern`,
        `STAFF_WHATSAPP_NUMBER LIKE @searchPattern`,
        `STAFF_JOB_ROLE_LOWERCASE LIKE @searchPattern`,
        `STAFF_REGION_LOWERCASE LIKE @searchPattern`,
        `LOWER(STAFF_ID) LIKE @searchPattern`,

        // B. Fuzzy / Typo Search (Levenshtein Distance <= 2 for queries >= 4 chars)
        `(LENGTH(@cleanQuery) >= 4 AND STAFF_NAME_LOWERCASE LIKE CONCAT(SUBSTR(@cleanQuery, 1, 2), '%') AND EDIT_DISTANCE(STAFF_NAME_LOWERCASE, @cleanQuery) <= 2)`
      ];

      // D. Multi-word Search: If user searches "Ashif Sales" or "Ashif Kochante", match across words
      if (words.length > 1) {
        const wordConditions = words.map((word, idx) => {
          const paramName = `word_${idx}`;
          params[paramName] = `%${word}%`;
          params[`wordExact_${idx}`] = word;
          return `(
            STAFF_NAME_LOWERCASE LIKE @${paramName}
            OR STAFF_JOB_ROLE_LOWERCASE LIKE @${paramName}
            OR STAFF_REGION_LOWERCASE LIKE @${paramName}
            OR LOWER(STAFF_EMPLOYEE_ID) LIKE @${paramName}
            OR (LENGTH(@${`wordExact_${idx}`}) >= 4 AND (
                EDIT_DISTANCE(SPLIT(STAFF_NAME_LOWERCASE, ' ')[SAFE_OFFSET(0)], @${`wordExact_${idx}`}) <= 1 OR
                EDIT_DISTANCE(SPLIT(STAFF_NAME_LOWERCASE, ' ')[SAFE_OFFSET(1)], @${`wordExact_${idx}`}) <= 1 OR
                EDIT_DISTANCE(SPLIT(STAFF_NAME_LOWERCASE, ' ')[SAFE_OFFSET(2)], @${`wordExact_${idx}`}) <= 1
            ))
          )`;
        });
        searchClauses.push(`(${wordConditions.join(" AND ")})`);
      }

      conditions.push(`(${searchClauses.join(" OR ")})`);
    }

    // ================= 2. FILTERS =================
    // Region Filter (Supports String and List/Array)
    if (rawRegion && rawRegion !== "All" && rawRegion !== "Region" && String(rawRegion).trim() !== "") {
      const regLower = String(rawRegion).trim().toLowerCase();
      conditions.push(`(
        STAFF_REGION = @staffRegion 
        OR STAFF_REGION_LOWERCASE = LOWER(@staffRegion)
        OR STAFF_REGION_LOWERCASE LIKE CONCAT('%', @regionLower, '%')
        OR STAFF_REGION_ID = @staffRegion
        OR LOWER(STAFF_REGION_ID) = @regionLower
      )`);
      params.staffRegion = String(rawRegion).trim();
      params.regionLower = regLower;
    }

    // Job Role Filter (supports single role or comma-separated roles e.g. "Sales Executive,Salesman")
    if (rawJobRole && rawJobRole !== "All" && rawJobRole !== "Staff Type" && rawJobRole !== "Job Role" && String(rawJobRole).trim() !== "") {
      const roles = String(rawJobRole)
        .split(",")
        .map((r) => r.trim().toLowerCase())
        .filter(Boolean);
      if (roles.length > 1) {
        conditions.push(`STAFF_JOB_ROLE_LOWERCASE IN UNNEST(@staffJobRoles)`);
        params.staffJobRoles = roles;
      } else {
        conditions.push(`STAFF_JOB_ROLE_LOWERCASE = LOWER(@staffJobRole)`);
        params.staffJobRole = String(rawJobRole).trim();
      }
    }

    // Status Filter - Ignored to allow searching across all staff regardless of status (ACTIVE, VACATION, INACTIVE)

    // Route Filter (Array UNNEST)
    if (rawRoute && rawRoute !== "All" && rawRoute !== "Route" && String(rawRoute).trim() !== "") {
      conditions.push(`EXISTS (SELECT 1 FROM UNNEST(STAFF_ROUTE) AS r WHERE LOWER(r) = LOWER(@staffRoute))`);
      params.staffRoute = String(rawRoute).trim();
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // ================= 3. QUERIES =================
    const countSql = `SELECT COUNT(1) AS total FROM ${VIEW_REF} ${whereClause}`;
    let orderByClause = "ORDER BY ADDED_TIME_MILLIS DESC";
    if (rawQueryText && String(rawQueryText).trim().length > 0) {
      const words = String(rawQueryText).trim().toLowerCase().split(/\s+/).filter((w) => w.length > 0);
      let multiWordNameClause = "";
      if (words.length > 1) {
        multiWordNameClause = `WHEN (${words.map((w, i) => `STAFF_NAME_LOWERCASE LIKE @word_${i}`).join(" AND ")}) THEN 4`;
      }

      orderByClause = `
        ORDER BY 
          CASE 
            WHEN STAFF_NAME_LOWERCASE = @cleanQuery THEN 1
            WHEN STAFF_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%') THEN 2
            WHEN STAFF_NAME_LOWERCASE LIKE @searchPattern THEN 3
            ${multiWordNameClause}
            WHEN STAFF_NAME_LOWERCASE LIKE CONCAT(SPLIT(@cleanQuery, ' ')[SAFE_OFFSET(0)], '%') THEN 5
            ELSE 6 
          END ASC,
          ADDED_TIME_MILLIS DESC
      `;
    }

    const dataSql = `
      SELECT 
        STAFF_ID,
        STAFF_EMPLOYEE_ID,
        STAFF_NAME,
        STAFF_NAME_LOWERCASE,
        FIRST_NAME,
        LAST_NAME,
        STAFF_PHONE_NUMBER,
        STAFF_WHATSAPP_NUMBER,
        STAFF_JOB_ROLE,
        STAFF_JOB_ROLE_LOWERCASE,
        STAFF_JOB_ROLE_ID,
        STAFF_REGION,
        STAFF_REGION_LOWERCASE,
        STAFF_REGION_ID,
        STAFF_ROUTE,
        STAFF_ROUTE_ID,
        STAFF_EMIRATES_ID,
        STATUS,
        CREDIT_LIMIT,
        ADDED_TIME_MILLIS,
        UPDATED_TIME_MILLIS,
        CLOSING_STATUS,
        DAILY_CLOSING
      FROM ${VIEW_REF}
      ${whereClause}
      ${orderByClause}
      LIMIT @limitInt OFFSET @offsetInt
    `;

    params.limitInt = limitInt;
    params.offsetInt = offsetInt;

    console.log("🛠️ [searchStaffBigQuery] Generated WHERE clause:", whereClause || "(No conditions)");
    console.log("🛠️ [searchStaffBigQuery] Query parameters:", JSON.stringify(params, null, 2));

    const [[countJob], [dataJob]] = await Promise.all([
      bigquery.createQueryJob({ query: countSql, params }),
      bigquery.createQueryJob({ query: dataSql, params }),
    ]);

    const [[countRows, , countResp], [dataRows, , dataResp]] = await Promise.all([
      countJob.getQueryResults(),
      dataJob.getQueryResults(),
    ]);

    const countBytes = parseInt(countResp?.totalBytesProcessed || 0, 10);
    const dataBytes = parseInt(dataResp?.totalBytesProcessed || 0, 10);
    const totalBytes = countBytes + dataBytes;
    const kbProcessed = (totalBytes / 1024).toFixed(2);
    const isCacheHit = Boolean(countResp?.cacheHit && dataResp?.cacheHit);

    const totalCount = parseInt(countRows[0]?.total || 0, 10);
    const rawRows = dataRows || [];
    const totalPages = Math.ceil(totalCount / limitInt) || 1;
    const duration = Date.now() - startTime;

    const rows = rawRows.map((row) => {
      let merged = { ...row };
      // Add common field aliases expected by Flutter
      merged.id = merged.id || merged.STAFF_ID;
      merged.staffId = merged.staffId || merged.STAFF_ID;
      merged.staffName = merged.staffName || merged.STAFF_NAME;
      merged.staffPhoneNumber = merged.staffPhoneNumber || merged.STAFF_PHONE_NUMBER;
      merged.phoneNumber = merged.phoneNumber || merged.STAFF_PHONE_NUMBER;
      merged.staffWhatsappNumber = merged.staffWhatsappNumber || merged.STAFF_WHATSAPP_NUMBER;
      merged.staffJobRole = merged.staffJobRole || merged.STAFF_JOB_ROLE;
      if (Array.isArray(merged.STAFF_REGION)) {
        merged.staffRegion = merged.STAFF_REGION.join(', ');
      } else {
        merged.staffRegion = merged.staffRegion || merged.STAFF_REGION || '';
      }
      merged.staffRoute = merged.staffRoute || merged.STAFF_ROUTE;
      merged.employeeId = merged.employeeId || merged.STAFF_EMPLOYEE_ID;
      merged.status = merged.status || merged.STATUS;
      merged.addedTime = merged.addedTime || merged.ADDED_TIME_MILLIS;

      return merged;
    });

    console.log(`✅ [searchStaffBigQuery] Execution completed in ${duration}ms`);
    console.log(`⚡ [searchStaffBigQuery] Bytes Processed: ${kbProcessed} KB (${totalBytes} bytes)${isCacheHit ? " [CACHE HIT]" : ""} [Count: ${(countBytes/1024).toFixed(2)} KB, Data: ${(dataBytes/1024).toFixed(2)} KB]`);
    console.log(`📊 [searchStaffBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${rows.length}, totalPages = ${totalPages}`);
    if (rows.length > 0) {
      console.log("📄 [searchStaffBigQuery] First row preview:", JSON.stringify(rows[0], null, 2));
    } else {
      console.log("⚠️ [searchStaffBigQuery] 0 rows matched the query and filters.");
    }
    console.log("=======================================================\n");

    return res.status(200).json({
      success: true,
      totalCount,
      totalPages,
      currentPage: pageInt,
      data: rows,
      staffList: rows,
      results: rows,
    });
  } catch (error) {
    console.error("❌ [searchStaffBigQuery] BigQuery Staff Search Error:", error);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Failed to search staff via BigQuery",
        error: error.message,
      });
    }
  }
}

module.exports = {
  searchStaffBigQuery,
};
