const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

// Index name confirmed from fetchAllCouponCustomersDataForExport(): 'bills filter'
const index = client.initIndex('bills filter');

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct 1:1 port of the filter-building logic inside
// fetchAllCouponCustomersDataForExport() (Dart). Preserves its exact behavior.
function buildFilters(params) {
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

  const filtersList = [];

  // Region filter
  if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All') {
    filtersList.push(`REGION:"${regionQuery}"`);
  }

  // Route filter
  if (routeQuery && routeQuery !== 'Route' && routeQuery !== 'All') {
    filtersList.push(`ROUTE_NUMBER:"${routeQuery}"`);
  }

  // Customer category filter
  if (customerCategory && customerCategory !== 'Customer Type' && customerCategory !== 'All') {
    filtersList.push(`CUSTOMER_CATEGORY:"${customerCategory}"`);
  }

  // Delivery day filter
  if (serviceDayQuery && serviceDayQuery !== 'Service Day' && serviceDayQuery !== 'All') {
    filtersList.push(`DELIVERY_DAY:"${serviceDayQuery}"`);
  }

  // Staff Type filter
  if (staffType && staffType !== 'Staff Type' && staffType !== 'All') {
    filtersList.push(`ADDED_ADMIN_TYPE:"${staffType}"`);
  }

  // Customer Name filter
  if (customerName && String(customerName).trim() !== '') {
    filtersList.push(`CUSTOMER_NAME:"${customerName}"`);
  }

  // Date range filter
  if (fromDate && toDate) {
    const fromMs = new Date(fromDate).getTime();
    const toMs = new Date(toDate).getTime();
    filtersList.push(`ADDED_BY_DATE_MILLIS >= ${fromMs} AND ADDED_BY_DATE_MILLIS <= ${toMs}`);
  }

  // Always-on filters (kept exactly as in Dart)
  filtersList.push('STATUS:"COMPLETED"');
  filtersList.push('COUPON_COUNT > 0');

  return filtersList.join(' AND ');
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
  const d = new Date(dateLike);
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

// ---------------- EXPAND ONE HIT'S COUPON_DATA INTO ROW MODELS ----------------
// Mirrors CouponCustomersModel.fromMap(mapped) — one bill hit can contain
// multiple coupons, each becoming its own row.
function expandHitToModels(hit) {
  const models = [];
  const couponData = hit.COUPON_DATA || hit.couponData;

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

  // Use PHONE_ORDER add time if present, else ADDED_BY_DATE_MILLIS/ADDED_DATE
  const addedDate =
    toDateSafe(pick(hit, ['ADDED_BY_DATE_MILLIS', 'ADDED_DATE', 'addedDate'])) ||
    new Date();

  const regionName = pickStr(hit, ['REGION', 'regionName']);
  const route = pickStr(hit, ['ROUTE_NUMBER', 'route']);
  const customerCategory = pickStr(hit, ['CUSTOMER_CATEGORY', 'customerCategory']);
  const customerName = pickStr(hit, ['CUSTOMER_NAME', 'customerName']);
  const customerId = pickStr(hit, ['CUSTOMER_ID', 'customerId', 'objectID']);
  const customerPhone = pickStr(hit, ['CUSTOMER_PHONE', 'PHONE_NUMBER', 'customerPhone']);
  const dsrBottles = pickStr(hit, ['DSR_BOTTLES', 'dsrBottles']);

  const deliveryDayRaw = pick(hit, ['DELIVERY_DAY', 'deliveryDay']);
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

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart page/hitsPerPage while-loop entirely — browseObjects
// streams every matching record internally in one call.
async function fetchAllCouponCustomersForExcel(params) {
  const filters = buildFilters(params);
  const queryText = (params.queryText || '').trim();
  const couponNameQuery = params.couponNameQuery;

  console.log('[customer-consumption-report] queryText:', JSON.stringify(queryText));
  console.log('[customer-consumption-report] filters:', filters);

  let rawList = [];
  let rawHitCount = 0;
  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      rawHitCount += batchHits.length;

      batchHits.forEach((hit) => {
        const models = expandHitToModels(hit);
        models.forEach((model) => {
          // Apply in-memory coupon name filter (matches Dart behavior)
          if (couponNameQuery && couponNameQuery !== 'Coupon Name' && couponNameQuery.trim() !== '') {
            if (model.couponName.trim().toLowerCase() !== couponNameQuery.trim().toLowerCase()) {
              return;
            }
          }
          rawList.push(model);
        });
      });
    },
  });

  console.log('[customer-consumption-report] raw hits from Algolia:', rawHitCount);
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