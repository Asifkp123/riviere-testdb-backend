const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const ENQUIRIES_COLLECTION = 'ENQUIRIES';

// ---------------- BASE QUERY BUILDER ----------------
// Server-side equality + range filters. Mirrors the filter set used by
// fetchInitialEnquiriesAlgolia / searchAllEnquiries on the Dart side.
function buildEnquiryBaseQuery({
  regionQuery,
  routeQuery,
  addedByType,
  salesExecutive,
  statusQuery,
  fromDate,
  toDate,
  buildingNameQuery,
  buildingNumberQuery,
  locationQuery,
}) {
  let ref = db.collection(ENQUIRIES_COLLECTION);

  if (statusQuery && statusQuery !== 'All') {
    ref = ref.where('ENQUIRY_STATUS', '==', statusQuery);
  }
  if (regionQuery && regionQuery !== 'All') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (routeQuery && routeQuery.trim() !== '') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery.trim());
  }
  if (addedByType && addedByType.trim() !== '') {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', addedByType.trim());
  }
  if (salesExecutive && salesExecutive.trim() !== '') {
    ref = ref.where('ADDED_BY_NAME', '==', salesExecutive.trim());
  }
  if (buildingNameQuery && buildingNameQuery.trim() !== '') {
    ref = ref.where('BUILDING_NAME', '==', buildingNameQuery.trim());
  }
  if (buildingNumberQuery && buildingNumberQuery.trim() !== '') {
    ref = ref.where('BUILDING_NUMBER', '==', buildingNumberQuery.trim());
  }
  if (locationQuery && locationQuery.trim() !== '') {
    ref = ref.where('LOCATION', '==', locationQuery.trim());
  }
  if (fromDate && toDate) {
    ref = ref
      .where('ENQUIRY_DATE', '>=', admin.firestore.Timestamp.fromDate(fromDate))
      .where('ENQUIRY_DATE', '<=', admin.firestore.Timestamp.fromDate(toDate));
  }

  return ref.orderBy('ENQUIRY_DATE', 'desc');
}

// ---------------- FREE-TEXT PARTIAL MATCH (queryText box) ----------------
// Same reasoning as the coupon/new-enquiry ports: free text can't be an
// equality where(), so it's applied client-side against name/id/phone.
function matchesFreeText(data, docId, q) {
  const needle = q.toLowerCase();
  const nameMatch = String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle);
  const idMatch = String(data.CUSTOMER_ID ?? docId).toLowerCase().includes(needle);
  const phoneMatch = String(data.CUSTOMER_PHONE ?? '').toLowerCase().includes(needle);
  return nameMatch || idMatch || phoneMatch;
}

// ---------------- FETCH ALL ROWS (NO PAGINATION EXPOSED) ----------------
// Internally still walks Firestore in bounded batches (Firestore best
// practice for large result sets — avoids one giant unbounded read that
// can time out or blow memory on a big collection). From the caller's
// side there is NO pagination at all: this returns every matching row in
// one array, in one call.
async function fetchAllEnquiriesForExcel(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    addedByType,
    salesExecutive,
    statusQuery,
    fromDate,
    toDate,
    buildingNameQuery,
    buildingNumberQuery,
    locationQuery,
  } = params;

  const fromD = fromDate ? new Date(fromDate) : null;
  const toD = toDate ? new Date(toDate) : null;
  const q = (queryText || '').trim();

  const hasAnyFilter =
    !!q ||
    (regionQuery && regionQuery !== 'All') ||
    (routeQuery && routeQuery.trim() !== '') ||
    (addedByType && addedByType.trim() !== '') ||
    (salesExecutive && salesExecutive.trim() !== '') ||
    (statusQuery && statusQuery !== 'All') ||
    (buildingNameQuery && buildingNameQuery.trim() !== '') ||
    (buildingNumberQuery && buildingNumberQuery.trim() !== '') ||
    (locationQuery && locationQuery.trim() !== '') ||
    (fromD && toD);

  if (!hasAnyFilter) {
    console.log('[enquiry-report] No filters and no queryText — skipping Firestore request.');
    return [];
  }

  const BATCH_SIZE = 500;
  const MAX_BATCHES = 400; // 400 * 500 = up to 200,000 base docs scanned

  const baseRef = buildEnquiryBaseQuery({
    regionQuery,
    routeQuery,
    addedByType,
    salesExecutive,
    statusQuery,
    fromDate: fromD,
    toDate: toD,
    buildingNameQuery,
    buildingNumberQuery,
    locationQuery,
  });

  const list = [];
  let lastDoc = null;
  let batchesTried = 0;

  while (true) {
    if (batchesTried >= MAX_BATCHES) {
      console.warn(`[enquiry-report] Hit safety cap (${MAX_BATCHES} batches) — returning partial results.`);
      break;
    }
    batchesTried++;

    let batchQuery = baseRef.limit(BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (err) {
      // Surface real Firestore errors (e.g. missing composite index)
      // instead of returning an empty list that looks like "no data".
      console.error('[enquiry-report] Firestore batch query error:', err.code || '', err.message);
      throw err;
    }

    if (snapshot.empty) break;

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    snapshot.forEach((doc) => {
      const data = doc.data();
      if (q && !matchesFreeText(data, doc.id, q)) return;
      list.push({ ...data, objectID: doc.id });
    });

    if (snapshot.docs.length < BATCH_SIZE) break; // no more matching docs
  }

  console.log(`[enquiry-report] total hits fetched: ${list.length}`);
  return list;
}

