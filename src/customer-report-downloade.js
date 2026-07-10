const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIREBASE ADMIN INIT ----------------
// Assumes firebase-admin is already initialized elsewhere in your app
// (admin.initializeApp(...)). If this file is loaded before that happens,
// move the initializeApp() call here instead.
const db = admin.firestore();
const CUSTOMERS_COLLECTION = 'CUSTOMERS';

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

// ---------------- STAFF TYPE VALUE MAPPING ----------------
// TODO: mirror the real mapping used by _mapStaffTypeQueryToStoredValues in
// the Flutter app (e.g. a UI label like "Driver" might map to one or more
// stored ADDED_ADMIN_TYPE values). Left as an identity mapping for now so
// the filter behaves like a plain equality check until this is filled in.
function mapStaffTypeQueryToStoredValues(staffTypeQuery) {
  const trimmed = staffTypeQuery.trim();
  const lower = trimmed.toLowerCase();
 
  if (lower === 'sales man' || lower === 'salesman') {
    return ['Salesman', 'Sales Man', 'salesman'];
  }
  if (lower === 'sales executive' || lower === 'salesexecutive') {
    return ['salesexecutive', 'sales executive'];
  }
  if (lower === 'driver') {
    return ['Driver', 'driver'];
  }
  if (lower === 'customercare' || lower === 'customer care') {
    return ['Customer Care', 'customer care'];
  }
  // Fallback: no mapping needed, use as-is.
  return [trimmed];
}

