const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin');

const router = express.Router();

// ---------------- FIRESTORE ----------------
// Assumes admin.initializeApp() has already been called elsewhere in your
// app bootstrap. If not, initialize it once at startup, not per-request.
const db = admin.firestore();
const BILLS_COLLECTION = 'BILLS';

// ---------------- STAFF NAME LOOKUP ----------------
async function staffNameForCustomerReportFilter(staffIdOrName) {
  // TODO: implement real lookup
  return staffIdOrName;
}

// ---------------- BUILD FIRESTORE QUERY ----------------
// Only ONE inequality field and ONE array-contains are allowed per Firestore
// query. Anything beyond that is applied client-side in applyPostFilters().
async function buildBillsQuery(params) {
  const {
    routeQuery,
    regionQuery,
    customerTypeQuery,
    serviceDay,
    consumptionStatus,
    staffType,
    staffName,
    fromPetBottle,
    productCategory,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(BILLS_COLLECTION);

  ref = ref.where('STATUS', '==', 'COMPLETED');

  if (routeQuery && routeQuery !== 'Route') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (regionQuery && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (consumptionStatus === true || consumptionStatus === 'true') {
    ref = ref.where('CONSUMPTION_STATUS', '==', 'LOW');
  }
  if (staffType && staffType !== 'Staff Type' && String(staffType).trim()) {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (staffName && String(staffName).trim()) {
    const resolvedStaffName = await staffNameForCustomerReportFilter(staffName);
    ref = ref.where('CUSTOMER_NAME', '==', resolvedStaffName);
  }
  if (fromPetBottle === 'Yes') {
    ref = ref.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
  }

  // ---- Only ONE array-contains allowed. serviceDay takes priority; ----
  // ---- productCategory (array form) falls back to post-filtering.   ----
  if (serviceDay && serviceDay !== 'Service Day') {
    ref = ref.where('DELIVERY_DAY', 'array-contains', serviceDay);
  } else if (
    productCategory &&
    productCategory !== 'Product' &&
    productCategory !== 'All' &&
    productCategory !== 'Coupon'
  ) {
    ref = ref.where('PRODUCT_CATEGORIES', 'array-contains', productCategory);
  }

  // ---- Only ONE inequality field allowed. Date range takes priority; ----
  // ---- FOC_BOTTLES / M_FOC_BOTTLES / PRODUCT_COUNT / COUPON_COUNT /   ----
  // ---- PET_BOTTLE_FOC_COUNT ">0" checks are done post-fetch.         ----
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);

    ref = ref
      .where('ADDED_BY_DATE_MILLIS', '>=', start.getTime())
      .where('ADDED_BY_DATE_MILLIS', '<=', end.getTime());
  }

  return ref.orderBy('ADDED_BY_DATE_MILLIS', 'desc');
}

// ---------------- CLIENT-SIDE POST FILTERS ----------------
// Handles everything that couldn't be expressed as a single Firestore
// inequality / array-contains clause above.
//
// FIXED SEMANTICS (previous version had these inverted, which zeroed out
// results whenever the UI's default filter value was "All"):
//   - productCategory: "All" (or unset) => no category-based filter at all.
//     "Product" => require PRODUCT_COUNT > 0. "Coupon" => require
//     COUPON_COUNT > 0. Any other specific value is already handled via
//     array-contains in buildBillsQuery, not here.
//   - foc: "All" (or unset) => no foc filter. "FOC" => require
//     FOC_BOTTLES > 0. Any other specific value => exact match against
//     FOC_BOTTLES.
//   - mFoc: same pattern as foc, against M_FOC_BOTTLES / "MFOC".
function applyPostFilters(docs, params) {
  const { serviceDay, productCategory, foc, mFoc, fromPetBottleFoc } = params;

  return docs.filter((doc) => {
    const data = doc.data();

    // If serviceDay used the one allowed array-contains slot, still apply
    // productCategory (array form) here.
    if (serviceDay && serviceDay !== 'Service Day') {
      if (
        productCategory &&
        productCategory !== 'Product' &&
        productCategory !== 'All' &&
        productCategory !== 'Coupon'
      ) {
        const cats = Array.isArray(data.PRODUCT_CATEGORIES) ? data.PRODUCT_CATEGORIES : [];
        if (!cats.includes(productCategory)) return false;
      }
    }

    // "All" (or unset) => no product-category-based filter at all.
    if (productCategory === 'Product') {
      const count = Number(data.PRODUCT_COUNT || 0);
      if (!(count > 0)) return false;
    } else if (productCategory === 'Coupon') {
      const count = Number(data.COUPON_COUNT || 0);
      if (!(count > 0)) return false;
    }

    // "All" (or unset) => no foc filter. "FOC" => require FOC_BOTTLES > 0.
    // Any other specific value => exact match against FOC_BOTTLES.
    if (foc && foc !== 'All') {
      if (foc === 'FOC') {
        const count = Number(data.FOC_BOTTLES || 0);
        if (!(count > 0)) return false;
      } else if (String(data.FOC_BOTTLES) !== String(foc)) {
        return false;
      }
    }

    // Same pattern for mFoc.
    if (mFoc && mFoc !== 'All') {
      if (mFoc === 'MFOC') {
        const count = Number(data.M_FOC_BOTTLES || 0);
        if (!(count > 0)) return false;
      } else if (String(data.M_FOC_BOTTLES) !== String(mFoc)) {
        return false;
      }
    }

    if (fromPetBottleFoc && fromPetBottleFoc === 'All') {
      const count = Number(data.PET_BOTTLE_FOC_COUNT || 0);
      if (!(count > 0)) return false;
    }

    return true;
  });
}

// ---------------- FETCH ALL ROWS (PAGINATED, FILTERED PER PAGE) ----------------
// Firestore has no "browse all" helper like Algolia's browseObjects, so we
// page through with startAfter() using a reasonably large page size.
//
// IMPORTANT: each page is filtered and converted to plain data immediately,
// then the raw QueryDocumentSnapshot references for that page are dropped.
// The previous version accumulated every page's raw snapshots into one big
// array before filtering anything, which held far more in memory than
// necessary for large exports (raw snapshots carry more overhead than plain
// objects, and nothing was released until the very end).
async function fetchAllConsumptionReportForExcel(params) {
  const baseQuery = await buildBillsQuery(params);

  const PAGE_SIZE = 1000;
  const results = [];
  let lastDoc = null;
  let totalScanned = 0;

  while (true) {
    let pageQuery = baseQuery.limit(PAGE_SIZE);
    if (lastDoc) {
      pageQuery = pageQuery.startAfter(lastDoc);
    }

    const snapshot = await pageQuery.get();
    if (snapshot.empty) break;

    totalScanned += snapshot.docs.length;

    // Filter THIS page immediately and keep only plain data objects.
    const filteredPage = applyPostFilters(snapshot.docs, params);
    for (const doc of filteredPage) {
      const data = doc.data();
      results.push({ ...data, CUSTOMER_ID: data.CUSTOMER_ID ?? doc.id });
    }

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    if (snapshot.docs.length < PAGE_SIZE) break;
  }

  console.log(`Total docs scanned from Firestore: ${totalScanned}`);
  console.log(`Total docs after post-filtering: ${results.length}`);

  return results;
}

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

function pickNum(obj, keys) {
  const v = pick(obj, keys);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pickArray(obj, keys) {
  const v = pick(obj, keys);
  return Array.isArray(v) ? v : [];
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
function fmt(dateLike) {
  if (!dateLike) return '';
  // Firestore Timestamp objects have a toDate() method; handle both that
  // and raw millis/date strings.
  const d =
    dateLike && typeof dateLike.toDate === 'function'
      ? dateLike.toDate()
      : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/customer-consumption-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllConsumptionReportForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customer Consumption Report');

    // ---------------- FIND ALL UNIQUE PRODUCT NAMES ----------------
    const allProductNames = new Set();

    for (const c of excelDataList) {
      const fiveGallonCount = pickNum(c, ['FIVE_GALLON_TOTAL_COUNT', 'fiveGallonTotalCount']);
      const totalConsumption = pickNum(c, ['FILLED_FIVE_GALLON_BOTTLE', 'totalConsumption']);
      const displayValue = fiveGallonCount > 0 ? fiveGallonCount : totalConsumption;
      const agreementType = pickStr(c, ['AGREEMENT_TYPE', 'agreementType']);
      const focBottles = pickNum(c, ['FOC_BOTTLES', 'focBottles']);
      const mFocBottles = pickNum(c, ['M_FOC_BOTTLES', 'mFocBottles']);
      const products = pickArray(c, ['PRODUCTS', 'products']);
      const coupons = pickArray(c, ['COUPONS', 'coupons']);

      if (displayValue > 0) allProductNames.add(`Five Gallon(${agreementType})`);
      if (focBottles > 0) allProductNames.add('FOC');
      if (mFocBottles > 0) allProductNames.add('M FOC');

      for (const p of products) allProductNames.add(String((p && p.name) || '').trim());
      for (const cp of coupons) allProductNames.add(String((cp && cp.name) || '').trim());
    }

    const productColumns = Array.from(allProductNames);

    // ---------------- FIXED HEADERS ----------------
    const headers = [
      'Sl',
      'Region',
      'Route',
      'Total Consumption',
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

    const totalCols = headers.length + productColumns.length;
    const lastColumn = getExcelColumnName(totalCols);

    // ---------------- TITLE ----------------
    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'Customer Consumption Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---------------- FIXED HEADER ROW (row 3) ----------------
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---------------- PRODUCT HEADER ROW ----------------
    const dynamicStartCol = headers.length + 1;
    productColumns.forEach((name, i) => {
      const cell = headerRow.getCell(dynamicStartCol + i);
      cell.value = name;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---------------- DATA ROWS ----------------
    const rows = excelDataList.map((c, idx) => {
      const fiveGallonCount = pickNum(c, ['FIVE_GALLON_TOTAL_COUNT', 'fiveGallonTotalCount']);
      const totalConsumption = pickNum(c, ['FILLED_FIVE_GALLON_BOTTLE', 'totalConsumption']);
      const displayValue = fiveGallonCount > 0 ? fiveGallonCount : totalConsumption;
      const agreementType = pickStr(c, ['AGREEMENT_TYPE', 'agreementType']);
      const focBottles = pickNum(c, ['FOC_BOTTLES', 'focBottles']);
      const mFocBottles = pickNum(c, ['M_FOC_BOTTLES', 'mFocBottles']);
      const products = pickArray(c, ['PRODUCTS', 'products']);
      const coupons = pickArray(c, ['COUPONS', 'coupons']);
      const activeDateRaw = pick(c, ['ADDED_BY_DATE', 'activeDate']);

      const rowData = [
        String(idx + 1),
        pickStr(c, ['REGION', 'region']),
        pickStr(c, ['ROUTE_NUMBER', 'route']),
        totalConsumption ? String(totalConsumption) : '',
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType']),
        pickStr(c, ['CUSTOMER_NAME', 'customerName']),
        pickStr(c, ['CUSTOMER_ID', 'customerID', 'objectID']),
        pickStr(c, ['CUSTOMER_PHONE', 'customerPhone']),
        pickStr(c, ['DELIVERY_DAY', 'serviceDay']),
        pickStr(c, ['DSR_BOTTLES', 'dsrBottles']),
        pickStr(c, ['BUILDING_NAME', 'buildingName']),
        pickStr(c, ['BUILDING_NUMBER', 'buildingNumber']),
        pickStr(c, ['FLOOR', 'floor']),
        pickStr(c, ['ROOM_NUMBER', 'roomNumber']),
        fmt(activeDateRaw),
      ];

      // ---------------- PRODUCT QTY MAP ----------------
      const productQtyMap = {};

      if (displayValue > 0) productQtyMap[`Five Gallon(${agreementType})`] = String(displayValue);
      if (focBottles > 0) productQtyMap['FOC'] = String(focBottles);
      if (mFocBottles > 0) productQtyMap['M FOC'] = String(mFocBottles);

      for (const p of products) productQtyMap[String((p && p.name) || '').trim()] = String((p && p.quantity) ?? '');
      for (const cp of coupons) productQtyMap[String((cp && cp.name) || '').trim()] = String((cp && cp.quantity) ?? '');

      const productCells = productColumns.map((name) => productQtyMap[name] ?? '');

      return [...rowData, ...productCells];
    });

    sheet.addRows(rows, 'i');

    // ---- Force all data rows (row 4 onward) to a white background ----
    const dataStartRow = 4;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= totalCols; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    // ---- Column widths computed from in-memory data, not by scanning sheet
    // cells. The previous eachCell({ includeEmpty: true }) approach forced
    // ExcelJS to materialize every cell in every column across the whole
    // used range — for a sheet with many rows and many dynamic product
    // columns this was a major memory/CPU cost. This achieves the same
    // visual result from data already held in `rows`/`headers`/`productColumns`. ----
    const allHeaderLabels = [...headers, ...productColumns];
    const colWidths = allHeaderLabels.map((label, colIdx) => {
      let maxLen = String(label || '').length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });

    allHeaderLabels.forEach((_, i) => {
      sheet.getColumn(i + 1).width = colWidths[i];
    });

    const fileName = `customer_consumption_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('CUSTOMER CONSUMPTION EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;