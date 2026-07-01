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
const index = client.initIndex('cancel dsr');

const db = admin.firestore();

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct port of the filter-building logic inside searchCancelledDsr().
function buildFilters(params) {
  const {
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDayQuery,
    fromDate,
    toDate,
    staff,
    staffType,
  } = params;

  const filterableFields = {
    REGION: regionQuery && regionQuery !== 'Region' ? regionQuery : null,
    ROUTE:
      routeQuery && routeQuery.trim() !== '' && routeQuery !== 'Route'
        ? routeQuery
        : null,
    CUSTOMER_CATEGORY:
      customerTypeQuery && customerTypeQuery !== 'Customer Type'
        ? customerTypeQuery
        : null,
    SERVICE_DAY:
      serviceDayQuery && serviceDayQuery !== 'Service Day'
        ? serviceDayQuery
        : null,
  };

  const filtersList = [];
  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value != null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    filtersList.push(
      `CANCELLED_DATE >= ${from.getTime()} AND CANCELLED_DATE <= ${to.getTime()}`
    );
  }

  if (
    staffType &&
    staffType.trim() !== '' &&
    staffType !== 'Staff Type' &&
    staffType !== 'All'
  ) {
    filtersList.push(`CANCELLED_STAFF_TYPE:"${staffType}"`);
  }

  if (staff && staff.trim() !== '' && staff !== 'Select Staff') {
    filtersList.push(`CANCELLED_STAFF:"${staff}"`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart `while (hasMore) { ... page++ }` loop entirely.
// Tries Algolia browseObjects (streams every matching record internally);
// falls back to a full Firestore scan + in-memory filtering if Algolia
// errors or returns zero hits, same as the original Dart logic.
async function fetchAllCancelledDsrForExcel(params) {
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

    if (hits.length > 0) {
      console.log(`Algolia hits fetched: ${hits.length}`);
      return hits.map(mapHitToCancelledDsrReportModel);
    }

    console.log('Algolia returned 0 hits — falling back to Firestore.');
  } catch (err) {
    console.error('Algolia CancelledDsr search error:', err);
  }

  // ---- Fallback: Firestore direct query with in-memory filtering & sorting ----
  return fetchAllCancelledDsrFromFirestore(params);
}

async function fetchAllCancelledDsrFromFirestore(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDayQuery,
    fromDate,
    toDate,
    staff,
    staffType,
  } = params;

  try {
    console.log('Querying Firestore CANCELLED_DSR directly...');
    const snapshot = await db.collection('CANCELLED_DSR').get();
    const list = [];

    const fromD = fromDate ? new Date(fromDate) : null;
    const toD = toDate ? new Date(toDate) : null;

    snapshot.forEach((doc) => {
      const data = doc.data();

      // 1. Region filter
      if (regionQuery && regionQuery !== 'Region' && regionQuery !== '') {
        if (data.REGION !== regionQuery) return;
      }

      // 2. Route filter
      if (routeQuery && routeQuery !== 'Route' && routeQuery !== '') {
        if (data.ROUTE !== routeQuery) return;
      }

      // 3. Service day filter
      if (
        serviceDayQuery &&
        serviceDayQuery !== 'Service Day' &&
        serviceDayQuery !== ''
      ) {
        const serviceDays = data.SERVICE_DAY;
        if (Array.isArray(serviceDays)) {
          if (!serviceDays.includes(serviceDayQuery)) return;
        } else if (typeof serviceDays === 'string') {
          if (!serviceDays.includes(serviceDayQuery)) return;
        } else {
          return;
        }
      }

      // 4. Date filter
      const rawDate = data.CANCELLED_DATE;
      let cancelledDate = null;
      if (rawDate && typeof rawDate.toDate === 'function') {
        cancelledDate = rawDate.toDate(); // Firestore Timestamp
      } else if (typeof rawDate === 'number') {
        cancelledDate = new Date(rawDate);
      } else if (typeof rawDate === 'string') {
        const parsed = new Date(rawDate);
        cancelledDate = Number.isNaN(parsed.getTime()) ? null : parsed;
      }

      if (fromD && toD) {
        if (cancelledDate == null) return;
        const startOfDay = new Date(
          fromD.getFullYear(), fromD.getMonth(), fromD.getDate(), 0, 0, 0
        );
        const endOfDay = new Date(
          toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59
        );
        if (cancelledDate < startOfDay || cancelledDate > endOfDay) return;
      }

      const model = mapDocToCancelledDsrReportModel(data, cancelledDate);

      // 5. Query text search (name, code/id, phone no)
      if (queryText && queryText !== '') {
        const q = queryText.toLowerCase();
        const nameMatch = model.customerName.toLowerCase().includes(q);
        const codeMatch = model.customerCode.toLowerCase().includes(q);
        const idMatch = model.customerId.toLowerCase().includes(q);
        const phoneMatch = model.customerPhone.toLowerCase().includes(q);
        if (!nameMatch && !codeMatch && !idMatch && !phoneMatch) return;
      }

      // 6. Customer type (classification)
      if (
        customerTypeQuery &&
        customerTypeQuery !== 'Customer Type' &&
        customerTypeQuery !== ''
      ) {
        const docCategory = data.CUSTOMER_CATEGORY ?? data.CUSTOMER_TYPE ?? '';
        if (String(docCategory).toLowerCase() !== customerTypeQuery.toLowerCase())
          return;
      }

      // 7. Staff Type filter
      if (
        staffType &&
        staffType !== '' &&
        staffType !== 'Staff Type' &&
        staffType !== 'All'
      ) {
        const role = data.CANCELLED_STAFF_ROLE ?? '';
        if (String(role).toLowerCase() !== staffType.toLowerCase()) return;
      }

      // 8. Staff Name filter
      if (staff && staff !== '' && staff !== 'Select Staff') {
        const staffName = data.CANCELLED_STAFF ?? '';
        if (String(staffName).toLowerCase() !== staff.toLowerCase()) return;
      }

      list.push(model);
    });

    // Sort by cancelled date descending
    list.sort(
      (a, b) => (b.cancelledDate?.getTime() ?? 0) - (a.cancelledDate?.getTime() ?? 0)
    );

    console.log(`Firestore fallback hits: ${list.length}`);
    return list;
  } catch (err) {
    console.error('Firestore fallback search error:', err);
    return [];
  }
}

