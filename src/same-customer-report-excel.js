const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const SAME_CUSTOMERS_COLLECTION = 'SAME_CUSTOMERS';

// ---------------- BASE QUERY BUILDER ----------------
// Mirrors the filter set used by createExcelSameCustomersReport on the Dart side.
function buildSameCustomerBaseQuery({
  regionQuery,
  routeQuery,
  statusQuery,
  enquiryByQuery,
  executiveQuery,
  fromDate,
  toDate,
  queryText,
}) {
  let ref = db.collection(SAME_CUSTOMERS_COLLECTION);

  if (statusQuery && statusQuery !== 'ALL' && statusQuery !== '') {
    ref = ref.where('SAME_CUSTOMER_STATUS', '==', statusQuery);
  }
  if (regionQuery && regionQuery.trim() !== '') {
    ref = ref.where('REGION', '==', regionQuery.trim());
  }
  if (routeQuery && routeQuery !== 'Route' && routeQuery !== '') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (enquiryByQuery && enquiryByQuery.trim() !== '') {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', enquiryByQuery.toLowerCase().trim());
  }
  if (executiveQuery && executiveQuery.trim() !== '') {
    ref = ref.where('ADDED_BY_NAME', '==', executiveQuery);
  }
  if (fromDate) {
    ref = ref.where('ENQUIRY_DATE', '>=', admin.firestore.Timestamp.fromDate(fromDate));
  }
  if (toDate) {
    // Matches Dart: end-of-day 23:59:59 on toDate.
    const endOfDay = new Date(
      toDate.getFullYear(),
      toDate.getMonth(),
      toDate.getDate(),
      23,
      59,
      59
    );
    ref = ref.where('ENQUIRY_DATE', '<=', admin.firestore.Timestamp.fromDate(endOfDay));
  }
  // 🔹 SEARCH — this is a real Firestore array-contains query on the
  // Dart side (SEARCHABLE_FIELD), not a client-side text match like the
  // enquiry/phone-order reports.
  if (queryText && queryText.trim() !== '') {
    ref = ref.where('SEARCHABLE_FIELD', 'array-contains', queryText.trim().toLowerCase());
  }

  return ref.orderBy('ENQUIRY_DATE', 'desc');
}

// ---------------- FETCH ALL ROWS (NO PAGINATION EXPOSED) ----------------
// Walks Firestore in bounded batches internally; returns every matching
// row in one array so the Excel export gets the FULL filtered set.
async function fetchAllSameCustomersForExcel(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    statusQuery,
    enquiryByQuery,
    executiveQuery,
    fromDate,
    toDate,
  } = params;

  const fromD = fromDate ? new Date(fromDate) : null;
  const toD = toDate ? new Date(toDate) : null;

  const BATCH_SIZE = 500;
  const MAX_BATCHES = 400; // 400 * 500 = up to 200,000 base docs scanned

  const baseRef = buildSameCustomerBaseQuery({
    regionQuery,
    routeQuery,
    statusQuery,
    enquiryByQuery,
    executiveQuery,
    fromDate: fromD,
    toDate: toD,
    queryText,
  });

  const list = [];
  let lastDoc = null;
  let batchesTried = 0;

  while (true) {
    if (batchesTried >= MAX_BATCHES) {
      console.warn(`[same-customer-report] Hit safety cap (${MAX_BATCHES} batches) — returning partial results.`);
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
      console.error('[same-customer-report] Firestore batch query error:', err.code || '', err.message);
      throw err;
    }

    if (snapshot.empty) break;

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    snapshot.forEach((doc) => {
      const data = doc.data();
      list.push({ ...data, objectID: doc.id });
    });

    if (snapshot.docs.length < BATCH_SIZE) break; // no more matching docs
  }

  console.log(`[same-customer-report] total hits fetched: ${list.length}`);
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

// Mirrors Dart's DateFormat('dd/MM/yyyy') used for the "Date" column.
function fmtDate(dateLike) {
  if (!dateLike) return '';
  const d =
    dateLike && typeof dateLike.toDate === 'function' ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/same-customer-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const sameCustomers = await fetchAllSameCustomersForExcel(params);

    if (sameCustomers.length === 0) {
      console.log('[same-customer-report] No data to export');
      return res.status(404).json({ error: 'No data to export' });
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    // Same header order as the Dart headers[] array.
    const headers = [
      'Sl',
      'Date',
      'New Customer Name',
      'New Phone',
      'New Region',
      'New Route',
      'New Building Name',
      'New Building No',
      'New Floor',
      'New Room',
      'Added By',
      'Status',
    ];

    // ---- Row 1: Headers (matches Dart headerRow = 1) ----
    const headerRow = sheet.getRow(1);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows starting at row 2 (matches Dart's rowIndex starting at 2) ----
    const rows = sameCustomers.map((c, idx) => {
      const dateRaw = pick(c, ['ENQUIRY_DATE']);
      const phoneRaw = c.CUSTOMER_PHONE;
      const phoneText = Array.isArray(phoneRaw)
        ? phoneRaw.filter(Boolean).join(', ')
        : pickStr(c, ['CUSTOMER_PHONE']);

      return [
        idx + 1, // Sl
        fmtDate(dateRaw) || '-',
        pickStr(c, ['CUSTOMER_NAME']) || '-',
        phoneText || '-',
        pickStr(c, ['REGION']) || '-',
        pickStr(c, ['ROUTE_NUMBER']) || '-',
        pickStr(c, ['BUILDING_NAME']) || '-',
        pickStr(c, ['BUILDING_NUMBER']) || '-',
        pickStr(c, ['FLOOR']) || '-',
        pickStr(c, ['ROOM_NUMBER']) || '-',
        pickStr(c, ['ADDED_BY_NAME']) || '-',
        pickStr(c, ['SAME_CUSTOMER_STATUS']) || '-',
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- Column widths (matches Dart's fixed 20 width + autofit-ish approx) ----
    sheet.columns.forEach((col, i) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = i === 1 ? Math.max(maxLen + 2, 22) : maxLen + 2; // extra width for Date col
    });

    const fileName = 'Same_Customers_Report.xlsx';
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('SAME CUSTOMER REPORT EXCEL DOWNLOAD ERROR:', err);
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report', details });
  }
});

module.exports = router;