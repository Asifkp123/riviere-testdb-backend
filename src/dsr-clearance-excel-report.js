const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);
const index = client.initIndex('dsrclearance');

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct port of the filter-building logic inside searchAllDsrClearance().
//
// NOTE: preserved as-is from the original Dart, including what looks like a
// pre-existing bug: `STATUS` is hardcoded to "DSR_CLEARED" (the `statusQuery`
// param is never actually used for STATUS), and `ROUTE_NUMBER` is set from
// `statusQuery` instead of a dedicated route param, with a condition
// (`statusQuery != null || statusQuery != "Route"`) that is always true.
// If this wasn't intentional, let me know and I'll fix the logic to filter
// STATUS by statusQuery and ROUTE_NUMBER by a separate routeQuery param.
function buildFilters(params) {
  const { statusQuery, regionQuery, fromDate, toDate } = params;

  const filterableFields = {
    STATUS: 'DSR_CLEARED',
    ROUTE_NUMBER:
      statusQuery !== undefined && statusQuery !== null && statusQuery !== 'Route'
        ? statusQuery
        : null,
  };

  const filtersList = [];
  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value != null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  if (regionQuery && regionQuery !== 'region') {
    if (regionQuery === 'All') {
      filtersList.push('REGION:*');
    } else {
      filtersList.push(`REGION:"${regionQuery}"`);
    }
  }

  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    filtersList.push(`ADDED_DATE >= ${from.getTime()} AND ADDED_DATE <= ${to.getTime()}`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `while (hasMore) { ... page++ }` loop in
// fetchAllDsrClearanceForExcel() + searchAllDsrClearance() entirely.
// `browseObjects` streams every matching record internally via cursor
// pagination handled by the Algolia SDK itself.
async function fetchAllDsrClearance(params) {
  const { queryText } = params;
  const filters = buildFilters(params);

  const hasQueryText = queryText && queryText.trim() !== '';

  if (!filters && !hasQueryText) {
    console.log('⚠️ No filters and no queryText — skipping Algolia request.');
    return [];
  }

  const hits = [];

  try {
    await index.browseObjects({
      query: hasQueryText ? queryText.trim() : '',
      filters,
      batch: (batchHits) => {
        hits.push(...batchHits);
      },
    });
  } catch (err) {
    console.error('Algolia search error dsr clearance:', err);
    return [];
  }

  console.log(`Total records fetched for Excel Dsr Clearance: ${hits.length}`);

  const results = hits.map(mapHitToDsrClearanceModel);

  assignDsrClearanceSerialNumbers(results, 1);

  return results;
}

// Adjust field names below to match your actual Algolia record structure.
// `cancellations` is expected to be an array of up to 4 entries, each with
// a cancel date, executive, and staff remark (matching the 4 repeated
// "Cancel Date / Executive / Staff Remark" column groups in the sheet).
// `products` is expected to be an array of { name, quantity } used to build
// the dynamic trailing product columns.
function mapHitToDsrClearanceModel(hit) {
  const cancellations = Array.isArray(hit.CANCELLATIONS)
    ? hit.CANCELLATIONS.map((c) => ({
        cancelDate: c.CANCEL_DATE ?? '',
        executive: c.EXECUTIVE ?? '',
        staffRemark: c.STAFF_REMARK ?? '',
      }))
    : [];

  const products = Array.isArray(hit.PRODUCTS)
    ? hit.PRODUCTS.map((p) => ({
        name: (p.PRODUCT_NAME ?? p.name ?? '').trim(),
        quantity: Number(p.QUANTITY ?? p.quantity ?? 0),
      }))
    : [];

  return {
    date: hit.ADDED_DATE ? new Date(hit.ADDED_DATE) : null,
    region: hit.REGION ?? '',
    route: hit.ROUTE_NUMBER ?? '',
    customerType: hit.CUSTOMER_TYPE ?? hit.CUSTOMER_CATEGORY ?? '',
    customerName: hit.CUSTOMER_NAME ?? '',
    customerId: hit.CUSTOMER_ID ?? hit.objectID ?? '',
    phoneNumber: hit.PHONE_NUMBER ?? hit.CUSTOMER_PHONE ?? '',
    location: hit.LOCATION ?? '',
    buildingName: hit.BUILDING_NAME ?? '',
    buildingNumber: hit.BUILDING_NUMBER ?? '',
    floor: hit.FLOOR ?? '',
    roomNumber: hit.ROOM_NUMBER ?? hit.ROOM ?? '',
    serviceDay: Array.isArray(hit.SERVICE_DAY)
      ? hit.SERVICE_DAY.join(', ')
      : hit.SERVICE_DAY ?? '',
    cancellations,
    salesManager: hit.SALES_MANAGER ?? '',
    salesManagerRemark: hit.SALES_MANAGER_REMARK ?? '',
    products,
    serialNumber: null,
  };
}

function assignDsrClearanceSerialNumbers(list, start = 1) {
  list.forEach((item, i) => {
    item.serialNumber = start + i;
  });
}

function fmt(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

const FIXED_HEADERS = [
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

const MAX_CANCELLATIONS = 4;

// ---------------- ROW CONVERSION ----------------
// Direct port of convertCustomerReportToRows(list): returns the unique
// dynamic product names as the first element, and the fixed + dynamic
// product-quantity row data for the rest — matching how
// generateDsrClearanceExcel() consumes `convertedRows.first` as headers
// and `convertedRows.sublist(1)` as data rows.
function convertToRows(list) {
  const uniqueProducts = new Set();
  list.forEach((item) => {
    item.products.forEach((p) => {
      if (p.name) uniqueProducts.add(p.name);
    });
  });
  const sortedProducts = Array.from(uniqueProducts).sort((a, b) => a.localeCompare(b));

  const rows = list.map((item) => {
    const row = [
      String(item.serialNumber ?? ''),
      fmt(item.date),
      item.region,
      item.route,
      item.customerType,
      item.customerName,
      item.customerId,
      item.phoneNumber,
      item.location,
      item.buildingName,
      item.buildingNumber,
      item.floor,
      item.roomNumber,
      item.serviceDay,
    ];

    for (let i = 0; i < MAX_CANCELLATIONS; i++) {
      const c = item.cancellations[i];
      row.push(c ? fmt(c.cancelDate) : '');
      row.push(c ? c.executive : '');
      row.push(c ? c.staffRemark : '');
    }

    row.push(item.salesManager);
    row.push(item.salesManagerRemark);

    sortedProducts.forEach((productName) => {
      const match = item.products.find(
        (p) => p.name.toLowerCase() === productName.toLowerCase()
      );
      row.push(match ? match.quantity : 0);
    });

    return row;
  });

  return [sortedProducts, ...rows];
}

// ---------------- EXCEL GENERATION ----------------
// Direct port of generateDsrClearanceExcel().
function buildDsrClearanceWorkbook(list) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');

  const convertedRows = convertToRows(list);
  const dynamicProducts = convertedRows[0];
  const rows = convertedRows.slice(1);

  const headers = [...FIXED_HEADERS, ...dynamicProducts];

  const headerRow = sheet.addRow(headers);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true };
    cell.alignment = { horizontal: 'center' };
  });

  sheet.addRows(rows);

  headers.forEach((_, i) => {
    sheet.getColumn(i + 1).width = 22;
  });

  return workbook;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/dsr-clearance/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const allData = await fetchAllDsrClearance(params);

    const workbook = buildDsrClearanceWorkbook(allData);

    const fileName = `DSR_Clearance_Report_${Date.now()}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('❌ DSR CLEARANCE EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;