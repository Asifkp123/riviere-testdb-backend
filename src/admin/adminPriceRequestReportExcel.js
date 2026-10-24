const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('../firebase');
const { fetchPriceRequestReportBigQuery } = require('./fetchPriceRequestReportBigQuery');

const router = express.Router();
const db = admin.db || admin.firestore();

// In-memory cache for resolved staff names to optimize performance
const staffNameCache = new Map();

// ---------------- HELPER FUNCTIONS ----------------

/**
 * Parse any date/timestamp representation into a valid JavaScript Date
 */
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
      return new Date(Number(millis));
    }
  }
  if (typeof val === 'number') {
    return new Date(val < 10000000000 ? val * 1000 : val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === 'null' || trimmed === 'undefined' || trimmed === '[object Object]' || trimmed.toLowerCase() === 'not found') {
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

/**
 * Format a date object/string into 'dd/MM/yyyy hh:mm a' matching Flutter UI
 */
function formatDateTime(val) {
  const d = parseDate(val);
  if (!d) {
    return '-';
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

/**
 * Sanitize cell value: never return 'Not Found', '[object Object]', 'null', etc.
 */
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
      return trimmed && trimmed !== 'null' && trimmed !== 'undefined' && trimmed !== '[object Object]' && trimmed.toLowerCase() !== 'not found'
        ? trimmed
        : fallback;
    }
    return fallback;
  }
  const s = String(val).trim();
  if (!s || s === 'null' || s === 'undefined' || s === '[object Object]' || s === '—' || s.toLowerCase() === 'not found') {
    return fallback;
  }
  return s;
}

/**
 * Returns true if a string looks like a system/staff/user ID rather than a human staff name
 */
function isPossibleStaffId(str) {
  if (!str) return false;
  const s = String(str).trim();
  if (!s) return false;
  // All digits of length >= 6 (like 1775451296150)
  if (/^\d{6,}$/.test(s)) return true;
  // Begins with common id prefixes followed by digits
  if (/^(staff|admin|user|emp)[_-]?\d+/i.test(s)) return true;
  return false;
}

/**
 * Extract the first non-empty valid string from a list of candidates
 */
function extractFirstNonEmpty(values) {
  for (const v of values) {
    if (v !== undefined && v !== null) {
      if (typeof v === 'object') {
        const strCandidate = v.name || v.NAME || v.title || v.TITLE || v.value || v.label || '';
        if (strCandidate) {
          const trimmed = String(strCandidate).trim();
          if (trimmed && trimmed !== 'null' && trimmed !== 'undefined' && trimmed !== '[object Object]' && trimmed !== '—' && trimmed.toLowerCase() !== 'not found') {
            return trimmed;
          }
        }
        continue;
      }
      const str = String(v).trim();
      if (str && str !== 'null' && str !== 'undefined' && str !== '[object Object]' && str !== '—' && str.toLowerCase() !== 'not found') {
        return str;
      }
    }
  }
  return '';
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

/**
 * Helper to safely extract productData for Pet Bottle requests
 */
function getProductData(item) {
  if (item.productData && typeof item.productData === 'object') return item.productData;
  const productsMap = item.PRODUCTS || item.products;
  if (productsMap && typeof productsMap === 'object') {
    const key = item.productKey || Object.keys(productsMap)[0];
    if (key && productsMap[key]) return productsMap[key];
  }
  return {};
}

/**
 * Extract name and ID candidate fields for an item
 */
function extractStaffNameAndIdCandidates(item) {
  const pData = getProductData(item);
  const nameCandidates = [
    pData.APPROVED_BY_NAME,
    pData.APPROVED_REJECTED_BY_NAME,
    pData.APPROVED_BY,
    pData.AUTHORITY_NAME,
    pData.REJECTED_BY_NAME,
    pData.REJECTED_BY,
    item.APPROVED_BY_NAME,
    item.approvedByName,
    item.APPROVED_REJECTED_BY_NAME,
    item.AUTHORITY_NAME,
    item.APPROVED_BY,
    item.REJECTED_BY_NAME,
    item.rejectedByName,
    item.REJECTED_BY,
  ];

  if (item.PRODUCTS && typeof item.PRODUCTS === 'object') {
    for (const k of Object.keys(item.PRODUCTS)) {
      const sib = item.PRODUCTS[k];
      if (sib) {
        nameCandidates.push(
          sib.APPROVED_BY_NAME,
          sib.APPROVED_REJECTED_BY_NAME,
          sib.APPROVED_BY,
          sib.AUTHORITY_NAME,
          sib.REJECTED_BY_NAME,
          sib.REJECTED_BY
        );
      }
    }
  }

  const idCandidates = [
    pData.APPROVED_REJECTED_BY_ID,
    pData.approvedRejectedById,
    pData.APPROVED_BY_ID,
    pData.approvedById,
    pData.REJECTED_BY_ID,
    pData.rejectedById,
    pData.AUTHORITY_ID,
    pData.USER_ID,
    pData.userId,
    item.APPROVED_REJECTED_BY_ID,
    item.approvedRejectedById,
    item.APPROVED_BY_ID,
    item.approvedById,
    item.REJECTED_BY_ID,
    item.rejectedById,
    item.AUTHORITY_ID,
    item.USER_ID,
    item.userId,
  ];

  if (item.PRODUCTS && typeof item.PRODUCTS === 'object') {
    for (const k of Object.keys(item.PRODUCTS)) {
      const sib = item.PRODUCTS[k];
      if (sib) {
        idCandidates.push(
          sib.APPROVED_REJECTED_BY_ID,
          sib.APPROVED_BY_ID,
          sib.REJECTED_BY_ID,
          sib.AUTHORITY_ID,
          sib.USER_ID
        );
      }
    }
  }

  return { nameCandidates, idCandidates };
}

// ---------------- BULK STAFF NAME RESOLVER ----------------

async function resolveStaffNamesInBulk(items = []) {
  const idsToFetch = new Set();

  for (const item of items) {
    const { nameCandidates, idCandidates } = extractStaffNameAndIdCandidates(item);

    for (const id of idCandidates) {
      if (id) {
        const s = String(id).trim();
        if (s && s !== 'null' && s !== 'undefined' && s !== '-' && s !== '—' && !staffNameCache.has(s)) {
          idsToFetch.add(s);
        }
      }
    }

    for (const n of nameCandidates) {
      if (n) {
        const s = String(n).trim();
        if (isPossibleStaffId(s) && !staffNameCache.has(s)) {
          idsToFetch.add(s);
        }
      }
    }

    const addedById = String(item.ADDED_BY_ID || item.addedById || '').trim();
    if (addedById && addedById !== 'null' && !staffNameCache.has(addedById)) {
      idsToFetch.add(addedById);
    }
  }

  const idList = Array.from(idsToFetch);
  if (idList.length === 0) return staffNameCache;

  const CHUNK_SIZE = 500;
  const missingFromStaff = [];

  for (let i = 0; i < idList.length; i += CHUNK_SIZE) {
    const chunk = idList.slice(i, i + CHUNK_SIZE);
    try {
      const refs = chunk.map((id) => db.collection('STAFF_DETAILS').doc(id));
      const snapshots = await db.getAll(...refs);
      snapshots.forEach((snap) => {
        if (snap.exists) {
          const d = snap.data() || {};
          const name = d.STAFF_NAME || d.NAME || d.STAFF_NAME_LOWERCASE || d.STAFF_JOB_ROLE || snap.id;
          staffNameCache.set(snap.id, String(name).trim());
        } else {
          missingFromStaff.push(snap.id);
        }
      });
    } catch (err) {
      console.error('Error fetching STAFF_DETAILS in bulk:', err.message);
      missingFromStaff.push(...chunk);
    }
  }

  if (missingFromStaff.length > 0) {
    for (let i = 0; i < missingFromStaff.length; i += CHUNK_SIZE) {
      const chunk = missingFromStaff.slice(i, i + CHUNK_SIZE);
      try {
        const adminRefs = chunk.map((id) => db.collection('ADMINS').doc(id));
        const snapshots = await db.getAll(...adminRefs);
        snapshots.forEach((snap) => {
          if (snap.exists) {
            const d = snap.data() || {};
            const name = d.ADMIN_NAME || d.NAME || snap.id;
            staffNameCache.set(snap.id, String(name).trim());
          }
        });
      } catch (err) {
        console.error('Error fetching ADMINS in bulk:', err.message);
      }
    }
  }

  return staffNameCache;
}

// ---------------- ROW EXTRACTION FUNCTIONS ----------------

/**
 * Extract resolved approved/rejected staff name matching Price Request Report page logic
 */
function getResolvedStaffName(item) {
  const { nameCandidates, idCandidates } = extractStaffNameAndIdCandidates(item);

  const rawName = extractFirstNonEmpty(nameCandidates);

  if (rawName) {
    if (isPossibleStaffId(rawName)) {
      if (staffNameCache.has(rawName)) {
        return staffNameCache.get(rawName);
      }
    } else {
      return rawName;
    }
  }

  // Look up candidate IDs in cache
  for (const id of idCandidates) {
    if (id) {
      const s = String(id).trim();
      if (staffNameCache.has(s)) {
        return staffNameCache.get(s);
      }
    }
  }

  if (rawName && rawName !== '-' && rawName !== '—') {
    return rawName;
  }

  return '-';
}

/**
 * Extract approval / rejection date & time matching Price Request Report page logic
 */
function extractApprovalDate(item) {
  const pData = getProductData(item);
  const candidates = [
    pData.APPROVED_DATE,
    pData.APPROVED_TIME,
    pData.APPROVED_REJECTED_DATE,
    pData.APPROVED_REJECTED_DATE_MILLIS,
    pData.REJECTED_TIME,
    pData.REJECTED_DATE,
    pData.REJECTED_DATE_MILLIS,
    item.APPROVED_DATE,
    item.approvedDate,
    item.APPROVED_TIME,
    item.APPROVED_REJECTED_DATE,
    item.APPROVED_REJECTED_DATE_MILLIS,
    item.REJECTED_TIME,
    item.REJECTED_DATE,
    item.rejectedDate,
    item.REJECTED_DATE_MILLIS,
    item.APPROVED_DATE_MILLIS,
    item.UPDATED_DATE,
    item.ACTION_DATE,
  ];

  if (item.PRODUCTS && typeof item.PRODUCTS === 'object') {
    for (const k of Object.keys(item.PRODUCTS)) {
      const sib = item.PRODUCTS[k];
      if (sib) {
        candidates.push(
          sib.APPROVED_DATE,
          sib.APPROVED_TIME,
          sib.APPROVED_REJECTED_DATE,
          sib.APPROVED_REJECTED_DATE_MILLIS,
          sib.REJECTED_TIME,
          sib.REJECTED_DATE
        );
      }
    }
  }

  for (const c of candidates) {
    const d = parseDate(c);
    if (d) return formatDateTime(d);
  }
  return '-';
}

/**
 * Extract resolved added by staff name
 */
function getResolvedAddedByName(item) {
  const rawName = String(item.ADDED_BY_NAME || item.addedByName || item.STAFF_NAME || '').trim();
  if (rawName && !isPossibleStaffId(rawName) && rawName !== 'null' && rawName !== 'undefined' && rawName !== '[object Object]') {
    return rawName;
  }
  const addedById = String(item.ADDED_BY_ID || item.addedById || rawName || '').trim();
  if (addedById && staffNameCache.has(addedById)) {
    return staffNameCache.get(addedById);
  }
  return rawName || '-';
}

// ---------------- FALLBACK FIRESTORE FETCH ----------------

async function fetchPriceRequestReportFirestore(params = {}) {
  const {
    type = 'WATER_PRICE',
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

  const reqType = String(type || 'WATER_PRICE').trim().toUpperCase().replace(/\s+/g, '_');
  const isWater = reqType === 'WATER_PRICE' || reqType === 'WATER';
  const collectionName = isWater
    ? 'WATER_PRICE_DISCOUNT_APPROVALS'
    : 'PETBOTTLE_PRICE_DISCOUNT_APPROVALS';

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
    data.docId = doc.id;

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
      const docStaffType = String(data.DED_ADMIN_TYPE || data.STAFF_TYPE || data.ADDED_ADMIN_TYPE || data.ADDED_BY_JOBROLE || data.ADDED_BY_ROLE || data.JOB_ROLE || data.ROLE || '').trim().toLowerCase();
      const cleanTargetType = String(targetStaffType).trim().toLowerCase();
      let matchesType = false;
      if (cleanTargetType === 'sales man' || cleanTargetType === 'salesman') {
        matchesType = ['sales man', 'salesman', 'sales_man'].includes(docStaffType);
      } else if (cleanTargetType === 'sales executive') {
        matchesType = ['sales executive', 'sales_executive', 'salesexecutive'].includes(docStaffType);
      } else if (cleanTargetType === 'sales manager') {
        matchesType = ['sales manager', 'salesmanager', 'sales_manager'].includes(docStaffType);
      } else if (cleanTargetType === 'driver') {
        matchesType = docStaffType === 'driver';
      } else if (cleanTargetType === 'customer care') {
        matchesType = ['customer care', 'customer care agent', 'customer care manager', 'customer_care'].includes(docStaffType);
      } else {
        matchesType = docStaffType === cleanTargetType;
      }
      if (!matchesType) return;
    }

    // Staff Name filter
    if (!isAllOrIgnored(targetStaffName)) {
      const docStaffName = String(data.ADDED_BY_NAME || data.STAFF_NAME || data.ADDED_BY || data.ADDED_STAFF_NAME || data.addedByName || '').trim().toLowerCase();
      if (docStaffName !== String(targetStaffName).trim().toLowerCase()) return;
    }

    // Date range filter
    const addedDate = parseDate(data.ADDED_BY_DATE || data.ADDED_BY_DATE_MILLIS || data.ADDED_DATE);
    if (fromDt && addedDate && addedDate < fromDt) return;
    if (toDt && addedDate && addedDate > toDt) return;

    // Customer code & id
    const rawCode = String(data.CUSTOMER_CODE || '').trim();
    const rawId = String(data.CUSTOMER_ID || data.id || '').trim();
    data.CUSTOMER_CODE = rawCode && rawCode !== 'null' ? rawCode : rawId;
    data.CUSTOMER_ID = rawId && rawId !== 'null' ? rawId : data.CUSTOMER_CODE;

    if (isWater) {
      const itemStatus = (data.APPROVAL_STATUS || data.approvalStatus || 'PENDING').toString().toUpperCase();
      if (!isAllOrIgnored(status) && status.toUpperCase() !== 'ALL' && itemStatus !== status.toUpperCase()) {
        return;
      }

      if (searchLower) {
        const cName = String(data.CUSTOMER_NAME || '').toLowerCase();
        const cCode = String(data.CUSTOMER_CODE || '').toLowerCase();
        const cPhone = String(data.CUSTOMER_PHONE || '').toLowerCase();
        const aName = String(data.ADDED_BY_NAME || '').toLowerCase();
        if (!cName.includes(searchLower) && !cCode.includes(searchLower) && !cPhone.includes(searchLower) && !aName.includes(searchLower)) {
          return;
        }
      }
      list.push(data);
    } else {
      // Pet Bottle requests: unpack products
      const productsMap = data.PRODUCTS || data.products || {};
      const productKeys = Object.keys(productsMap);

      if (productKeys.length > 0) {
        for (const productKey of productKeys) {
          const productData = productsMap[productKey] || {};
          const itemStatus = (productData.APPROVAL_STATUS || data.APPROVAL_STATUS || 'PENDING').toString().toUpperCase();
          if (!isAllOrIgnored(status) && status.toUpperCase() !== 'ALL' && itemStatus !== status.toUpperCase()) {
            continue;
          }

          const productName = String(productData.PRODUCT_NAME || productData.NAME || data.PRODUCT_NAME || productKey || '-');

          if (searchLower) {
            const cName = String(data.CUSTOMER_NAME || '').toLowerCase();
            const cCode = String(data.CUSTOMER_CODE || '').toLowerCase();
            const cPhone = String(data.CUSTOMER_PHONE || '').toLowerCase();
            const aName = String(data.ADDED_BY_NAME || '').toLowerCase();
            const pName = productName.toLowerCase();
            if (!cName.includes(searchLower) && !cCode.includes(searchLower) && !cPhone.includes(searchLower) && !aName.includes(searchLower) && !pName.includes(searchLower)) {
              continue;
            }
          }

          list.push({
            ...data,
            id: `${doc.id}_${productKey}`,
            docId: doc.id,
            productKey,
            productName,
            PRODUCT_NAME: productName,
            APPROVAL_STATUS: itemStatus,
            approvalStatus: itemStatus,
            productData,
          });
        }
      }
    }
  });

  return list;
}

