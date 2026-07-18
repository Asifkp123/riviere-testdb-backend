const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();
const db = admin.firestore();
const COMPLAINTS_COLLECTION = 'CUSTOMER_CARE_LOGS';

// Same call-type whitelist referenced by the Dart `_complaintCallTypes`.
// Update this to match your actual list.
const COMPLAINT_CALL_TYPES = [ 
    'TICKET',
    'Quality',
    'Service Issue',
    'Equipment Issue',
    'Support Agent',
    'Replacement',
    'Other',]; // <-- replace with real values

// ---------------- BUILD FIRESTORE QUERY ----------------
// All of this report's filters map cleanly onto single Firestore
// equality/whereIn/range clauses — unlike the consumption report, there's
// no "leftover" client-side filtering needed here.
function buildComplaintReportBaseQuery(params) {
  const {
    regionQuery,
    routeQuery,
    customerTypeQuery,
    complaintType,
    staffType,
    customerName,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(COMPLAINTS_COLLECTION);

  ref = ref.where('CALL_TYPE', 'in', COMPLAINT_CALL_TYPES);

  if (complaintType && complaintType !== '') {
    ref = ref.where('MAIN_ISSUE', '==', complaintType);
  }
  if (routeQuery && routeQuery !== 'Route') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (regionQuery && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (staffType && staffType !== 'Staff Type' && String(staffType).trim() !== '') {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (customerName && customerName !== 'Customer Name' && String(customerName).trim() !== '') {
    ref = ref.where('CUSTOMER_NAME', '==', customerName);
  }
  if (fromDate && toDate) {
  const fromTimestamp = admin.firestore.Timestamp.fromDate(new Date(fromDate));
  const toTimestamp = admin.firestore.Timestamp.fromDate(new Date(toDate));

  console.log('Applying Firestore date range filter (CREATED_AT):', fromTimestamp, toTimestamp);

  ref = ref
    .where('CREATED_AT', '>=', fromTimestamp)
    .where('CREATED_AT', '<=', toTimestamp);
}

  return ref.orderBy('CREATED_AT', 'desc');
}

// ---------------- FETCH ALL MATCHING ROWS (SINGLE QUERY, NO PAGE LOOP) ----------------
// Every filter here is expressible as a native Firestore clause, so there's
// no leftover client-side filtering step and therefore no need to page
// through in batches the way the consumption report does — the Admin SDK
// returns every matching document for a single `.get()` call regardless of
// collection size, with no per-request hit cap like Algolia.
async function fetchAllComplaintReportForExcel(params) {
  const hasFilters =
    (params.regionQuery && params.regionQuery !== 'Region') ||
    (params.routeQuery && params.routeQuery !== 'Route') ||
    (params.customerTypeQuery && params.customerTypeQuery !== 'Customer Type') ||
    (params.complaintType && params.complaintType !== '') ||
    (params.staffType && params.staffType !== 'Staff Type' && String(params.staffType).trim() !== '') ||
    (params.customerName && params.customerName !== 'Customer Name' && String(params.customerName).trim() !== '') ||
    (params.fromDate && params.toDate);

  if (!hasFilters) {
    console.log('⚠️ No filters — skipping Complaint Report Firestore request.');
    return [];
  }

  const query = buildComplaintReportBaseQuery(params);

  console.log('📥 Fetching all matching complaint logs in one query...');
  const snapshot = await query.get();
  console.log(`✅ Total docs fetched: ${snapshot.size}`);

  return snapshot.docs.map((doc) => ({ ...doc.data(), _id: doc.id }));
}

// ---------------- FIELD PICKERS (defensive against naming variance) ----------------
function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return undefined;
}
function pickStr(obj, keys) {
  const v = pick(obj, keys);
  return v === undefined ? '' : String(v);
}

// ---------------- DATE FORMAT HELPERS ----------------
function fmtDate(dateLike) {
  if (!dateLike) return '';
  const d = dateLike && typeof dateLike.toDate === 'function' ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d = dateLike && typeof dateLike.toDate === 'function' ? dateLike.toDate() : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/complaint-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const dataList = await fetchAllComplaintReportForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Complaints Report');

    // ---- Title row ----
    sheet.getCell('A1').value = 'Complaints Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Date range row (matches the Dart version's row 2) ----
    if (params.fromDate && params.toDate) {
      sheet.getCell('A2').value =
        `Date Range: ${fmtDate(params.fromDate)} - ${fmtDate(params.toDate)}`;
    }

    const headers = [
      'Sl',
      'Region',
      'Route',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Mobile Number',
      'Ticket Raised Date',
      'Complaint Category',
      'Assigned Staff',
      'Staff Name',
      'Complaint Brief',
      'Status',
    ];

    // ---- Header row (row 4, matching Dart's rowIndex: 3 -> 0-based, row 4 here) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    });

    // ---- Data rows ----
    const rows = dataList.map((c, idx) => {
      const assignedToStaffName = Array.isArray(c.ASSIGNED_STAFF_NAME)
        ? c.ASSIGNED_STAFF_NAME
        : Array.isArray(c.assignedToStaffName)
        ? c.assignedToStaffName
        : [];

      return [
        String(idx + 1),
        pickStr(c, ['REGION', 'region']),
        pickStr(c, ['ROUTE_NUMBER', 'routeNumber']),
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType']),
        pickStr(c, ['CUSTOMER_NAME', 'customerName']),
        pickStr(c, ['CUSTOMER_ID', 'customerId']),
        pickStr(c, ['CUSTOMER_PHONE', 'customerPhone']),
        fmtDateTime(pick(c, ['CREATED_AT', 'ticketRaisedDate'])),
        pickStr(c, ['MAIN_ISSUE', 'complaintCategory']),
        pickStr(c, ['ADDED_ADMIN_TYPE', 'assignedStaff']),
        assignedToStaffName.length > 0 ? assignedToStaffName.join('; ') : '',
        pickStr(c, ['COMPLAINT_BRIEF', 'complaintBrief']),
        pickStr(c, ['STATUS', 'status']),
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- Column widths computed from in-memory data (no cell-by-cell scan) ----
    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || '').length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });
    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = colWidths[i];
    });

    const fileName = `complaint_report_${fmtDate(new Date()).replace(/\//g, '')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('COMPLAINT REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;