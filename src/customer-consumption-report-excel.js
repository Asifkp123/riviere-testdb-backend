const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

const index = client.initIndex('bills filter');

// ---------------- STAFF NAME LOOKUP ----------------
// Mirrors staffName resolution used for ADDED_ADMIN_TYPE / CUSTOMER_NAME in
// the Dart code. Replace with real DB/lookup logic if staffName needs to
// resolve an ID to a display name rather than pass through as-is.
async function staffNameForCustomerReportFilter(staffIdOrName) {
  // TODO: implement real lookup
  return staffIdOrName;
}

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct port of the filter-building logic inside
// searchAllCustomerConsumptionReport().
async function buildFilters(params) {
  const {
    routeQuery,
    regionQuery,
    customerTypeQuery,
    serviceDay,
    consumptionStatus,
    staffType,
    staffName,
    fromPetBottle,
    fromPetBottleFoc,
    foc,
    mFoc,
    productCategory,
    fromDate,
    toDate,
    queryText,
  } = params;

  const resolvedStaffName =
    staffName && String(staffName).trim()
      ? await staffNameForCustomerReportFilter(staffName)
      : null;

  const filterableFields = {
    ROUTE_NUMBER: (!routeQuery || routeQuery === 'Route') ? null : routeQuery,
    REGION: (!regionQuery || regionQuery === 'Region') ? null : regionQuery,
    CUSTOMER_CATEGORY: (!customerTypeQuery || customerTypeQuery === 'Customer Type') ? null : customerTypeQuery,
    DELIVERY_DAY: (!serviceDay || serviceDay === 'Service Day') ? null : serviceDay,
    CONSUMPTION_STATUS: consumptionStatus === true || consumptionStatus === 'true' ? 'LOW' : null,
    ADDED_ADMIN_TYPE: (!staffType || staffType === 'Staff Type' || !String(staffType).trim()) ? null : staffType,
    CUSTOMER_NAME: resolvedStaffName,
  };

  const filtersList = [];

  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value !== null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  if (fromPetBottle === 'Yes') {
    filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  }

  // ---- FOC filter ----
  if (foc && foc !== 'FOC') {
    if (foc === 'All') filtersList.push('FOC_BOTTLES > 0');
    else filtersList.push(`FOC_BOTTLES:"${foc}"`);
  }

  if (fromPetBottleFoc && fromPetBottleFoc !== '') {
    if (fromPetBottleFoc === 'All') filtersList.push('PET_BOTTLE_FOC_COUNT > 0');
  }

  // ---- MFOC filter ----
  if (mFoc && mFoc !== 'MFOC') {
    if (mFoc === 'All') filtersList.push('M_FOC_BOTTLES > 0');
    else filtersList.push(`M_FOC_BOTTLES:"${mFoc}"`);
  }

  // ---- Product category filter ----
  if (productCategory && productCategory !== 'Product') {
    if (productCategory === 'All') filtersList.push('PRODUCT_COUNT > 0');
    else if (productCategory === 'Coupon') filtersList.push('COUPON_COUNT > 0');
    else filtersList.push(`PRODUCT_CATEGORIES:"${productCategory}"`);
  }

  // ---- Date filter ----
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    filtersList.push(
      `ADDED_BY_DATE_MILLIS >= ${from.getTime()} AND ADDED_BY_DATE_MILLIS <= ${to.getTime()}`
    );
  }

  // ---- Always require COMPLETED status if any filter or query text applied ----
  if (filtersList.length > 0 || (queryText && queryText.trim() !== '')) {
    filtersList.unshift('STATUS:"COMPLETED"');
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `do { ... currentPage++ } while (currentPage < totalPages)`
// loop entirely. browseObjects streams every matching record internally.
async function fetchAllConsumptionReportForExcel(params) {
  const filters = await buildFilters(params);
  const queryText = (params.queryText || '').trim();

  if (!filters && !queryText) {
    console.log('No filters and no queryText — skipping Algolia request.');
    return [];
  }

  console.log('Algolia Filters Sent:', filters);

  const hits = [];
  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  console.log(`Total hits fetched: ${hits.length}`);
  return hits;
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

// FIX: `pick(...) || []` only falls back to [] for null/undefined/''.
// If a record's PRODUCTS/COUPONS field is truthy but not actually an array
// (an object, a string, a number — common with inconsistent Firestore
// documents), `for (const p of products)` throws "products is not iterable"
// and kills the whole export. pickArray guarantees a real array either way.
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
  const d = new Date(dateLike);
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

    // ---- Auto fit-ish column widths ----
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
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