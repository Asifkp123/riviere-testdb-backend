const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const BILLS_COLLECTION = 'BILLS';

// ---------------- BUILD FIRESTORE QUERY ----------------
// Only ONE inequality field and ONE array-contains are allowed per Firestore
// query. Date range takes the inequality slot; DELIVERY_DAY takes the
// array-contains slot; COUPON_COUNT > 0 is applied client-side since the
// date range already used up the inequality slot.
function buildBillsQuery(params) {
  const {
    regionQuery,
    routeQuery,
    customerCategory,
    serviceDayQuery,
    staffType,
    customerName,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(BILLS_COLLECTION);

  ref = ref.where('STATUS', '==', 'COMPLETED');

  if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (routeQuery && routeQuery !== 'Route' && routeQuery !== 'All') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (customerCategory && customerCategory !== 'Customer Type' && customerCategory !== 'All') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerCategory);
  }
  if (staffType && staffType !== 'Staff Type' && staffType !== 'All') {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (customerName && String(customerName).trim() !== '') {
    ref = ref.where('CUSTOMER_NAME', '==', customerName);
  }

  // Only ONE array-contains allowed per query.
  if (serviceDayQuery && serviceDayQuery !== 'Service Day' && serviceDayQuery !== 'All') {
    ref = ref.where('DELIVERY_DAY', 'array-contains', serviceDayQuery);
  }

  // Only ONE inequality field allowed per query — date range takes it.
  if (fromDate && toDate) {
    const fromMs = new Date(fromDate).getTime();
    const toMs = new Date(toDate).getTime();
    ref = ref
      .where('ADDED_BY_DATE_MILLIS', '>=', fromMs)
      .where('ADDED_BY_DATE_MILLIS', '<=', toMs);
  }

  return ref.orderBy('ADDED_BY_DATE_MILLIS', 'desc');
}

// ---------------- DEFENSIVE FIELD PICKERS ----------------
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

