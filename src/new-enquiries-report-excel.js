const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const ENQUIRIES_COLLECTION = 'ENQUIRIES';

// ---------------- ROUTE_NUMBER TYPE AUTO-DETECTION ----------------
// We've now guessed wrong twice about whether ROUTE_NUMBER is stored as a
// Firestore Number or a String — first assuming String (original bug),
// then assuming Number (previous "fix", which broke it again if the real
// type is String). Rather than guess a third time, this probes the actual
// collection once with a cheap single-field equality + limit(1) query
// (no composite index needed — it's one field, no range, no orderBy),
// tries Number first then String, and CACHES whichever type actually
// returns a document. Every subsequent request in this process reuses the
// cached type instead of re-probing. If routes are ever added with a
// different underlying type (shouldn't happen if the field type is
// consistent across the collection), restart the server to clear the cache.
let routeNumberFieldTypeCache = null; // 'number' | 'string' | null (not yet determined)

async function resolveRouteNumberValue(rawRouteNumber) {
  const trimmed = String(rawRouteNumber).trim();
  const asNumber = trimmed !== '' && !isNaN(Number(trimmed)) ? Number(trimmed) : null;

  // Fast path: we already know which type works.
  if (routeNumberFieldTypeCache === 'number' && asNumber !== null) return asNumber;
  if (routeNumberFieldTypeCache === 'string') return trimmed;

  // Slow path (runs at most once per process, on the very first
  // route-filtered request): figure out the real type by asking Firestore.
  if (asNumber !== null) {
    const numSnap = await db.collection(ENQUIRIES_COLLECTION)
      .where('ROUTE_NUMBER', '==', asNumber)
      .limit(1)
      .get();
    if (!numSnap.empty) {
      routeNumberFieldTypeCache = 'number';
      console.log('[route-number-probe] Confirmed ROUTE_NUMBER is stored as Number. Caching for future requests.');
      return asNumber;
    }
  }

  const strSnap = await db.collection(ENQUIRIES_COLLECTION)
    .where('ROUTE_NUMBER', '==', trimmed)
    .limit(1)
    .get();
  if (!strSnap.empty) {
    routeNumberFieldTypeCache = 'string';
    console.log('[route-number-probe] Confirmed ROUTE_NUMBER is stored as String. Caching for future requests.');
    return trimmed;
  }

  // Neither type matched anything at all — this specific route value may
  // genuinely not exist in the collection, rather than being a type
  // mismatch. Surface this clearly instead of silently returning 0 rows
  // with no explanation, and don't cache a guess.
  console.warn(
    `[route-number-probe] No document found with ROUTE_NUMBER == ${asNumber !== null ? asNumber : '(not numeric)'} ` +
      `(Number) or "${trimmed}" (String). Route "${trimmed}" may not exist, or the field name/value format ` +
      `differs from what's expected (e.g. "R-9909" instead of "9909").`
  );
  return asNumber !== null ? asNumber : trimmed;
}

