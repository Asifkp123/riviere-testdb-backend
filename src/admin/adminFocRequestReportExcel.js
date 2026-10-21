const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('../firebase');
const { fetchFocRequestReportBigQuery } = require('./fetchFocRequestReportBigQuery');

const router = express.Router();
const db = admin.db || admin.firestore();

// ---------------- HELPER FUNCTIONS ----------------

function parseDate(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (val.toDate && typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (typeof val === 'object') {
    const sec = val._seconds !== undefined ? val._seconds : (val.seconds !== undefined ? val.seconds : null);
    if (sec !== null) {
      return new Date(sec * 1000);
    }
    const millis = val.millisecondsSinceEpoch || val._milliseconds;
    if (millis !== undefined) {
      return new Date(millis);
    }
  }
  if (typeof val === 'number') {
    return new Date(val < 10000000000 ? val * 1000 : val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === 'null' || trimmed === 'undefined' || trimmed === '[object Object]') {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      return new Date(n < 10000000000 ? n * 1000 : n);
    }
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function formatDateTime(val) {
  const d = parseDate(val);
  if (!d) {
    if (!val) return '-';
    if (typeof val === 'object') return '-';
    const s = String(val).trim();
    if (!s || s === 'null' || s === 'undefined' || s === '[object Object]' || s === '—') return '-';
    return s;
  }
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  let hour = d.getHours();
  const period = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  const hourStr = String(hour).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hourStr}:${minute} ${period}`;
}

function cleanValue(val, fallback = '-') {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'object') {
    if (Array.isArray(val)) {
      const filtered = val.map((v) => cleanValue(v, '')).filter(Boolean);
      return filtered.length > 0 ? filtered.join(', ') : fallback;
    }
    if (val._seconds !== undefined || val.seconds !== undefined || typeof val.toDate === 'function') {
      return formatDateTime(val);
    }
    const strCandidate = val.name || val.NAME || val.title || val.TITLE || val.value || val.label || '';
    if (strCandidate) {
      const trimmed = String(strCandidate).trim();
      return trimmed && trimmed !== 'null' && trimmed !== 'undefined' ? trimmed : fallback;
    }
    return fallback;
  }
  const s = String(val).trim();
  if (!s || s === 'null' || s === 'undefined' || s === '[object Object]' || s === '—') {
    return fallback;
  }
  return s;
}

function extractFirstNonEmpty(values) {
  for (const v of values) {
    if (v !== undefined && v !== null) {
      if (typeof v === 'object') {
        const strCandidate = v.name || v.NAME || v.title || v.TITLE || v.value || v.label || '';
        if (strCandidate) {
          const trimmed = String(strCandidate).trim();
          if (trimmed && trimmed !== 'null' && trimmed !== 'undefined' && trimmed !== '[object Object]') {
            return trimmed;
          }
        }
        continue;
      }
      const str = String(v).trim();
      if (str && str !== 'null' && str !== 'undefined' && str !== '[object Object]' && str !== '—') {
        return str;
      }
    }
  }
  return '-';
}

function isAllOrIgnored(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === '' ||
    s === 'all' ||
    s === 'region' ||
    s === 'route' ||
    s === 'routes' ||
    s === 'staff' ||
    s === 'staff type' ||
    s === 'null' ||
    s === 'undefined'
  );
}

// Fallback direct Firestore fetch if BigQuery is unavailable
async function fetchFocRequestReportFirestore(params = {}) {
  const {
    type = 'FOC',
    status = 'ALL',
    region,
    regionQuery,
    regionId,
    route,
    routeQuery,
    routeNumber,
    staffType,
    staffTypeQuery,
    staffName,
    staff,
    staffQuery,
    startDate,
    fromDate,
    endDate,
    toDate,
    searchText,
    queryText,
  } = params;

  const reqType = String(type || 'FOC').trim().toUpperCase().replace(/\s+/g, '_');
  let collectionName = 'FOC_REQUESTS';
  if (reqType === 'MARKETING_FOC' || reqType === 'MFOC') {
    collectionName = 'MARKETING_FOC_REQUESTS';
  } else if (reqType === 'PET_BOTTLE_FOC' || reqType === 'PETBOTTLE_FOC') {
    collectionName = 'PETBOTTLE_FOC_REQUESTS';
  }

  const snapshot = await db.collection(collectionName).get();
  const targetRegion = region || regionQuery || regionId;
  const targetRoute = route || routeQuery || routeNumber;
  const targetStaffType = staffType || staffTypeQuery;
  const targetStaffName = staffName || staff || staffQuery;
  const searchLower = (searchText || queryText || '').trim().toLowerCase();

  const effectiveStart = startDate || fromDate;
  const effectiveEnd = endDate || toDate;
  const fromDt = effectiveStart ? new Date(effectiveStart) : null;
  let toDt = effectiveEnd ? new Date(effectiveEnd) : null;
  if (toDt) toDt.setHours(23, 59, 59, 999);

  const list = [];

  snapshot.forEach((doc) => {
    const data = doc.data() || {};
    data.id = doc.id;

    // Region filter
    if (!isAllOrIgnored(targetRegion)) {
      const docRegion = String(data.REGION || data.REGION_NAME || data.REGION_ID || data.region || '').trim().toLowerCase();
      if (docRegion !== String(targetRegion).trim().toLowerCase()) return;
    }

    // Route filter
    if (!isAllOrIgnored(targetRoute)) {
      const docRoute = String(data.ROUTE_NUMBER || data.ROUTE || data.route || '').trim().toLowerCase();
      if (docRoute !== String(targetRoute).trim().toLowerCase()) return;
    }

    // Staff Type filter
    if (!isAllOrIgnored(targetStaffType)) {
      const docStaffType = String(
        data.STAFF_TYPE ||
        data.ADDED_ADMIN_TYPE ||
        data.ADDED_BY_JOBROLE ||
        data.DED_ADMIN_TYPE ||
        data.ADDED_BY_DESIGNATION ||
        data.ROLE ||
        data.STAFF_ROLE ||
        data.DESIGNATION ||
        ''
      ).trim().toUpperCase();
      const targetUpper = String(targetStaffType).trim().toUpperCase();
      if (targetUpper === 'SALES MAN' || targetUpper === 'SALESMAN') {
        if (!['SALES MAN', 'SALESMAN'].includes(docStaffType)) return;
      } else if (targetUpper === 'SALES EXECUTIVE' || targetUpper === 'SALESEXECUTIVE') {
        if (!['SALES EXECUTIVE', 'SALESEXECUTIVE', 'SALES EXEC', 'SE'].includes(docStaffType)) return;
      } else if (targetUpper === 'DRIVER') {
        if (docStaffType !== 'DRIVER') return;
      } else if (targetUpper === 'CUSTOMER CARE') {
        if (!['CUSTOMER CARE', 'CUSTOMER CARE AGENT', 'CUSTOMER CARE MANAGER', 'CUSTOMER SUPPORT', 'CC', 'CCA', 'CCM'].includes(docStaffType)) return;
      } else {
        if (docStaffType !== targetUpper) return;
      }
    }

    // Staff Name filter
    if (!isAllOrIgnored(targetStaffName)) {
      const docStaffName = String(
        data.ADDED_BY_NAME ||
        data.STAFF_NAME ||
        data.STAFF ||
        data.ADDED_BY ||
        data.ADDED_STAFF_NAME ||
        data.addedByName ||
        ''
      ).trim().toLowerCase();
      if (docStaffName !== String(targetStaffName).trim().toLowerCase()) return;
    }

    // Date range filter
    const addedDate = parseDate(data.ADDED_DATE || data.ADDED_DATE_MILLI || data.REQUESTED_TIME || data.ADDED_BY_DATE);
    if (fromDt && addedDate && addedDate < fromDt) return;
    if (toDt && addedDate && addedDate > toDt) return;

    // Status filter
    const itemStatus = String(data.STATUS || data.status || 'PENDING').toUpperCase();
    if (!isAllOrIgnored(status) && status.toUpperCase() !== 'ALL' && itemStatus !== status.toUpperCase()) {
      return;
    }

    // Customer code & id
    const rawCode = String(data.CUSTOMER_CODE || '').trim();
    const rawId = String(data.CUSTOMER_ID || data.id || '').trim();
    data.CUSTOMER_CODE = rawCode && rawCode !== 'null' ? rawCode : rawId;
    data.CUSTOMER_ID = rawId && rawId !== 'null' ? rawId : data.CUSTOMER_CODE;

    if (searchLower) {
      const cName = String(data.CUSTOMER_NAME || '').toLowerCase();
      const cCode = String(data.CUSTOMER_CODE || '').toLowerCase();
      const cPhone = String(data.CUSTOMER_PHONE || data.WHATSAPP_NUMBER || '').toLowerCase();
      const aName = String(data.ADDED_BY_NAME || '').toLowerCase();
      if (!cName.includes(searchLower) && !cCode.includes(searchLower) && !cPhone.includes(searchLower) && !aName.includes(searchLower)) {
        return;
      }
    }

    list.push(data);
  });

  return list;
}

// ---------------- MAIN EXCEL GENERATION HANDLER ----------------

async function generateFocRequestReportExcel(req, res) {
  console.log('📥 [FOC EXCEL ROUTE HIT]', JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [FOC EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      type = 'FOC',
      status = 'ALL',
      region,
      regionQuery,
      regionId,
      route,
      routeQuery,
      routeNumber,
      staffType,
      staffTypeQuery,
      staffName,
      staff,
      staffQuery,
      startDate,
      fromDate,
      endDate,
      toDate,
      searchText,
      queryText,
      searchTerm,
    } = req.query;

    const reqType = String(type || 'FOC').trim().toUpperCase().replace(/\s+/g, '_');
    const isPetBottle = reqType === 'PET_BOTTLE_FOC' || reqType === 'PETBOTTLE_FOC' || reqType === 'PETBOTTLE_FOC_REQUESTS' || reqType === 'PETBOTTLE_MFOC';
    const statusUpper = String(status || 'ALL').trim().toUpperCase();
    const isApproved = statusUpper === 'APPROVED';
    const isRejected = statusUpper === 'REJECTED';
    const isPending = statusUpper === 'PENDING';
    const isAll = statusUpper === 'ALL' || !statusUpper;

    let exportList = [];

    // 1. Fetch matching data via BigQuery (unpaginated using isExport: true)
    try {
      const bqResult = await fetchFocRequestReportBigQuery({
        type: reqType,
        status: statusUpper,
        region: region || regionQuery || regionId,
        route: route || routeQuery || routeNumber,
        staffType: staffType || staffTypeQuery,
        staffName: staffName || staff || staffQuery,
        startDate: startDate || fromDate,
        endDate: endDate || toDate,
        searchText: searchText || queryText || searchTerm,
        isExport: true,
      });

      if (bqResult && Array.isArray(bqResult.data)) {
        exportList = bqResult.data;
      }
    } catch (bqErr) {
      console.warn('⚠️ BigQuery fetch failed in adminFocRequestReportExcel, falling back to direct Firestore:', bqErr.message);
      exportList = await fetchFocRequestReportFirestore(req.query);
    }
    console.log(`📊 [FOC EXCEL] data rows: ${exportList.length}`);
    const tBuild = Date.now();

    // 2. Sheet title
    let sheetTitle = 'FOC Requests';
    if (reqType === 'MARKETING_FOC' || reqType === 'MFOC') {
      sheetTitle = 'Marketing FOC Requests';
    } else if (isPetBottle) {
      sheetTitle = 'Pet Bottle FOC Requests';
    }

    // 3. Headers
    const staffHeaderName = isRejected
      ? 'Rejected Staff Name'
      : isApproved
      ? 'Approved Staff Name'
      : 'Approved / Rejected Staff Name';

    const staffDateTimeHeaderName = isRejected
      ? 'Rejected Date & Time'
      : isApproved
      ? 'Approved Date & Time'
      : 'Approved / Rejected Date & Time';

    const columns = [
      { header: 'SL', key: 'sl', width: 8 },
      { header: 'Customer ID', key: 'customerCode', width: 18 },
      { header: 'Customer', key: 'customerName', width: 26 },
      { header: 'Phone', key: 'phone', width: 18 },
      { header: 'Region', key: 'region', width: 18 },
      { header: 'Route', key: 'route', width: 14 },
    ];

    if (isPetBottle) {
      columns.push({ header: 'Product', key: 'product', width: 28 });
      columns.push({ header: 'FOC Qty', key: 'focQty', width: 12 });
    } else {
      columns.push({ header: 'Bottles', key: 'bottles', width: 12 });
    }

    columns.push({ header: 'Added By', key: 'addedBy', width: 22 });
    columns.push({ header: 'Date', key: 'date', width: 22 });

    if (isApproved || isAll) {
      columns.push({ header: 'Approved Price', key: 'approvedPrice', width: 16 });
    }

    if (!isPending) {
      columns.push({ header: staffHeaderName, key: 'staffName', width: 24 });
      columns.push({ header: staffDateTimeHeaderName, key: 'staffDateTime', width: 22 });
    }

    columns.push({ header: 'Status', key: 'status', width: 14 });

    // 4. Response headers
    const cleanType = reqType.toLowerCase().replace('petbottle', 'pet_bottle');
    const cleanStatus = statusUpper.toLowerCase();
    const isGM = (req.originalUrl || req.url || '').includes('general-manager') || (req.originalUrl || req.url || '').includes('/gm/');
    const prefix = isGM ? 'foc_report_gm' : 'foc_report_admin';
    const fileName = `${prefix}_${cleanType}_${cleanStatus}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName}"`
    );

    // 5. STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = 'Riviere';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet(sheetTitle, {
      views: [{ showGridLines: true }],
    });

    // Column-level style for data cells (font + white fill + border + alignment by column)
    const dataBorder = {
      top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
    };
    const whiteFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    const stripeFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };
    const centerKeys = ['sl', 'date', 'route', 'status', 'staffDateTime', 'bottles', 'focQty'];
    const rightKeys = ['approvedPrice'];

    sheet.columns = columns.map((c) => {
      let horizontal = 'left';
      if (centerKeys.includes(c.key)) horizontal = 'center';
      else if (rightKeys.includes(c.key)) horizontal = 'right';
      return {
        width: c.width,
        style: {
          font: { name: 'Calibri', size: 10, color: { argb: 'FF1F2937' } },
          fill: whiteFill,
          border: dataBorder,
          alignment: { horizontal, vertical: 'middle' },
        },
      };
    });

    // Header row (row 1), Riviere brand color
    const headerRow = sheet.getRow(1);
    headerRow.height = 28;
    columns.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = c.header;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF304BA5' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF253B82' } },
        bottom: { style: 'medium', color: { argb: 'FF1C2C63' } },
        left: { style: 'thin', color: { argb: 'FF253B82' } },
        right: { style: 'thin', color: { argb: 'FF253B82' } },
      };
    });
    headerRow.commit();

    // Same cleanup as the old per-cell loop
    const sanitize = (v) => {
      if (v === undefined || v === null) return v;
      if (typeof v === 'object' && !(v instanceof Date)) return '-';
      if (typeof v === 'string') {
        const s = v.trim();
        if (s === '[object Object]' || s === '—' || s === 'null' || s === 'undefined') {
          return '-';
        }
      }
      return v;
    };

    // 6. Data rows (start row 2)
    for (let index = 0; index < exportList.length; index++) {
      const item = exportList[index];

      const itemStatus = cleanValue(item.STATUS || item.status, 'PENDING').toUpperCase();
      const customerCode = cleanValue(item.displayCustomerId || item.CUSTOMER_CODE || item.CUSTOMER_ID || item.id, '-');
      const customerName = cleanValue(item.CUSTOMER_NAME || item.customerName, '-');
      const phone = cleanValue(item.CUSTOMER_PHONE || item.WHATSAPP_NUMBER || item.PHONE_NUMBER, '-');
      const regionName = cleanValue(item.REGION || item.REGION_NAME || item.region, '-');
      const routeNo = cleanValue(item.ROUTE_NUMBER || item.ROUTE || item.route, '-');
      const addedByName = cleanValue(item.ADDED_BY_NAME || item.addedByName, '-');

      const rawAddedDate = item.ADDED_DATE || item.addedDate || item.ADDED_DATE_MILLI || item.REQUESTED_TIME;
      const dateStr = formatDateTime(rawAddedDate);

      const appByName = extractFirstNonEmpty([
        item.APPROVED_BY_NAME,
        item.approvedByName,
        item.APPROVED_REJECTED_BY_NAME,
        item.AUTHORITY_NAME,
        item.APPROVED_BY,
        item.REJECTED_BY_NAME,
        item.rejectedByName,
        item.REJECTED_BY,
      ]);

      const rawAppDate = item.APPROVED_DATE || item.approvedDate || item.APPROVED_TIME || item.APPROVED_REJECTED_DATE || item.REJECTED_DATE || item.rejectedDate || item.REJECTED_TIME;
      const appDateStr = rawAppDate ? formatDateTime(rawAppDate) : '-';

      const rawAppPrice = item.APPROVED_PRICE || item.approvedPrice || item.APPROVED_AMOUNT || item.CUSTOMER_PRICE || item.price;
      const approvedPrice = rawAppPrice && !isNaN(Number(rawAppPrice)) ? Number(rawAppPrice).toFixed(2) : (rawAppPrice ? cleanValue(rawAppPrice, '0.00') : '0.00');

      const rowData = {
        sl: index + 1,
        customerCode,
        customerName,
        phone,
        region: regionName,
        route: routeNo,
        addedBy: addedByName,
        date: dateStr,
        status: itemStatus,
      };

      if (isPetBottle) {
        const rawProducts = item.PET_BOTTLE_PRODUCTS || item.petBottleProducts || {};
        let productValues = [];
        if (Array.isArray(rawProducts)) {
          productValues = rawProducts;
        } else if (typeof rawProducts === 'object' && rawProducts !== null) {
          productValues = Object.values(rawProducts);
        }

        const pNames = productValues
          .map((p) => {
            if (!p) return '';
            if (typeof p === 'string') return p;
            return p.NAME || p.PRODUCT_NAME || p.name || p.productName || '';
          })
          .filter(Boolean)
          .join(', ');

        const totalQty = productValues.reduce((sum, p) => {
          if (!p) return sum;
          const q = typeof p === 'object' ? (p.FOC_QUANTITY || p.quantity || p.QTY || p.qty || 0) : 0;
          return sum + (Number(q) || 0);
        }, 0);

        rowData.product = pNames || '-';
        rowData.focQty = totalQty;
      } else {
        rowData.bottles = Number(item.NUMBER_OF_BOTTLES || item.numberOfBottles || 0) || 0;
      }

      if (isApproved || isAll) {
        rowData.approvedPrice = itemStatus === 'APPROVED' ? approvedPrice : '-';
      }

      if (!isPending) {
        rowData.staffName = appByName;
        rowData.staffDateTime = appDateStr;
      }

      const row = sheet.getRow(2 + index);
      row.height = 22;
      row.values = columns.map((c) => sanitize(rowData[c.key]));

      // Zebra stripe: odd-index rows get the light grey fill (even rows stay white)
      if (index % 2 === 1) {
        for (let c = 1; c <= columns.length; c++) {
          row.getCell(c).fill = stripeFill;
        }
      }
      row.commit();

      if (index > 0 && index % 5000 === 0) {
        console.log(`✍️ [FOC EXCEL] written ${index}/${exportList.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    // Handle empty results gracefully
    if (exportList.length === 0) {
      const emptyData = {
        sl: '-',
        customerCode: 'No matching records found',
        customerName: '-',
        phone: '-',
        region: '-',
        route: '-',
        addedBy: '-',
        date: '-',
        status: '-',
      };
      const emptyRow = sheet.getRow(2);
      emptyRow.height = 24;
      emptyRow.values = columns.map((c) => emptyData[c.key]);
      emptyRow.eachCell((cell) => {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.font = { italic: true, color: { argb: 'FF6B7280' } };
      });
      emptyRow.commit();
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [FOC EXCEL] DONE rows=${exportList.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error('❌ [FOC EXCEL ERROR] FOC Request Report Excel:', error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message || 'Failed to generate FOC Request Report Excel' });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
}

// Register router endpoints
router.get('/excel', generateFocRequestReportExcel);
router.get('/foc-request-report-bigquery/excel', generateFocRequestReportExcel);
router.get('/foc-report/excel-direct', generateFocRequestReportExcel);
router.get('/foc-request-report/excel', generateFocRequestReportExcel);

module.exports = router;
module.exports.generateFocRequestReportExcel = generateFocRequestReportExcel;
module.exports.adminFocRequestReportExcel = router;
