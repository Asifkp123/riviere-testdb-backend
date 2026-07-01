const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

const index = client.initIndex('customer care advanced search');

// ---------------- STAFF / PRODUCT NAME LOOKUPS ----------------
async function staffNameForCustomerReportFilter(staffIdOrName) {
  // TODO: implement real lookup
  return staffIdOrName;
}

async function productNameForCustomerReportFilter(productQuery) {
  if (!productQuery) return null;
  // TODO: implement real lookup
  return productQuery;
}

const customerStatusSearchMap = {
  // 'Some Category': ['keyword1', 'keyword2'],
};

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
async function buildFilters(params) {
  const {
    fromWhere,
    fromPetBottle,
    fromPetBottleFoc,
    regionQuery,
    salesExecutiveQuery,
    salesManQuery,
    customerTypeQuery,
    serviceDayQuery,
    statusQuery,
    routeNumber,
    dsrBottlesQuery,
    building,
    buildingNumber,
    customerPrice,
    customerStatus,
    customerVatCategory,
    customerCategory,
    customerType,
    customerLocation,
    staffId,
    staffTypeQuery,
    productQuery,
    foc,
    mFoc,
    fromDate,
    toDate,
  } = params;

  // ---- status mapping ----
  let mappedStatusQuery = statusQuery;
  if (statusQuery) {
    const trimmed = statusQuery.trim().toLowerCase();
    if (trimmed === 'active') mappedStatusQuery = 'ACTIVE';
    else if (trimmed === 'inactive') mappedStatusQuery = 'INACTIVE';
    else if (trimmed === 'onvacation' || trimmed === 'vacation') mappedStatusQuery = 'VACATION';
  }

  // ---- customer type mapping ----
  let mappedCustomerTypeQuery = customerTypeQuery;
  if (customerTypeQuery) {
    const trimmed = customerTypeQuery.trim().toLowerCase();
    if (trimmed === 'corporate customer') mappedCustomerTypeQuery = 'Corporate Customer';
    else if (trimmed === 'watch man' || trimmed === 'watchman') mappedCustomerTypeQuery = 'Watchman';
  }

  const addedByName =
    (staffId && staffId.trim())
      ? await staffNameForCustomerReportFilter(staffId)
      : (salesExecutiveQuery && salesExecutiveQuery !== 'Sales Executive' && salesExecutiveQuery.trim())
        ? await staffNameForCustomerReportFilter(salesExecutiveQuery)
        : (salesManQuery && salesManQuery !== 'Sales Man' && salesManQuery.trim())
          ? await staffNameForCustomerReportFilter(salesManQuery)
          : null;

  const filterableFields = {
    ROUTE_NUMBER: (!routeNumber || routeNumber === 'Route' || !routeNumber.trim()) ? null : routeNumber,
    REGION: (!regionQuery || regionQuery === 'Region' || !regionQuery.trim()) ? null : regionQuery,
    ADDED_BY_NAME: addedByName,
    CUSTOMER_CATEGORY: (!mappedCustomerTypeQuery || mappedCustomerTypeQuery === 'Customer Type' || !mappedCustomerTypeQuery.trim()) ? null : mappedCustomerTypeQuery,
    DELIVERY_DAY: (!serviceDayQuery || serviceDayQuery === 'Service Day' || !serviceDayQuery.trim()) ? null : serviceDayQuery,
    CUSTOMER_STATUS: (!mappedStatusQuery || mappedStatusQuery === 'Status' || !mappedStatusQuery.trim()) ? null : mappedStatusQuery,
    DSR_BOTTLES: (!dsrBottlesQuery || !dsrBottlesQuery.trim()) ? null : dsrBottlesQuery,
    ADDED_ADMIN_TYPE: (!staffTypeQuery || staffTypeQuery === 'Staff Type' || !staffTypeQuery.trim()) ? null : staffTypeQuery,
  };

  const filtersList = [];

  if (fromWhere === 'Existing') filtersList.push('CALL_TYPE:"EXISTING CUSTOMER"');
  if (fromPetBottle === 'Yes') filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  if (fromPetBottleFoc === 'All') filtersList.push('PET_BOTTLE_FOC_COUNT > 0');

  if (customerLocation && customerLocation !== 'All' &&
    customerLocation !== 'Location' &&
    customerLocation.trim()) {
    filtersList.push(`LOCATION:"${customerLocation}"`);
  }
  if (customerPrice) {
    const price = parseFloat(customerPrice);
    if (!Number.isNaN(price)) filtersList.push(`CUSTOMER_PRICE = ${price}`);
  }
  if (mappedStatusQuery) {
    filtersList.push(`CUSTOMER_STATUS:"${mappedStatusQuery}"`);
  }
  if (building && building.trim() && building !== 'All' && building !== 'Building Name') {
    filtersList.push(`BUILDING_NAME:"${building}"`);
  }
  if (buildingNumber && buildingNumber.trim() && buildingNumber !== 'All' && buildingNumber !== 'Building Number') {
    filtersList.push(`BUILDING_NUMBER:"${buildingNumber}"`);
  }
  if (customerType && customerType === 'Pet Bottle Customer') {
    filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  }
  if (customerType === 'Credit Customer') filtersList.push('CREDIT_CUSTOMER:"YES"');
  if (customerType === 'One Time Customer') filtersList.push('ONE_TIME_CUSTOMER:"YES"');

  if (customerCategory) {
    const keywords = customerStatusSearchMap[customerCategory] || [];
    if (keywords.length) {
      const categoryFilter = keywords.map(k => `CUSTOMER_CATEGORY_LOWERCASE:"${k}"`).join(' OR ');
      filtersList.push(`(${categoryFilter})`);
    }
  }

  if (customerVatCategory) filtersList.push(`CUSTOMER_TAX_CATEGORY:"${customerVatCategory}"`);

  const productName = await productNameForCustomerReportFilter(productQuery);
  if (productName) filtersList.push(`PRODUCT_NAMES:"${productName}"`);

  for (const [key, value] of Object.entries(filterableFields)) {
    if (value !== null && String(value).trim() !== '') {
      if (key === 'DSR_BOTTLES') filtersList.push(`${key} = ${value}`);
      else filtersList.push(`${key}:"${value}"`);
    }
  }

  const subFilters = [];
  if (foc && foc.trim()) {
    if (foc === 'FOC') subFilters.push('EXTRA_APPROVED_FOC_COUNT > 0');
    else if (foc !== 'All') subFilters.push(`EXTRA_APPROVED_FOC_COUNT:"${foc}"`);
  }
  if (mFoc && mFoc.trim()) {
    if (mFoc === 'MFOC') subFilters.push('NUMBER_OF_MARKETING_FOC_BOTTLES > 0');
    else if (mFoc !== 'All') subFilters.push(`NUMBER_OF_MARKETING_FOC_BOTTLES:"${mFoc}"`);
  }
  if (subFilters.length === 1) filtersList.push(subFilters[0]);
  else if (subFilters.length > 1) filtersList.push(`(${subFilters.join(' OR ')})`);

  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const fromMillis = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0).getTime();
    const toMillis = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999).getTime();
    filtersList.push(`ADDED_DATE >= ${fromMillis} AND ADDED_DATE <= ${toMillis}`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL CUSTOMERS ----------------
async function fetchAllCustomersForExcel(params) {
  const filters = await buildFilters(params);
  const queryText = (params.queryText || '').trim();

  const hits = [];

  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  // Debug: log the raw keys of the first hit so you can confirm exactly
  // what field names Algolia is returning. Remove once confirmed.
  if (hits.length) {
    console.log('RAW HIT SAMPLE:', JSON.stringify(hits[0], null, 2));
  }

  return hits;
}

// ---------------- DEFENSIVE FIELD PICKER ----------------
// Tries several likely key casings for a field (lowerCamelCase,
// UPPER_SNAKE_CASE, snake_case) and returns the first defined, non-null
// value found. This guards against the Algolia FILTER attribute names
// (often UPPER_SNAKE_CASE, e.g. REGION) not matching the actual keys
// returned inside each hit (often lowerCamelCase, e.g. region / customerName).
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
router.get('/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllCustomersForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customer Report');

    const dateRange = params.fromDate && params.toDate
      ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
      : 'All Dates';

    const headers = [
      'SL', 'ADDED DATE', 'REGION', 'ROUTE', 'CUSTOMER ID', 'CUSTOMER CODE',
      'CUSTOMER NAME', 'PHONE NUMBER', 'LOCATION', 'BUILDING NAME',
      'BUILDING NUMBER', 'FLOOR', 'ROOM', 'SERVICE DAY', 'ENQUIRY ADDED BY',
      'DSR BOTTLES', 'Deposit Gallon Bottle', 'Facility Gallon Bottle',
      'Facility Hot & Cool Dispenser', 'JOINED DATE', 'VAT CATEGORY',
      'STATUS', 'INACTIVE DATE',
    ];

    const lastColumn = getExcelColumnName(headers.length);

    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'All Customers Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    sheet.mergeCells(`A2:${lastColumn}2`);
    sheet.getCell('A2').value = `Date Range: ${dateRange}`;
    sheet.getCell('A2').font = { bold: true };

    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9EAD3' },
      };
    });

    // ---- Data rows, using the defensive pick()/pickStr() helpers ----
    const rows = excelDataList.map((c, idx) => {
      const serviceDayRaw = pick(c, ['serviceDay', 'DELIVERY_DAY', 'service_day', 'deliveryDay']);
      const serviceDayText = Array.isArray(serviceDayRaw)
        ? serviceDayRaw.filter(Boolean).join(', ')
        : (serviceDayRaw || '');

      const taxCat = pickStr(c, ['taxCategory', 'CUSTOMER_TAX_CATEGORY', 'tax_category']).toUpperCase();
      const vatCategoryText = taxCat.includes('INC')
        ? 'Including'
        : taxCat.includes('EXC')
          ? 'Excluding'
          : pickStr(c, ['taxCategory', 'CUSTOMER_TAX_CATEGORY', 'tax_category']);

      const status = pickStr(c, ['customerStatus', 'CUSTOMER_STATUS', 'customer_status', 'status']).toUpperCase();
      const statusText = status === 'ACTIVE'
        ? 'Active'
        : status === 'INACTIVE'
          ? 'Inactive'
          : status === 'VACATION'
            ? 'Vacation'
            : pickStr(c, ['customerStatus', 'CUSTOMER_STATUS', 'customer_status', 'status']);

      const inactiveDateRaw = pick(c, ['inactiveDate', 'INACTIVE_DATE', 'inactive_date']);
      const inactiveDateText = (status === 'INACTIVE' && inactiveDateRaw) ? fmt(inactiveDateRaw) : '';

      const customerCode = pickStr(c, ['customerCode', 'CUSTOMER_CODE', 'customer_code']);
      const customerId = pickStr(c, ['customerId', 'CUSTOMER_ID', 'objectID', 'customer_id']);
      const customerIdText = customerCode !== '' ? customerCode : customerId;

      const addedDateRaw = pick(c, ['addedDate', 'ADDED_DATE', 'added_date', 'createdAt']);

      return [
        String(idx + 1),
        fmt(addedDateRaw),
        pickStr(c, ['region', 'REGION']),
        pickStr(c, ['route', 'ROUTE', 'routeNumber', 'ROUTE_NUMBER']),
        customerIdText,
        customerCode,
        pickStr(c, ['customerName', 'CUSTOMER_NAME', 'customer_name', 'name']),
        pickStr(c, ['customerPhone', 'CUSTOMER_PHONE', 'customer_phone', 'phone', 'phoneNumber', 'PHONE_NUMBER']),
        pickStr(c, ['location', 'LOCATION']),
        pickStr(c, ['buildingName', 'BUILDING_NAME', 'building_name']),
        pickStr(c, ['buildingNumber', 'BUILDING_NUMBER', 'building_number']),
        pickStr(c, ['floor', 'FLOOR']),
        pickStr(c, ['roomNumber', 'ROOM_NUMBER', 'room_number', 'room']),
        serviceDayText,
        pickStr(c, ['addedBy', 'ADDED_BY_NAME', 'added_by', 'addedByName', 'salesexecutive', 'salesExecutive']),
        pickStr(c, ['dsrBottles', 'DSR_BOTTLES', 'dsr_bottles']),
        pickStr(c, ['depositCount', 'DEPOSIT_COUNT', 'deposit_count']),
        pickStr(c, ['facilityCount', 'FACILITY_COUNT', 'facility_count']),
        pickStr(c, ['hotAndCoolDispenserCount', 'HOT_AND_COOL_DISPENSER_COUNT', 'hot_and_cool_dispenser_count']),
        fmt(addedDateRaw),
        vatCategoryText,
        statusText,
        inactiveDateText,
      ];
    });

    sheet.addRows(rows, 'i');
   const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFFFFFF' },
        };
      }
    }
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
    });

    const fileName = params.fromWhere === 'Existing'
      ? `Existing_customers_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`
      : `all_customers_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;