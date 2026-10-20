const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_WATER_PRICE = `\`${BQ_PROJECT}.WATER_PRICE_DISCOUNT_APPROVALS.water_price_search_live\``;
const T_PETBOTTLE_PRICE = `\`${BQ_PROJECT}.PETBOTTLE_PRICE_DISCOUNT_APPROVALS.petbottle_price_search_live\``;

// In-memory LRU cache for Price Request Report results (TTL: 60 seconds)
const priceRequestCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getPriceRequestCache(key) {
  const entry = priceRequestCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    priceRequestCache.delete(key);
    return null;
  }
  return entry.data;
}

function setPriceRequestCache(key, data) {
  if (priceRequestCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = priceRequestCache.keys().next().value;
    priceRequestCache.delete(oldestKey);
  }
  priceRequestCache.set(key, { data, timestamp: Date.now() });
}

function clearPriceRequestCache() {
  priceRequestCache.clear();
}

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

/**
 * Optimized Price Request Report BigQuery Fetch
 */
async function fetchPriceRequestReportBigQuery(params = {}) {
  const startTime = Date.now();
  const {
    type = "WATER_PRICE",
    status = "ALL",
    region,
    regionQuery,
    regionId,
    route,
    routeQuery,
    routeNumber,
    startDate,
    fromDate,
    endDate,
    toDate,
    searchText,
    queryText,
    searchTerm,
    staffType,
    staffTypeQuery,
    staffName,
    staff,
    staffQuery,
    page,
    pageSize,
    limit: directLimit,
    offset: directOffset,
    isExport = false,
  } = params;

  const reqType = String(type || "WATER_PRICE").trim().toUpperCase().replace(/\s+/g, "_");
  const isWater = reqType === "WATER_PRICE" || reqType === "WATER";
  const effectiveLimit = pageSize !== undefined ? pageSize : directLimit;
  const isPaginated = !isExport && (page !== undefined || effectiveLimit !== undefined);
  const currentPage = isPaginated ? Math.max(0, toInt(page, 0)) : 0;
  const limit = isPaginated ? Math.max(1, toInt(effectiveLimit, 50)) : 1000000;
  const offset = directOffset !== undefined ? Math.max(0, toInt(directOffset, 0)) : (isPaginated ? currentPage * limit : 0);

  const tableName = isWater ? T_WATER_PRICE : T_PETBOTTLE_PRICE;

  console.log("\n=======================================================");
  console.log(`🔍 [fetchPriceRequestReportBigQuery] REQUEST (${reqType})`);
  console.log("Query Params:", JSON.stringify(params));
  console.log("=======================================================");

  // Check LRU Cache for repeat queries (non-export)
  const cacheKey = JSON.stringify({
    reqType,
    currentPage,
    limit,
    status,
    region,
    regionQuery,
    regionId,
    route,
    routeQuery,
    routeNumber,
    startDate,
    fromDate,
    endDate,
    toDate,
    searchText,
    queryText,
    searchTerm,
    staffType,
    staffTypeQuery,
    staffName,
    staff,
    staffQuery,
    isExport,
  });

  if (!isExport) {
    const cachedResult = getPriceRequestCache(cacheKey);
    if (cachedResult) {
      console.log("⚡ [fetchPriceRequestReportBigQuery] Served from Node.js In-Memory Cache (0 MB / 0ms) [CACHE HIT]");
      return cachedResult;
    }
  }

  const conditions = [];
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (Partition Pruning + Millisecond Bounds)
  const effStart = startDate || fromDate;
  const effEnd = endDate || toDate;
  if (effStart && effEnd) {
    const startObj = toDateObj(effStart);
    const endObj = toDateObj(effEnd);
    if (startObj && endObj) {
      const start = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate(), 0, 0, 0, 0);
      const end = new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate(), 23, 59, 59, 999);

      const startMillis = start.getTime();
      const endMillis = end.getTime();
      const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
      const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

      conditions.push(`added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
      conditions.push(`(
        (added_date >= PARSE_DATE('%Y-%m-%d', @startDateStr) AND added_date <= PARSE_DATE('%Y-%m-%d', @endDateStr))
        OR
        (added_millis >= @startMillis AND added_millis <= @endMillis)
      )`);

      queryParams.startDateStr = startDateStr;
      queryParams.endDateStr = endDateStr;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
    }
  }

  // 2. STATUS FILTER (For WATER_PRICE, apply directly in SQL; For PET_BOTTLE, handle in products unrolling)
  const reqStatus = String(status || "").trim().toUpperCase();
  if (isWater && reqStatus && reqStatus !== "ALL" && reqStatus !== "NULL" && reqStatus !== "UNDEFINED") {
    if (reqStatus === "PENDING") {
      conditions.push(`APPROVAL_STATUS = 'PENDING'`);
    } else if (reqStatus === "APPROVED") {
      conditions.push(`APPROVAL_STATUS = 'APPROVED'`);
    } else if (reqStatus === "REJECTED" || reqStatus === "REJECT") {
      conditions.push(`APPROVAL_STATUS IN ('REJECTED', 'REJECT')`);
    } else {
      conditions.push(`APPROVAL_STATUS = @statusParam`);
      queryParams.statusParam = reqStatus;
    }
  }

  // 3. REGION FILTER (Clustered)
  const targetRegion = region || regionQuery || regionId;
  if (targetRegion && String(targetRegion).trim().length > 0) {
    const regStr = String(targetRegion).trim();
    const regLower = regStr.toLowerCase();
    if (regLower !== "all" && regLower !== "region" && regLower !== "null" && regLower !== "undefined") {
      conditions.push(`(
        LOWER(REGION) = @regionQueryLower OR
        LOWER(REGION_NAME) = @regionQueryLower OR
        LOWER(REGION_ID) = @regionQueryLower
      )`);
      queryParams.regionQueryLower = regLower;
    }
  }

  // 4. ROUTE FILTER (Clustered)
  const targetRoute = route || routeQuery || routeNumber;
  if (targetRoute && String(targetRoute).trim().length > 0) {
    const rtStr = String(targetRoute).trim();
    const rtLower = rtStr.toLowerCase();
    if (rtLower !== "all" && rtLower !== "route" && rtLower !== "routes" && rtLower !== "null" && rtLower !== "undefined") {
      conditions.push(`(
        LOWER(ROUTE_NUMBER) = @routeQueryLower OR
        LOWER(ROUTE) = @routeQueryLower
      )`);
      queryParams.routeQueryLower = rtLower;
    }
  }

  // 5. STAFF TYPE (Clustered)
  const targetStaffType = staffType || staffTypeQuery;
  if (targetStaffType && String(targetStaffType).trim().length > 0) {
    const cleanStaffType = String(targetStaffType).trim().toUpperCase();
    if (cleanStaffType !== "ALL" && cleanStaffType !== "STAFF TYPE" && cleanStaffType !== "NULL" && cleanStaffType !== "UNDEFINED") {
      if (cleanStaffType === "SALESMAN" || cleanStaffType === "SALES MAN") {
        conditions.push(`STAFF_TYPE IN ('SALESMAN', 'SALES MAN')`);
      } else if (cleanStaffType === "SALES EXECUTIVE" || cleanStaffType === "SALES_EXECUTIVE" || cleanStaffType === "SALESEXECUTIVE") {
        conditions.push(`STAFF_TYPE IN ('SALES EXECUTIVE', 'SALES_EXECUTIVE', 'SALESEXECUTIVE')`);
      } else if (cleanStaffType === "DRIVER") {
        conditions.push(`STAFF_TYPE IN ('DRIVER')`);
      } else if (cleanStaffType === "CUSTOMER CARE" || cleanStaffType === "CUSTOMER_CARE") {
        conditions.push(`STAFF_TYPE IN ('CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER_CARE')`);
      } else {
        conditions.push(`STAFF_TYPE = @staffTypeParam`);
        queryParams.staffTypeParam = cleanStaffType;
      }
    }
  }

  // 6. STAFF NAME (Clustered)
  const targetStaff = staffName || staff || staffQuery;
  if (targetStaff && String(targetStaff).trim().length > 0) {
    const cleanStaffName = String(targetStaff).trim();
    if (
      cleanStaffName.toLowerCase() !== "all" &&
      cleanStaffName.toLowerCase() !== "staff" &&
      cleanStaffName.toLowerCase() !== "null" &&
      cleanStaffName.toLowerCase() !== "undefined"
    ) {
      conditions.push(`LOWER(STAFF_NAME) = LOWER(@staffNameParam)`);
      queryParams.staffNameParam = cleanStaffName;
    }
  }

  // 7. SEARCH TEXT / FULL TEXT SEARCH
  const searchParam = searchText || queryText || searchTerm;
  if (searchParam && String(searchParam).trim().length > 0) {
    const cleanSearch = String(searchParam).trim().toLowerCase();
    if (cleanSearch !== "null" && cleanSearch !== "undefined") {
      conditions.push(`(
        SEARCH(raw_data, @queryText) OR
        CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', @queryPattern, '%') OR
        CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
        PHONE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        WHATSAPP_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        CUSTOMER_ID = @queryText OR
        CUSTOMER_CODE = @queryText OR
        ROUTE_NUMBER LIKE CONCAT('%', @queryText, '%') OR
        LOWER(REGION) LIKE CONCAT('%', @queryPattern, '%') OR
        LOWER(STAFF_NAME) LIKE CONCAT('%', @queryPattern, '%')
      )`);
      queryParams.queryText = String(searchParam).trim();
      queryParams.queryPattern = cleanSearch;
    }
  }

  const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const paginationClause = (isWater && isPaginated) ? "LIMIT @limit OFFSET @offset" : "";

  // Single-pass window query with COUNT(1) OVER() for Water Price
  const query = `
    SELECT 
      document_id,
      raw_data,
      added_millis,
      COUNT(1) OVER() AS total_count
    FROM ${tableName}
    ${dynamicWhere}
    ORDER BY added_millis DESC
    ${paginationClause}
  `;

  console.log(`Executing Optimized BigQuery query for ${reqType} Price Request Report...`);
  const [dataJob] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await dataJob.getQueryResults();

  // Diagnostics & Stats Logging
  const [metadata] = await dataJob.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
  const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
  const totalBytesProcessed_KB = (dataBytesProcessed / 1024).toFixed(2);
  const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
  const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
  const isCacheHit = Boolean(queryStats.cacheHit || dataBytesProcessed === 0);

  console.log("\n=================== BIGQUERY MB STATS ===================");
  console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_KB} KB (${dataBytesProcessed} bytes)`);
  console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
  console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
  console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
  console.log(`⏱️ Execution Time       : ${Date.now() - startTime} ms`);
  console.log("=========================================================\n");

  let totalCount = 0;
  let resultList = [];

  function normalizeDates(dataObj) {
    if (dataObj.ADDED_BY_DATE && typeof dataObj.ADDED_BY_DATE === "object" && dataObj.ADDED_BY_DATE._seconds) {
      dataObj.ADDED_BY_DATE = new Date(dataObj.ADDED_BY_DATE._seconds * 1000).toISOString();
    } else if (dataObj.ADDED_BY_DATE_MILLIS) {
      dataObj.ADDED_BY_DATE = new Date(Number(dataObj.ADDED_BY_DATE_MILLIS)).toISOString();
    } else if (dataObj.ADDED_DATE && typeof dataObj.ADDED_DATE === "object" && dataObj.ADDED_DATE._seconds) {
      dataObj.ADDED_BY_DATE = new Date(dataObj.ADDED_DATE._seconds * 1000).toISOString();
    } else if (dataObj.ADDED_DATE_MILLIS) {
      dataObj.ADDED_BY_DATE = new Date(Number(dataObj.ADDED_DATE_MILLIS)).toISOString();
    }

    if (dataObj.APPROVED_DATE && typeof dataObj.APPROVED_DATE === "object" && dataObj.APPROVED_DATE._seconds) {
      dataObj.APPROVED_DATE = new Date(dataObj.APPROVED_DATE._seconds * 1000).toISOString();
    }
    if (dataObj.APPROVED_TIME && typeof dataObj.APPROVED_TIME === "object" && dataObj.APPROVED_TIME._seconds) {
      dataObj.APPROVED_TIME = new Date(dataObj.APPROVED_TIME._seconds * 1000).toISOString();
    }
    if (dataObj.APPROVED_REJECTED_DATE && typeof dataObj.APPROVED_REJECTED_DATE === "object" && dataObj.APPROVED_REJECTED_DATE._seconds) {
      dataObj.APPROVED_REJECTED_DATE = new Date(dataObj.APPROVED_REJECTED_DATE._seconds * 1000).toISOString();
    } else if (dataObj.APPROVED_REJECTED_DATE_MILLIS) {
      dataObj.APPROVED_REJECTED_DATE = new Date(Number(dataObj.APPROVED_REJECTED_DATE_MILLIS)).toISOString();
    }
    if (dataObj.REJECTED_DATE && typeof dataObj.REJECTED_DATE === "object" && dataObj.REJECTED_DATE._seconds) {
      dataObj.REJECTED_DATE = new Date(dataObj.REJECTED_DATE._seconds * 1000).toISOString();
    }
    if (dataObj.REJECTED_TIME && typeof dataObj.REJECTED_TIME === "object" && dataObj.REJECTED_TIME._seconds) {
      dataObj.REJECTED_TIME = new Date(dataObj.REJECTED_TIME._seconds * 1000).toISOString();
    }
  }

  if (isWater) {
    for (const row of rows) {
      if (totalCount === 0 && row.total_count) {
        totalCount = Number(row.total_count) || 0;
      }
      if (!row.raw_data) continue;
      try {
        const dataObj = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data;
        dataObj.id = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
        dataObj.ID = dataObj.id;

        const rawCode = dataObj.CUSTOMER_CODE ? String(dataObj.CUSTOMER_CODE).trim() : "";
        const rawId = dataObj.CUSTOMER_ID ? String(dataObj.CUSTOMER_ID).trim() : "";
        dataObj.CUSTOMER_CODE = (rawCode && rawCode !== "null") ? rawCode : (rawId || dataObj.id || "");
        dataObj.CUSTOMER_ID = (rawId && rawId !== "null") ? rawId : dataObj.CUSTOMER_CODE;

        normalizeDates(dataObj);
        resultList.push(dataObj);
      } catch (e) {
        console.error("Error parsing Water Price Request row JSON: ", e);
      }
    }
  } else {
    // PET BOTTLE requests: unpack PRODUCTS map in memory
    const unpackedItems = [];
    const searchLower = (searchText || queryText || searchTerm || "").trim().toLowerCase();

    for (const row of rows) {
      if (!row.raw_data) continue;
      try {
        const dataObj = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data;
        const docId = row.document_id || dataObj.ID || dataObj.id || dataObj.CUSTOMER_ID;
        dataObj.id = docId;
        dataObj.ID = docId;

        const rawCode = dataObj.CUSTOMER_CODE ? String(dataObj.CUSTOMER_CODE).trim() : "";
        const rawId = dataObj.CUSTOMER_ID ? String(dataObj.CUSTOMER_ID).trim() : "";
        dataObj.CUSTOMER_CODE = (rawCode && rawCode !== "null") ? rawCode : (rawId || dataObj.id || "");
        dataObj.CUSTOMER_ID = (rawId && rawId !== "null") ? rawId : dataObj.CUSTOMER_CODE;

        normalizeDates(dataObj);

        const productsMap = dataObj.PRODUCTS || dataObj.products || {};
        const productKeys = Object.keys(productsMap);

        if (productKeys.length > 0) {
          for (const productKey of productKeys) {
            const productData = productsMap[productKey] || {};
            const itemStatus = (
              productData.APPROVAL_STATUS ||
              dataObj.APPROVAL_STATUS ||
              "PENDING"
            ).toUpperCase();

            if (reqStatus && reqStatus !== "ALL" && reqStatus !== "NULL" && reqStatus !== "UNDEFINED") {
              if (reqStatus === "PENDING" && itemStatus !== "PENDING") continue;
              if (reqStatus === "APPROVED" && itemStatus !== "APPROVED") continue;
              if ((reqStatus === "REJECTED" || reqStatus === "REJECT") && (itemStatus !== "REJECTED" && itemStatus !== "REJECT")) continue;
              if (reqStatus !== "PENDING" && reqStatus !== "APPROVED" && reqStatus !== "REJECTED" && reqStatus !== "REJECT" && itemStatus !== reqStatus) continue;
            }

            const productName = String(
              productData.PRODUCT_NAME ||
              productData.NAME ||
              dataObj.PRODUCT_NAME ||
              productKey ||
              "—"
            );

            if (searchLower && searchLower !== "null" && searchLower !== "undefined") {
              const cName = String(dataObj.CUSTOMER_NAME || "").toLowerCase();
              const cCode = String(dataObj.CUSTOMER_CODE || "").toLowerCase();
              const cId = String(dataObj.CUSTOMER_ID || "").toLowerCase();
              const addedName = String(dataObj.ADDED_BY_NAME || "").toLowerCase();
              const pName = productName.toLowerCase();
              if (
                !cName.includes(searchLower) &&
                !cCode.includes(searchLower) &&
                !cId.includes(searchLower) &&
                !addedName.includes(searchLower) &&
                !pName.includes(searchLower)
              ) {
                continue;
              }
            }

            const reqPrice = Number(
              productData.REQUESTED_PRICE ||
              productData.PRODUCT_PRICE ||
              productData.PRICE ||
              dataObj.PRODUCT_PRICE ||
              dataObj.CUSTOMER_PRICE ||
              0.0
            );

            let appPrice = 0.0;
            if (productData.APPROVED_PRICE && Number(productData.APPROVED_PRICE) > 0) {
              appPrice = Number(productData.APPROVED_PRICE);
            } else if (dataObj.APPROVED_PRICE && Number(dataObj.APPROVED_PRICE) > 0) {
              appPrice = Number(dataObj.APPROVED_PRICE);
            } else if (itemStatus === "APPROVED") {
              appPrice = reqPrice;
            }

            let appDate = productData.APPROVED_DATE || productData.APPROVED_TIME || dataObj.APPROVED_DATE || dataObj.APPROVED_TIME;
            if (appDate && typeof appDate === "object" && appDate._seconds) {
              appDate = new Date(appDate._seconds * 1000).toISOString();
            }

            const appByName = productData.APPROVED_BY_NAME ||
              productData.APPROVED_REJECTED_BY_NAME ||
              productData.APPROVED_BY ||
              productData.AUTHORITY_NAME ||
              dataObj.APPROVED_BY_NAME ||
              dataObj.APPROVED_REJECTED_BY_NAME ||
              dataObj.AUTHORITY_NAME ||
              dataObj.APPROVED_BY ||
              dataObj.REJECTED_BY_NAME ||
              "";

            const item = {
              ...dataObj,
              id: `${docId}_${productKey}`,
              DOC_ID: docId,
              PRODUCT_NAME: productName,
              REQUESTED_PRICE: reqPrice,
              APPROVED_PRICE: appPrice,
              APPROVAL_STATUS: itemStatus,
              APPROVED_DATE: appDate || "-",
              APPROVED_BY_NAME: appByName || "-",
              COUNT: Number(productData.COUNT || productData.QUANTITY || 0),
            };

            unpackedItems.push(item);
          }
        }
      } catch (e) {
        console.error("Error unpacking Pet Bottle row: ", e);
      }
    }

    totalCount = unpackedItems.length;
    resultList = isPaginated ? unpackedItems.slice(offset, offset + limit) : unpackedItems;
  }

  const effectivePageSize = limit;
  const totalPages = Math.ceil(totalCount / effectivePageSize) || 1;

  const result = {
    success: true,
    data: resultList,
    totalCount,
    totalPages,
    currentPage,
    pageSize: effectivePageSize,
  };

  if (!isExport) {
    setPriceRequestCache(cacheKey, result);
  }

  return result;
}

module.exports = { fetchPriceRequestReportBigQuery, clearPriceRequestCache };
module.exports.fetchPriceRequestReportBigQuery = fetchPriceRequestReportBigQuery;
module.exports.clearPriceRequestCache = clearPriceRequestCache;
module.exports.default = fetchPriceRequestReportBigQuery;