// ---------------- HELPERS ----------------
function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return undefined;
}
function pickStr(obj, keys) {
  const v = pick(obj, keys);
  return v === undefined ? '' : String(v);
}

function fmt(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

// Mirrors Dart's DateFormat('dd/MM/yyyy HH:mm') — 24-hour clock, matching
// what downloadFilteredEnquiriesAsExcel actually uses for the DATE column.
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d =
    dateLike && typeof dateLike.toDate === 'function' ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/enquiry-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllEnquiriesForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const dateRangeText =
      params.fromDate && params.toDate
        ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
        : 'All Dates';

    const headers = [
      'DATE',
      'REGION',
      'ROUTE',
      'CUSTOMER ID',
      'CUST TYPE',
      'CUST NAME',
      'BUILDING NAME',
      'BUILDING NUMBER',
      'LOCATION',
      'FLOOR',
      'ROOM',
      'PHONE NUMBER',
      'EMAIL',
      'REQUIRED BOTTLES',
      'PRICE',
      'ENQUIRY STATUS',
      'ADDED BY',
    ];

    // ---- Row 1: Title (matches Dart rowIndex:0) ----
    sheet.getCell(1, 1).value = 'Enquiry Details Report';
    sheet.getCell(1, 1).font = { bold: true, size: 14 };

    // ---- Row 2: Date range (matches Dart rowIndex:1) ----
    sheet.getCell(2, 1).value = `Date Range: ${dateRangeText}`;
    sheet.getCell(2, 1).font = { bold: true };

    // ---- Row 4: Headers (matches Dart rowIndex:3) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows starting at row 5 (matches Dart's row = 4, 0-indexed) ----
    const rows = excelDataList.map((c) => {
      const dateRaw = pick(c, ['ENQUIRY_DATE']);
      const phoneRaw = c.CUSTOMER_PHONE;
      const phoneText = Array.isArray(phoneRaw) ? phoneRaw.filter(Boolean).join(', ') : pickStr(c, ['CUSTOMER_PHONE']);

      const rawCode = pickStr(c, ['CUSTOMER_CODE', 'customerCode', 'CUSTOMER_NUMBER', 'CUST_CODE', 'custCode']);
      const validCode = (rawCode && rawCode !== 'null' && rawCode !== '-') ? String(rawCode).trim() : '';

      const rawId = pickStr(c, ['CUSTOMER_ID', 'customerId', 'objectID', 'id', 'ENQUIRY_ID']);
      const validId = (rawId && rawId !== 'null' && rawId !== '-') ? String(rawId).trim() : '';

      // In the CUSTOMER ID column: if CUSTOMER_CODE is null, show CUSTOMER_ID
      const customerIdOrCode = validCode || validId || '-';

      return [
        fmtDateTime(dateRaw) || '-',
        pickStr(c, ['REGION']) || '-',
        pickStr(c, ['ROUTE_NUMBER']) || '-',
        customerIdOrCode,
        pickStr(c, ['CUSTOMER_CATEGORY']) || '-',
        pickStr(c, ['CUSTOMER_NAME']) || '-',
        pickStr(c, ['BUILDING_NAME']) || '-',
        pickStr(c, ['BUILDING_NUMBER']) || '-',
        pickStr(c, ['LOCATION']) || '-',
        pickStr(c, ['FLOOR']) || '-',
        pickStr(c, ['ROOM_NUMBER']) || '-',
        phoneText || '-',
        pickStr(c, ['EMAIL_ID']) || '-',
        pickStr(c, ['REQUIRED_BOTTLES']) || '-',
        pickStr(c, ['CUSTOMER_PRICE']) || '-',
        pickStr(c, ['ENQUIRY_STATUS']) || '-',
        pickStr(c, ['ADDED_BY_NAME']) || '-',
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- White background for data rows ----
    const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    // ---- Column widths ----
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
    });

    const fileName = `enquiry_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('ENQUIRY REPORT EXCEL DOWNLOAD ERROR:', err);
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report', details });
  }
});

module.exports = router;