// ---------------- BASE QUERY BUILDER ----------------
// Direct 1:1 port of the Dart _buildNewEnquiryBaseQuery. All server-side
// equality + range filters live here, matching the Flutter query exactly.
// NOTE: routeNumberResolved is a PRE-RESOLVED value (already the correct
// Number or String type, from resolveRouteNumberValue above) — this
// function no longer guesses the type itself.
function buildNewEnquiryBaseQuery({
  fromPetBottle,
  regionQuery,
  salesExecutiveQuery,
  customerTypeQuery,
  routeNumberResolved,
  staffType,
  fromDate,
  toDate,
  locationQuery,
  customerNameQuery,
}) {
  let ref = db.collection(ENQUIRIES_COLLECTION);

  if (routeNumberResolved !== undefined && routeNumberResolved !== null && routeNumberResolved !== '') {
    console.log('Applying ROUTE_NUMBER filter:', routeNumberResolved, `(${typeof routeNumberResolved})`);
    ref = ref.where('ROUTE_NUMBER', '==', routeNumberResolved);
  }
  if (regionQuery && regionQuery !== 'Region' && regionQuery.trim() !== '') {
    const regionValue = regionQuery.trim();
    console.log('Applying REGION filter:', regionValue);
    ref = ref.where('REGION', '==', regionValue);
  }
  if (salesExecutiveQuery && salesExecutiveQuery !== 'Staff Name' && salesExecutiveQuery.trim() !== '') {
    const salesExecValue = salesExecutiveQuery.trim();
    console.log('Applying SALES_EXECUTIVE filter:', salesExecValue);
    ref = ref.where('ADDED_BY_NAME', '==', salesExecValue);
  }
  if (staffType && staffType !== 'Staff Type' && staffType.trim() !== '') {
    const staffTypeValue = staffType.trim();
    console.log('Applying ADDED_ADMIN_TYPE filter:', staffTypeValue);
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffTypeValue);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type' && customerTypeQuery.trim() !== '') {
    const customerTypeValue = customerTypeQuery.trim();
    console.log('Applying CUSTOMER_CATEGORY filter:', customerTypeValue);
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeValue);
  }
  if (locationQuery && locationQuery.trim() !== '') {
    const locationValue = locationQuery.trim();
    console.log('Applying LOCATION filter:', locationValue);
    ref = ref.where('LOCATION', '==', locationValue);
  }
  // NOTE: CUSTOMER_NAME is intentionally NOT filtered here with an equality
  // where(). customerNameQuery is fed by the free-text "Search Name, ID,
  // Building..." box on the client, so its value is a partial/prefix
  // fragment (e.g. "Us" typed while searching for "User Ahmed"), not a
  // full exact name. An equality filter here would require CUSTOMER_NAME
  // to match the fragment character-for-character and silently return 0
  // docs — which is exactly the "40 rows exist but Excel is empty" bug.
  // Partial matching on CUSTOMER_NAME is instead applied client-side in
  // the local filter stage below, alongside queryText, CUSTOMER_ID, and
  // CUSTOMER_PHONE (see matchesTextSearch()).
  if (fromPetBottle === 'Yes') {
    console.log('Applying PET_BOTTLE_CUSTOMER filter: YES');
    ref = ref.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
  }
  if (fromDate && toDate) {
    console.log('Applying ENQUIRY_DATE range filter:', admin.firestore.Timestamp.fromDate(fromDate), admin.firestore.Timestamp.fromDate(toDate));
    ref = ref
      .where('ENQUIRY_DATE', '>=', admin.firestore.Timestamp.fromDate(fromDate))
      .where('ENQUIRY_DATE', '<=', admin.firestore.Timestamp.fromDate(toDate));
  }

  return ref.orderBy('ENQUIRY_DATE', 'desc');
}

// ---------------- LEFTOVER (CLIENT-SIDE) FILTERS ----------------
// Ported to match the CURRENT _newEnquiryMatchesLeftoverFilters in Dart.
// IMPORTANT SEMANTIC CHANGE vs. the earlier version of this file:
//   - The literal strings "FOC" / "MFOC" are now the trigger for the
//     ">0" check (previously it was "All" that triggered this, and "FOC"/
//     "MFOC" were treated as default/no-op placeholders — that was wrong
//     once the client UI moved to plain toggle buttons labeled FOC/MFOC,
//     per the current screenshots).
//   - "All" is NO LONGER special-cased here at all. If the client still
//     sends foc=All / mFoc=All from somewhere, it now falls through as
//     "no local filter applied" (matches Dart's behavior exactly).
//   - Exact-numeric foc/mFoc matching (e.g. foc="3") has been MOVED
//     server-side per the Dart comment ("exact-value foc/mFoc now filter
//     server-side in _buildNewEnquiryBaseQuery"). That equivalent
//     Firestore where()-clause has NOT yet been added to
//     buildNewEnquiryBaseQuery below — TODO once you share the updated
//     Dart _buildNewEnquiryBaseQuery so it's ported with the exact same
//     field/type handling (numeric vs string) rather than guessed.
function matchesLeftoverFilters(data, { fromPetBottleFoc, foc, mFoc }) {
  if (fromPetBottleFoc && fromPetBottleFoc === 'All') {
    const val = Number(data.PET_BOTTLE_FOC_COUNT ?? 0);
    if (!(val > 0)) return false;
  }

  if (foc === 'FOC') {
    const val = Number(data.EXTRA_APPROVED_FOC_COUNT ?? 0);
    if (!(val > 0)) return false;
  }

  if (mFoc === 'MFOC') {
    const val = Number(data.NUMBER_OF_MARKETING_FOC_BOTTLES ?? 0);
    if (!(val > 0)) return false;
  }

  return true;
}

