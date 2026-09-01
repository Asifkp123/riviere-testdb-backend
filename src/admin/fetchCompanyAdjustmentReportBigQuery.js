const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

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
  console.log("========== fetchCompanyAdjustmentReportBigQuery ==========");
  console.log({ startDate, endDate, regionQuery, routeQuery, productCategory, quantity, staff, staffType, status, queryText, page, pageSize });

  const currentPage = Math.max(0, toInt(page, 0));
  const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
  const offset = isExport ? 0 : currentPage * limit;

  // Date range bounds in ms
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

  // Fetch latest snapshot of documents from SHORTAGE_OR_EXCESS_raw_changelog
  const query = `
    WITH latest_docs AS (
      SELECT
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS doc_id,
        data,
        operation,
        timestamp,
        ROW_NUMBER() OVER (PARTITION BY document_name ORDER BY timestamp DESC) as rn
      FROM ${T_SHORTAGE}
    )
    SELECT doc_id, data
    FROM latest_docs
    WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
      AND data IS NOT NULL
  `;

  console.log("Executing BigQuery query for SHORTAGE_OR_EXCESS...");
  const [rows] = await bigquery.query({ query });
  console.log(`BigQuery raw rows count: ${rows.length}`);

  let filteredDocs = [];

  for (const row of rows) {
    if (!row.data) continue;
    let data;
    try {
      data = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
    } catch (e) {
      continue;
    }

    if (!data.ID) {
      data.ID = row.doc_id;
    }

    // Must have non-empty OTHER_PRODUCTS
    const otherProducts = data.OTHER_PRODUCTS;
    if (!otherProducts) continue;
    if (Array.isArray(otherProducts) && otherProducts.length === 0) continue;
    if (typeof otherProducts === "object" && !Array.isArray(otherProducts) && Object.keys(otherProducts).length === 0) continue;

    // Date range filter
    if (startMs !== null || endMs !== null) {
      const addedDateMs = parseDateMs(data.ADDED_DATE);
      if (addedDateMs !== null) {
        if (startMs !== null && addedDateMs < startMs) continue;
        if (endMs !== null && addedDateMs > endMs) continue;
      }
    }

    // Region filter
    if (regionQuery && regionQuery !== "Region" && regionQuery.trim().length > 0) {
      const reg = (data.REGION_NAME || "").toString().trim().toLowerCase();
      if (reg !== regionQuery.trim().toLowerCase()) continue;
    }

    // Route filter
    if (routeQuery && routeQuery !== "Route" && routeQuery.trim().length > 0) {
      const cleanTarget = routeQuery.toLowerCase().replace(/route/g, "").trim();
      let routes = [];
      if (Array.isArray(data.ROUTE_NUMBER)) {
        routes = data.ROUTE_NUMBER.map(r => String(r).toLowerCase().replace(/route/g, "").trim());
      } else if (data.ROUTE_NUMBER) {
        routes = [String(data.ROUTE_NUMBER).toLowerCase().replace(/route/g, "").trim()];
      }
      const matchRoute = routes.some(r => r === cleanTarget || r.includes(cleanTarget) || cleanTarget.includes(r));
      if (!matchRoute) continue;
    }

    // Staff filter
    if (staff && staff !== "Staff Name" && staff.trim().length > 0) {
      const s = (data.ADDED_BY_NAME || "").toString().trim().toLowerCase();
      if (s !== staff.trim().toLowerCase()) continue;
    }

    // Staff Type filter
    if (staffType && staffType !== "Staff Type" && staffType.trim().length > 0) {
      const st = (data.ADDED_BY_TYPE || "").toString().trim().toLowerCase();
      const targetSt = staffType.trim().toLowerCase();
      const matchStaffType = st === targetSt || st.replace(/\s+/g, '') === targetSt.replace(/\s+/g, '');
      if (!matchStaffType) continue;
    }

    // Approval Status filter
    const docStatus = (data.APPROVAL_STATUS || "").toString().trim().toUpperCase();
    if (status && status.trim().length > 0 && status !== 'All') {
      const sUpper = status.trim().toUpperCase();
      if (sUpper === "REJECTED" || sUpper === "REJECT") {
        if (docStatus !== "REJECT" && docStatus !== "REJECTED") continue;
      } else if (sUpper === "APPROVED") {
        if (docStatus !== "APPROVED") continue;
      } else {
        if (docStatus !== sUpper) continue;
      }
    } else {
      // Default: show APPROVED, REJECT, REJECTED
      if (docStatus !== "APPROVED" && docStatus !== "REJECT" && docStatus !== "REJECTED") continue;
    }

    // Product Category & Quantity filter
    if ((productCategory && productCategory.trim().length > 0 && productCategory !== "Product") ||
        (quantity && quantity.trim().length > 0)) {
      let items = [];
      if (Array.isArray(otherProducts)) {
        items = otherProducts;
      } else if (typeof otherProducts === "object") {
        items = Object.values(otherProducts);
      }

      const matchProduct = items.some(item => {
        if (!item || typeof item !== "object") return false;
        let catMatch = true;
        let qtyMatch = true;

        if (productCategory && productCategory.trim().length > 0 && productCategory !== "Product") {
          const itemCat = (item.productCategory || item.PRODUCT_CATEGORY || item.category || "").toString().toLowerCase().trim();
          const searchCat = productCategory.toLowerCase().trim();
          catMatch = itemCat === searchCat || itemCat.includes(searchCat) || searchCat.includes(itemCat);
        }

        if (quantity && quantity.trim().length > 0) {
          const itemQty = Number(item.quantity || item.QUANTITY || 0);
          const searchQty = Number(quantity.trim());
          qtyMatch = itemQty === searchQty;
        }

        return catMatch && qtyMatch;
      });

      if (!matchProduct) continue;
    }

    // Full text search filter
    if (queryText && queryText.trim().length > 0) {
      const q = queryText.trim().toLowerCase();
      const idStr = String(data.ID || "").toLowerCase();
      const regionStr = String(data.REGION_NAME || "").toLowerCase();
      const staffStr = String(data.ADDED_BY_NAME || "").toLowerCase();
      const staffTypeStr = String(data.ADDED_BY_TYPE || "").toLowerCase();
      const remarkStr = String(data.REMARK || "").toLowerCase();
      const statusStr = String(data.APPROVAL_STATUS || "").toLowerCase();

      let routesStr = "";
      if (Array.isArray(data.ROUTE_NUMBER)) {
        routesStr = data.ROUTE_NUMBER.join(" ").toLowerCase();
      } else if (data.ROUTE_NUMBER) {
        routesStr = String(data.ROUTE_NUMBER).toLowerCase();
      }

      let productsStr = "";
      if (Array.isArray(otherProducts)) {
        productsStr = JSON.stringify(otherProducts).toLowerCase();
      } else if (typeof otherProducts === "object") {
        productsStr = JSON.stringify(otherProducts).toLowerCase();
      }

      const matchesSearch =
        idStr.includes(q) ||
        regionStr.includes(q) ||
        staffStr.includes(q) ||
        staffTypeStr.includes(q) ||
        remarkStr.includes(q) ||
        statusStr.includes(q) ||
        routesStr.includes(q) ||
        productsStr.includes(q);

      if (!matchesSearch) continue;
    }

    filteredDocs.push(data);
  }

  // Sort descending by ADDED_DATE
  filteredDocs.sort((a, b) => {
    const msA = parseDateMs(a.ADDED_DATE) || 0;
    const msB = parseDateMs(b.ADDED_DATE) || 0;
    return msB - msA;
  });

  console.log(`Filtered matching docs count: ${filteredDocs.length}`);

  const totalCount = filteredDocs.length;
  const totalPages = Math.ceil(totalCount / limit) || 1;
  const pagedDocs = isExport ? filteredDocs : filteredDocs.slice(offset, offset + limit);

  return {
    success: true,
    data: pagedDocs,
    totalCount,
    totalPages,
    currentPage: currentPage,
    pageSize: limit,
  };
}

module.exports = fetchCompanyAdjustmentReportBigQuery;
