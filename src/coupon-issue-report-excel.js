const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere
const { Filter } = require('firebase-admin/firestore');

const router = express.Router();

const db = admin.firestore();

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `while (hasMore) { ... startAfterDocument(lastDoc) }` loop.
// The Firestore Admin SDK returns every matching document for a query in a
// single `.get()` call — there is no per-request hit cap like Algolia, so no
// cursor/batch loop is needed at all.
//
// Filters moved from in-memory to the Firestore query itself:
//   - regionQuery   -> REGION_NAME
//   - staffType     -> TRANSFER_TO_STAFF_TYPE OR STAFF_TYPE (Filter.or)
//   - staffQuery    -> TRANSFER_TO_STAFF_NAME OR TRANSFER_TO_CASHIER_NAME (Filter.or)
//
// Filters that CANNOT become query filters (kept in-memory, see comments below):
//   - couponName    -> matches inside an array of objects (COUPONS[].couponName)
//   - queryText     -> free-text substring search across multiple fields
//   - totalQuantity -> derived/computed value, not a stored field
//
// NOTE: Firestore `==` is case-sensitive/exact, unlike the original
// `.toLowerCase()` in-memory comparisons. Make sure regionQuery/staffType/
// staffQuery are passed in with the same casing as the stored values,
// otherwise these filters will silently return 0 matches.
async function fetchAllCouponIssueForExcel(params) {
  const {
    regionQuery,
    staffType,
    staffQuery,
    couponName,
    fromDate,
    toDate,
    queryText,
  } = params;

  console.log('🚀 fetchAllCouponIssueForExcel started');

  let query = db
    .collection('STOCK_TRANSFER')
    .where('TRANSFER_STATUS', '==', 'Approved')
    .where('TRANSFER_TYPE', '==', 'COUPON_TRANSFER');

  if (fromDate && toDate) {
    const fromMillis = new Date(fromDate).getTime();
    const toMillis = new Date(toDate).getTime();

    query = query
      .where('ADDED_DATE_MILLIS', '>=', fromMillis)
      .where('ADDED_DATE_MILLIS', '<=', toMillis);
  }

  // ---- Region filter: moved into the query ----
  if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All' && regionQuery !== '') {
    query = query.where('REGION_NAME', '==', regionQuery);
  }

  // ---- Staff type filter: original code fell back between two fields
  // (TRANSFER_TO_STAFF_TYPE ?? STAFF_TYPE), so this needs an OR query.
  // Requires firebase-admin >= 11.7 for Filter.or. ----
  if (staffType && staffType !== 'Staff Type' && staffType !== 'All' && staffType !== '') {
    query = query.where(
      Filter.or(
        Filter.where('TRANSFER_TO_STAFF_TYPE', '==', staffType),
        Filter.where('STAFF_TYPE', '==', staffType)
      )
    );
  }

  // ---- Staff name filter: original code fell back between two fields
  // (TRANSFER_TO_STAFF_NAME ?? TRANSFER_TO_CASHIER_NAME), same OR situation ----
  if (staffQuery && staffQuery !== 'Staff' && staffQuery !== 'All' && staffQuery !== '') {
    query = query.where(
      Filter.or(
        Filter.where('TRANSFER_TO_STAFF_NAME', '==', staffQuery),
        Filter.where('TRANSFER_TO_CASHIER_NAME', '==', staffQuery)
      )
    );
  }

  query = query.orderBy('ADDED_DATE', 'desc');

  console.log('📥 Fetching matching coupon transfers (region/staffType/staffName now filtered in query)...');
  const snapshot = await query.get();
  console.log(`✅ Firestore fetch completed. Total docs matching query filters: ${snapshot.size}`);

  // ---- DIAGNOSTIC: if the query itself returns 0, the WHERE clauses don't
  // match your real field names/values. Log the shape of a raw doc from an
  // unfiltered read so we can compare against the fields used above.
  if (snapshot.size === 0) {
    console.log('⚠️ 0 docs matched query-level filters (status/type/date/region/staffType/staffName).');
    console.log('⚠️ Checking a raw unfiltered sample from STOCK_TRANSFER to compare field names...');
    try {
      const rawSample = await db.collection('STOCK_TRANSFER').limit(3).get();
      rawSample.forEach((doc) => {
        console.log('--- RAW SAMPLE DOC:', doc.id, '---');
        console.log(JSON.stringify(doc.data(), null, 2));
      });
      if (rawSample.empty) {
        console.log('⚠️ STOCK_TRANSFER collection itself appears to be empty or misnamed.');
      }
    } catch (sampleErr) {
      console.error('⚠️ Could not fetch raw sample:', sampleErr);
    }
  } else {
    // Log one raw matched doc so we can verify coupon array field/shape.
    const firstDoc = snapshot.docs[0];
    console.log('--- FIRST MATCHED DOC (raw):', firstDoc.id, '---');
    console.log(JSON.stringify(firstDoc.data(), null, 2));
  }

  const normalizedQueryText = (queryText || '').trim().toLowerCase();
  const normalizedCouponName = (couponName || '').trim().toLowerCase();

  const allResults = [];

  // ---- DIAGNOSTIC: count how many docs get dropped at each remaining
  // in-memory filter stage (region/staffType/staffName no longer appear here
  // since they're now handled by the Firestore query above). ----
  const dropCounts = {
    zeroQuantity: 0,
    couponName: 0,
    queryText: 0,
  };

  snapshot.forEach((doc) => {
    const data = doc.data();
    if (!data) return;

    const model = mapDocToCouponIssueReportModel(data);
    if (model.totalQuantity === 0) {
      dropCounts.zeroQuantity++;
      return;
    }

    // Coupon name filter (in-memory — COUPONS is an array of objects;
    // Firestore array-contains can't match "any element where couponName == X",
    // only an exact whole-element match, so this stays in-memory).
    if (normalizedCouponName && normalizedCouponName !== 'coupon name') {
      const hasCoupon = model.coupons.some(
        (c) => c.couponName.trim().toLowerCase() === normalizedCouponName
      );
      if (!hasCoupon) {
        dropCounts.couponName++;
        return;
      }
    }

    // Free-text query filter (in-memory — substring search across multiple
    // fields has no Firestore equivalent).
    if (normalizedQueryText) {
      const route = model.route.toLowerCase();
      const staff = model.staff.toLowerCase();
      const staffTypeField = model.staffType.toLowerCase();
      const region = model.regionName.toLowerCase();
      const transferId = model.transferId.toLowerCase();
      const transferStaff = model.transferStaffName.toLowerCase();

      let matches =
        route.includes(normalizedQueryText) ||
        staff.includes(normalizedQueryText) ||
        staffTypeField.includes(normalizedQueryText) ||
        region.includes(normalizedQueryText) ||
        transferId.includes(normalizedQueryText) ||
        transferStaff.includes(normalizedQueryText);

      if (!matches) {
        matches = model.coupons.some((c) =>
          c.couponName.toLowerCase().includes(normalizedQueryText)
        );
      }

      if (!matches) {
        dropCounts.queryText++;
        return;
      }
    }

    allResults.push(model);
  });

  assignCouponIssueSerialNumbers(allResults, 1);

  console.log('📊 Drop counts by in-memory filter stage:', dropCounts);
  console.log(`✅ fetchAllCouponIssueForExcel processed. Total models: ${allResults.length}`);
  return allResults;
}