async function buildFirestoreQuery(params) {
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
    section,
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

  let query = db.collection(CUSTOMERS_COLLECTION);

  if (fromWhere === 'Existing') {
    query = query.where('CALL_TYPE', '==', 'EXISTING CUSTOMER');
  }
  if (fromPetBottle === 'Yes') {
    query = query.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
  }
  if (routeNumber && routeNumber !== 'Route' && routeNumber.trim()) {
    query = query.where('ROUTE_NUMBER', '==', routeNumber);
  }
  if (regionQuery && regionQuery !== 'Region' && regionQuery.trim()) {
    query = query.where('REGION', '==', regionQuery);
  }

  const addedByName =
    (staffId && staffId.trim())
      ? await staffNameForCustomerReportFilter(staffId)
      : (salesExecutiveQuery && salesExecutiveQuery !== 'Sales Executive' && salesExecutiveQuery.trim())
        ? await staffNameForCustomerReportFilter(salesExecutiveQuery)
        : (salesManQuery && salesManQuery !== 'Sales Man' && salesManQuery.trim())
          ? await staffNameForCustomerReportFilter(salesManQuery)
          : null;
  if (addedByName) {
    query = query.where('ADDED_BY_NAME', '==', addedByName);
  }

  if (mappedCustomerTypeQuery && mappedCustomerTypeQuery !== 'Customer Type' && mappedCustomerTypeQuery.trim()) {
    query = query.where('CUSTOMER_CATEGORY', '==', mappedCustomerTypeQuery);
  }

  // DELIVERY_DAY is an array field in Firestore -> array-contains, not '=='.
  if (serviceDayQuery && serviceDayQuery !== 'Service Day' && serviceDayQuery.trim()) {
    query = query.where('DELIVERY_DAY', 'array-contains', serviceDayQuery);
  }

  if (mappedStatusQuery && mappedStatusQuery !== 'Status' && mappedStatusQuery.trim()) {
    query = query.where('CUSTOMER_STATUS', '==', mappedStatusQuery);
  }

  if (dsrBottlesQuery && dsrBottlesQuery.trim()) {
    const n = Number(dsrBottlesQuery);
    query = query.where('DSR_BOTTLES', '==', Number.isNaN(n) ? dsrBottlesQuery : n);
  }

  if (staffTypeQuery && staffTypeQuery !== 'Staff Type' && staffTypeQuery.trim()) {
    const mappedValues = mapStaffTypeQueryToStoredValues(staffTypeQuery);
    if (mappedValues && mappedValues.length) {
      query = mappedValues.length === 1
        ? query.where('ADDED_ADMIN_TYPE', '==', mappedValues[0])
        : query.where('ADDED_ADMIN_TYPE', 'in', mappedValues.slice(0, 30));
    }
  }

  if (customerLocation && customerLocation !== 'All' && customerLocation !== 'Location' && customerLocation.trim()) {
    query = query.where('LOCATION', '==', customerLocation);
  }

  if (customerPrice && customerPrice.trim()) {
    const price = parseFloat(customerPrice);
    if (!Number.isNaN(price)) query = query.where('CUSTOMER_PRICE', '==', price);
  }

  if (customerStatus && customerStatus.trim()) {
    query = query.where('CUSTOMER_STATUS', '==', customerStatus);
  }

  if (section && section.trim()) {
    query = query.where('SECTION', '==', section);
  }

  if (building && building.trim() && building !== 'All' && building !== 'Building Name') {
    query = query.where('BUILDING_NAME', '==', building);
  }
  if (buildingNumber && buildingNumber.trim() && buildingNumber !== 'All' && buildingNumber !== 'Building Number') {
    query = query.where('BUILDING_NUMBER', '==', buildingNumber);
  }

  if (customerType === 'Pet Bottle Customer') {
    query = query.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
  }
  if (customerType === 'Credit Customer') {
    query = query.where('CREDIT_CUSTOMER', '==', 'YES');
  }
  if (customerType === 'One Time Customer') {
    query = query.where('ONE_TIME_CUSTOMER', '==', 'YES');
  }

  if (customerCategory && customerCategory.trim()) {
    const keywords = customerStatusSearchMap[customerCategory] || [];
    if (keywords.length) {
      // Native Firestore 'in' (max 30 values) - same OR semantics as the
      // old Algolia OR-block, done as a real query instead of in-memory.
      query = query.where('CUSTOMER_CATEGORY_LOWERCASE', 'in', keywords.slice(0, 30));
    }
  }

  if (customerVatCategory && customerVatCategory.trim()) {
    query = query.where('CUSTOMER_TAX_CATEGORY', '==', customerVatCategory);
  }

  // ADDED_DATE is a Firestore Timestamp field -> compare against
  // Timestamp.fromDate(...), not raw millis numbers.
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const startOfDay = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0);
    const endOfDay = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
    query = query
      .where('ADDED_DATE', '>=', admin.firestore.Timestamp.fromDate(startOfDay))
      .where('ADDED_DATE', '<=', admin.firestore.Timestamp.fromDate(endOfDay));
  }

  // Always order by ADDED_DATE, matching the Flutter query, so pagination
  // cursors are consistent regardless of which filters are active.
  query = query.orderBy('ADDED_DATE', 'desc');

  // ---- Left out of the base query on purpose (matches the Flutter code's
  // own note): PRODUCT_NAMES (would need its own composite index/array
  // clause), FOC/MFOC OR-combos, PET_BOTTLE_FOC_COUNT>0, and free-text
  // search. Applied in-memory below instead. ----
  const productName = await productNameForCustomerReportFilter(productQuery);
  const queryText = (params.queryText || '').trim().toLowerCase();

  const postFilters = (docData) => {
    if (productName) {
      const names = docData.PRODUCT_NAMES;
      const list = Array.isArray(names) ? names : (names ? [names] : []);
      if (!list.includes(productName)) return false;
    }

    // fromPetBottleFoc: 'All' meant PET_BOTTLE_FOC_COUNT > 0 in Algolia
    if (fromPetBottleFoc === 'All') {
      const focCount = Number(docData.PET_BOTTLE_FOC_COUNT || 0);
      if (!(focCount > 0)) return false;
    }

    // foc / mFoc OR-combo
    const focPass = (() => {
      if (!foc || !foc.trim()) return null; // not applicable
      if (foc === 'FOC') return Number(docData.EXTRA_APPROVED_FOC_COUNT || 0) > 0;
      if (foc === 'All') return null;
      return String(docData.EXTRA_APPROVED_FOC_COUNT) === String(foc);
    })();
    const mFocPass = (() => {
      if (!mFoc || !mFoc.trim()) return null;
      if (mFoc === 'MFOC') return Number(docData.NUMBER_OF_MARKETING_FOC_BOTTLES || 0) > 0;
      if (mFoc === 'All') return null;
      return String(docData.NUMBER_OF_MARKETING_FOC_BOTTLES) === String(mFoc);
    })();
    if (focPass !== null || mFocPass !== null) {
      const results = [focPass, mFocPass].filter((v) => v !== null);
      if (!results.some(Boolean)) return false;
    }

    // free-text search across a few common display fields, since Firestore
    // has no built-in full-text search like Algolia's `query` param
    if (queryText) {
      const haystack = [
        docData.CUSTOMER_NAME, docData.customerName,
        docData.CUSTOMER_CODE, docData.customerCode,
        docData.PHONE_NUMBER, docData.phone,
        docData.LOCATION, docData.location,
      ].filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(queryText)) return false;
    }

    return true;
  };

  return { query, postFilters };
}