// ---------------- FREE-TEXT PARTIAL MATCH (queryText box) ----------------
function matchesFreeText(data, docId, q) {
  const needle = q.toLowerCase();
  const nameMatch = String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle);
  const idMatch = String(data.CUSTOMER_ID ?? docId).toLowerCase().includes(needle);
  const phoneMatch = String(data.CUSTOMER_PHONE ?? '').toLowerCase().includes(needle);
  return nameMatch || idMatch || phoneMatch;
}

// ---------------- FETCH ALL ROWS (BATCHED, FIRESTORE + LOCAL FILTERS) ----------------
// Local (client-side) filters — foc/mFoc/fromPetBottleFoc "> 0" cases and
// free-text queryText — can't be pushed into the Firestore query (see
// buildNewEnquiryBaseQuery comments). Since this is an Excel export (not a
// paginated UI page), there's no fixed page size to fill — instead we walk
// the whole matching collection in bounded batches, applying local filters
// per batch, so memory usage stays capped even if base filters are broad.
//
// NOTE: this now THROWS on Firestore errors instead of swallowing them.
// Swallowing errors here was the main reason "0 hits" and "missing index"
// errors were indistinguishable in the logs — a missing composite index
// (common once you combine 2+ equality filters with the ENQUIRY_DATE
// range + orderBy) would silently produce an empty, "successful" export.
async function fetchAllNewEnquiriesForExcel(params) {
  const {
    queryText,
    fromPetBottle,
    fromPetBottleFoc,
    regionQuery,
    salesExecutiveQuery,
    customerTypeQuery,
    routeNumber,
    staffType,
    fromDate,
    toDate,
    foc,
    mFoc,
    locationQuery,
    customerNameQuery,
  } = params;

  const fromD = fromDate ? new Date(fromDate) : null;
  const toD = toDate ? new Date(toDate) : null;
  const q = (queryText || '').trim();

  const hasAnyFilter =
    !!q ||
    fromPetBottle === 'Yes' ||
    (fromPetBottleFoc && fromPetBottleFoc !== '') ||
    (regionQuery && regionQuery !== 'Region') ||
    (salesExecutiveQuery && salesExecutiveQuery !== 'Staff Name') ||
    (customerTypeQuery && customerTypeQuery !== 'Customer Type') ||
    (routeNumber && routeNumber !== 'Route') ||
    (staffType && staffType !== 'Staff Type') ||
    (foc && foc.trim() !== '') ||
    (mFoc && mFoc.trim() !== '') ||
    (locationQuery && locationQuery.trim() !== '') ||
    (customerNameQuery && customerNameQuery.trim() !== '') ||
    (fromD && toD);

  if (!hasAnyFilter) {
    console.log('[new-enquiry-report] No filters and no queryText — skipping Firestore request.');
    return [];
  }

  // Safety limits: batch size per round-trip, and a hard ceiling on total
  // batches so a narrow local filter (e.g. foc:"All" matching a tiny
  // fraction of a huge base result set) can't spiral into scanning the
  // entire collection unbounded on one export request.
  const BATCH_SIZE = 500;
  const MAX_BATCHES = 200; // 200 * 500 = up to 100,000 base docs scanned

  console.log('[new-enquiry-report] Querying Firestore ENQUIRIES directly...');

  // Resolve ROUTE_NUMBER's real stored type (Number vs String) once,
  // rather than assuming — see resolveRouteNumberValue for why.
  const routeNumberResolved =
    routeNumber && routeNumber !== 'Route' && routeNumber.trim() !== ''
      ? await resolveRouteNumberValue(routeNumber)
      : undefined;

  const baseRef = buildNewEnquiryBaseQuery({
    fromPetBottle,
    regionQuery,
    salesExecutiveQuery,
    customerTypeQuery,
    routeNumberResolved,
    staffType,
    fromDate: fromD,
    toDate: toD,
    locationQuery,
    customerNameQuery,
  });

  const list = [];
  let lastDoc = null;
  let batchesTried = 0;
  let hitSafetyCap = false;

  while (true) {
    if (batchesTried >= MAX_BATCHES) {
      console.warn(
        `[new-enquiry-report] Hit safety cap (${MAX_BATCHES} batches) — ` +
          'local filters may be matching a small fraction of a very large base result set. ' +
          'Returning partial results.'
      );
      hitSafetyCap = true;
      break;
    }
    batchesTried++;

    let batchQuery = baseRef.limit(BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (err) {
      // Surface the real Firestore error (e.g. FAILED_PRECONDITION /
      // "requires an index") instead of returning an empty list that
      // looks identical to "genuinely no matching data".
      console.error('[new-enquiry-report] Firestore batch query error:', err.code || '', err.message);
      throw err;
    }

    if (snapshot.empty) break;

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    snapshot.forEach((doc) => {
      const data = doc.data();

      if (!matchesLeftoverFilters(data, { fromPetBottleFoc, foc, mFoc })) return;

      // Both the general search box (queryText) and the dedicated customer
      // name box (customerNameQuery) are partial/substring matches, not
      // exact equality — see the note in buildNewEnquiryBaseQuery for why
      // CUSTOMER_NAME can't be filtered with Firestore '==' here.
      if (q && !matchesFreeText(data, doc.id, q)) return;
      if (customerNameQuery && customerNameQuery.trim() !== '') {
        const needle = customerNameQuery.trim().toLowerCase();
        if (!String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle)) return;
      }

      list.push({ ...data, objectID: doc.id });
    });

    // A batch shorter than BATCH_SIZE means Firestore has no more
    // matching docs for the base query — stop regardless of whether a
    // local filter is active.
    if (snapshot.docs.length < BATCH_SIZE) break;
  }

  console.log(
    `[new-enquiry-report] total hits fetched: ${list.length}` +
      (hitSafetyCap ? ' (partial — safety cap reached)' : '')
  );
  return list;
}

