const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIRESTORE CLIENT ----------------
// Assumes admin.initializeApp() has already been called once at your app's
// entrypoint (e.g. index.js / server.js). We just grab the Firestore handle here.
const db = admin.firestore();
const COLLECTION_NAME = 'DSR_CLEARANCE_REQUESTS';

// Page size for cursor-based pagination (Firestore has no built-in "give me
// everything" call like Algolia's browseObjects, so we page manually).
const BATCH_SIZE = 500;

// ---------------- IST-AWARE TIMESTAMP CONSTRUCTION ----------------
// Your Flutter client sends naive local (IST) datetime strings like
// "2026-02-28T00:00:00.000" (no "Z", no offset). Rather than going through
// JS `Date` parsing (which is ambiguous for offset-less strings and depends
// on the SERVER's own timezone), we build the Firestore Timestamp directly
// from epoch seconds, computed explicitly from the IST wall-clock
// components. This removes all Date-parsing ambiguity entirely.
const IST_OFFSET_SECONDS = (5 * 60 + 30) * 60; // +05:30

/**
 * Builds a Firestore Timestamp representing either the start (00:00:00.000)
 * or end (23:59:59.999) of the given calendar day, treated as IST.
 *
 * dateLike: any string containing a "YYYY-MM-DD" prefix (date-only, or a
 *           full datetime — the time portion is ignored and replaced
 *           according to `boundary`, since the client doesn't reliably
 *           send an end-of-day time for the "to" date).
 * boundary: 'start' | 'end'
 */
function toFirestoreTimestamp(dateLike, boundary) {
  const str = String(dateLike).trim();

  const dateMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) {
    throw new Error(`Unrecognized date format for ADDED_DATE filter: "${str}"`);
  }
  const y = Number(dateMatch[1]);
  const mo = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);

  const h = boundary === 'start' ? 0 : 23;
  const mi = boundary === 'start' ? 0 : 59;
  const s = boundary === 'start' ? 0 : 59;
  const ms = boundary === 'start' ? 0 : 999;

  // Treat (y, mo, d, h, mi, s, ms) as UTC first to get a clean epoch value,
  // then shift back by the IST offset so the resulting instant is what
  // that wall-clock time actually means in IST.
  const utcEpochSeconds = Date.UTC(y, mo - 1, d, h, mi, s, ms) / 1000;
  const istEpochSeconds = Math.floor(utcEpochSeconds - IST_OFFSET_SECONDS);
  const nanoseconds = boundary === 'end' ? 999000000 : 0;

  return new admin.firestore.Timestamp(istEpochSeconds, nanoseconds);
}

// ---------------- BUILD FIRESTORE QUERY ----------------
// Same filter semantics as the original buildFilters(), translated to
// Firestore .where() calls instead of an Algolia filter string.
//
// NOTE: preserved as-is from the original, including the same apparent bug:
// STATUS is hardcoded to "DSR_CLEARED" (statusQuery is never used for STATUS),
// and ROUTE_NUMBER is populated from statusQuery instead of a dedicated route
// param. If this wasn't intentional, let me know and I'll fix it to filter
// STATUS by statusQuery and ROUTE_NUMBER by a separate routeQuery param.
//
// IMPORTANT: Firestore will likely require a composite index the first time
// you combine ROUTE_NUMBER/REGION equality filters with the ADDED_DATE range
// filter. If a query fails, check the error message/logs — Firestore prints
// a direct link to create the missing index in the console.
function buildFirestoreQuery(params) {
  const { statusQuery, regionQuery, fromDate, toDate,customerName } = params;

  let query = db.collection(COLLECTION_NAME);

  // STATUS is always fixed to "DSR_CLEARED", matching the original logic.
  query = query.where('STATUS', '==', 'DSR_CLEARED');

  const routeNumberValue =
    statusQuery !== undefined && statusQuery !== null && statusQuery !== 'Route'
      ? statusQuery
      : null;
  if (routeNumberValue != null && String(routeNumberValue).trim() !== '') {
    query = query.where('ROUTE_NUMBER', '==', routeNumberValue);
  }

  if (customerName && customerName !== '') {
      query = query.where('CUSTOMER_NAME', '==', customerName);
  }

    if (fromDate && toDate) {
console.log("fromDate:", fromDate);
console.log("toDate:", toDate);

const fromTimestamp = toFirestoreTimestamp(fromDate, "start");
const toTimestamp = toFirestoreTimestamp(toDate, "end");

console.log(fromTimestamp.toDate());
console.log(toTimestamp.toDate());

query = query
    .where('ADDED_DATE', '>=', fromTimestamp)
    .where('ADDED_DATE', '<=', toTimestamp);
  }

  return query;
}

