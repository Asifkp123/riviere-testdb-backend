const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIREBASE ADMIN ----------------
// Assumes admin.initializeApp() already called in your main server file.
const db = admin.firestore();
const COLLECTION_NAME = 'BILLS';

// ---------------- DEFENSIVE FIELD PICKER ----------------
function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
      return obj[k];
    }
  }
  return undefined;
}

function pickStr(obj, keys) {
  const v = pick(obj, keys);
  return v === undefined ? '' : String(v);
}

// Mirrors the Dart `safeInt` helper exactly.
function safeInt(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Math.trunc(value);
  if (typeof value === 'string') {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

// ---------------- BUILD FIRESTORE QUERY ----------------
// NOTE: Firestore allows range/inequality filters (>, >=, <, <=) on only ONE
// field per query. The original filter used TWO ranges at once
// (FIVE_GALLON_BOTTLE.DEPOSIT > 0 AND a date range) — that combination is
// not possible in a single Firestore query. Fix: use the date range as the
// Firestore-side range filter, and apply "DEPOSIT > 0" as a client-side
// filter after fetching (see fetchAllDepositReportForExcel below).
function buildFirestoreQuery(params) {
  const {
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDay,
    buildingNameQuery,
    buildingNumberQuery,
    staffType,
    staffName,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(COLLECTION_NAME);

  // Fixed base filters
  ref = ref.where('STATUS', '==', 'COMPLETED');
  ref = ref.where('AGREEMENT_TYPE', 'in', ['NEW', 'EXTRA']);

  if (routeQuery && routeQuery !== 'Route' && String(routeQuery).trim()) {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (regionQuery && regionQuery !== 'Region' && String(regionQuery).trim()) {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type' && String(customerTypeQuery).trim()) {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (serviceDay && serviceDay !== 'Service Day') {
    ref = ref.where('DELIVERY_DAY', 'array-contains', serviceDay);
  }
  if (buildingNameQuery && String(buildingNameQuery).trim()) {
    ref = ref.where('BUILDING_NAME', '==', buildingNameQuery);
  }
  if (staffName && String(staffName).trim()) {
    ref = ref.where('CUSTOMER_NAME', '==', staffName);
  }
  if (buildingNumberQuery && String(buildingNumberQuery).trim()) {
    ref = ref.where('BUILDING_NUMBER', '==', buildingNumberQuery);
  }
  if (staffType && staffType !== 'Staff Type' && String(staffType).trim()) {
    // ⚠️ UNCONFIRMED for BILLS: assumed array field like CUSTOMER_CARE_LOGS's
    // ADDED_ADMIN_TYPE. If BILLS stores this as a plain string instead,
    // change 'array-contains' back to '=='.
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }

  // Date range — the one field allowed to use range comparisons here.
  // CONFIRMED: ADDED_BY_DATE_MILLIS is a plain numeric field (millis since
  // epoch), NOT a Firestore Timestamp — so the comparison value must be a
  // Number, not Timestamp.fromDate(...). Values arriving via req.query are
  // strings even when they represent numbers, so Number(...) is applied
  // defensively regardless of whether fromDate/toDate come in as a numeric
  // string ("1766564718407") or an already-numeric value.
if (fromDate && toDate) {
  const fromMillis = new Date(fromDate).getTime();
  const toMillis = new Date(toDate).getTime();

  console.log('Applying Firestore date range filter:', fromDate, toDate);
  console.log('Applying Firestore date range filter (millis):', fromMillis, toMillis);

  ref = ref
    .where('ADDED_BY_DATE_MILLIS', '>=', fromMillis)
    .where('ADDED_BY_DATE_MILLIS', '<=', toMillis);
}

  return ref;
}

// ---------------- FETCH ALL ROWS (SINGLE FIRESTORE GET, NO LOOP) ----------------
async function fetchAllDepositReportForExcel(params) {
  const queryText = (params.queryText || '').trim();

  const query = buildFirestoreQuery(params);
  const snapshot = await query.get();

  console.log('[deposit-report] docs fetched (pre deposit/text filter):', snapshot.size);

  let hits = [];
  snapshot.forEach((doc) => {
    hits.push({ objectID: doc.id, ...doc.data() });
  });

  // ---- Apply FIVE_GALLON_BOTTLE.DEPOSIT > 0 client-side ----
  // (This was the second range condition Firestore can't combine with the
  // date range in a single query — see note above.)
  hits = hits.filter((hit) => {
    const fiveGallonBottle = pick(hit, ['FIVE_GALLON_BOTTLE', 'fiveGallonBottle']) || {};
    const depositQty = safeInt(pick(fiveGallonBottle, ['DEPOSIT', 'deposit']));
    return depositQty > 0;
  });

  // ---- Optional client-side text search (no native full-text in Firestore) ----
  if (queryText) {
    const q = queryText.toLowerCase();
    hits = hits.filter((hit) => {
      const name = pickStr(hit, ['CUSTOMER_NAME', 'customerName']).toLowerCase();
      return name.includes(q);
    });
  }

  console.log('[deposit-report] total hits after filters:', hits.length);

  return hits;
}

// ---------------- EXCEL COLUMN NAME HELPER ----------------
function getExcelColumnName(index) {
  let name = '';
  let n = index;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

// ---------------- DATE FORMAT HELPER ----------------
// Handles Firestore Timestamp objects (via .toDate()) as well as plain dates/strings.
function fmt(dateLike) {
  if (!dateLike) return '';
  const d = dateLike?.toDate ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/deposit-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllDepositReportForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Deposit Report');

    const headers = [
      'Sl',
      'Region',
      'Route',
      'Deposit Amount',
      'Quantity',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Mobile Number',
      'Service Day',
      'DSR Bottles',
      'Building Name',
      'Building Number',
      'Floor',
      'Room Number',
      'Active Date',
    ];

    const lastColumn = getExcelColumnName(headers.length);

    // ---- Title ----
    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'Deposit Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Header row (row 3) ----
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows ----
    const rows = excelDataList.map((c, idx) => {
      const fiveGallonBottle = pick(c, ['FIVE_GALLON_BOTTLE', 'fiveGallonBottle']) || {};

      const depositQty = safeInt(pick(fiveGallonBottle, ['DEPOSIT', 'deposit']));
      const depositPrice = safeInt(pick(fiveGallonBottle, ['DEPOSIT_PRICE', 'depositPrice']));
      const totalDepositAmount = depositQty * depositPrice;

      const activeDateRaw = pick(c, ['ADDED_BY_DATE', 'activeDate']);

      return [
        String(idx + 1),
        pickStr(c, ['REGION', 'region']),
        pickStr(c, ['ROUTE_NUMBER', 'ROUTE', 'route', 'routeNumber']),
        `${totalDepositAmount} AED`,
        String(depositQty),
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType', 'customerCategory']),
        pickStr(c, ['CUSTOMER_NAME', 'customerName']),
        pickStr(c, ['CUSTOMER_ID', 'customerID', 'customerId', 'objectID']),
        pickStr(c, ['CUSTOMER_PHONE', 'customerPhone', 'mobileNumber']),
        pickStr(c, ['DELIVERY_DAY', 'serviceDay']),
        pickStr(c, ['DSR_BOTTLES', 'dsrBottles']),
        pickStr(c, ['BUILDING_NAME', 'buildingName']),
        pickStr(c, ['BUILDING_NUMBER', 'buildingNumber']),
        pickStr(c, ['FLOOR', 'floor']),
        pickStr(c, ['ROOM_NUMBER', 'roomNumber']),
        fmt(activeDateRaw),
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- Force all data rows (row 4 onward) to a white background ----
    const dataStartRow = 4;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    // ---- Column widths computed from in-memory data, not by scanning sheet
    // cells. eachCell({ includeEmpty: true }) over a large sheet forces
    // ExcelJS to materialize every cell in every column, which was a real
    // memory/CPU cost on large exports elsewhere in this codebase — same
    // fix applied here for consistency. ----
    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || '').length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });
    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = colWidths[i];
    });

    const fileName = `deposit_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('DEPOSIT REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;