// ---------------- FILTER SIGNATURE (mirrors Dart's _buildNewEnquiryFilterSignature) ----------------
// Used to detect "the filters changed since the last page request" so a
// stale cursor from a *different* filter combination is never reused.
function buildNewEnquiryFilterSignature(filters) {
  return JSON.stringify({
    fromPetBottle: filters.fromPetBottle ?? null,
    fromPetBottleFoc: filters.fromPetBottleFoc ?? null,
    regionQuery: filters.regionQuery ?? null,
    salesExecutiveQuery: filters.salesExecutiveQuery ?? null,
    customerTypeQuery: filters.customerTypeQuery ?? null,
    routeNumber: filters.routeNumber ?? null,
    staffType: filters.staffType ?? null,
    fromDate: filters.fromDate ? filters.fromDate.toISOString() : null,
    toDate: filters.toDate ? filters.toDate.toISOString() : null,
    foc: filters.foc ?? null,
    mFoc: filters.mFoc ?? null,
    locationQuery: filters.locationQuery ?? null,
    customerNameQuery: filters.customerNameQuery ?? null,
  });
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

// ---------------- DATE FORMAT HELPERS ----------------
function fmt(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// Mirrors Dart's DateFormat('dd/MM/yyyy hh:mm a') — 12-hour clock with AM/PM.
// Also handles Firestore Timestamp objects (data.ENQUIRY_DATE.toDate()).
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d =
    dateLike && typeof dateLike.toDate === 'function'
      ? dateLike.toDate()
      : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${dd}/${mm}/${yyyy} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/new-enquiry-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllNewEnquiriesForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('New Enquiries Report');

    const dateRange = params.fromDate && params.toDate
      ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
      : '-';

    // Note: matches the CSV source exactly — no "Sl" / serial number column.
    const headers = [
      'Region',
      'Route',
      'Date&Time',
      'Staff Type',
      'Staff Name',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Phone Number',
      'Service Day',
      'DSR Bottles',
      'Address',
      'Building Name',
      'Building Number',
      'Floor',
      'Room Number',
    ];

    const lastColumn = getExcelColumnName(headers.length);

    // ---- Title ----
    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'New Enquiries Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Date range ----
    sheet.mergeCells(`A2:${lastColumn}2`);
    sheet.getCell('A2').value = `Date Range: ${dateRange}`;
    sheet.getCell('A2').font = { bold: true };

    // ---- Header row (row 4) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows ----
    const rows = excelDataList.map((c) => {
      const dateTimeRaw = pick(c, ['ENQUIRY_DATE', 'dateTime', 'DATE_TIME']);

      // Dart calls enquiry.serviceDay.join(', ') — the model field is a
      // List, not a single string. Handled defensively here in case the
      // Firestore record stores it as either an array or a plain string.
      const serviceDayRaw = pick(c, ['DELIVERY_DAY', 'SERVICE_DAY', 'serviceDay']);
      const serviceDayText = Array.isArray(serviceDayRaw)
        ? serviceDayRaw.filter(Boolean).join(', ')
        : (serviceDayRaw || '');

      const rawCode = pickStr(c, ['CUSTOMER_CODE', 'customerCode', 'CUSTOMER_NUMBER', 'CUST_CODE', 'custCode']);
      const validCode = (rawCode && rawCode !== 'null' && rawCode !== '-') ? String(rawCode).trim() : '';

      const rawId = pickStr(c, ['CUSTOMER_ID', 'customerId', 'objectID', 'id', 'ENQUIRY_ID']);
      const validId = (rawId && rawId !== 'null' && rawId !== '-') ? String(rawId).trim() : '';

      // In the Customer ID column: if CUSTOMER_CODE is null, show CUSTOMER_ID
      const customerIdOrCode = validCode || validId || '-';

      return [
        pickStr(c, ['REGION', 'region']) || '-',
        pickStr(c, ['ROUTE_NUMBER', 'route', 'ROUTE']) || '-',
        fmtDateTime(dateTimeRaw),
        pickStr(c, ['ADDED_ADMIN_TYPE', 'staffType', 'STAFF_TYPE']) || '-',
        pickStr(c, ['ADDED_BY_NAME', 'salesExecutive', 'SALES_EXECUTIVE']) || '-',
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType']) || '-',
        pickStr(c, ['CUSTOMER_NAME', 'customerName']) || '-',
        customerIdOrCode,
        pickStr(c, ['CUSTOMER_PHONE', 'phoneNumber']) || '-',
        serviceDayText,
        pickStr(c, ['DSR_BOTTLES', 'dsrBottles']) || '-',
        pickStr(c, ['BUILDING_LOCATION', 'address']) || '-',
        pickStr(c, ['BUILDING_NAME', 'buildingName']) || '-',
        pickStr(c, ['BUILDING_NUMBER', 'buildingNumber']) || '-',
        pickStr(c, ['FLOOR', 'floor']) || '-',
        pickStr(c, ['ROOM_NUMBER', 'roomNumber']) || '-',
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- Force all data rows (row 5 onward) to a white background ----
    const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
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

    const fileName = `new_enquiry_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('NEW ENQUIRY REPORT EXCEL DOWNLOAD ERROR:', err);

    // If Firestore is asking for a composite index, its error message
    // includes a direct "create it here" console link — surface that to
    // the caller/logs so it's actionable instead of looking like "no data".
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report', details });
  }
});

// ---------------- CURSOR-PAGINATED SEARCH (mirrors Dart's _searchNewEnquiryFirestoreCursorPaginated) ----------------
// Ports the Dart implementation's inner-loop logic 1:1, including the
// critical fix noted in the Dart source: `lastRawDoc` (here: `lastRawDoc`)
// must advance to the doc currently being examined on EVERY doc in the
// batch, not just to the batch's last doc before filtering — otherwise
// breaking early once the page fills up permanently skips unexamined
// trailing docs in that batch on every subsequent page.
//
// STATE DIFFERENCE FROM DART: the Flutter version caches page->cursor in
// an in-memory instance field (_newEnquiryPageCursors) that persists across
// calls because it lives on a long-lived provider/bloc object tied to one
// client session. A stateless Express handler has no equivalent — each
// HTTP request is independent and may even land on a different server
// instance. So instead of guessing forward from a server-side cache, the
// client is expected to pass back the `nextCursorId` this endpoint returns,
// as `startAfterId` on the next page request. This is the standard
// stateless-REST analog of Dart's stateful cursor map and is safe under
// multiple server instances / restarts.
router.get('/new-enquiry-report/search', async (req, res) => {
  try {
    const {
      fromPetBottle,
      fromPetBottleFoc,
      regionQuery,
      salesExecutiveQuery,
      customerTypeQuery,
      routeNumber,
      staffType,
      fromDate: fromDateRaw,
      toDate: toDateRaw,
      foc,
      mFoc,
      locationQuery,
      customerNameQuery,
      startAfterId, // client-supplied cursor: doc id to start after (from previous page's nextCursorId)
      pageSize: pageSizeRaw,
    } = req.query;

    const fromDate = fromDateRaw ? new Date(fromDateRaw) : null;
    const toDate = toDateRaw ? new Date(toDateRaw) : null;
    const pageSize = Math.min(Math.max(Number(pageSizeRaw) || 25, 1), 200);

    const filters = {
      fromPetBottle,
      fromPetBottleFoc,
      regionQuery,
      salesExecutiveQuery,
      customerTypeQuery,
      routeNumber,
      staffType,
      fromDate,
      toDate,
      foc,
      mFoc,
      locationQuery,
      customerNameQuery,
    };

    // Kept for parity with Dart's signature check and for client-side
    // cache-busting: if the client's filters changed, any previously held
    // startAfterId is meaningless and should be dropped before calling.
    const signature = buildNewEnquiryFilterSignature(filters);

    const hasFilters =
      !!(fromPetBottle && fromPetBottle === 'Yes') ||
      !!(fromPetBottleFoc && fromPetBottleFoc !== '') ||
      !!(regionQuery && regionQuery !== 'Region') ||
      !!(salesExecutiveQuery && salesExecutiveQuery !== 'Staff Name') ||
      !!(customerTypeQuery && customerTypeQuery !== 'Customer Type') ||
      !!(routeNumber && routeNumber !== 'Route') ||
      !!(staffType && staffType !== 'Staff Type') ||
      !!(foc && foc.trim() !== '') ||
      !!(mFoc && mFoc.trim() !== '') ||
      !!(locationQuery && locationQuery.trim() !== '') ||
      !!(customerNameQuery && customerNameQuery.trim() !== '') ||
      !!(fromDate && toDate);

    if (!hasFilters) {
      console.log('[new-enquiry-search] No filters — skipping Firestore request.');
      return res.json({ data: [], nextCursorId: null, signature });
    }

    const BATCH_FETCH_SIZE = 40;
    const MAX_BATCHES_PER_PAGE = 12;

    let startAfterDoc = null;
    if (startAfterId) {
      const cursorSnap = await db.collection(ENQUIRIES_COLLECTION).doc(String(startAfterId)).get();
      if (cursorSnap.exists) startAfterDoc = cursorSnap;
      // If the cursor doc no longer exists (deleted since last page), fall
      // back to starting from the top rather than throwing — same
      // fail-open behavior as a missing cursor.
    }

    // Resolve ROUTE_NUMBER's real stored type ONCE before the pagination
    // loop below — not per batch, since it involves a Firestore probe read
    // on cache miss and the filter value doesn't change between batches.
    const routeNumberResolved =
      routeNumber && routeNumber !== 'Route' && routeNumber.trim() !== ''
        ? await resolveRouteNumberValue(routeNumber)
        : undefined;

    const pageAccumulator = [];
    let lastRawDoc = startAfterDoc;
    let exhausted = false;
    let hitSafetyCap = false;
    let batchesTried = 0;

    while (pageAccumulator.length < pageSize) {
      if (batchesTried >= MAX_BATCHES_PER_PAGE) {
        console.warn(
          `[new-enquiry-search] Hit safety cap (${MAX_BATCHES_PER_PAGE} batches) — ` +
            'leftover filters may be matching almost nothing.'
        );
        hitSafetyCap = true;
        break;
      }
      batchesTried++;

      let batchQuery = buildNewEnquiryBaseQuery({
        fromPetBottle,
        regionQuery,
        salesExecutiveQuery,
        customerTypeQuery,
        routeNumberResolved,
        staffType,
        fromDate,
        toDate,
        locationQuery,
        customerNameQuery,
      }).limit(BATCH_FETCH_SIZE);

      if (lastRawDoc) {
        batchQuery = batchQuery.startAfter(lastRawDoc);
      }

      let snapshot;
      try {
        snapshot = await batchQuery.get();
      } catch (err) {
        console.error('[new-enquiry-search] Firestore batch query error:', err.code || '', err.message);
        throw err;
      }

      if (snapshot.empty) {
        exhausted = true;
        break;
      }

      // Ported fix: advance lastRawDoc to the doc currently being examined
      // on every iteration, not just to snapshot.docs.last before filtering.
      for (const doc of snapshot.docs) {
        lastRawDoc = doc;
        const data = doc.data();
        if (!matchesLeftoverFilters(data, { fromPetBottleFoc, foc, mFoc })) continue;
        // customerNameQuery is partial/substring, same reasoning as in
        // fetchAllNewEnquiriesForExcel — see buildNewEnquiryBaseQuery note.
        if (customerNameQuery && customerNameQuery.trim() !== '') {
          const needle = customerNameQuery.trim().toLowerCase();
          if (!String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle)) continue;
        }
        pageAccumulator.push({ ...data, objectID: doc.id });
        if (pageAccumulator.length >= pageSize) break;
      }

      if (snapshot.docs.length < BATCH_FETCH_SIZE) {
        exhausted = true;
        break;
      }
    }

    const nextCursorId = lastRawDoc ? lastRawDoc.id : null;
    const isLastPage = exhausted || hitSafetyCap;

    console.log(
      `[new-enquiry-search] page fetched: ${pageAccumulator.length} row(s), ` +
        `isLastPage=${isLastPage}, nextCursorId=${nextCursorId}`
    );

    res.json({
      data: pageAccumulator,
      nextCursorId: isLastPage ? null : nextCursorId,
      signature,
    });
  } catch (err) {
    console.error('NEW ENQUIRY SEARCH ERROR:', err);
    res.status(500).json({ error: 'Failed to search enquiries', details: err.message || String(err) });
  }
});

module.exports = router;