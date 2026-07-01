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
// Mirrors staffNameForCustomerReportFilter / productNameForCustomerReportFilter
// from the Dart code. Replace with real DB/lookup logic if these need to
// resolve an ID to a display name rather than pass through as-is.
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
// Direct port of the filter-building logic inside searchAllCustomers().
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
  // FIX: `customerStatus` and `statusQuery` were previously BOTH being pushed
  // into the filter string as separate CUSTOMER_STATUS clauses. Since Algolia
  // ANDs all filters together, having two different values for the same
  // facet (e.g. CUSTOMER_STATUS:"Active" AND CUSTOMER_STATUS:"ACTIVE") makes
  // it impossible for any record to match, silently returning zero hits.
  // We now resolve a single status value, preferring `customerStatus` (the
  // more specific/raw filter) and falling back to the mapped `statusQuery`.
  let mappedStatusQuery = statusQuery;
  if (statusQuery) {
    const trimmed = statusQuery.trim().toLowerCase();
    if (trimmed === 'active') mappedStatusQuery = 'ACTIVE';
    else if (trimmed === 'inactive') mappedStatusQuery = 'INACTIVE';
    else if (trimmed === 'onvacation' || trimmed === 'vacation') mappedStatusQuery = 'VACATION';
  }

  const resolvedStatus =
    (customerStatus && customerStatus.trim())
      ? customerStatus.trim()
      : (mappedStatusQuery && mappedStatusQuery !== 'Status' && mappedStatusQuery.trim())
        ? mappedStatusQuery.trim()
        : null;

  // ---- customer type mapping ----
  let mappedCustomerTypeQuery = customerTypeQuery;
  if (customerTypeQuery) {
    const trimmed = customerTypeQuery.trim().toLowerCase();
    if (trimmed === 'corporate customer') mappedCustomerTypeQuery = 'Corporate Customer';
    else if (trimmed === 'watch man' || trimmed === 'watchman') mappedCustomerTypeQuery = 'Watchman';
  }

  // ---- ADDED_BY_NAME resolution (staffId > salesExecutiveQuery > salesManQuery) ----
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
    // NOTE: CUSTOMER_STATUS removed from here — handled once via `resolvedStatus` below.
    DSR_BOTTLES: (!dsrBottlesQuery || !dsrBottlesQuery.trim()) ? null : dsrBottlesQuery,
    ADDED_ADMIN_TYPE: (!staffTypeQuery || staffTypeQuery === 'Staff Type' || !staffTypeQuery.trim()) ? null : staffTypeQuery,
  };

  const filtersList = [];

  if (fromWhere === 'Existing') filtersList.push('CALL_TYPE:"EXISTING CUSTOMER"');
  if (fromPetBottle === 'Yes') filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  if (fromPetBottleFoc === 'All') filtersList.push('PET_BOTTLE_FOC_COUNT > 0');

  // FIX: Algolia filter syntax only accepts double quotes for string values.
  // Single quotes are not a valid string delimiter and can cause the filter
  // to be rejected or silently mismatch. Changed to double quotes.
  if (customerLocation && customerLocation !== 'All' &&
    customerLocation !== 'Location' &&
    customerLocation.trim()) {
    filtersList.push(`LOCATION:"${customerLocation}"`);
  }

  if (customerPrice) {
    const price = parseFloat(customerPrice);
    if (!Number.isNaN(price)) filtersList.push(`CUSTOMER_PRICE = ${price}`);
  }

  // FIX: single CUSTOMER_STATUS clause instead of two competing ones.
  if (resolvedStatus) {
    filtersList.push(`CUSTOMER_STATUS:"${resolvedStatus}"`);
  }

  if (building && building.trim() && building !== 'All' && building !== 'Building Name') {
    filtersList.push(`BUILDING_NAME:"${building}"`);
  }
  if (buildingNumber && buildingNumber.trim() && buildingNumber !== 'All' && buildingNumber !== 'Building Number') {
    filtersList.push(`BUILDING_NUMBER:"${buildingNumber}"`);
  }

  if (customerType === 'Pet Bottle Customer') filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  if (customerType === 'Credit Customer') filtersList.push('CREDIT_CUSTOMER:"YES"');
  if (customerType === 'One Time Customer') filtersList.push('ONE_TIME_CUSTOMER:"YES"');

  if (customerCategory && customerCategory.trim()) {
    const keywords = customerStatusSearchMap[customerCategory] || [];
    if (keywords.length) {
      const categoryFilter = keywords.map(k => `CUSTOMER_CATEGORY_LOWERCASE:"${k}"`).join(' OR ');
      filtersList.push(`(${categoryFilter})`);
    }
  }

  if (customerVatCategory && customerVatCategory.trim()) {
    filtersList.push(`CUSTOMER_TAX_CATEGORY:"${customerVatCategory}"`);
  }