function toDateSafe(dateLike) {
  if (!dateLike) return null;
  const d =
    dateLike && typeof dateLike.toDate === 'function'
      ? dateLike.toDate()
      : new Date(dateLike);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtDate(dateLike) {
  const d = toDateSafe(dateLike);
  if (!d) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---------------- EXPAND ONE DOC'S COUPON_DATA INTO ROW MODELS ----------------
// Mirrors CouponCustomersModel.fromMap(mapped) — one bill doc can contain
// multiple coupons, each becoming its own row.
function expandDocToModels(data, docId) {
  const models = [];
  const couponData = data.COUPON_DATA || data.couponData;

  // COUPON_DATA is an OBJECT keyed by coupon name, e.g.
  // { "A Coupon 10+1": { NAME: "A Coupon 10+1", ... } }
  // NOT an array. Convert its values into a list to iterate.
  if (!couponData || typeof couponData !== 'object' || Array.isArray(couponData)) {
    return models;
  }

  const couponEntries = Object.entries(couponData);
  if (couponEntries.length === 0) {
    return models;
  }

  const addedDate =
    toDateSafe(pick(data, ['ADDED_BY_DATE_MILLIS', 'ADDED_DATE', 'addedDate'])) ||
    new Date();

  const regionName = pickStr(data, ['REGION', 'regionName']);
  const route = pickStr(data, ['ROUTE_NUMBER', 'route']);
  const customerCategory = pickStr(data, ['CUSTOMER_CATEGORY', 'customerCategory']);
  const customerName = pickStr(data, ['CUSTOMER_NAME', 'customerName']);
  const customerId = pickStr(data, ['CUSTOMER_ID', 'customerId']) || docId;
  const customerPhone = pickStr(data, ['CUSTOMER_PHONE', 'PHONE_NUMBER', 'customerPhone']);
  const dsrBottles = pickStr(data, ['DSR_BOTTLES', 'dsrBottles']);

  const deliveryDayRaw = pick(data, ['DELIVERY_DAY', 'deliveryDay']);
  const deliveryDay = Array.isArray(deliveryDayRaw)
    ? deliveryDayRaw.filter(Boolean)
    : (deliveryDayRaw ? [deliveryDayRaw] : []);

  couponEntries.forEach(([couponKey, coupon]) => {
    const couponName = pickStr(coupon, ['NAME', 'COUPON_NAME']) || couponKey;
    models.push({
      addedDate,
      regionName,
      route,
      couponName,
      totalCouponBooks: null, // filled in during grouping step
      customerCategory,
      customerName,
      customerId,
      customerPhone,
      deliveryDay,
      dsrBottles,
    });
  });

  return models;
}

// ---------------- FETCH ALL ROWS (PAGINATED CURSOR LOOP) ----------------
// Firestore has no "browse all" helper like Algolia's browseObjects, so we
// page through with startAfter(). COUPON_COUNT > 0, coupon-name filter, and
// free-text queryText are all applied client-side after expansion.
async function fetchAllCouponCustomersForExcel(params) {
  const { queryText, couponNameQuery } = params;
  const trimmedQueryText = (queryText || '').trim().toLowerCase();

  const baseQuery = buildBillsQuery(params);
  const PAGE_SIZE = 1000;
  const allDocs = [];
  let lastDoc = null;

  while (true) {
    let pageQuery = baseQuery.limit(PAGE_SIZE);
    if (lastDoc) {
      pageQuery = pageQuery.startAfter(lastDoc);
    }

    const snapshot = await pageQuery.get();
    if (snapshot.empty) break;

    allDocs.push(...snapshot.docs);
    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    if (snapshot.docs.length < PAGE_SIZE) break;
  }

  console.log('[customer-consumption-report] total docs fetched from Firestore:', allDocs.length);

  let rawList = [];

  allDocs.forEach((doc) => {
    const data = doc.data();

    // Must have coupons redeemed (COUPON_COUNT > 0), matching the original
    // always-on Algolia filter.
    if (!(Number(data.COUPON_COUNT ?? 0) > 0)) return;

    const models = expandDocToModels(data, doc.id);
    models.forEach((model) => {
      // In-memory coupon name filter
      if (couponNameQuery && couponNameQuery !== 'Coupon Name' && couponNameQuery.trim() !== '') {
        if (model.couponName.trim().toLowerCase() !== couponNameQuery.trim().toLowerCase()) {
          return;
        }
      }

      // In-memory free-text filter (matches customer name / id / phone)
      if (trimmedQueryText) {
        const nameMatch = model.customerName.toLowerCase().includes(trimmedQueryText);
        const idMatch = model.customerId.toLowerCase().includes(trimmedQueryText);
        const phoneMatch = model.customerPhone.toLowerCase().includes(trimmedQueryText);
        if (!nameMatch && !idMatch && !phoneMatch) return;
      }

      rawList.push(model);
    });
  });

  console.log('[customer-consumption-report] total rows fetched after expand+filter:', rawList.length);

  // Sort by addedDate descending
  rawList.sort((a, b) => b.addedDate - a.addedDate);

  // Group by customer to compute totalCouponBooks / isFirstForCustomer / serialNo
  const grouped = new Map();
  rawList.forEach((model) => {
    if (!grouped.has(model.customerId)) grouped.set(model.customerId, []);
    grouped.get(model.customerId).push(model);
  });

  const finalList = [];
  let serialNo = 1;

  grouped.forEach((coupons) => {
    const totalCoupons = coupons.length;
    coupons.forEach((model, i) => {
      model.serialNo = serialNo;
      model.isFirstForCustomer = i === 0;
      model.totalCouponBooks = i === 0 ? totalCoupons : 0;
      finalList.push(model);
    });
    serialNo++;
  });

  console.log('[customer-consumption-report] processed rows:', finalList.length);
  return finalList;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/customer-consumption-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const exportList = await fetchAllCouponCustomersForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customer Consumption Report');

    const headers = [
      'SL',
      'Date',
      'Region',
      'Route',
      'Coupon Name',
      'Total Coupon Books',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Phone Number',
      'Service Day',
      'DSR Bottles',
    ];

    // ---- Title ----
    sheet.getCell('A1').value = 'Customer Consumption Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Date ----
    sheet.getCell('A2').value = `Date: ${fmtDate(new Date())}`;
    sheet.getCell('A2').font = { bold: true };

    // ---- Header row (row 4) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    });

    // ---- Data rows ----
    const rows = exportList.map((c, idx) => [
      String(idx + 1),
      fmtDate(c.addedDate),
      c.regionName || '',
      c.route || '',
      c.couponName || '',
      c.totalCouponBooks ? String(c.totalCouponBooks) : '',
      c.customerCategory || '',
      c.customerName || '',
      c.customerId || '',
      c.customerPhone || '',
      (c.deliveryDay || []).join(', '),
      c.dsrBottles || '',
    ]);

    sheet.addRows(rows, 'i');

    const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    // ---- Column widths ----
    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = 20;
    });

    const fileName = `customer_consumption_report_${fmtDate(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('CUSTOMER CONSUMPTION REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;