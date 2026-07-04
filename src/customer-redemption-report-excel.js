const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);
const index = client.initIndex('bills filter');

const db = admin.firestore();

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct port of the filter-building logic inside fetchAllCouponRedemptionDataForExport().
function buildFilters(params) {
  const {
    regionQuery,
    routeQuery,
    customerCategory,
    staffType,
    customerName,
    fromDate,
    toDate,
  } = params;

  const filterableFields = {
    ROUTE_NUMBER:
      routeQuery && routeQuery !== 'Route' && routeQuery !== 'All'
        ? routeQuery
        : null,
    REGION:
      regionQuery && regionQuery !== 'Region' && regionQuery !== 'All'
        ? regionQuery
        : null,
    CUSTOMER_CATEGORY:
      customerCategory &&
      customerCategory !== 'Customer Type' &&
      customerCategory !== 'All'
        ? customerCategory
        : null,
  };

  const filtersList = [];
  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value != null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  if (staffType && staffType.trim() !== '' && staffType !== 'Staff Type' && staffType !== 'All') {
    filtersList.push(`ADDED_ADMIN_TYPE:"${staffType}"`);
  }

  if (customerName && customerName.trim() !== '') {
    filtersList.push(`CUSTOMER_NAME:"${customerName}"`);
  }

  filtersList.push('COUPON_COUNT > 0');
  filtersList.push('STATUS:"COMPLETED"');

  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    filtersList.push(
      `ADDED_BY_DATE_MILLIS >= ${from.getTime()} AND ADDED_BY_DATE_MILLIS <= ${to.getTime()}`
    );
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `while (hasMore) { ... page++ }` loop entirely.
// Tries Algolia browseObjects (streams every matching record internally);
// falls back to a full Firestore scan + in-memory filtering if Algolia
// errors or returns zero hits, same pattern as the cancelled-dsr router.
async function fetchAllCouponRedemptionForExcel(params) {
  const { queryText } = params;

  // ---- Try Algolia first ----
  try {
    const filters = buildFilters(params);
    const hits = [];

    await index.browseObjects({
      query: (queryText || '').trim(),
      filters,
      batch: (batchHits) => {
        hits.push(...batchHits);
      },
    });

    const mapped = hits
      .map(mapHitToCouponRedemptionReportModel)
      .filter((m) => m.totalCouponCount !== 0);

    if (mapped.length > 0) {
      console.log(`Algolia hits fetched: ${mapped.length}`);
      return mapped;
    }

    console.log('Algolia returned 0 usable hits — falling back to Firestore.');
  } catch (err) {
    console.error('Algolia CouponRedemption search error:', err);
  }

  // ---- Fallback: Firestore direct query with in-memory filtering & sorting ----
  return fetchAllCouponRedemptionFromFirestore(params);
}

async function fetchAllCouponRedemptionFromFirestore(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    customerCategory,
    staffType,
    customerName,
    fromDate,
    toDate,
  } = params;

  try {
    console.log('Querying Firestore COUPON_REDEMPTION directly...');
    const snapshot = await db.collection('COUPON_REDEMPTION').get();
    const list = [];

    const fromD = fromDate ? new Date(fromDate) : null;
    const toD = toDate ? new Date(toDate) : null;

    snapshot.forEach((doc) => {
      const data = doc.data();

      // 1. Region filter
      if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All' && regionQuery !== '') {
        if (data.REGION !== regionQuery) return;
      }

      // 2. Route filter
      if (routeQuery && routeQuery !== 'Route' && routeQuery !== 'All' && routeQuery !== '') {
        if (data.ROUTE_NUMBER !== routeQuery) return;
      }

      // 3. Customer category filter
      if (
        customerCategory &&
        customerCategory !== 'Customer Type' &&
        customerCategory !== 'All' &&
        customerCategory !== ''
      ) {
        if (String(data.CUSTOMER_CATEGORY ?? '').toLowerCase() !== customerCategory.toLowerCase()) return;
      }

      // 4. Staff type filter
      if (staffType && staffType !== 'Staff Type' && staffType !== 'All' && staffType !== '') {
        if (String(data.ADDED_ADMIN_TYPE ?? '').toLowerCase() !== staffType.toLowerCase()) return;
      }

      // 5. Customer name filter
      if (customerName && customerName.trim() !== '') {
        if (String(data.CUSTOMER_NAME ?? '').toLowerCase() !== customerName.toLowerCase()) return;
      }

      // 6. Status + coupon count must-match filters
      if (String(data.STATUS ?? '').toUpperCase() !== 'COMPLETED') return;
      if (!(Number(data.COUPON_COUNT ?? 0) > 0)) return;

      // 7. Date range filter
      const rawDate = data.ADDED_BY_DATE_MILLIS;
      let saleDate = null;
      if (rawDate && typeof rawDate.toDate === 'function') {
        saleDate = rawDate.toDate();
      } else if (typeof rawDate === 'number') {
        saleDate = new Date(rawDate);
      } else if (typeof rawDate === 'string') {
        const parsed = new Date(rawDate);
        saleDate = Number.isNaN(parsed.getTime()) ? null : parsed;
      }

      if (fromD && toD) {
        if (saleDate == null) return;
        if (saleDate.getTime() < fromD.getTime() || saleDate.getTime() > toD.getTime()) return;
      }

      const model = mapDocToCouponRedemptionReportModel(data, saleDate);
      if (model.totalCouponCount === 0) return;

      // 8. Free-text query (matches customer name / id / phone)
      if (queryText && queryText.trim() !== '') {
        const q = queryText.toLowerCase();
        const nameMatch = model.customerName.toLowerCase().includes(q);
        const idMatch = model.customerId.toLowerCase().includes(q);
        const phoneMatch = model.customerPhone.toLowerCase().includes(q);
        if (!nameMatch && !idMatch && !phoneMatch) return;
      }

      list.push(model);
    });

    // Sort by sale date descending
    list.sort((a, b) => (b.saleDate?.getTime() ?? 0) - (a.saleDate?.getTime() ?? 0));

    console.log(`Firestore fallback hits: ${list.length}`);
    return list;
  } catch (err) {
    console.error('Firestore fallback search error:', err);
    return [];
  }
}