// ---------------- MAIN EXCEL GENERATION HANDLER ----------------
async function generatePriceRequestReportExcel(req, res) {
  console.log('📥 [PR EXCEL ROUTE HIT]', JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [PR EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      type = 'WATER_PRICE',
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

    const reqType = String(type || 'WATER_PRICE').trim().toUpperCase().replace(/\s+/g, '_');
    const isWater = reqType === 'WATER_PRICE' || reqType === 'WATER';
    const statusUpper = String(status || 'ALL').trim().toUpperCase();
    const isApproved = statusUpper === 'APPROVED';
    const isRejected = statusUpper === 'REJECTED';
    const isPending = statusUpper === 'PENDING';
    const isAll = statusUpper === 'ALL' || !statusUpper;

    let exportList = [];

    // 1. Fetch unpaginated matching data via BigQuery
    try {
      const bqResult = await fetchPriceRequestReportBigQuery({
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
      console.warn('⚠️ BigQuery fetch failed in adminPriceRequestReportExcel, falling back to direct Firestore:', bqErr.message);
      exportList = await fetchPriceRequestReportFirestore(req.query);
    }
    console.log(`📊 [PR EXCEL] data rows: ${exportList.length}`);
    const tBuild = Date.now();

    // 2. Pre-resolve all staff names from STAFF_DETAILS and ADMINS in bulk
    await resolveStaffNamesInBulk(exportList);
    console.log(`📝 [PR EXCEL] staff names resolved (+${Date.now() - tBuild}ms)`);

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
      { header: 'Date & Time', key: 'dateTime', width: 22 },
      { header: 'Region', key: 'region', width: 18 },
      { header: 'Route', key: 'route', width: 14 },
      { header: 'Staff Name', key: 'addedByName', width: 22 },
      { header: 'Customer ID', key: 'customerCode', width: 18 },
      { header: 'Customer Name', key: 'customerName', width: 26 },
      { header: 'Phone', key: 'phone', width: 18 },
    ];

    if (!isWater) {
      columns.push({ header: 'Product', key: 'productName', width: 22 });
    }

    columns.push({ header: 'Requested Price', key: 'requestedPrice', width: 16 });

    if (isApproved || isAll) {
      columns.push({ header: 'Approved Price', key: 'approvedPrice', width: 16 });
    }

    if (!isPending) {
      columns.push({ header: staffHeaderName, key: 'approvedByName', width: 26 });
      columns.push({ header: staffDateTimeHeaderName, key: 'approvedDate', width: 24 });
    }

    columns.push({ header: 'Status', key: 'status', width: 14 });

    // 4. Response headers
    const cleanType = reqType.toLowerCase().replace('petbottle', 'pet_bottle');
    const cleanStatus = statusUpper.toLowerCase();
    const isGM = (req.originalUrl || req.url || '').includes('general-manager') || (req.originalUrl || req.url || '').includes('/gm/');
    const prefix = isGM ? 'price_request_report_gm' : 'price_request_report_admin';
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

    const sheetName = isWater ? 'Water Price Requests' : 'Pet Bottle Price Requests';
    const sheet = workbook.addWorksheet(sheetName, {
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
    const centerKeys = ['sl', 'dateTime', 'route', 'status', 'approvedDate'];
    const rightKeys = ['requestedPrice', 'approvedPrice'];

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
        if (
          s === '[object Object]' ||
          s === '—' ||
          s === 'null' ||
          s === 'undefined' ||
          s.toLowerCase() === 'not found'
        ) {
          return '-';
        }
      }
      return v;
    };

    // 6. Data rows (start row 2)
    for (let index = 0; index < exportList.length; index++) {
      const item = exportList[index];

      const productData = getProductData(item);
      const itemStatus = cleanValue(productData.APPROVAL_STATUS || item.APPROVAL_STATUS || item.approvalStatus, 'PENDING').toUpperCase();

      const customerCode = cleanValue(item.displayCustomerId || item.CUSTOMER_CODE || item.CUSTOMER_ID || item.id, '-');
      const customerName = cleanValue(item.CUSTOMER_NAME || item.customerName, '-');
      const phone = cleanValue(item.CUSTOMER_PHONE || item.WHATSAPP_NUMBER || item.PHONE_NUMBER, '-');
      const regionName = cleanValue(item.REGION || item.REGION_NAME || item.region, '-');
      const routeNo = cleanValue(item.ROUTE_NUMBER || item.ROUTE || item.route, '-');
      const addedByName = getResolvedAddedByName(item);

      const rawAddedDate = item.ADDED_BY_DATE || item.addedByDate || item.ADDED_DATE || item.ADDED_BY_DATE_MILLIS;
      const dtStr = formatDateTime(rawAddedDate);

      // Requested Price matching Flutter model logic
      let reqPrice = 0.0;
      if (isWater) {
        if (item.REJECTED_CUSTOMER_PRICE && Number(item.REJECTED_CUSTOMER_PRICE) > 0) {
          reqPrice = Number(item.REJECTED_CUSTOMER_PRICE);
        } else if (item.DISCOUNT_PRICE && Number(item.DISCOUNT_PRICE) > 0) {
          reqPrice = Number(item.DISCOUNT_PRICE);
        } else if (item.REQUESTED_PRICE && Number(item.REQUESTED_PRICE) > 0) {
          reqPrice = Number(item.REQUESTED_PRICE);
        } else if (item.requestedPrice && Number(item.requestedPrice) > 0) {
          reqPrice = Number(item.requestedPrice);
        } else if (item.NEW_PRICE && Number(item.NEW_PRICE) > 0) {
          reqPrice = Number(item.NEW_PRICE);
        } else {
          reqPrice = Number(item.CUSTOMER_PRICE || item.currentPrice || 0.0);
        }
      } else {
        reqPrice = Number(
          productData.REQUESTED_PRICE ||
          productData.PRODUCT_PRICE ||
          productData.PRICE ||
          item.REQUESTED_PRICE ||
          item.requestedPrice ||
          item.PRODUCT_PRICE ||
          item.CUSTOMER_PRICE ||
          0.0
        );
      }

      // Approved Price matching Flutter model logic
      let appPrice = 0.0;
      if (isWater) {
        if (item.APPROVED_PRICE && Number(item.APPROVED_PRICE) > 0) {
          appPrice = Number(item.APPROVED_PRICE);
        } else if (item.approvedPrice && Number(item.approvedPrice) > 0) {
          appPrice = Number(item.approvedPrice);
        } else if (item.APPROVED_AMOUNT && Number(item.APPROVED_AMOUNT) > 0) {
          appPrice = Number(item.APPROVED_AMOUNT);
        } else if (itemStatus === 'APPROVED') {
          appPrice = reqPrice;
        }
      } else {
        if (productData.APPROVED_PRICE && Number(productData.APPROVED_PRICE) > 0) {
          appPrice = Number(productData.APPROVED_PRICE);
        } else if (item.APPROVED_PRICE && Number(item.APPROVED_PRICE) > 0) {
          appPrice = Number(item.APPROVED_PRICE);
        } else if (item.approvedPrice && Number(item.approvedPrice) > 0) {
          appPrice = Number(item.approvedPrice);
        } else if (itemStatus === 'APPROVED') {
          appPrice = reqPrice;
        }
      }

      // Resolved Approved / Rejected Staff Name & Date
      const resolvedStaffName = getResolvedStaffName(item);
      const resolvedDateStr = extractApprovalDate(item);

      const rowData = {
        sl: index + 1,
        dateTime: dtStr,
        region: regionName,
        route: routeNo,
        addedByName: cleanValue(addedByName, '-'),
        customerCode: customerCode,
        customerName: customerName,
        phone: phone,
        requestedPrice: reqPrice.toFixed(2),
        status: itemStatus,
      };

      if (!isWater) {
        const pRaw = productData.PRODUCT_NAME || productData.NAME || item.productName || item.PRODUCT_NAME;
        rowData.productName = cleanValue(pRaw, '-');
      }

      if (isApproved || isAll) {
        rowData.approvedPrice = itemStatus === 'APPROVED' ? appPrice.toFixed(2) : '-';
      }

      if (!isPending) {
        if (itemStatus === 'PENDING') {
          rowData.approvedByName = '-';
          rowData.approvedDate = '-';
        } else {
          rowData.approvedByName = cleanValue(resolvedStaffName, '-');
          rowData.approvedDate = cleanValue(resolvedDateStr, '-');
        }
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
        console.log(`✍️ [PR EXCEL] written ${index}/${exportList.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    // Gracefully handle empty result set
    if (exportList.length === 0) {
      const emptyData = {
        sl: '-',
        dateTime: '-',
        region: '-',
        route: '-',
        addedByName: '-',
        customerCode: 'No matching records found',
        customerName: '-',
        phone: '-',
        requestedPrice: '-',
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
    console.log(`✅ [PR EXCEL] DONE rows=${exportList.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error('❌ [PR EXCEL ERROR] Price Request Report Excel:', error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message || 'Failed to generate Price Request Report Excel' });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
}

// Register router endpoints
router.get('/excel', generatePriceRequestReportExcel);
router.get('/price-request-report-bigquery/excel', generatePriceRequestReportExcel);
router.get('/price-request-report/excel-direct', generatePriceRequestReportExcel);
router.get('/price-request-report/excel', generatePriceRequestReportExcel);

module.exports = router;
module.exports.generatePriceRequestReportExcel = generatePriceRequestReportExcel;
module.exports.adminPriceRequestReportExcel = router;