const productName = await productNameForCustomerReportFilter(productQuery);
if (productName && productName.trim() && productName.trim() !== 'Product') {
  filtersList.push(`PRODUCT_NAMES:"${productName}"`);
}

  // numeric vs string filters
  for (const [key, value] of Object.entries(filterableFields)) {
    if (value !== null && String(value).trim() !== '') {
      if (key === 'DSR_BOTTLES') filtersList.push(`${key} = ${value}`);
      else filtersList.push(`${key}:"${value}"`);
    }
  }

  // ---- combined FOC / MFOC OR filter ----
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

  // ---- date filter (ADDED_DATE) ----
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const fromMillis = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0).getTime();
    const toMillis = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999).getTime();
    filtersList.push(`ADDED_DATE >= ${fromMillis} AND ADDED_DATE <= ${toMillis}`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL CUSTOMERS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `do { ... currentPage++ } while (currentPage < totalPages)`
// loop entirely. browseObjects streams every matching record internally.
async function fetchAllCustomersForExcel(params) {
  const filters = await buildFilters(params);
  const queryText = (params.queryText || '').trim();

  // DEBUG: log the resolved filter string and query text so mismatches
  // (bad facet names, contradictory values, wrong quoting, etc.) are visible
  // immediately in the server logs instead of showing up as a silent empty
  // Excel file. Safe to remove once you've confirmed filters look right.
  console.log('[excel-direct] queryText:', JSON.stringify(queryText));
  console.log('[excel-direct] filters:', filters);

  const hits = [];

  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  console.log('[excel-direct] total hits fetched:', hits.length);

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
router.get('/existing-customers/excel-direct', async (req, res) => {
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

    // ---- Title ----
    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'All Customers Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Date range row ----
    sheet.mergeCells(`A2:${lastColumn}2`);
    sheet.getCell('A2').value = `Date Range: ${dateRange}`;
    sheet.getCell('A2').font = { bold: true };

    // ---- Header row (row 4) ----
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

    // ---- Data rows ----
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

      // customerId column shows customerCode if present, otherwise falls
      // back to customerId (matches Dart's intended behavior).
      const customerCode = pickStr(c, ['customerCode', 'CUSTOMER_CODE', 'customer_code']);
      const customerId = pickStr(c, ['customerId', 'CUSTOMER_ID', 'objectID', 'customer_id']);
      const customerIdText = customerCode !== '' ? customerCode : customerId;

      const addedDateRaw = pick(c, ['addedDate', 'ADDED_DATE', 'added_date', 'createdAt']);

      const addedBy = pickStr(c, ['addedBy', 'ADDED_BY_NAME', 'added_by', 'addedByName']);
      const salesexecutive = pickStr(c, ['salesexecutive', 'salesExecutive', 'SALES_EXECUTIVE']);
      const enquiryAddedBy = addedBy !== '' ? addedBy : salesexecutive;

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
        enquiryAddedBy,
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

    // ---- Force all data rows (row 5 onward) to a white background ----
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

    // ---- Auto fit-ish column widths ----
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
    console.error('ALL CUSTOMERS EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;