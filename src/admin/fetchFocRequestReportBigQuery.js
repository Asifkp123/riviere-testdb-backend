const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";

function parseDateMs(val) {
  if (!val) return null;
  if (typeof val === "number") {
    return val < 10000000000 ? val * 1000 : val;
  }
  if (typeof val === "object") {
    if (val._seconds !== undefined) return val._seconds * 1000;
    if (val.seconds !== undefined) return val.seconds * 1000;
    if (val.millisecondsSinceEpoch !== undefined) return val.millisecondsSinceEpoch;
    if (typeof val.toDate === "function") return val.toDate().getTime();
  }
  if (typeof val === "string") {
    const num = Number(val);
    if (!Number.isNaN(num) && num > 0) {
      return num < 10000000000 ? num * 1000 : num;
    }
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  return null;
}

function isAllOrEmpty(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === "" ||
    s === "all" ||
    s === "region" ||
    s === "route" ||
    s === "routes" ||
    s === "null" ||
    s === "undefined"
  );
}

/**
 * Fetch FOC Request Report from BigQuery.
 * 
 * Supports:
 * - Types: 'FOC', 'MARKETING_FOC' (or 'MFOC'), 'PET_BOTTLE_FOC' (or 'PETBOTTLE_FOC')
 * - Statuses: 'ALL', 'PENDING', 'APPROVED', 'REJECTED' / 'REJECT'
 * - Region: 'All' / specific region
 * - Route: 'All' / specific route
 * - Date: optional (if not specified, returns all records in DB)
 * - SearchText: optional string matching customer name, id, phone, route, region, addedBy
 */
async function fetchFocRequestReportBigQuery({
  type = "FOC",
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
  page,
  pageSize,
}) {
  const reqType = String(type || "FOC").toUpperCase();
  const reqStatus = String(status || "ALL").toUpperCase();
  const targetRegion = region || regionQuery || regionId || "All";
  const targetRoute = route || routeQuery || routeNumber || "All";
  const startParam = startDate || fromDate;
  const endParam = endDate || toDate;

  console.log("========== fetchFocRequestReportBigQuery ==========");
  console.log({
    type: reqType,
    status: reqStatus,
    region: targetRegion,
    route: targetRoute,
    startParam,
    endParam,
    searchText,
  });

  let tableName = `\`${BQ_PROJECT}.FOC_REQUESTS.FOC_REQUESTS_raw_changelog\``;
  if (reqType === "MARKETING_FOC" || reqType === "MFOC") {
    tableName = `\`${BQ_PROJECT}.MARKETING_FOC_REQUESTS.MARKETING_FOC_REQUESTS_raw_changelog\``;
  } else if (
    reqType === "PET_BOTTLE_FOC" ||
    reqType === "PETBOTTLE_FOC" ||
    reqType === "PETBOTTLE_MFOC"
  ) {
    tableName = `\`${BQ_PROJECT}.PETBOTTLE_FOC_REQUESTS.PETBOTTLE_FOC_REQUESTS_raw_changelog\``;
  }

  const query = `
    WITH latest AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS doc_id,
        data,
        operation,
        timestamp,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${tableName}
    )
    SELECT doc_id, data
    FROM latest
    WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
      AND data IS NOT NULL
  `;

  console.log(`Executing BigQuery query for ${tableName}...`);
  const [rows] = await bigquery.query({ query });
  console.log(`BigQuery raw rows count: ${rows.length}`);

  // Date range bounds in ms
  let startMs = null;
  let endMs = null;
  if (startParam) {
    const d = new Date(startParam);
    if (!Number.isNaN(d.getTime())) {
      startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    }
  }
  if (endParam) {
    const d = new Date(endParam);
    if (!Number.isNaN(d.getTime())) {
      endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    }
  }

  const searchLower = searchText ? String(searchText).trim().toLowerCase() : "";
  const filteredList = [];

  for (const row of rows) {
    if (!row.data) continue;
    let data;
    try {
      data = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
    } catch (e) {
      continue;
    }

    data.id = row.doc_id || data.ID || data.CUSTOMER_ID;

    // Region filter
    if (!isAllOrEmpty(targetRegion)) {
      const docRegion = String(
        data.REGION || data.REGION_NAME || data.REGION_ID || ""
      ).trim().toLowerCase();
      if (docRegion !== String(targetRegion).trim().toLowerCase()) {
        continue;
      }
    }

    // Route filter
    if (!isAllOrEmpty(targetRoute)) {
      const docRoute = String(
        data.ROUTE_NUMBER || data.ROUTE || ""
      ).trim().toLowerCase();
      if (docRoute !== String(targetRoute).trim().toLowerCase()) {
        continue;
      }
    }

    // Status filter
    const docStatus = String(data.STATUS || "PENDING").trim().toUpperCase();
    if (reqStatus !== "ALL") {
      if (reqStatus === "PENDING") {
        if (docStatus !== "PENDING") continue;
      } else if (reqStatus === "APPROVED") {
        if (docStatus !== "APPROVED") continue;
      } else if (reqStatus === "REJECTED" || reqStatus === "REJECT") {
        if (docStatus !== "REJECTED" && docStatus !== "REJECT") continue;
      } else {
        if (docStatus !== reqStatus) continue;
      }
    }

    // Date range filter (if dates provided)
    if (startMs !== null || endMs !== null) {
      const dateVal =
        data.ADDED_DATE ||
        data.ADDED_DATE_MILLI ||
        data.REQUESTED_TIME ||
        data.CREATED_DATE;
      const dateMs = parseDateMs(dateVal);
      if (dateMs !== null) {
        if (startMs !== null && dateMs < startMs) continue;
        if (endMs !== null && dateMs > endMs) continue;
      }
    }

    // Search filter
    if (searchLower) {
      const customerName = String(data.CUSTOMER_NAME || "").toLowerCase();
      const customerId = String(data.CUSTOMER_ID || data.CUSTOMER_CODE || "").toLowerCase();
      const customerPhone = String(data.WHATSAPP_NUMBER || data.CUSTOMER_PHONE || "").toLowerCase();
      const addedByName = String(data.ADDED_BY_NAME || "").toLowerCase();
      const routeNo = String(data.ROUTE_NUMBER || data.ROUTE || "").toLowerCase();
      const regName = String(data.REGION || "").toLowerCase();

      const matched =
        customerName.includes(searchLower) ||
        customerId.includes(searchLower) ||
        customerPhone.includes(searchLower) ||
        addedByName.includes(searchLower) ||
        routeNo.includes(searchLower) ||
        regName.includes(searchLower);

      if (!matched) continue;
    }

    filteredList.push(data);
  }

  // Sort by added date descending (newest first)
  filteredList.sort((a, b) => {
    const timeA = parseDateMs(a.ADDED_DATE || a.ADDED_DATE_MILLI) || 0;
    const timeB = parseDateMs(b.ADDED_DATE || b.ADDED_DATE_MILLI) || 0;
    return timeB - timeA;
  });

  let resultData = filteredList;
  if (page !== undefined && pageSize !== undefined) {
    const p = Math.max(0, parseInt(page, 10) || 0);
    const ps = Math.max(1, parseInt(pageSize, 10) || 50);
    resultData = filteredList.slice(p * ps, (p + 1) * ps);
  }

  console.log(`fetchFocRequestReportBigQuery returning ${resultData.length} of ${filteredList.length} items.`);

  return {
    success: true,
    totalCount: filteredList.length,
    count: resultData.length,
    data: resultData,
  };
}

module.exports = { fetchFocRequestReportBigQuery };
