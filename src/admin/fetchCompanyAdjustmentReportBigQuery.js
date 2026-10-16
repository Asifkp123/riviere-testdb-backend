const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

// In-memory LRU cache for Company Adjustment report (TTL: 60 seconds)
const adjustmentCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getAdjustmentCache(key) {
  const entry = adjustmentCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    adjustmentCache.delete(key);
    return null;
  }
  return entry.data;
}

function setAdjustmentCache(key, data) {
  if (adjustmentCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = adjustmentCache.keys().next().value;
    adjustmentCache.delete(oldestKey);
  }
  adjustmentCache.set(key, { data, timestamp: Date.now() });
}

function toInt(v, defaultVal = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : defaultVal;
}

/**
 * BigQuery-based fetch implementation for Company Adjustment Report.
 */
async function fetchCompanyAdjustmentReportBigQuery({
  startDate,
  endDate,
  regionQuery,
  routeQuery,
  productCategory,
  quantity,
  staff,
  staffType,
  status,
  approvalStatus,
  queryText,
  page = 0,
  pageSize = 50,
  isExport = false,
}) {
  const startTime = Date.now();
  console.log("\n=======================================================");
  console.log("🔍 [fetchCompanyAdjustmentReportBigQuery] INCOMING REQUEST");
  console.log("📦 Query Params:", JSON.stringify({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    productCategory,
    quantity,
    staff,
    staffType,
    status,
    approvalStatus,
    queryText,
    page,
    pageSize,
    isExport,
  }, null, 2));
  console.log("=======================================================");

  // Fast In-Memory Cache Check (0 MB / 0ms)
  const cacheKey = JSON.stringify({
    startDate,
    endDate,
    regionQuery,
    routeQuery,
    productCategory,
    quantity,
    staff,
    staffType,
    status,
    approvalStatus,
    queryText,
    page,
    pageSize,
    isExport,
  });

  const cachedResult = getAdjustmentCache(cacheKey);
  if (cachedResult) {
    console.log("⚡ [fetchCompanyAdjustmentReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
    return cachedResult;
  }

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
  const offset = isExport ? 0 : currentPage * limit;

  // Date range bounds in milliseconds
  let startMs = null;
  let endMs = null;

  if (startDate) {
    const d = new Date(startDate);
    if (!Number.isNaN(d.getTime())) {
      startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    }
  }
  if (endDate) {
    const d = new Date(endDate);
    if (!Number.isNaN(d.getTime())) {
      endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    }
  }

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  // 1. Date Range Filter
  if (startMs !== null) {
    dynamicFilters += " AND added_date_ms >= @startMs";
    queryParams.startMs = startMs;
  }
  if (endMs !== null) {
    dynamicFilters += " AND added_date_ms <= @endMs";
    queryParams.endMs = endMs;
  }

  // 2. Region Filter
  if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
    dynamicFilters += " AND LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.REGION_NAME'), ''))) = LOWER(TRIM(@regionQuery))";
    queryParams.regionQuery = regionQuery.trim();
  }

  // 3. Route Filter
  if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
    const cleanRoute = routeQuery.toLowerCase().replace(/route/g, "").trim();
    dynamicFilters += " AND (LOWER(COALESCE(JSON_QUERY(data, '$.ROUTE_NUMBER'), '')) LIKE @routeLike OR REGEXP_CONTAINS(LOWER(COALESCE(JSON_QUERY(data, '$.ROUTE_NUMBER'), '')), @routeWordRegex))";
    queryParams.routeLike = `%${cleanRoute}%`;
    queryParams.routeWordRegex = `(?i)\\b${cleanRoute}\\b`;
  }

  // 4. Staff Name Filter
  if (staff && staff !== "Staff Name" && staff.trim().length > 0) {
    dynamicFilters += " AND LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), ''))) = LOWER(TRIM(@staff))";
    queryParams.staff = staff.trim();
  }

  // 5. Staff Type Filter
  if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
    const cleanStaffType = staffType.trim().toLowerCase().replace(/\s+/g, "");
    dynamicFilters += " AND REGEXP_REPLACE(LOWER(TRIM(COALESCE(JSON_VALUE(data, '$.ADDED_BY_TYPE'), ''))), r'\\s+', '') = @cleanStaffType";
    queryParams.cleanStaffType = cleanStaffType;
  }

  // 6. Approval Status Filter
  if (status && status.trim().length > 0 && status !== "All") {
    const sUpper = status.trim().toUpperCase();
    if (sUpper === "REJECTED" || sUpper === "REJECT") {
      dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), ''))) IN ('REJECT', 'REJECTED')";
    } else if (sUpper === "APPROVED") {
      dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), ''))) = 'APPROVED'";
    } else {
      dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), ''))) = @statusUpper";
      queryParams.statusUpper = sUpper;
    }
  } else {
    // Default: show APPROVED, REJECT, REJECTED
    dynamicFilters += " AND UPPER(TRIM(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), ''))) IN ('APPROVED', 'REJECT', 'REJECTED')";
  }

  // 7. Product Category & Quantity Filter
  const hasCategory = productCategory && productCategory.trim().length > 0 && productCategory !== "Product";
  const hasQuantity = quantity && quantity.trim().length > 0;

  if (hasCategory || hasQuantity) {
    let itemConditions = [];
    if (hasCategory) {
      itemConditions.push("LOWER(COALESCE(JSON_VALUE(item, '$.productCategory'), JSON_VALUE(item, '$.PRODUCT_CATEGORY'), JSON_VALUE(item, '$.category'), '')) LIKE @productCatLike");
      queryParams.productCatLike = `%${productCategory.trim().toLowerCase()}%`;
    }
    if (hasQuantity) {
      itemConditions.push("SAFE_CAST(COALESCE(JSON_VALUE(item, '$.quantity'), JSON_VALUE(item, '$.QUANTITY')) AS FLOAT64) = @quantityNum");
      queryParams.quantityNum = Number(quantity.trim());
    }

    dynamicFilters += ` AND EXISTS (
      SELECT 1 FROM UNNEST(
        CASE 
          WHEN JSON_TYPE(JSON_QUERY(data, '$.OTHER_PRODUCTS')) = 'array' 
            THEN JSON_EXTRACT_ARRAY(data, '$.OTHER_PRODUCTS')
          ELSE [JSON_QUERY(data, '$.OTHER_PRODUCTS')]
        END
      ) AS item
      WHERE ${itemConditions.join(" AND ")}
    )`;
  }

  // 8. Full-Text Search Query Filter
  if (queryText && queryText.trim().length > 0) {
    const cleanSearch = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      LOWER(COALESCE(JSON_VALUE(data, '$.ID'), doc_id, '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_VALUE(data, '$.REGION_NAME'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_TYPE'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_VALUE(data, '$.REMARK'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_VALUE(data, '$.APPROVAL_STATUS'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_QUERY(data, '$.ROUTE_NUMBER'), '')) LIKE @searchPattern
      OR LOWER(COALESCE(JSON_QUERY(data, '$.OTHER_PRODUCTS'), '')) LIKE @searchPattern
    )`;
    queryParams.searchPattern = `%${cleanSearch}%`;
  }

  const query = `
    WITH latest_docs AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS doc_id,
        data,
        operation,
        timestamp,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE.seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%E*S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d %H:%M:%S', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(SAFE.PARSE_TIMESTAMP('%Y-%m-%d', JSON_VALUE(data, '$.ADDED_DATE'))),
          UNIX_MILLIS(timestamp)
        ) AS added_date_ms,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${T_SHORTAGE}
    ),
    deduped AS (
      SELECT 
        doc_id, 
        data,
        added_date_ms
      FROM latest_docs
      WHERE rn = 1 
        AND (operation IS NULL OR operation != 'DELETE')
        AND data IS NOT NULL
        AND JSON_QUERY(data, '$.OTHER_PRODUCTS') IS NOT NULL
        AND JSON_QUERY(data, '$.OTHER_PRODUCTS') != '[]'
        AND JSON_QUERY(data, '$.OTHER_PRODUCTS') != '{}'
        ${dynamicFilters}
    )
    SELECT 
      doc_id,
      data,
      COUNT(1) OVER() AS total_count
    FROM deduped
    ORDER BY added_date_ms DESC
    LIMIT @limit OFFSET @offset
  `;

  console.log("🔍 [fetchCompanyAdjustmentReportBigQuery] Generated dynamicFilters:", dynamicFilters || "(No dynamic filters)");

  // Execute query with BigQuery metadata tracking
  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows, , dataResp] = await dataJob.getQueryResults();

  const [metadata] = await dataJob.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
  const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
  const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
  const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

  console.log("\n=================== BIGQUERY MB STATS ===================");
  console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
  console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
  console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
  console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
  console.log("=========================================================\n");

  let totalCount = 0;
  const resultList = [];

  for (const row of rows) {
    if (totalCount === 0 && row.total_count) {
      totalCount = Number(row.total_count) || 0;
    }
    if (!row.data) continue;
    try {
      const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
      if (!dataObj.ID) {
        dataObj.ID = row.doc_id;
      }
      resultList.push(dataObj);
    } catch (e) {
      console.error("Error parsing row JSON: ", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit) || 1;
  const duration = Date.now() - startTime;

  console.log(`⏱️ [fetchCompanyAdjustmentReportBigQuery] Execution completed in ${duration}ms`);
  console.log(`📊 [fetchCompanyAdjustmentReportBigQuery] Result: totalCount = ${totalCount}, rowsReturned = ${resultList.length}, totalPages = ${totalPages}`);

  const resultPayload = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: limit,
    bigQueryStats: {
      bytesProcessed: dataBytesProcessed,
      bytesProcessedMB: totalBytesProcessed_MB,
      bytesBilledMB: totalBytesBilled_MB,
      cached: isCacheHit,
      durationMs: duration,
    },
  };

  setAdjustmentCache(cacheKey, resultPayload);

  return resultPayload;
}

module.exports = fetchCompanyAdjustmentReportBigQuery;