// ---------------- FETCH ALL CUSTOMERS ----------------
async function fetchAllCustomersForExcel(params) {
  // DEBUG: confirm what the endpoint actually received
  console.log('INCOMING PARAMS:', JSON.stringify(params, null, 2));

  const { query, postFilters } = await buildFirestoreQuery(params);

  // DEBUG: sanity check the collection itself has documents at all,
  // independent of any filters. If this logs 0, the problem is the
  // collection name / project / credentials, not the filters below.
  try {
    const rawCountSnap = await db.collection(CUSTOMERS_COLLECTION).limit(1).get();
    console.log(
      `DEBUG: collection "${CUSTOMERS_COLLECTION}" has at least`,
      rawCountSnap.size, 'doc(s) visible with current credentials.'
    );
    if (!rawCountSnap.empty) {
      console.log('DEBUG: sample raw doc from collection:', JSON.stringify(rawCountSnap.docs[0].data(), null, 2));
    }
  } catch (probeErr) {
    console.log('DEBUG: raw collection probe failed:', probeErr.message);
  }

  const hits = [];
  const BATCH_SIZE = 500;
  let lastDoc = null;
  let totalFetchedBeforePostFilter = 0;

  // Paginate through Firestore results in batches instead of Algolia's
  // browseObjects, since Firestore snapshots don't stream the whole
  // collection in one call.
  for (;;) {
    let batchQuery = query.limit(BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (queryErr) {
      // A missing composite index is the #1 silent-empty-result cause for
      // compound where() + orderBy() queries. Firestore normally throws here
      // with a link to auto-create the index - log it loudly so it isn't
      // swallowed by the outer try/catch's generic error message.
      console.error('DEBUG: Firestore query.get() threw:', queryErr.message);
      throw queryErr;
    }

    if (snapshot.empty) {
      console.log('DEBUG: this batch returned 0 docs from the filtered query.');
      break;
    }

    totalFetchedBeforePostFilter += snapshot.docs.length;

    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      if (postFilters(data)) {
        hits.push({ ...data, objectID: doc.id });
      }
    });

    lastDoc = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.docs.length < BATCH_SIZE) break;
  }

  console.log(
    `DEBUG: fetched ${totalFetchedBeforePostFilter} doc(s) from Firestore before in-memory postFilters, ` +
    `${hits.length} remained after postFilters.`
  );

  // Debug: log the raw keys of the first hit so you can confirm exactly
  // what field names Firestore is returning. Remove once confirmed.
  if (hits.length) {
    console.log('RAW HIT SAMPLE:', JSON.stringify(hits[0], null, 2));
  }

  return hits;
}

// ---------------- DEFENSIVE FIELD PICKER ----------------
// Tries several likely key casings for a field (lowerCamelCase,
// UPPER_SNAKE_CASE, snake_case) and returns the first defined, non-null
// value found. This guards against the Firestore filter field names (often
// UPPER_SNAKE_CASE, e.g. REGION) not matching the actual keys stored in each
// document (often lowerCamelCase, e.g. region / customerName).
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
  // Firestore Timestamp objects have a toDate() method; plain millis/strings
  // also need to work here since some fields may be stored as numbers.
  const d = dateLike && typeof dateLike.toDate === 'function'
    ? dateLike.toDate()
    : new Date(dateLike);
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