function mapHitToCancelledDsrReportModel(hit) {
  return {
    region: hit.REGION ?? '',
    route: hit.ROUTE ?? '',
    customerCode: hit.CUSTOMER_CODE ?? '',
    customerId: hit.CUSTOMER_ID ?? hit.objectID ?? '',
    customerName: hit.CUSTOMER_NAME ?? '',
    customerPhone: hit.CUSTOMER_PHONE ?? '',
    location: hit.LOCATION ?? '',
    buildingName: hit.BUILDING_NAME ?? '',
    buildingNumber: hit.BUILDING_NUMBER ?? '',
    room: hit.ROOM ?? hit.ROOM_NUMBER ?? '',
    serviceDay: Array.isArray(hit.SERVICE_DAY)
      ? hit.SERVICE_DAY
      : hit.SERVICE_DAY
      ? [hit.SERVICE_DAY]
      : [],
    cancelledReason: hit.CANCELLED_REASON ?? '',
    cancelledStaff: hit.CANCELLED_STAFF ?? '',
    followUpStaff: hit.FOLLOW_UP_STAFF ?? '',
    followUpRemark: hit.FOLLOW_UP_REMARK ?? '',
    cancelledDate: hit.CANCELLED_DATE ? new Date(hit.CANCELLED_DATE) : null,
    serialNo: null,
  };
}

function mapDocToCancelledDsrReportModel(data, cancelledDate) {
  return {
    region: data.REGION ?? '',
    route: data.ROUTE ?? '',
    customerCode: data.CUSTOMER_CODE ?? '',
    customerId: data.CUSTOMER_ID ?? '',
    customerName: data.CUSTOMER_NAME ?? '',
    customerPhone: data.CUSTOMER_PHONE ?? '',
    location: data.LOCATION ?? '',
    buildingName: data.BUILDING_NAME ?? '',
    buildingNumber: data.BUILDING_NUMBER ?? '',
    room: data.ROOM ?? data.ROOM_NUMBER ?? '',
    serviceDay: Array.isArray(data.SERVICE_DAY)
      ? data.SERVICE_DAY
      : data.SERVICE_DAY
      ? [data.SERVICE_DAY]
      : [],
    cancelledReason: data.CANCELLED_REASON ?? '',
    cancelledStaff: data.CANCELLED_STAFF ?? '',
    followUpStaff: data.FOLLOW_UP_STAFF ?? '',
    followUpRemark: data.FOLLOW_UP_REMARK ?? '',
    cancelledDate,
    serialNo: null,
  };
}

function assignCancelledDsrSerialNumbers(list, start = 1) {
  list.forEach((item, i) => {
    item.serialNo = start + i;
  });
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

function fmtDateTime(d) {
  if (!d) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours === 0 ? 12 : hours;
  return `${dd}/${mm}/${yyyy} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/cancelled-dsr/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const allData = await fetchAllCancelledDsrForExcel(params);

    assignCancelledDsrSerialNumbers(allData, 1);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const headers = [
      'SL',
      'Cancelled Date',
      'Region',
      'Route',
      'Customer Code',
      'Customer ID',
      'Customer Name',
      'Customer Phone',
      'Location',
      'Building Name',
      'Building Number',
      'Room',
      'Service Day',
      'Cancelled Reason',
      'Cancelled Staff',
      'Follow Up Staff',
      'Follow Up Remark',
    ];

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
    const rows = allData.map((item) => [
      item.serialNo ?? '',
      fmtDateTime(item.cancelledDate),
      item.region,
      item.route,
      item.customerCode,
      item.customerId,
      item.customerName,
      item.customerPhone,
      item.location,
      item.buildingName,
      item.buildingNumber,
      item.room,
      (item.serviceDay || []).join(', '),
      item.cancelledReason,
      item.cancelledStaff,
      item.followUpStaff,
      item.followUpRemark,
    ]);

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

    const fileName = `cancelled_dsr_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('CANCELLED DSR EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;