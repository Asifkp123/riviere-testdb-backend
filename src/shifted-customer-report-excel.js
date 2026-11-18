const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIREBASE ADMIN ----------------
// Assumes admin.initializeApp() already called in your main server file.
const db = admin.firestore();
const COLLECTION_NAME = 'CUSTOMER_CARE_LOGS';

// ---------------- BUILD FIRESTORE QUERY (EQUIVALENT OF buildFilters) ----------------
function buildFirestoreQuery(params) {
  const {
    callType,
    regionQuery,
    shiftedRegionQuery,
    customerTypeQuery,
    routeNumber,
    shiftedRouteNumber,
    staffType,
    customerNameQuery,
    fromDate,
    toDate,
  } = params;

  const resolvedCallType = callType || 'SHIFT_LOCATION';

  let ref = db.collection(COLLECTION_NAME);

  // Fixed filters (always applied)
  ref = ref.where('CALL_TYPE', '==', resolvedCallType);
  ref = ref.where('CALLED_STATUS', '==', 'Completed');

  if (regionQuery && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  // NOTE: preserved from original Dart/Algolia logic — SHIFTED_REGION is
  // checked against the placeholder "Region" (not "Shifted Region").
  if (shiftedRegionQuery && shiftedRegionQuery !== 'Region') {
    ref = ref.where('SHIFTED_REGION', '==', shiftedRegionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (routeNumber && String(routeNumber).trim() && routeNumber !== 'Route') {
    ref = ref.where('ROUTE', '==', routeNumber);
  }
  if (shiftedRouteNumber && String(shiftedRouteNumber).trim() && shiftedRouteNumber !== 'Route') {
    ref = ref.where('SHIFTED_ROUTE', '==', shiftedRouteNumber);
  }
  if (staffType && staffType !== 'Staff Type' && String(staffType).trim()) {
    // ADDED_ADMIN_TYPE is an array field (e.g. ["Salesman","Sales Executive","Driver"])
    // confirmed against real CUSTOMER_CARE_LOGS documents — needs array-contains, not '=='
    ref = ref.where('ADDED_ADMIN_TYPE', 'array-contains', staffType);
  }
  if (customerNameQuery && String(customerNameQuery).trim() && customerNameQuery !== 'Customer Name') {
    ref = ref.where('CUSTOMER_NAME', '==', customerNameQuery);
  }

  // CREATED_AT is stored as a Firestore Timestamp — must compare against a
  // Timestamp, not a raw millis number, or the query silently returns 0 rows.
  if (fromDate && toDate) {
    const fromTimestamp = admin.firestore.Timestamp.fromDate(new Date(fromDate));
    const toTimestamp = admin.firestore.Timestamp.fromDate(new Date(toDate));
    ref = ref.where('CREATED_AT', '>=', fromTimestamp).where('CREATED_AT', '<=', toTimestamp);
  }

  return ref;
}

// ---------------- FETCH ALL ROWS (SINGLE FIRESTORE GET, NO LOOP) ----------------
async function fetchAllShiftedCustomersForExcel(params) {
  const queryText = (params.queryText || '').trim();

  const query = buildFirestoreQuery(params);
  const snapshot = await query.get();

  console.log('[shifted-customer-report] docs fetched:', snapshot.size);

  let hits = [];
  snapshot.forEach((doc) => {
    hits.push({ objectID: doc.id, ...doc.data() });
  });

  // Firestore has no native full-text search like Algolia's `query` param.
  // Basic client-side substring match on customer name as a stand-in.
  if (queryText) {
    const q = queryText.toLowerCase();
    hits = hits.filter((hit) => {
      const name = pickStr(hit, ['customerName', 'CUSTOMER_NAME']).toLowerCase();
      return name.includes(q);
    });
  }

  console.log('[shifted-customer-report] total hits after text filter:', hits.length);

  return hits;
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
  const d = dateLike?.toDate ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// Mirrors Dart's DateFormat('dd/MM/yyyy hh:mm a') — 12-hour clock with AM/PM.
// Handles Firestore Timestamp objects (via .toDate()) as well as plain dates/strings.
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d = dateLike?.toDate ? dateLike.toDate() : new Date(dateLike);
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
router.get('/shifted-customer-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllShiftedCustomersForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const dateRange = params.fromDate && params.toDate
      ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
      : '-';

    const headers = [
      'Sl',
      'Region',
      'Route',
      'Date & Time',
      'Staff Type',
      'Staff Name',
      'Customer Type',
      'Customer Name',
      'Customer Code/ID',
      'Phone Number',
      'Service Day',
      'DSR Bottles',
      'Building Name',
      'Floor',
      'Room Number',
      'Shifted Region',
      'Shifted Route',
      'Shifted Address',
      'Shifted Building Name',
      'Shifted Building Number',
      'Shifted Floor',
      'Shifted Room Number',
    ];

    // ---- Title (B1) ----
    sheet.getCell('B1').value = 'Shifted Customer Report';
    sheet.getCell('B1').font = { bold: true, size: 14 };

    // ---- Date range (B2) ----
    sheet.getCell('B2').value = `Date Range: ${dateRange}`;
    sheet.getCell('B2').font = { bold: true };

    const borderStyle = {
      top: { style: 'thin', color: { argb: 'FFD3D3D3' } },
      left: { style: 'thin', color: { argb: 'FFD3D3D3' } },
      bottom: { style: 'thin', color: { argb: 'FFD3D3D3' } },
      right: { style: 'thin', color: { argb: 'FFD3D3D3' } },
    };

    const headerBorderStyle = {
      top: { style: 'thin', color: { argb: 'FF999999' } },
      left: { style: 'thin', color: { argb: 'FF999999' } },
      bottom: { style: 'thin', color: { argb: 'FF999999' } },
      right: { style: 'thin', color: { argb: 'FF999999' } },
    };

    // ---- Header row (row 4) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
      cell.border = headerBorderStyle;
    });

    // ---- Data rows ----
    const rows = excelDataList.map((c, idx) => {
      const dateTimeRaw = pick(c, ['CREATED_AT', 'dateTime', 'DATE_TIME', 'createdAt']);
      const customerCode = pickStr(c, ['CUSTOMER_CODE', 'customerCode', 'customercode']);
      const customerId = pickStr(c, ['CUSTOMER_ID', 'customerId', 'objectID', 'id']);
      const displayCustomerCodeOrId = (customerCode && customerCode !== '' && customerCode !== '-') ? customerCode : (customerId || '-');

      return [
        String(idx + 1),
        pickStr(c, ['REGION', 'region']),
        pickStr(c, ['ROUTE', 'route']),
        fmtDateTime(dateTimeRaw),
        pickStr(c, ['ADDED_ADMIN_TYPE', 'staff', 'STAFF', 'staffType']),
        pickStr(c, ['ADDED_BY_NAME', 'salesExecutive', 'salesexecutive']),
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType']),
        pickStr(c, ['CUSTOMER_NAME', 'customerName']),
        displayCustomerCodeOrId,
        pickStr(c, ['CUSTOMER_PHONE', 'phoneNumber']),
        pickStr(c, ['DELIVERY_DAY', 'serviceDay']),
        pickStr(c, ['DSR_BOTTLES', 'dsrBottles']),
        pickStr(c, ['BUILDING_NAME', 'buildingName']),
        pickStr(c, ['FLOOR', 'floor']),
        pickStr(c, ['ROOM_NUMBER', 'roomNumber']),
        pickStr(c, ['SHIFTED_REGION', 'shiftedRegion']),
        pickStr(c, ['SHIFTED_ROUTE', 'shiftedRoute']),
        pickStr(c, ['SHIFTING_LOCATION', 'shiftedAddress']),
        pickStr(c, ['SHIFTED_BUILDING_NAME', 'shiftedBuildingName']),
        pickStr(c, ['SHIFTED_BUILDING_NUMBER', 'shiftedBuildingNumber']),
        pickStr(c, ['SHIFTED_FLOOR', 'shiftedFloor']),
        pickStr(c, ['SHIFTED_ROOM_NUMBER', 'shiftedRoomNumber']),
      ];
    });

    sheet.addRows(rows);

    const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        const cell = row.getCell(c);
        cell.border = borderStyle;
      }
    }

    sheet.views = [{ showGridLines: true }];

    // ---- Auto fit-ish column widths ----
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
    });

    const fileName = `shifted_customer_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('SHIFTED CUSTOMER REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;