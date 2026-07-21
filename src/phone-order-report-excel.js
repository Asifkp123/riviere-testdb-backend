const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const PHONE_ORDERS_COLLECTION = 'PHONE_ORDERS';

// ---------------- BASE QUERY BUILDER ----------------
// Mirrors the filter set used by fetchInitialPhoneOrders on the Dart side.
function buildPhoneOrderBaseQuery({
  regionQuery,
  routeQuery,
  statusQuery,
  locationQuery,
  staffQuery,
  fromDate,
  toDate,
}) {
  let ref = db.collection(PHONE_ORDERS_COLLECTION);

  if (statusQuery && statusQuery !== 'All' && statusQuery !== '') {
    // Same normalization as Dart: "RESCHEDULED" -> "Rescheduled", everything
    // else -> UPPERCASE.
    let normalizedStatus = statusQuery;
    if (normalizedStatus === 'RESCHEDULED') normalizedStatus = 'Rescheduled';
    normalizedStatus =
      normalizedStatus !== 'Rescheduled' ? normalizedStatus.toUpperCase() : normalizedStatus;

    ref = ref.where('PHONE_ORDER_STATUS', '==', normalizedStatus);
  }
  if (regionQuery && regionQuery !== 'All' && regionQuery !== '') {
    ref = ref.where('REGION_ID', '==', regionQuery);
  }
  if (routeQuery && routeQuery !== 'Route' && routeQuery !== '') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (locationQuery && locationQuery !== 'All' && locationQuery !== '') {
    ref = ref.where('LOCATION', '==', locationQuery);
  }
  if (staffQuery && staffQuery !== 'All' && staffQuery !== '') {
    ref = ref.where('ASSIGNED_STAFF_ID', 'array-contains', staffQuery);
  }
  if (fromDate && toDate) {
    ref = ref
      .where('ADDED_DATE', '>=', admin.firestore.Timestamp.fromDate(fromDate))
      .where('ADDED_DATE', '<=', admin.firestore.Timestamp.fromDate(toDate));
  }

  return ref.orderBy('ADDED_DATE', 'desc');
}

// ---------------- FREE-TEXT PARTIAL MATCH (queryText box) ----------------
// Free text can't be an equality where(), so it's applied client-side
// against name/id/phone — same pattern as the enquiry report.
function matchesFreeText(data, docId, q) {
  const needle = q.toLowerCase();
  const nameMatch = String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle);
  const idMatch = String(data.CUSTOMER_ID ?? docId).toLowerCase().includes(needle);
  const phoneMatch = String(data.CUSTOMER_PHONE ?? '').toLowerCase().includes(needle);
  const codeMatch = String(data.CUSTOMER_CODE ?? '').toLowerCase().includes(needle);
  return nameMatch || idMatch || phoneMatch || codeMatch;
}

// ---------------- FETCH ALL ROWS (NO PAGINATION EXPOSED) ----------------
// Walks Firestore in bounded batches internally; returns every matching
// row in one array so the Excel export gets the FULL filtered set, not
// just whatever page the UI currently has loaded.
async function fetchAllPhoneOrdersForExcel(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    statusQuery,
    locationQuery,
    staffQuery,
    fromDate,
    toDate,
  } = params;

  const fromD = fromDate ? new Date(fromDate) : null;
  const toD = toDate ? new Date(toDate) : null;
  const q = (queryText || '').trim();

  const BATCH_SIZE = 500;
  const MAX_BATCHES = 400; // 400 * 500 = up to 200,000 base docs scanned

  const baseRef = buildPhoneOrderBaseQuery({
    regionQuery,
    routeQuery,
    statusQuery,
    locationQuery,
    staffQuery,
    fromDate: fromD,
    toDate: toD,
  });

  const list = [];
  let lastDoc = null;
  let batchesTried = 0;

  while (true) {
    if (batchesTried >= MAX_BATCHES) {
      console.warn(`[phone-order-report] Hit safety cap (${MAX_BATCHES} batches) — returning partial results.`);
      break;
    }
    batchesTried++;

    let batchQuery = baseRef.limit(BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (err) {
      console.error('[phone-order-report] Firestore batch query error:', err.code || '', err.message);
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

  console.log(`[phone-order-report] total hits fetched: ${list.length}`);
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

// Mirrors Dart's DateFormat('dd/MM/yyyy hh:mm a') — 12-hour clock w/ AM/PM,
// matching what downloadFilteredPhoneordersAsExcel uses for the DATE column.
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d =
    dateLike && typeof dateLike.toDate === 'function' ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/phone-order-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllPhoneOrdersForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const dateRangeText =
      params.fromDate && params.toDate
        ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
        : 'All Dates';

    // Same header order as the Dart headers[] array.
    const headers = [
      'Date',
      'Customer Name',
      'Customer ID',
      'Customer Code',
      'Mobile Number',
      'Region',
      'Route',
      'Enquiry Added By',
      'Building Name',
      'Building No',
      'Floor No',
      'Room No',
      'DSR',
      'Price',
      'Five Gallon',
      'Delivery Time',
      'Status',
      'Cancel Reason',
      'Ordered By',
      'Order By Designation',
      'Acknowledgment Status',
      'Acknowledged Staff',
      'Rejected Staff',
    ];

    // ---- Row 1: Title (matches Dart rowIndex:0) ----
    sheet.getCell(1, 1).value = 'Phone Order Report';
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
      const dateRaw = pick(c, ['ADDED_DATE']);
      const phoneRaw = c.CUSTOMER_PHONE;
      const phoneText = Array.isArray(phoneRaw)
        ? phoneRaw.filter(Boolean).join(', ')
        : pickStr(c, ['CUSTOMER_PHONE']);

      return [
        fmtDateTime(dateRaw) || '-',
        pickStr(c, ['CUSTOMER_NAME']) || '-',
        pickStr(c, ['CUSTOMER_ID', 'objectID']) || '-',
        pickStr(c, ['CUSTOMER_CODE']) || '-',
        phoneText || '-',
        pickStr(c, ['REGION', 'REGION_ID']) || '-',
        pickStr(c, ['ROUTE', 'ROUTE_NUMBER']) || '-',
        pickStr(c, ['ADDED_BY_NAME']) || '-',
        pickStr(c, ['BUILDING_NAME']) || '-',
        pickStr(c, ['BUILDING_NUMBER']) || '-',
        pickStr(c, ['FLOOR']) || '-',
        pickStr(c, ['ROOM_NUMBER']) || '-',
        pickStr(c, ['DSR_BOTTLE']) || '-',
        pickStr(c, ['CUSTOMER_PRICE']) || '-',
        pickStr(c, ['FIVE_GALLON_BOTTLE']) || '-',
        pickStr(c, ['DELIVERY_TIME']) || '-',
        pickStr(c, ['PHONE_ORDER_STATUS']) || '-',
        pickStr(c, ['CANCEL_REASON']) || '-',
        pickStr(c, ['ORDER_BY_NAME']) || '-',
        pickStr(c, ['ORDER_BY_DESIGNATION']) || '-',
        pickStr(c, ['ACKNOWLEDGMENT_STATUS']) || '-',
        pickStr(c, ['ACKNOWLEDGED_STAFF_NAME']) || '-',
        pickStr(c, ['REJECTED_STAFF_NAME']) || '-',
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

    const fileName = `phone_order_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('PHONE ORDER REPORT EXCEL DOWNLOAD ERROR:', err);
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report', details });
  }
});

module.exports = router;