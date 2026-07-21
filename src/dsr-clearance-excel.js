const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

const db = admin.firestore();
const COLLECTION_NAME = 'DSR_CLEARANCE_REQUESTS';
const FETCH_BATCH_SIZE = 500;

// ==================================================================
// DEFENSIVE FIELD PICKERS
// ==================================================================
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

function pickMap(obj, keys) {
  const v = pick(obj, keys);
  return (v && typeof v === 'object') ? v : {};
}

function pickArray(obj, keys) {
  const v = pick(obj, keys);
  return Array.isArray(v) ? v : (v ? [v] : []);
}

// ---------------- DATE FORMAT HELPER (MM/dd/yyyy, matches DateFormat) ----------------
function fmtDateMMddyyyy(dateLike) {
  if (!dateLike) return '';
  const d = dateLike && typeof dateLike.toDate === 'function'
    ? dateLike.toDate()
    : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

// ==================================================================
// BUILD FIRESTORE BASE QUERY — same filters as the search/pagination
// version (STATUS, REGION_ID, ROUTE_NUMBER, date range on
// REQUEST_ADDED_DATE / DSR_CLEAREDDATE depending on selectedDsrStatus).
//
// NOTE on date fields: verify against a real document whether these are
// plain epoch-millis numbers or Firestore Timestamps before relying on
// date-range filtering - same caution flagged in the earlier conversion.
// ==================================================================
function buildFirestoreQuery(params) {
  const { regionQuery, statusQuery, route, fromDate, toDate, dsrStatus } = params;

  let ref = db.collection(COLLECTION_NAME);

  if (statusQuery && statusQuery !== 'Status' && statusQuery.trim()) {
    ref = ref.where('STATUS', '==', statusQuery);
  }
  if (regionQuery && regionQuery !== 'region' && regionQuery !== 'All' && regionQuery.trim()) {
    ref = ref.where('REGION_ID', '==', regionQuery);
  }
  if (route && route !== 'Route' && route.trim()) {
    ref = ref.where('ROUTE_NUMBER', '==', route);
  }

  const dateField = dsrStatus === 'DSR_CLEARED' ? 'DSR_CLEAREDDATE' : 'REQUEST_ADDED_DATE';

  if (fromDate && toDate && (dsrStatus === 'REQUESTED' || dsrStatus === 'DSR_CLEARED')) {
    const fromMillis = new Date(fromDate).getTime();
    const toMillis = new Date(toDate).getTime();
    ref = ref.where(dateField, '>=', fromMillis).where(dateField, '<=', toMillis);
  }

  return ref.orderBy(dateField, 'desc');
}

// ==================================================================
// FETCH ALL DSR CLEARANCE RECORDS FOR EXCEL (no pagination limit) —
// equivalent of fetchAllDsrClearanceForExcel(), paged internally in
// batches of 500 until exhausted, same pattern as the other Excel
// export routes.
// ==================================================================
async function fetchAllDsrClearanceForExcel(params) {
  console.log('[dsr-clearance-excel] incoming params:', JSON.stringify(params, null, 2));

  const baseQuery = buildFirestoreQuery(params);
  const queryText = (params.queryText || '').trim().toLowerCase();

  const allDocs = [];
  let lastDoc = null;

  while (true) {
    let batchQuery = baseQuery.limit(FETCH_BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (queryErr) {
      console.error('[dsr-clearance-excel] Firestore query.get() threw:', queryErr.message);
      throw queryErr;
    }

    if (snapshot.empty) break;

    for (const doc of snapshot.docs) {
      allDocs.push(doc.data());
    }

    lastDoc = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.docs.length < FETCH_BATCH_SIZE) break;
  }

  console.log(`[dsr-clearance-excel] fetched ${allDocs.length} doc(s) from Firestore.`);

  if (!queryText) return allDocs;

  const filtered = allDocs.filter((data) => {
    const nameMatch = pickStr(data, ['customerName', 'CUSTOMER_NAME']).toLowerCase().includes(queryText);
    const idMatch = pickStr(data, ['customerId', 'CUSTOMER_ID', 'objectID']).toLowerCase().includes(queryText);
    const phoneMatch = pickStr(data, ['customerPhone', 'CUSTOMER_PHONE']).toLowerCase().includes(queryText);
    return nameMatch || idMatch || phoneMatch;
  });

  console.log(`[dsr-clearance-excel] ${filtered.length} doc(s) remained after queryText filter.`);
  return filtered;
}

// ==================================================================
// CONVERT REPORT DOCS TO ROWS — direct port of
// convertCustomerReportToRows(). Returns { productHeaders, rows }
// instead of Dart's [productHeaders, ...rows] sentinel-array trick,
// since that's a cleaner shape in JS.
// ==================================================================
function convertDsrClearanceReportToRows(reports) {
  // ---- collect all unique dynamic product columns across the whole list ----
  const allProducts = new Set();

  for (const report of reports) {
    const fiveGallonBottle = pickMap(report, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE']);
    if (Object.keys(fiveGallonBottle).length) {
      if (Number(fiveGallonBottle.FACILITY ?? fiveGallonBottle.facility ?? 0) > 0) {
        allProducts.add('Five Gallon Bottle (Facility)');
      }
      if (Number(fiveGallonBottle.DEPOSIT ?? fiveGallonBottle.deposit ?? 0) > 0) {
        allProducts.add('Five Gallon Bottle (Deposit)');
      }
    }

    const foc = pickStr(report, ['foc', 'FOC']);
    if (foc) allProducts.add('FOC');

    const mfoc = pickStr(report, ['mfoc', 'MFOC']);
    if (mfoc) allProducts.add('MFOC');

    const products = pickMap(report, ['products', 'PRODUCTS']);
    Object.values(products).forEach((value) => {
      if (value && typeof value === 'object') {
        const name = value.NAME ?? value.name;
        if (name !== undefined) allProducts.add(String(name));
      }
    });
  }

  const productHeaders = Array.from(allProducts);

  // ---- build one row per report ----
  const rows = reports.map((report, idx) => {
    const productMap = {};

    const fiveGallonBottle = pickMap(report, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE']);
    if (Object.keys(fiveGallonBottle).length) {
      const facility = fiveGallonBottle.FACILITY ?? fiveGallonBottle.facility;
      if (Number(facility ?? 0) > 0) {
        productMap['Five Gallon Bottle (Facility)'] = String(facility);
      }
      const deposit = fiveGallonBottle.DEPOSIT ?? fiveGallonBottle.deposit;
      if (Number(deposit ?? 0) > 0) {
        productMap['Five Gallon Bottle (Deposit)'] = String(deposit);
      }
    }

    const foc = pickStr(report, ['foc', 'FOC']);
    if (foc) productMap['FOC'] = foc;

    const mfoc = pickStr(report, ['mfoc', 'MFOC']);
    if (mfoc) productMap['MFOC'] = mfoc;

    const products = pickMap(report, ['products', 'PRODUCTS']);
    Object.values(products).forEach((value) => {
      if (value && typeof value === 'object') {
        const name = value.NAME ?? value.name;
        const qty = value.QUANTITY ?? value.quantity;
        if (name !== undefined) productMap[String(name)] = String(qty ?? '');
      }
    });

    const serviceDay = pickArray(report, ['serviceDay', 'DELIVERY_DAY']).join(',');
    const addedDateRaw = pick(report, ['addedDate', 'ADDED_DATE', 'addedByDate', 'ADDED_BY_DATE_MILLIS']);
    const formattedDate = fmtDateMMddyyyy(addedDateRaw);

    const customerCode = pickStr(report, ['customerCode', 'CUSTOMER_CODE']);
    const customerId = pickStr(report, ['customerId', 'CUSTOMER_ID', 'objectID']);
    const customerIdText = customerCode !== '' ? customerCode : customerId;

    const executiveName = pickStr(report, ['executiveName', 'EXECUTIVE_NAME']);
    const executiveRemark = pickStr(report, ['executiveRemark', 'EXECUTIVE_REMARK']);
    const managerName = pickStr(report, ['managerName', 'MANAGER_NAME']);
    const managerRemark = pickStr(report, ['managerRemark', 'MANAGER_REMARK']);

    // NOTE: the four "Cancel Date / Executive / Staff Remark" column groups
    // all reuse the SAME executiveName/executiveRemark values in the
    // original Dart code (convertCustomerReportToRows) - that's preserved
    // exactly here, not a conversion bug. If your data actually has four
    // distinct stage entries (e.g. an array of 4 clearance stages), let me
    // know the field shape and I'll pull each stage's own name/remark in.
    const row = [
      String(idx + 1),
      formattedDate,
      pickStr(report, ['region', 'REGION']),
      pickStr(report, ['routeNumber', 'ROUTE_NUMBER', 'route']),
      pickStr(report, ['customerCategory', 'CUSTOMER_CATEGORY']),
      pickStr(report, ['customerName', 'CUSTOMER_NAME']),
      customerIdText,
      pickStr(report, ['customerPhone', 'CUSTOMER_PHONE']),
      pickStr(report, ['location', 'LOCATION']),
      pickStr(report, ['buildingName', 'BUILDING_NAME']),
      pickStr(report, ['buildingNumber', 'BUILDING_NUMBER']),
      pickStr(report, ['floor', 'FLOOR']),
      pickStr(report, ['roomNumber', 'ROOM_NUMBER']),
      serviceDay,

      '', executiveName, executiveRemark,
      '', executiveName, executiveRemark,
      '', executiveName, executiveRemark,
      '', executiveName, executiveRemark,

      managerName,
      managerRemark,
    ];

    productHeaders.forEach((product) => {
      row.push(productMap[product] ?? '');
    });

    return row;
  });

  return { productHeaders, rows };
}

// ==================================================================
// GENERATE + STREAM THE EXCEL FILE — equivalent of
// generateDsrClearanceExcel(), using ExcelJS instead of the Dart
// `excel` package + browser Blob download.
// ==================================================================
async function writeDsrClearanceExcel(res, list) {
  const fixedHeaders = [
    'SL',
    'Date',
    'Region',
    'Route',
    'Customer Type',
    'Customer Name',
    'Customer ID',
    'Phone Number',
    'Location',
    'Building Name',
    'Building Number',
    'Floor',
    'Room Number',
    'Service Day',

    'Cancel Date',
    'Executive',
    'Staff Remark',

    'Cancel Date',
    'Executive',
    'Staff Remark',

    'Cancel Date',
    'Executive',
    'Staff Remark',

    'Cancel Date',
    'Executive',
    'Staff Remark',

    'Sales Manager',
    'Sales Manager Remark',
  ];

  const { productHeaders, rows } = convertDsrClearanceReportToRows(list);
  const headers = [...fixedHeaders, ...productHeaders];

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');

  // ---- header row ----
  sheet.addRow(headers);
  const headerRow = sheet.getRow(1);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true };
    cell.alignment = { horizontal: 'center' };
  });

  // ---- data rows ----
  sheet.addRows(rows);

  // ---- column width (matches setColWidth(i, 22)) ----
  for (let i = 1; i <= headers.length; i++) {
    sheet.getColumn(i).width = 22;
  }

  const fileName = `DSR_Clearance_Report_${Date.now()}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

  await workbook.xlsx.write(res);
  res.end();
}

// ==================================================================
// ROUTE — GET /api/dsr-clearance/excel-direct
// Query params: queryText, regionQuery, statusQuery, route, fromDate,
// toDate, dsrStatus (REQUESTED|DSR_CLEARED)
// ==================================================================
router.get('/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    console.log('Fetching all data for Excel...');

    const allData = await fetchAllDsrClearanceForExcel(params);
    await writeDsrClearanceExcel(res, allData);
  } catch (err) {
    console.error('DSR CLEARANCE EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;