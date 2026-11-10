const { bigquery } = require("../bigquery");
const { db } = require("../firebase");
const ExcelJS = require("exceljs");

let cachedRedeemedLeafsMap = null;
let lastLeafsMapFetchTime = 0;
const LEAFS_CACHE_TTL = 60 * 1000; // 60 seconds

async function getRedeemedLeafsMap() {
  const now = Date.now();
  if (cachedRedeemedLeafsMap && (now - lastLeafsMapFetchTime < LEAFS_CACHE_TTL)) {
    return cachedRedeemedLeafsMap;
  }
  try {
    const snap = await db.collection("coupon_redemptions").get();
    const map = {};
    snap.forEach((doc) => {
      const data = doc.data();
      const bId = String(data.billId || "").trim();
      const barcode = String(data.leafBarcode || doc.id || "").trim();
      if (!bId || !barcode) return;
      if (!map[bId]) map[bId] = [];
      if (!map[bId].includes(barcode)) map[bId].push(barcode);
    });
    cachedRedeemedLeafsMap = map;
    lastLeafsMapFetchTime = now;
    return map;
  } catch (e) {
    console.error("Error fetching coupon_redemptions from Firestore:", e);
    return cachedRedeemedLeafsMap || {};
  }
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

function formatDate(val) {
  if (!val) return "";
  let d = null;
  if (val instanceof Date) d = val;
  else if (typeof val === "object") {
    if (val._seconds !== undefined) d = new Date(val._seconds * 1000);
    else if (val.seconds !== undefined) d = new Date(val.seconds * 1000);
    else if (val.millisecondsSinceEpoch !== undefined) d = new Date(val.millisecondsSinceEpoch);
  } else if (typeof val === "number") {
    d = new Date(val < 10000000000 ? val * 1000 : val);
  } else if (typeof val === "string") {
    if (/^\d+$/.test(val)) {
      const n = parseInt(val, 10);
      d = new Date(n < 10000000000 ? n * 1000 : n);
    } else {
      d = new Date(val);
    }
  }

  if (!d || isNaN(d.getTime())) return String(val || "");
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

// In-memory LRU cache for Coupon Redemption Report (TTL: 60 seconds)
const couponRedemptionCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getCache(key) {
  const entry = couponRedemptionCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    couponRedemptionCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (couponRedemptionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = couponRedemptionCache.keys().next().value;
    couponRedemptionCache.delete(oldestKey);
  }
  couponRedemptionCache.set(key, { data, timestamp: Date.now() });
}

function clearCouponRedemptionCache() {
  couponRedemptionCache.clear();
}

/**
 * Fetch Coupon Redemption Report data from BigQuery with server-side filters & pagination.
 */
async function fetchCouponRedemptionBigQuery({
  startDate,
  endDate,
  fromDate,
  toDate,
  regionQuery,
  routeQuery,
  customerCategoryQuery,
  customerCategory,
  customerType,
  staffType,
  customerName,
  staffName,
  queryText,
  page = 0,
  pageIndex,
  pageSize = 50,
  isExport = false,
} = {}) {
  const startTime = Date.now();
  const effectivePage = pageIndex !== undefined ? toInt(pageIndex, 0) : toInt(page, 0);
  const effectiveStartDate = startDate || fromDate;
  const effectiveEndDate = endDate || toDate;
  const effectiveCategory = customerCategoryQuery || customerCategory || customerType;
  const effectiveStaffName = customerName || staffName;

  const cacheKey = JSON.stringify({
    effectiveStartDate,
    effectiveEndDate,
    regionQuery,
    routeQuery,
    effectiveCategory,
    staffType,
    effectiveStaffName,
    queryText,
    effectivePage,
    pageSize,
    isExport,
  });

  if (!isExport) {
    const cached = getCache(cacheKey);
    if (cached) {
      console.log("⚡ [fetchCouponRedemptionBigQuery] Served from LRU Cache (0 MB / 0ms)");
      return cached;
    }
  }

  const limit = isExport ? 1000000 : Math.max(1, toInt(pageSize, 50));
  const offset = isExport ? 0 : effectivePage * limit;

  let dynamicFilters = "";
  const queryParams = {
    limit,
    offset,
  };

  // 1. DATE RANGE (bill_date partition pruning + timezone boundary)
  if (effectiveStartDate && effectiveEndDate) {
    const startStr = typeof effectiveStartDate === "string" && effectiveStartDate.length >= 10
      ? effectiveStartDate.slice(0, 10)
      : (() => {
          const s = toDateObj(effectiveStartDate);
          return s ? `${s.getFullYear()}-${pad2(s.getMonth() + 1)}-${pad2(s.getDate())}` : "";
        })();
    const endStr = typeof effectiveEndDate === "string" && effectiveEndDate.length >= 10
      ? effectiveEndDate.slice(0, 10)
      : (() => {
          const e = toDateObj(effectiveEndDate);
          return e ? `${e.getFullYear()}-${pad2(e.getMonth() + 1)}-${pad2(e.getDate())}` : "";
        })();

    if (startStr && endStr) {
      const startOfDay = `${startStr} 00:00:00`;
      const endOfDay = `${endStr} 23:59:59`;
      const startMillis = new Date(`${startStr}T00:00:00Z`).getTime() - (4 * 3600 * 1000);
      const endMillis = new Date(`${endStr}T23:59:59.999Z`).getTime() + (4 * 3600 * 1000);

      queryParams.startStr = startStr;
      queryParams.endStr = endStr;
      queryParams.startOfDay = startOfDay;
      queryParams.endOfDay = endOfDay;
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;

      dynamicFilters += ` AND bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startStr), INTERVAL 1 DAY) 
                                        AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endStr), INTERVAL 1 DAY)
                          AND (
                            (ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
                            OR (ADDED_BY_DATE_MILLIS >= @startMillis AND ADDED_BY_DATE_MILLIS <= @endMillis)
                          )`;
    }
  }

  // 2. ROUTE (CLUSTERED)
  if (routeQuery && routeQuery !== "Route" && routeQuery !== "All" && routeQuery.trim().length > 0) {
    dynamicFilters += " AND ROUTE_NUMBER = @routeQuery";
    queryParams.routeQuery = routeQuery.trim();
  }

  // 3. REGION (CLUSTERED)
  if (regionQuery && regionQuery !== "Region" && regionQuery !== "All" && regionQuery.trim().length > 0) {
    dynamicFilters += " AND REGION = @regionQuery";
    queryParams.regionQuery = regionQuery.trim();
  }

  // 4. CUSTOMER CATEGORY
  if (effectiveCategory && effectiveCategory !== "Customer Type" && effectiveCategory !== "Customer Category" && effectiveCategory !== "All" && effectiveCategory.trim().length > 0) {
    dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@effectiveCategory)";
    queryParams.effectiveCategory = effectiveCategory.trim();
  }

  // 5. STAFF TYPE
  if (staffType && staffType !== "Staff Type" && staffType !== "All" && staffType.trim().length > 0) {
    const cleanType = staffType.trim().toLowerCase();
    if (cleanType === "salesman" || cleanType === "sales man") {
      dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) IN ('salesman', 'sales man')";
    } else if (cleanType === "salesexecutive" || cleanType === "sales executive") {
      dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) IN ('salesexecutive', 'sales executive')";
    } else if (cleanType === "driver") {
      dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) = 'driver'";
    } else {
      dynamicFilters += " AND LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType)";
      queryParams.staffType = staffType.trim();
    }
  }

  // 6. CUSTOMER / STAFF NAME
  if (effectiveStaffName && effectiveStaffName.trim().length > 0) {
    dynamicFilters += " AND (LOWER(TRIM(CUSTOMER_NAME)) = @nameLower OR LOWER(TRIM(ADDED_BY_NAME)) = @nameLower)";
    queryParams.nameLower = effectiveStaffName.trim().toLowerCase();
  }

  // 7. SEARCH TEXT (SEARCH INDEX + Fallback substring)
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, BILL_ID, BILL_NUMBER, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
      OR LOWER(CUSTOMER_PHONE) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(ROUTE_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(JSON_QUERY(raw_data, '$.COUPON_DETAILS')) LIKE CONCAT('%', @cleanQuery, '%')
      OR document_id = @rawQuery
    )`;
    queryParams.searchIndexQuery = queryText.trim();
    queryParams.cleanQuery = cleanQuery;
    queryParams.rawQuery = queryText.trim();
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // Core BigQuery query on bills_search_live
  const query = `
    SELECT
      document_id,
      raw_data AS data,
      COUNT(1) OVER() AS total_count
    FROM ${T_BILLS}
    WHERE STATUS = 'COMPLETED'
      AND COUPON_COUNT > 0
      AND JSON_QUERY(raw_data, '$.COUPON_DETAILS') IS NOT NULL
      AND JSON_QUERY(raw_data, '$.COUPON_DETAILS') != '[]'
      ${dynamicFilters}
    ORDER BY ADDED_BY_DATE_MILLIS DESC
    ${paginationClause}
  `;

  const [job] = await bigquery.createQueryJob({ query, params: queryParams });
  const [rows] = await job.getQueryResults();

  const [metadata] = await job.getMetadata();
  const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
  const dataBytesProcessed = Number(queryStats.totalBytesProcessed || 0);
  const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);

  console.log(`🔍 [fetchCouponRedemptionBigQuery] Scanned: ${totalBytesProcessed_MB} MB | Rows: ${rows.length}`);

  const leafRedemptionMap = await getRedeemedLeafsMap();

  let totalCount = 0;
  const resultList = [];
  const startSerial = (effectivePage * limit) + 1;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (totalCount === 0 && row.total_count) {
      totalCount = Number(row.total_count) || 0;
    }
    if (!row.data) continue;
    try {
      const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
      const rawCoupons = Array.isArray(dataObj.COUPON_DETAILS) ? dataObj.COUPON_DETAILS : [];

      const rawBillId = String(dataObj.BILL_ID || row.document_id || "").trim();
      const cleanBillId = rawBillId.includes("_") ? rawBillId.split("_").pop() : rawBillId;

      // Extract redeemed leaf numbers from all possible sources
      const billLeafSet = new Set();
      if (Array.isArray(dataObj.REDEEMED_LEAF_NUMBERS)) {
        dataObj.REDEEMED_LEAF_NUMBERS.forEach((x) => x && billLeafSet.add(String(x).trim()));
      }
      if (Array.isArray(dataObj.LEAF_NUMBERS)) {
        dataObj.LEAF_NUMBERS.forEach((x) => x && billLeafSet.add(String(x).trim()));
      }
      if (dataObj.REDEEMED_LEAF_NUMBER) {
        billLeafSet.add(String(dataObj.REDEEMED_LEAF_NUMBER).trim());
      }
      if (leafRedemptionMap[rawBillId]) {
        leafRedemptionMap[rawBillId].forEach((x) => billLeafSet.add(x));
      }
      if (cleanBillId && leafRedemptionMap[cleanBillId]) {
        leafRedemptionMap[cleanBillId].forEach((x) => billLeafSet.add(x));
      }

      const allBillLeafs = Array.from(billLeafSet);
      const billLeafString = allBillLeafs.length > 0 ? allBillLeafs.join(", ") : "-";

      const coupons = rawCoupons.map((c) => {
        const cLeafSet = new Set();
        if (Array.isArray(c.leaf_numbers || c.leafNumbers)) {
          (c.leaf_numbers || c.leafNumbers).forEach((x) => x && cLeafSet.add(String(x).trim()));
        }
        if (c.leaf_number || c.leafNumber || c.leaf_barcode || c.leafBarcode) {
          cLeafSet.add(String(c.leaf_number || c.leafNumber || c.leaf_barcode || c.leafBarcode).trim());
        }
        const cLeafs = Array.from(cLeafSet);
        const cLeafStr = cLeafs.length > 0 ? cLeafs.join(", ") : (allBillLeafs.length > 0 ? billLeafString : "-");

        return {
          couponId: String(c.coupon_id || c.couponId || ""),
          couponName: String(c.coupon_name || c.couponName || ""),
          redeemedCount: toInt(c.redeemed_count || c.redeemedCount, 0),
          unitPrice: Number(c.leaf_price || c.leafPrice || c.unitPrice || 0),
          totalAmount: Number(c.total_amount || c.totalAmount || 0),
          redeemedLeafNumber: cLeafStr,
        };
      });

      let totalQty = 0;
      let totalAmount = 0;
      for (const c of coupons) {
        totalQty += c.redeemedCount;
        totalAmount += c.totalAmount;
      }

      let addedDateMs = Date.now();
      if (dataObj.ADDED_BY_DATE_MILLIS) {
        addedDateMs = Number(dataObj.ADDED_BY_DATE_MILLIS);
      } else if (dataObj.ADDED_BY_DATE) {
        const d = toDateObj(dataObj.ADDED_BY_DATE);
        if (d) addedDateMs = d.getTime();
      }

      resultList.push({
        serialNumber: startSerial + i,
        billId: rawBillId,
        region: String(dataObj.REGION || ""),
        route: Array.isArray(dataObj.ROUTE_NUMBER)
          ? dataObj.ROUTE_NUMBER.join(", ")
          : String(dataObj.ROUTE_NUMBER || ""),
        customerName: String(dataObj.CUSTOMER_NAME || ""),
        customerId: String(dataObj.CUSTOMER_ID || ""),
        customerCategory: String(dataObj.CUSTOMER_CATEGORY || ""),
        customerPhone: String(dataObj.CUSTOMER_PHONE || dataObj.PHONE_NUMBER || ""),
        saleDate: addedDateMs,
        totalCouponCount: totalQty,
        totalCouponAmount: totalAmount,
        redeemedLeafNumber: billLeafString,
        coupons,
      });
    } catch (e) {
      console.error("Error parsing redemption bill:", e);
    }
  }

  const totalPages = Math.ceil(totalCount / limit) || 1;
  const duration = Date.now() - startTime;

  const resultPayload = {
    success: true,
    list: resultList,
    currentPage: effectivePage,
    totalPages,
    docCount: totalCount,
    durationMs: duration,
  };

  if (!isExport) {
    setCache(cacheKey, resultPayload);
  }

  return resultPayload;
}

/**
 * Streaming Excel Download for Coupon Redemption Report
 */
async function downloadCouponRedemptionExcelBigQuery(req, res) {
  try {
    const params = { ...req.query, ...req.body, isExport: true };
    console.log("📥 [downloadCouponRedemptionExcelBigQuery] Generating Excel with params:", JSON.stringify(params));

    const result = await fetchCouponRedemptionBigQuery(params);
    const exportList = result.list || [];

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Coupon Redemption Report");

    sheet.addRow(["Coupon Redemption Report"]);
    sheet.addRow([]);

    // Extract unique coupons to build dynamic pivot columns
    const uniqueCoupons = new Set();
    exportList.forEach((item) => {
      item.coupons.forEach((c) => {
        const trimmed = (c.couponName || "").trim();
        if (trimmed) uniqueCoupons.add(trimmed);
      });
    });
    const sortedCoupons = Array.from(uniqueCoupons).sort((a, b) => a.localeCompare(b));

    const headers = [
      "Sl",
      "Added Date",
      "Region",
      "Route",
      "Customer Category",
      "Customer Name",
      "Customer ID",
      "Customer Phone",
      "Redeemed Leaf Number",
      ...sortedCoupons,
    ];

    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center" };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    });

    const rows = exportList.map((item, idx) => {
      const couponCountMap = {};
      item.coupons.forEach((c) => {
        const name = (c.couponName || "").trim();
        couponCountMap[name] = (couponCountMap[name] || 0) + c.redeemedCount;
      });

      const couponCells = sortedCoupons.map((cName) => {
        const count = couponCountMap[cName];
        return count !== undefined && count > 0 ? String(count) : "";
      });

      return [
        String(item.serialNumber || idx + 1),
        formatDate(item.saleDate),
        item.region || "",
        item.route || "",
        item.customerCategory || "",
        item.customerName || "",
        item.customerId || "",
        item.customerPhone || "",
        item.redeemedLeafNumber || "-",
        ...couponCells,
      ];
    });

    sheet.addRows(rows);

    headers.forEach((h, i) => {
      sheet.getColumn(i + 1).width = h === "Redeemed Leaf Number" ? 25 : 20;
    });

    const fileName = `coupon_redemption_report_${formatDate(new Date())}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
    console.log("✅ [downloadCouponRedemptionExcelBigQuery] Excel stream completed successfully.");
  } catch (err) {
    console.error("❌ [downloadCouponRedemptionExcelBigQuery] Error:", err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: err.message });
    }
  }
}

// HTTP handler wrappers for Express
async function fetchInitialCouponRedemptionHttp(req, res) {
  try {
    const params = { ...req.query, ...req.body, pageIndex: 0 };
    const result = await fetchCouponRedemptionBigQuery(params);
    return res.status(200).json(result);
  } catch (err) {
    console.error("Error in fetchInitialCouponRedemptionHttp:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

async function fetchCouponRedemptionAtPageHttp(req, res) {
  try {
    const params = { ...req.query, ...req.body };
    const result = await fetchCouponRedemptionBigQuery(params);
    return res.status(200).json(result);
  } catch (err) {
    console.error("Error in fetchCouponRedemptionAtPageHttp:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  fetchCouponRedemptionBigQuery,
  downloadCouponRedemptionExcelBigQuery,
  fetchInitialCouponRedemptionHttp,
  fetchCouponRedemptionAtPageHttp,
  clearCouponRedemptionCache,
};
