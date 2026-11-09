const { bigquery } = require("../bigquery");
const ExcelJS = require("exceljs");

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
  return `${day}/${month}/${year}`;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

// In-memory LRU cache for Coupon Customers Report (TTL: 60 seconds)
const couponCustomersCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getCache(key) {
  const entry = couponCustomersCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    couponCustomersCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (couponCustomersCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = couponCustomersCache.keys().next().value;
    couponCustomersCache.delete(oldestKey);
  }
  couponCustomersCache.set(key, { data, timestamp: Date.now() });
}

function clearCouponCustomersCache() {
  couponCustomersCache.clear();
}

/**
 * Fetch Coupon Customers Report data from BigQuery with server-side filters & pagination.
 */
async function fetchCouponCustomersBigQuery({
  startDate,
  endDate,
  fromDate,
  toDate,
  regionQuery,
  routeQuery,
  customerCategoryQuery,
  customerCategory,
  customerType,
  serviceDayQuery,
  serviceDay,
  staffType,
  customerName,
  staffName,
  couponNameQuery,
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
  const effectiveServiceDay = serviceDayQuery || serviceDay;
  const effectiveStaffName = customerName || staffName;

  const cacheKey = JSON.stringify({
    effectiveStartDate,
    effectiveEndDate,
    regionQuery,
    routeQuery,
    effectiveCategory,
    effectiveServiceDay,
    staffType,
    effectiveStaffName,
    couponNameQuery,
    queryText,
    effectivePage,
    pageSize,
    isExport,
  });

  if (!isExport) {
    const cached = getCache(cacheKey);
    if (cached) {
      console.log("⚡ [fetchCouponCustomersBigQuery] Served from LRU Cache (0 MB / 0ms)");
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

  // 4. CUSTOMER CATEGORY / TYPE
  if (effectiveCategory && effectiveCategory !== "Customer Type" && effectiveCategory !== "Customer Category" && effectiveCategory !== "All" && effectiveCategory.trim().length > 0) {
    dynamicFilters += " AND LOWER(CUSTOMER_CATEGORY) = LOWER(@effectiveCategory)";
    queryParams.effectiveCategory = effectiveCategory.trim();
  }

  // 5. SERVICE DAY
  if (effectiveServiceDay && effectiveServiceDay !== "Service Day" && effectiveServiceDay !== "All" && effectiveServiceDay.trim().length > 0) {
    dynamicFilters += " AND @effectiveServiceDay IN UNNEST(DELIVERY_DAY)";
    queryParams.effectiveServiceDay = effectiveServiceDay.trim();
  }

  // 6. STAFF TYPE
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

  // 7. CUSTOMER / STAFF NAME
  if (effectiveStaffName && effectiveStaffName.trim().length > 0) {
    dynamicFilters += " AND (LOWER(TRIM(CUSTOMER_NAME)) = @nameLower OR LOWER(TRIM(ADDED_BY_NAME)) = @nameLower)";
    queryParams.nameLower = effectiveStaffName.trim().toLowerCase();
  }

  // 8. COUPON NAME FILTER
  if (couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery !== "All" && couponNameQuery.trim().length > 0) {
    dynamicFilters += " AND LOWER(JSON_QUERY(raw_data, '$.COUPON_DATA')) LIKE @couponNamePattern";
    queryParams.couponNamePattern = `%${couponNameQuery.trim().toLowerCase()}%`;
  }

  // 9. SEARCH TEXT (SEARCH INDEX + Fallback substring)
  if (queryText && queryText.trim().length > 0) {
    const cleanQuery = queryText.trim().toLowerCase();
    dynamicFilters += ` AND (
      SEARCH((CUSTOMER_NAME, CUSTOMER_PHONE, CUSTOMER_CODE, CUSTOMER_ID, BILL_ID, BILL_NUMBER, BUILDING_NAME, ADDED_BY_NAME), @searchIndexQuery)
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT(@cleanQuery, '%')
      OR CUSTOMER_NAME_LOWERCASE LIKE CONCAT('% ', @cleanQuery, '%')
      OR LOWER(CUSTOMER_PHONE) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(ROUTE_NUMBER) LIKE CONCAT('%', @cleanQuery, '%')
      OR LOWER(JSON_QUERY(raw_data, '$.COUPON_DATA')) LIKE CONCAT('%', @cleanQuery, '%')
      OR document_id = @rawQuery
    )`;
    queryParams.searchIndexQuery = queryText.trim();
    queryParams.cleanQuery = cleanQuery;
    queryParams.rawQuery = queryText.trim();
  }

  const paginationClause = isExport ? "" : "LIMIT @limit OFFSET @offset";

  // Core BigQuery Query with single-pass total counting
  const query = `
    SELECT
      document_id,
      raw_data AS data,
      COUNT(1) OVER() AS total_count
    FROM ${T_BILLS}
    WHERE STATUS = 'COMPLETED'
      AND JSON_QUERY(raw_data, '$.COUPON_DATA') IS NOT NULL
      AND JSON_QUERY(raw_data, '$.COUPON_DATA') != '{}'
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

  console.log(`🔍 [fetchCouponCustomersBigQuery] Scanned: ${totalBytesProcessed_MB} MB | Rows: ${rows.length}`);

  let totalCount = 0;
  const rawCouponList = [];

  for (const row of rows) {
    if (totalCount === 0 && row.total_count) {
      totalCount = Number(row.total_count) || 0;
    }
    if (!row.data) continue;
    try {
      const dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
      const couponData = dataObj.COUPON_DATA;
      if (!couponData || typeof couponData !== "object" || Object.keys(couponData).length === 0) {
        continue;
      }

      const billId = String(dataObj.BILL_ID || row.document_id || "");
      let addedDateMs = Date.now();
      if (dataObj.ADDED_BY_DATE_MILLIS) {
        addedDateMs = Number(dataObj.ADDED_BY_DATE_MILLIS);
      } else if (dataObj.ADDED_BY_DATE) {
        const d = toDateObj(dataObj.ADDED_BY_DATE);
        if (d) addedDateMs = d.getTime();
      }

      const regionId = String(dataObj.REGION_ID || "");
      const regionName = String(dataObj.REGION || "");
      const route = String(dataObj.ROUTE_NUMBER || "");
      const customerId = String(dataObj.CUSTOMER_ID || "");
      const customerName = String(dataObj.CUSTOMER_NAME || "");
      const customerPhone = String(dataObj.CUSTOMER_PHONE || dataObj.PHONE_NUMBER || "");
      const customerCategory = String(dataObj.CUSTOMER_CATEGORY || "");
      const deliveryDay = Array.isArray(dataObj.DELIVERY_DAY) ? dataObj.DELIVERY_DAY : [];
      const dsrBottles = toInt(dataObj.DSR_BOTTLES, 0);

      const targetCoupon = couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery !== "All"
        ? couponNameQuery.trim().toLowerCase()
        : null;

      for (const [key, entry] of Object.entries(couponData)) {
        if (!entry || typeof entry !== "object") continue;
        const name = String(entry.NAME || key || "");
        if (targetCoupon && name.trim().toLowerCase() !== targetCoupon) {
          continue;
        }

        rawCouponList.push({
          billId,
          addedDate: addedDateMs,
          regionId,
          regionName,
          route,
          customerId,
          customerName,
          customerPhone,
          customerCategory,
          deliveryDay,
          dsrBottles,
          totalCouponBooks: 0,
          couponId: String(entry.COUPON_ID || entry.PRODUCT_ID || ""),
          couponName: name,
        });
      }
    } catch (e) {
      console.error("Error expanding coupon bill:", e);
    }
  }

  // Sort by addedDate descending
  rawCouponList.sort((a, b) => b.addedDate - a.addedDate);

  // Group by customer to compute isFirstForCustomer, totalCouponBooks, serialNo
  const grouped = new Map();
  for (const item of rawCouponList) {
    if (!grouped.has(item.customerId)) {
      grouped.set(item.customerId, []);
    }
    grouped.get(item.customerId).push(item);
  }

  const finalList = [];
  let startingSerialNo = (effectivePage * limit) + 1;

  for (const [, coupons] of grouped.entries()) {
    const totalCoupons = coupons.length;
    for (let i = 0; i < coupons.length; i++) {
      const item = coupons[i];
      item.serialNo = startingSerialNo;
      item.isFirstForCustomer = i === 0;
      item.totalCouponBooks = i === 0 ? totalCoupons : 0;
      finalList.push(item);
    }
    startingSerialNo++;
  }

  const totalPages = Math.ceil(totalCount / limit) || 1;
  const duration = Date.now() - startTime;

  const resultPayload = {
    success: true,
    isUsingAlgolia: false,
    list: finalList,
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
 * Streaming Excel Download for Coupon Customers Report
 */
async function downloadCouponCustomersExcelBigQuery(req, res) {
  try {
    const params = { ...req.query, ...req.body, isExport: true };
    console.log("📥 [downloadCouponCustomersExcelBigQuery] Generating Excel with params:", JSON.stringify(params));

    const result = await fetchCouponCustomersBigQuery(params);
    const exportList = result.list || [];

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Coupon Customers Report");

    const headers = [
      "SL",
      "Date",
      "Region",
      "Route",
      "Coupon Name",
      "Total Coupon Books",
      "Customer Type",
      "Customer Name",
      "Customer ID",
      "Phone Number",
      "Service Day",
      "DSR Bottles",
    ];

    sheet.getCell("A1").value = "Coupon Customers Report";
    sheet.getCell("A1").font = { bold: true, size: 14 };

    sheet.getCell("A2").value = `Generated Date: ${formatDate(new Date())}`;
    sheet.getCell("A2").font = { bold: true };

    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center" };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    });

    const rows = exportList.map((c, idx) => [
      c.isFirstForCustomer ? String(c.serialNo || idx + 1) : "",
      c.isFirstForCustomer ? formatDate(c.addedDate) : "",
      c.isFirstForCustomer ? (c.regionName || "") : "",
      c.isFirstForCustomer ? (c.route || "") : "",
      c.couponName || "",
      c.isFirstForCustomer ? (c.totalCouponBooks ? String(c.totalCouponBooks) : "") : "",
      c.isFirstForCustomer ? (c.customerCategory || "") : "",
      c.isFirstForCustomer ? (c.customerName || "") : "",
      c.isFirstForCustomer ? (c.customerId || "") : "",
      c.isFirstForCustomer ? (c.customerPhone || "") : "",
      c.isFirstForCustomer ? (Array.isArray(c.deliveryDay) ? c.deliveryDay.join(", ") : String(c.deliveryDay || "")) : "",
      c.isFirstForCustomer ? (c.dsrBottles !== undefined ? String(c.dsrBottles) : "") : "",
    ]);

    sheet.addRows(rows);

    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = 20;
    });

    const fileName = `coupon_customers_report_${formatDate(new Date()).replace(/\//g, "-")}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
    console.log("✅ [downloadCouponCustomersExcelBigQuery] Excel stream completed successfully.");
  } catch (err) {
    console.error("❌ [downloadCouponCustomersExcelBigQuery] Error:", err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: err.message });
    }
  }
}

// HTTP handler wrappers for Express
async function fetchInitialCouponCustomersHttp(req, res) {
  try {
    const params = { ...req.query, ...req.body, pageIndex: 0 };
    const result = await fetchCouponCustomersBigQuery(params);
    return res.status(200).json(result);
  } catch (err) {
    console.error("Error in fetchInitialCouponCustomersHttp:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

async function fetchCouponCustomerAtPageHttp(req, res) {
  try {
    const params = { ...req.query, ...req.body };
    const result = await fetchCouponCustomersBigQuery(params);
    return res.status(200).json(result);
  } catch (err) {
    console.error("Error in fetchCouponCustomerAtPageHttp:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  fetchCouponCustomersBigQuery,
  downloadCouponCustomersExcelBigQuery,
  fetchInitialCouponCustomersHttp,
  fetchCouponCustomerAtPageHttp,
  clearCouponCustomersCache,
};
