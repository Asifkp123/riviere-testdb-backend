const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const BILLS_COLLECTION = 'BILLS';

// ---------------- QUERY BUILDER (mirrors Flutter's _buildCouponRedemptionReportBaseQuery) ----------------
function buildCouponRedemptionReportBaseQuery({
  regionQuery,
  routeQuery,
  customerCategory,
  staffType,
  customerName,
  fromDate,
  toDate,
}) {
  let ref = db.collection(BILLS_COLLECTION);

  ref = ref.where('STATUS', '==', 'COMPLETED');
  ref = ref.where('COUPON_COUNT', '>', 0);

  if (routeQuery && routeQuery !== 'Route' && routeQuery.trim() !== '') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (regionQuery && regionQuery !== 'Region' && regionQuery.trim() !== '') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerCategory && customerCategory !== 'Customer Type' && customerCategory.trim() !== '') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerCategory);
  }
  if (staffType && staffType !== 'Staff Type' && staffType !== 'All') {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (customerName && customerName.trim() !== '') {
    ref = ref.where('CUSTOMER_NAME', '==', customerName);
  }

  if (fromDate && toDate) {
    const startOfDay = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate(),
      0, 0, 0, 0
    );

    const endOfDay = new Date(
      toDate.getFullYear(),
      toDate.getMonth(),
      toDate.getDate(),
      23, 59, 59, 999
    );

    console.log(startOfDay.getTime());
    console.log(endOfDay.getTime());

    ref = ref
      .where('ADDED_BY_DATE_MILLIS', '>=', startOfDay.getTime())
      .where('ADDED_BY_DATE_MILLIS', '<=', endOfDay.getTime());
  }

  return ref.orderBy('ADDED_BY_DATE_MILLIS', 'desc');
}

// ---------------- FETCH ALL ROWS (FIRESTORE ONLY) ----------------
// COUPON_COUNT > 0 and the date range are now applied server-side via
// buildCouponRedemptionReportBaseQuery (Firestore composite index required
// for STATUS ==, COUPON_COUNT >, and ADDED_BY_DATE_MILLIS range + orderBy).
// Only free-text queryText matching still has to happen in-memory, since
// Firestore has no native full-text search.
async function fetchAllCouponRedemptionForExcel(params) {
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
    console.log('Querying Firestore BILLS directly...');

    const ref = buildCouponRedemptionReportBaseQuery({
      regionQuery,
      routeQuery,
      customerCategory,
      staffType,
      customerName,
      fromDate: fromDate ? new Date(fromDate) : null,
      toDate: toDate ? new Date(toDate) : null,
    });

    const snapshot = await ref.get();
    const list = [];

    snapshot.forEach((doc) => {
      const data = doc.data();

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

      const model = mapDocToCouponRedemptionReportModel(data, doc.id, saleDate);
      if (model.totalCouponCount === 0) return;

      // Free-text query (matches customer name / id / phone)
      if (queryText && queryText.trim() !== '') {
        const q = queryText.toLowerCase();
        const nameMatch = model.customerName.toLowerCase().includes(q);
        const idMatch = model.customerId.toLowerCase().includes(q);
        const phoneMatch = model.customerPhone.toLowerCase().includes(q);
        if (!nameMatch && !idMatch && !phoneMatch) return;
      }

      list.push(model);
    });

    // Already ordered by Firestore (ADDED_BY_DATE_MILLIS desc), so no
    // client-side sort needed here.

    console.log(`Firestore hits: ${list.length}`);
    return list;
  } catch (err) {
    console.error('Firestore BILLS coupon redemption query error:', err);
    return [];
  }
}

function mapDocToCouponRedemptionReportModel(data, docId, saleDate) {
  const coupons = Array.isArray(data.COUPON_DETAILS)
    ? data.COUPON_DETAILS.map((c) => ({
        couponName: c.coupon_name ?? '',
        redeemedCount: Number(c.redeemed_count ?? 0),
      }))
    : [];

  const totalCouponCount = coupons.reduce((sum, c) => sum + c.redeemedCount, 0);

  return {
    saleDate,
    region: data.REGION ?? '',
    route: data.ROUTE_NUMBER ?? '',
    customerCategory: data.CUSTOMER_CATEGORY ?? '',
    customerName: data.CUSTOMER_NAME ?? '',
    customerId: data.CUSTOMER_ID ?? docId,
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

    assignCouponRedemptionSerialNumbers(allData, 1);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Coupon Redemption Report');

    sheet.addRow(['Coupon Redemption Report']);
    sheet.addRow([]);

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

    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    });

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

    const dataStartRow = 4;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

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