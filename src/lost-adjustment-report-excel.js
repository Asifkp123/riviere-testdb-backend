const express = require('express');
const admin = require('firebase-admin');

const router = express.Router();

// ---------------- FIREBASE ADMIN INIT ----------------
// Assumes admin.initializeApp() was already called in your main server file.
// If not, initialize here with your service account credentials:
// admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

const db = admin.firestore();
const COLLECTION_NAME = 'CUSTOMER_CARE_LOGS';


function fmtDateTime(value) {
  if (!value) return '';

  // Firestore Timestamp object → convert to JS Date first
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';

  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12;
  hh = hh === 0 ? 12 : hh;
  return `${dd}-${mm}-${yyyy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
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

// ---------------- BUILD FIRESTORE QUERY (EQUIVALENT OF buildFilters) ----------------
function buildFirestoreQuery(params) {
  const {
    regionQuery,
    customerTypeQuery,
    routeNumber,
    deliveryDay,
    staff,
    staffType,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(COLLECTION_NAME);

  // Fixed filters (always applied, same as original)
  ref = ref.where('FROM', '==', 'LOST_ADJUSTMENT');
  ref = ref.where('CALLED_STATUS', '==', 'Completed');
  ref = ref.where('CALL_TYPE', '==', 'LostAdjustment');

  if (regionQuery && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (routeNumber && routeNumber.trim() && routeNumber !== 'Route') {
    ref = ref.where('ROUTE', '==', routeNumber);
  }
  if (deliveryDay && deliveryDay !== 'Service Day') {
    ref = ref.where('DELIVERY_DAY', '==', deliveryDay);
  }
  if (staff && staff !== 'customer name' && staff.trim()) {
    ref = ref.where('CUSTOMER_NAME', '==', staff);
  }
  if (staffType && staffType !== 'Staff Type' && staffType.trim()) {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }

  
    if (fromDate && toDate) {
    const fromTimestamp = admin.firestore.Timestamp.fromDate(new Date(fromDate));
    const toTimestamp = admin.firestore.Timestamp.fromDate(new Date(toDate));
    ref = ref
      .where('CREATED_AT', '>=', fromTimestamp)
      .where('CREATED_AT', '<=', toTimestamp);
  }

  return ref;
}

// ---------------- FETCH ALL LOST ADJUSTMENT RECORDS (SINGLE FIRESTORE GET, NO LOOP) ----------------
async function fetchAllLostAdjustments(params) {
  const query = buildFirestoreQuery(params);
  const snapshot = await query.get();

  const hits = [];
  snapshot.forEach((doc) => {
    hits.push({ objectID: doc.PRODUCT_ID, ...doc.data() });
  });

  // Optional client-side text search, since Firestore has no native full-text
  // search like Algolia's `query`. Matches queryText against customer name.
  const queryText = (params.queryText || '').trim().toLowerCase();
  const textFiltered = queryText
    ? hits.filter((hit) => {
        const name = pickStr(hit, ['CUSTOMER_NAME', 'customerName']).toLowerCase();
        return name.includes(queryText);
      })
    : hits;

  // Keep only records that actually have LOST_PRODUCTS_NOT_GIVEN populated
  return textFiltered.filter((hit) => {
    const lostMap = hit.LOST_PRODUCTS_NOT_GIVEN;
    if (!lostMap) return false;
    if (typeof lostMap === 'object' && Object.keys(lostMap).length === 0) return false;
    return true;
  });
}

// ---------------- PARSE LOST_PRODUCTS_NOT_GIVEN MAP INTO A LIST ----------------
function getLostProducts(hit) {
  const lostMap = hit.LOST_PRODUCTS_NOT_GIVEN || {};
  const products = [];

  for (const key of Object.keys(lostMap)) {
    const value = lostMap[key];

    if (value && typeof value === 'object') {
      const productName = value.PRODUCT_NAME?.toString() || value.name?.toString() || key;
      const quantity = Number(value.QUANTITY ?? value.quantity ?? 0);
      products.push({ productName, quantity });
    } else {
      products.push({ productName: key, quantity: Number(value ?? 0) });
    }
  }

  return products;
}

// ---------------- ASSIGN SERIAL NUMBERS ----------------
function assignLostSerialNumbers(list, start = 1) {
  list.forEach((item, i) => {
    item.serialNo = start + i;
  });
}

// ---------------- CSV CELL ESCAPER ----------------
function csvCell(value) {
  return String(value ?? '')
    .replace(/,/g, ';')
    .replace(/[\n\r]+/g, ' ');
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/lost-adjustment-report-csv-direct', async (req, res) => {
  try {
    const params = req.query;

    const allHits = await fetchAllLostAdjustments(params);
    assignLostSerialNumbers(allHits, 1);

    const headers = [
      'SL',
      'Date & Time',
      'Region',
      'Route',
      'Staff Type',
      'Staff Name',
      'Customer Name',
      'Customer ID',
      'Phone Number',
      'Product',
      'Quantity',
    ];

    const lines = [];
    lines.push('Lost Adjustment Report');
    lines.push('');
    lines.push(headers.map(csvCell).join(','));

    allHits.forEach((item) => {
      const serial = item.serialNo;
      const dateTimeStr = fmtDateTime(pick(item, ['CREATED_AT', 'createdAt']));
      const region = pickStr(item, ['REGION', 'region']);
      const route = pickStr(item, ['ROUTE_NUMBER', 'route']);
      const staffType = pickStr(item, ['ADDED_ADMIN_TYPE', 'addedByType']);
      const staffName = pickStr(item, ['ADDED_BY_NAME', 'SALES_EXECUTIVE', 'salesExecutive']);
      const customerName = pickStr(item, ['CUSTOMER_NAME', 'customerName']);
      const customerId = pickStr(item, ['CUSTOMER_ID', 'objectID']);
      const phoneNumber = pickStr(item, ['CUSTOMER_PHONE', 'phoneNumber']);

      const lostProducts = getLostProducts(item);

      if (lostProducts.length === 0) {
        lines.push([
          serial,
          dateTimeStr,
          region,
          route,
          staffType,
          staffName,
          customerName,
          customerId,
          phoneNumber,
          '-',
          '-',
        ].map(csvCell).join(','));
      } else {
        lostProducts.forEach((p, i) => {
          lines.push([
            i === 0 ? serial : '',
            i === 0 ? dateTimeStr : '',
            i === 0 ? region : '',
            i === 0 ? route : '',
            i === 0 ? staffType : '',
            i === 0 ? staffName : '',
            i === 0 ? customerName : '',
            i === 0 ? customerId : '',
            i === 0 ? phoneNumber : '',
            p.productName,
            p.quantity,
          ].map(csvCell).join(','));
        });
      }
    });

    const csvBody = lines.join('\n');
    const bom = '\uFEFF'; // UTF-8 BOM so Excel reads it correctly
    const csvContent = bom + csvBody;

    const fileName = `Lost_Adjustment_Report_${Date.now()}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csvContent);
  } catch (err) {
    console.error('LOST ADJUSTMENT CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

module.exports = router;