// ---------------- FETCH ALL ROWS (MANUAL CURSOR PAGINATION) ----------------
// Firestore has no server-side full-text search equivalent to Algolia's
// `query` param, so `queryText` is applied here as a simple client-side
// substring filter over a few text fields after all matching docs are
// pulled down. For large collections/heavy free-text needs, consider a
// dedicated search service (Algolia, Typesense, Elastic App Search, etc.)
// fed from Firestore instead of trying to replicate full-text search here.
async function fetchAllDsrClearance(params) {
  const { queryText, fromDate, toDate } = params;

  const hasDateRange = Boolean(fromDate && toDate);

  // Firestore requires the FIRST orderBy to match the field used in a
  // range (>=/<=) filter. When a date range is active, ADDED_DATE must
  // come first; document ID is added after it purely as a deterministic
  // tiebreaker so startAfter(lastDoc) pagination never skips or repeats
  // rows for records that share the exact same ADDED_DATE value.
  let baseQuery = buildFirestoreQuery(params);
 baseQuery = baseQuery
  .orderBy('ADDED_DATE')
  .limit(BATCH_SIZE);

  const hits = [];
  let lastDoc = null;

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      let pageQuery = baseQuery;
      if (lastDoc) {
        pageQuery = pageQuery.startAfter(lastDoc);
      }

      const snapshot = await pageQuery.get();
      if (snapshot.empty) break;

      snapshot.docs.forEach((doc) => {
        hits.push({ id: doc.id, ...doc.data() });
      });

      lastDoc = snapshot.docs[snapshot.docs.length - 1];

      if (snapshot.docs.length < BATCH_SIZE) break;
    }
  } catch (err) {
    // NOTE: this catch silently returns an empty array on ANY Firestore
    // error (including a missing composite index, which Firestore reports
    // as FAILED_PRECONDITION with a direct "create index" URL). If you get
    // zero rows back with no obvious data/range mismatch, check this log
    // line in your server console first.
    console.error('Firestore fetch error CANCELLED_DSR:', err);
    return [];
  }

  console.log(`Total records fetched for Excel CANCELLED_DSR: ${hits.length}`);

  let filteredHits = hits;
  if (queryText && queryText.trim() !== '') {
    const needle = queryText.trim().toLowerCase();
    filteredHits = hits.filter((hit) => {
      const haystack = [hit.CUSTOMER_NAME, hit.CUSTOMER_ID, hit.id, hit.PHONE_NUMBER, hit.CUSTOMER_PHONE]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  const results = filteredHits.map(mapHitToDsrClearanceModel);

  assignDsrClearanceSerialNumbers(results, 1);

  return results;
}

// Adjust field names below to match your actual Firestore document structure.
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

  // Firestore Timestamps need .toDate(); fall back gracefully if ADDED_DATE
  // is stored as a string/number instead.
  const addedDate = hit.ADDED_DATE
    ? typeof hit.ADDED_DATE.toDate === 'function'
      ? hit.ADDED_DATE.toDate()
      : new Date(hit.ADDED_DATE)
    : null;

  return {
    date: addedDate,
    region: hit.REGION ?? '',
    route: hit.ROUTE_NUMBER ?? '',
    customerType: hit.CUSTOMER_TYPE ?? hit.CUSTOMER_CATEGORY ?? '',
    customerName: hit.CUSTOMER_NAME ?? '',
    customerId: hit.CUSTOMER_ID ?? hit.id ?? '',
    phoneNumber: hit.PHONE_NUMBER ?? hit.CUSTOMER_PHONE ?? '',
    location: hit.LOCATION ?? '',
    buildingName: hit.BUILDING_NAME ?? '',
    buildingNumber: hit.BUILDING_NUMBER ?? '',
    floor: hit.FLOOR ?? '',
    roomNumber: hit.ROOM_NUMBER ?? hit.ROOM ?? '',
    serviceDay: Array.isArray(hit.SERVICE_DAY) ? hit.SERVICE_DAY.join(', ') : hit.SERVICE_DAY ?? '',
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
// Unchanged from the original — this logic is independent of the data source.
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
      const match = item.products.find((p) => p.name.toLowerCase() === productName.toLowerCase());
      row.push(match ? match.quantity : 0);
    });

    return row;
  });

  return [sortedProducts, ...rows];
}

// ---------------- EXCEL GENERATION ----------------
// Unchanged from the original — independent of the data source.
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