function mapHitToCouponRedemptionReportModel(hit) {
  const coupons = Array.isArray(hit.COUPON_DETAILS)
    ? hit.COUPON_DETAILS.map((c) => ({
        couponName: c.COUPON_NAME ?? c.coupon_Name ?? '',
        redeemedCount: Number(c.REDEEMED_COUNT ?? c.redeemed_Count ?? 0),
      }))
    : [];

  const totalCouponCount = coupons.reduce((sum, c) => sum + c.redeemed_Count, 0);

  return {
    saleDate: hit.ADDED_BY_DATE ? new Date(hit.ADDED_BY_DATE) : null,
    region: hit.REGION ?? '',
    route: hit.ROUTE_NUMBER ?? '',
    customerCategory: hit.CUSTOMER_CATEGORY ?? '',
    customerName: hit.CUSTOMER_NAME ?? '',
    customerId: hit.CUSTOMER_ID ?? hit.objectID ?? '',
    customerPhone: hit.CUSTOMER_PHONE ?? '',
    coupons,
    totalCouponCount,
    serialNumber: null,
  };
}

function mapDocToCouponRedemptionReportModel(data, saleDate) {
  const coupons = Array.isArray(data.COUPONS)
    ? data.COUPONS.map((c) => ({
        couponName: c.COUPON_NAME ?? '',
        redeemedCount: Number(c.REDEEMED_COUNT ?? 0),
      }))
    : [];

  const totalCouponCount = coupons.reduce((sum, c) => sum + c.redeemedCount, 0);

  return {
    saleDate,
    region: data.REGION ?? '',
    route: data.ROUTE_NUMBER ?? '',
    customerCategory: data.CUSTOMER_CATEGORY ?? '',
    customerName: data.CUSTOMER_NAME ?? '',
    customerId: data.CUSTOMER_ID ?? '',
    customerPhone: data.CUSTOMER_PHONE ?? '',
    coupons,
    totalCouponCount,
    serialNumber: null,
  };
}

function assignCouponRedemptionSerialNumbers(list, start = 1) {
  list.forEach((item, i) => {
    item.serialNumber = start + i;
  });
}

// ---------------- DATE FORMAT HELPER ----------------
function fmt(dateLike) {
  if (!dateLike) return '-';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/coupon-redemption/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const allData = await fetchAllCouponRedemptionForExcel(params);

    // Sort by saleDate descending (in case Firestore fallback wasn't used)
    allData.sort((a, b) => (b.saleDate?.getTime() ?? 0) - (a.saleDate?.getTime() ?? 0));

    assignCouponRedemptionSerialNumbers(allData, 1);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Coupon Redemption Report');

    sheet.addRow(['Coupon Redemption Report']);
    sheet.addRow([]);

    // Unique coupon names across all rows -> dynamic trailing columns
    const uniqueCoupons = new Set();
    allData.forEach((item) => {
      item.coupons.forEach((c) => {
        const trimmed = (c.couponName || '').trim();
        if (trimmed) uniqueCoupons.add(trimmed);
      });
    });
    const sortedCoupons = Array.from(uniqueCoupons).sort((a, b) => a.localeCompare(b));

    const headers = [
      'Sl',
      'Added Date',
      'Region',
      'Route',
      'Customer Category',
      'Customer Name',
      'Customer ID',
      'Customer Phone',
      ...sortedCoupons,
    ];

    // ---- Header row (row 3, after title + blank row) ----
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    });

    // ---- Data rows ----
    const rows = allData.map((item) => {
      const row = [
        item.serialNumber ?? '',
        fmt(item.saleDate),
        item.region,
        item.route,
        item.customerCategory,
        item.customerName,
        item.customerId,
        item.customerPhone,
      ];

      sortedCoupons.forEach((couponName) => {
        let count = 0;
        item.coupons.forEach((c) => {
          if ((c.couponName || '').trim().toLowerCase() === couponName.toLowerCase()) {
            count += c.redeemedCount;
          }
        });
        row.push(count);
      });

      return row;
    });

    sheet.addRows(rows, 'i');

    // ---- Force all data rows (row 4 onward) to a white background ----
    const dataStartRow = 4;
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

    const fileName = `coupon_redemption_report_${fmt(new Date())}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('COUPON REDEMPTION EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;