function mapDocToCouponIssueReportModel(data) {
  const coupons = Array.isArray(data.COUPONS)
    ? data.COUPONS.map((c) => ({
        couponName: c.couponName ?? '',
        quantity: Number(c.quantity ?? 0),
      }))
    : [];

  const totalQuantity = coupons.reduce((sum, c) => sum + c.quantity, 0);

  const rawDate = data.ADDED_DATE;
  let transferDate = null;
  if (rawDate && typeof rawDate.toDate === 'function') {
    transferDate = rawDate.toDate();
  } else if (typeof rawDate === 'number') {
    transferDate = new Date(rawDate);
  } else if (typeof rawDate === 'string') {
    const parsed = new Date(rawDate);
    transferDate = Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return {
    transferDate,
    regionName: data.REGION_NAME ?? '',
    route: Array.isArray(data.TRANSFER_TO_STAFF_ROUTE)
      ? data.TRANSFER_TO_STAFF_ROUTE.join(', ')
      : (data.TRANSFER_TO_STAFF_ROUTE ?? ''),
    transferStaffType: data.ADDED_BY_TYPE ?? '',
    transferStaffName: data.ADDED_BY_NAME ?? '',
    staff: data.TRANSFER_TO_STAFF_NAME ?? data.TRANSFER_TO_CASHIER_NAME ?? '',
    staffType: data.TRANSFER_TO_STAFF_TYPE ?? data.STAFF_TYPE ?? '',
    transferId: data.ID ?? '',
    coupons,
    totalQuantity,
    serialNumber: null,
  };
}

function assignCouponIssueSerialNumbers(list, start = 1) {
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
router.get('/coupon-issue/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const exportList = await fetchAllCouponIssueForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Coupon Issue Report');

    sheet.addRow(['Coupon Issue Report']);
    sheet.addRow([]);

    // Unique coupon names across all rows -> dynamic trailing columns
    const uniqueCoupons = new Set();
    exportList.forEach((report) => {
      report.coupons.forEach((c) => {
        const trimmed = (c.couponName || '').trim();
        if (trimmed) uniqueCoupons.add(trimmed);
      });
    });
    const sortedCoupons = Array.from(uniqueCoupons).sort((a, b) => a.localeCompare(b));

    const headers = [
      'SL',
      'Added Date',
      'Region',
      'Transfer Staff Type',
      'Transfer Staff Name',
      'Accepted Staff Name',
      'Accepted Staff Type',
      ...sortedCoupons,
    ];

    // ---- Header row (row 3, after title + blank row) ----
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true, name: 'Calibri' };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
    });

    // ---- Data rows ----
    const rows = exportList.map((report) => {
      const row = [
        report.serialNumber ?? '',
        fmt(report.transferDate),
        report.regionName,
        report.transferStaffType,
        report.transferStaffName,
        report.staff,
        report.staffType,
      ];

      sortedCoupons.forEach((couponName) => {
        let count = 0;
        report.coupons.forEach((c) => {
          if ((c.couponName || '').trim().toLowerCase() === couponName.toLowerCase()) {
            count += c.quantity;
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

    const fileName = `coupon_issue_report_${fmt(new Date())}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('❌ COUPON ISSUE EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;