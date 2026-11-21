const express = require('express');
const admin = require('firebase-admin');

const router = express.Router();

const db = admin.firestore();
const COLLECTION_NAME = 'SERVICE_AGREEMENTS';
const FETCH_BATCH_SIZE = 500;

// ==================================================================
// SHARED HELPERS
// ==================================================================

// ---------------- DATE FORMAT HELPER ----------------
function fmtDateTime(millisOrDate) {
  if (!millisOrDate) return '';
  const d = new Date(millisOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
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
  return Number.isNaN(n) ? 0 : n;
}

// ---------------- FIRESTORE TIMESTAMP -> MILLIS HELPER ----------------
// ADDED_BY_DATE_MILLIS is stored as a plain number in this collection (per
// the Flutter query, which compares it against millisecondsSinceEpoch), but
// this helper is kept defensive in case some documents still carry a
// Firestore Timestamp for this field.
function toMillisIfTimestamp(value) {
  if (value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return value;
}

// ---------------- BUILD FIRESTORE BASE QUERY ----------------
// Mirrors _buildServiceAgreementBaseQuery from the Flutter app field-for-field.
function buildFirestoreQuery(params) {
  const {
    regionQuery,
    salesManQuery,
    customerTypeQuery,
    serviceDayQuery,
    productName,
    routeNumber,
    staffType,
    fromDate,
    toDate,
    serviceAgreementType,
  } = params;

  let ref = db.collection(COLLECTION_NAME);

  if (serviceAgreementType && serviceAgreementType.trim()) {
    ref = ref.where('AGREEMENT_TYPE', '==', serviceAgreementType);
  }
  if (routeNumber && routeNumber !== 'Route' && routeNumber.trim()) {
    ref = ref.where('ROUTE_NUMBER', '==', routeNumber);
  }
  if (regionQuery && regionQuery !== 'Region' && regionQuery.trim()) {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (salesManQuery && salesManQuery !== 'Salesman' && salesManQuery.trim()) {
    ref = ref.where('ADDED_BY_NAME', '==', salesManQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type' && customerTypeQuery.trim()) {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (serviceDayQuery && serviceDayQuery !== 'Service Day' && serviceDayQuery.trim()) {
     ref = ref.where('DELIVERY_DAY', 'array-contains', serviceDayQuery);
  }
  if (staffType && staffType !== 'Staff Type' && staffType.trim()) {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (productName && productName !== 'Products' && productName.trim()) {
    ref = ref.where('PRODUCT_IDS', 'array-contains', productName);
  }

  // FIX: ADDED_BY_DATE_MILLIS is a plain epoch-millis number in Firestore,
  // not a Timestamp. Comparing it against Timestamp.fromDate(...) matches
  // nothing and silently returns zero docs whenever a date range is
  // supplied. Compare against the same millisecondsSinceEpoch-equivalent
  // number the Flutter query uses instead.
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const startOfDayMillis = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0).getTime();
    const endOfDayMillis = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999).getTime();
    ref = ref
      .where('ADDED_BY_DATE_MILLIS', '>=', startOfDayMillis)
      .where('ADDED_BY_DATE_MILLIS', '<=', endOfDayMillis);
  }

  return ref.orderBy('ADDED_BY_DATE_MILLIS', 'desc');
}

// ---------------- FETCH ALL SERVICE AGREEMENTS (paged internally) ----------------
async function fetchAllServiceAgreements(params) {
  console.log('[service-agreement] incoming params:', JSON.stringify(params, null, 2));

  const queryText = (params.queryText || '').trim().toLowerCase();
  const baseQuery = buildFirestoreQuery(params);

  const allDocs = [];
  let lastDoc = null;

  while (true) {
    let batchQuery = baseQuery.limit(FETCH_BATCH_SIZE);
    if (lastDoc) {
      batchQuery = batchQuery.startAfter(lastDoc);
    }

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (queryErr) {
      // A missing composite index is the #1 silent-empty-result cause for
      // compound where()+orderBy() queries - surface it loudly instead of
      // letting it collapse into a generic empty result / 500.
      console.error('[service-agreement] Firestore query.get() threw:', queryErr.message);
      throw queryErr;
    }

    if (snapshot.empty) break;

    for (const doc of snapshot.docs) {
      allDocs.push(doc.data());
    }

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    if (snapshot.docs.length < FETCH_BATCH_SIZE) break;
  }

  console.log(`[service-agreement] fetched ${allDocs.length} doc(s) from Firestore before queryText filter.`);

  if (!queryText) return allDocs;

  const filtered = allDocs.filter((data) => {
    const nameMatch = pickStr(data, ['customerName', 'CUSTOMER_NAME']).toLowerCase().includes(queryText);
    const idMatch = pickStr(data, ['customerId', 'CUSTOMER_ID', 'objectID']).toLowerCase().includes(queryText);
    const phoneMatch = pickStr(data, ['customerPhone', 'CUSTOMER_PHONE']).toLowerCase().includes(queryText);
    return nameMatch || idMatch || phoneMatch;
  });

  console.log(`[service-agreement] ${filtered.length} doc(s) remained after queryText filter.`);

  return filtered;
}

// ---------------- PRODUCT QUANTITY HELPER ----------------
function getProductQuantity(item, productLabel) {
  if (productLabel === 'Five Gallon - Deposit') {
    return Number(pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE'])?.DEPOSIT ?? 0);
  }
  if (productLabel === 'Five Gallon - Facility') {
    return Number(pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE'])?.FACILITY ?? 0);
  }
  if (productLabel === 'Five Gallon - Sales') {
    return Number(pick(item, ['filledFiveGallonBottle', 'FILLED_FIVE_GALLON_BOTTLE']) ?? 0);
  }

  const products = pick(item, ['products', 'PRODUCTS']) || {};
  for (const key of Object.keys(products)) {
    const value = products[key];
    if (value && typeof value === 'object') {
      const name = value.NAME?.toString() || value.name?.toString() || key;
      if (name === productLabel) {
        return Number(value.QUANTITY ?? value.quantity ?? 0);
      }
    }
  }
  return 0;
}

// ---------------- UNIQUE PRODUCT NAMES (computed in one pass) ----------------
function getUniqueProductNames(list) {
  const productNames = new Set();

  for (const item of list) {
    const fiveGallon = pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE']) || {};
    if ((fiveGallon.DEPOSIT ?? 0) > 0) productNames.add('Five Gallon - Deposit');
    if ((fiveGallon.FACILITY ?? 0) > 0) productNames.add('Five Gallon - Facility');

    const filledFiveGallon = Number(pick(item, ['filledFiveGallonBottle', 'FILLED_FIVE_GALLON_BOTTLE']) ?? 0);
    if (filledFiveGallon > 0) productNames.add('Five Gallon - Sales');

    const products = pick(item, ['products', 'PRODUCTS']);
    if (products) {
      for (const key of Object.keys(products)) {
        const value = products[key];
        if (value && typeof value === 'object') {
          const name = value.NAME?.toString() || value.name?.toString() || key;
          const quantity = value.QUANTITY ?? value.quantity ?? 0;
          if (quantity > 0) productNames.add(name);
        }
      }
    }
  }

  return Array.from(productNames).sort();
}

// ---------------- CSV CELL ESCAPER ----------------
function csvCell(value) {
  return String(value ?? '')
    .replace(/,/g, ';')
    .replace(/[\n\r]+/g, ' ');
}

// ---------------- SHARED CSV BUILDER ----------------
function buildCsvContent({
  exportData,
  agreementTypeLabel,
  bottleColumnLabel,
  bottleValueFn,
  includeRemarks = false,
  remarksAtEnd = false,
}) {
  const uniqueProducts = getUniqueProductNames(exportData);

  const headers = [
    'Sl',
    'Region',
    'Route',
    ...(bottleColumnLabel ? [bottleColumnLabel] : []),
    'Date & Time',
    ...(includeRemarks && !remarksAtEnd ? ['Remarks'] : []),
    'Added By Staff Name',
    'Added By Staff Type',
    'Refferal Staff Name',
    'Refferal Staff Type',
    'Customer Type',
    'Customer Name',
    'Customer ID',
    'Phone Number',
    'Email',
    'Service Day',
    'DSR Bottles',
    'Location',
    'Building Name',
    'Building Number',
    'Floor',
    'Room Number',
    ...uniqueProducts,
    ...(includeRemarks && remarksAtEnd ? ['Remarks'] : []),
  ];

  const lines = [];
  lines.push('Service Agreement Report');
  lines.push(`Agreement Type: ${agreementTypeLabel}`);
  lines.push('');
  lines.push(headers.map(csvCell).join(','));

  exportData.forEach((settlement, i) => {
    const rawAddedByDate = pick(settlement, ['addedByDateString', 'addedByDate', 'ADDED_BY_DATE_MILLIS']);
    const addedByDate = toMillisIfTimestamp(rawAddedByDate);
    const dateTimeStr = typeof addedByDate === 'string' && Number.isNaN(Number(addedByDate))
      ? addedByDate
      : fmtDateTime(addedByDate);

    const row = [
      String(i + 1),
      pickStr(settlement, ['region', 'REGION']),
      pickStr(settlement, ['route', 'ROUTE_NUMBER']),
      ...(bottleValueFn ? [bottleValueFn(settlement)] : []),
      dateTimeStr,
      ...(includeRemarks && !remarksAtEnd ? [pickStr(settlement, ['remark', 'REMARKS'])] : []),
      pickStr(settlement, ['addedByName', 'ADDED_BY_NAME']),
      pickStr(settlement, ['addedByType', 'ADDED_ADMIN_TYPE']),
      pickStr(settlement, ['referalByName', 'REFERAL_BY_NAME', 'referralByName', 'REFERRAL_BY_NAME']),
      pickStr(settlement, ['referalByStaffType', 'REFERAL_BY_STAFF_TYPE', 'referralByStaffType', 'REFERRAL_BY_STAFF_TYPE']),
      pickStr(settlement, ['customerType', 'CUSTOMER_CATEGORY']),
      pickStr(settlement, ['customerName', 'CUSTOMER_NAME']),
      pickStr(settlement, ['customerId', 'CUSTOMER_ID', 'objectID']),
      pickStr(settlement, ['customerPhone', 'CUSTOMER_PHONE']),
      pickStr(settlement, ['customerEmail', 'EMAIL_ID']),
      pickStr(settlement, ['serviceDay', 'DELIVERY_DAY']),
      pickStr(settlement, ['dsrBottle', 'DSR_BOTTLES']),
      pickStr(settlement, ['streetName', 'ADDRESS']),
      pickStr(settlement, ['buildingName', 'BUILDING_NAME']),
      pickStr(settlement, ['buildingNumber', 'BUILDING_NUMBER']),
      pickStr(settlement, ['floorNumber', 'FLOOR']),
      pickStr(settlement, ['roomNumber', 'ROOM_NUMBER']),
      ...uniqueProducts.map((p) => String(getProductQuantity(settlement, p))),
      ...(includeRemarks && remarksAtEnd ? [pickStr(settlement, ['remark', 'REMARKS', 'CANCELLED_REMARKS'])] : []),
    ];

    lines.push(row.map(csvCell).join(','));
  });

  const bom = '\uFEFF'; // UTF-8 BOM so Excel reads it correctly
  return bom + lines.join('\n');
}

function sendCsv(res, csvContent, fileNamePrefix) {
  const fileName = `${fileNamePrefix}_${fmtDateTime(new Date()).replace(/[/: ]/g, '').slice(0, 12)}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(csvContent);
}

// ==================================================================
// ROUTES
// ==================================================================

// ---------------- NEW ----------------
router.get('/service-agreement-csv-direct', async (req, res) => {
  try {
    const exportData = await fetchAllServiceAgreements(req.query);
    const csvContent = buildCsvContent({
      exportData,
      agreementTypeLabel: 'New',
    });
    sendCsv(res, csvContent, 'service_agreement_new');
  } catch (err) {
    console.error('SERVICE AGREEMENT CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

// ---------------- CANCELLED ----------------
router.get('/service-agreement-cancelled-csv-direct', async (req, res) => {
  try {
    const exportData = await fetchAllServiceAgreements(req.query);
    const csvContent = buildCsvContent({
      exportData,
      agreementTypeLabel: 'Cancelled',
      bottleColumnLabel: 'Cancelled Bottles',
      bottleValueFn: (s) => pickStr(s, ['requiredBottle', 'REQUIRED_BOTTLES']),
      includeRemarks: true,
      remarksAtEnd: true,
    });
    sendCsv(res, csvContent, 'service_agreement_cancelled');
  } catch (err) {
    console.error('SERVICE AGREEMENT CANCELLED CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

// ---------------- EXTRA ----------------
router.get('/service-agreement-extra-csv-direct', async (req, res) => {
  try {
    const exportData = await fetchAllServiceAgreements(req.query);
    const csvContent = buildCsvContent({
      exportData,
      agreementTypeLabel: 'Extra',
      bottleColumnLabel: 'Extra bottles',
      bottleValueFn: (s) => {
        const extraDeposit = pickNum(s, ['extraDeposit', 'EXTRA_DEPOSIT']);
        const extraFacility = pickNum(s, ['extraFacility', 'EXTRA_FACILITY']);
        return String(extraDeposit + extraFacility);
      },
    });
    sendCsv(res, csvContent, 'service_agreement_extra');
  } catch (err) {
    console.error('SERVICE AGREEMENT EXTRA CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

// ---------------- LOST ----------------
router.get('/service-agreement-lost-csv-direct', async (req, res) => {
  try {
    const exportData = await fetchAllServiceAgreements(req.query);
    const csvContent = buildCsvContent({
      exportData,
      agreementTypeLabel: 'Lost',
      bottleColumnLabel: 'Lost Bottles',
      bottleValueFn: (s) => pickStr(s, ['requiredBottle', 'REQUIRED_BOTTLES']),
      includeRemarks: true,
    });
    sendCsv(res, csvContent, 'service_agreement_lost');
  } catch (err) {
    console.error('SERVICE AGREEMENT LOST CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

// ---------------- RETURN ----------------
router.get('/service-agreement-return-csv-direct', async (req, res) => {
  try {
    const exportData = await fetchAllServiceAgreements(req.query);
    const csvContent = buildCsvContent({
      exportData,
      agreementTypeLabel: 'Return',
      bottleColumnLabel: 'Returned Bottles',
      bottleValueFn: (s) => pickStr(s, ['requiredBottle', 'REQUIRED_BOTTLES']),
    });
    sendCsv(res, csvContent, 'service_agreement_return');
  } catch (err) {
    console.error('SERVICE AGREEMENT RETURN CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

module.exports = router;
