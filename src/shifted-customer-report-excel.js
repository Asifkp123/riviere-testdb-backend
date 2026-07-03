const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

// Index name confirmed from searchShiftedCustomer(): 'shifted customer report search'
const index = client.initIndex('shifted customer report search');

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct 1:1 port of the filter-building logic inside searchShiftedCustomer()
// (Dart). Preserves its exact behavior, including the fact that
// SHIFTED_REGION is checked against the placeholder "Region" (not "Shifted
// Region") — that's what the source does, not a typo introduced here.
function buildFilters(params) {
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

  // Dart uses `callType!` (non-null assertion) — the caller always passes
  // 'SHIFT_LOCATION'. Default preserved here so a missing callType doesn't
  // silently produce an unfiltered CALL_TYPE clause.
  const resolvedCallType = callType || 'SHIFT_LOCATION';

  const filterableFields = {
    CALL_TYPE: resolvedCallType,
    CALLED_STATUS: 'Completed',
    REGION: (regionQuery && regionQuery !== 'Region') ? regionQuery : null,
    SHIFTED_REGION: (shiftedRegionQuery && shiftedRegionQuery !== 'Region') ? shiftedRegionQuery : null,
    CUSTOMER_CATEGORY: (customerTypeQuery && customerTypeQuery !== 'Customer Type') ? customerTypeQuery : null,
    ROUTE: (routeNumber && String(routeNumber).trim() && routeNumber !== 'Route') ? routeNumber : null,
    SHIFTED_ROUTE: (shiftedRouteNumber && String(shiftedRouteNumber).trim() && shiftedRouteNumber !== 'Route') ? shiftedRouteNumber : null,
    ADDED_ADMIN_TYPE: (!staffType || staffType === 'Staff Type' || !String(staffType).trim()) ? null : staffType,
    CUSTOMER_NAME: (customerNameQuery && String(customerNameQuery).trim() && customerNameQuery !== 'Customer Name') ? customerNameQuery : null,
  };

  const filtersList = [];

  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value !== null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  // ---- Date filter (CREATED_AT) ----
  if (fromDate && toDate) {
    const from = new Date(fromDate).getTime();
    const to = new Date(toDate).getTime();
    filtersList.push(`CREATED_AT >= ${from} AND CREATED_AT <= ${to}`);
  }

  // Dart joins filtersList even when empty, producing '' rather than
  // undefined/null. Preserved here for parity, though in practice CALL_TYPE
  // and CALLED_STATUS are always present so filtersList is never actually empty.
  return filtersList.join(' AND ');
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces getAllFilteredShiftedCustomers()'s `do { ... page++ } while
// (page < totalPages)` loop entirely — browseObjects streams every matching
// record internally in one call.
async function fetchAllShiftedCustomersForExcel(params) {
  const filters = buildFilters(params);
  const queryText = (params.queryText || '').trim();

  // Matches Dart: if filters is empty AND there's no queryText, skip the
  // Algolia request entirely.
  if (!filters && !queryText) {
    console.log('[shifted-customer-report] No filters and no queryText — skipping Algolia request.');
    return [];
  }

  console.log('[shifted-customer-report] queryText:', JSON.stringify(queryText));
  console.log('[shifted-customer-report] filters:', filters);

  const hits = [];
  await index.browseObjects({
    query: queryText,
    filters: filters || undefined,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  console.log('[shifted-customer-report] total hits fetched:', hits.length);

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
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// Mirrors Dart's DateFormat('dd/MM/yyyy hh:mm a') — 12-hour clock with AM/PM.
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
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
      'Customer ID',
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

    const lastColumn = getExcelColumnName(headers.length);

    // ---- Title (row 1, matches Dart's columnIndex 1 / B1) ----
    sheet.getCell('B1').value = 'Shifted Customer Report';
    sheet.getCell('B1').font = { bold: true, size: 14 };

    // ---- Date range (row 2, B2) ----
    sheet.getCell('B2').value = `Date Range: ${dateRange}`;
    sheet.getCell('B2').font = { bold: true };

    // ---- Header row (row 4, matches Dart's rowIndex 3 zero-based) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    });

    // ---- Data rows ----
    const rows = excelDataList.map((c, idx) => {
      const dateTimeRaw = pick(c, ['dateTime', 'DATE_TIME', 'CREATED_AT', 'createdAt']);

      return [
        String(idx + 1),
        pickStr(c, ['region', 'REGION']),
        pickStr(c, ['route', 'ROUTE']),
        fmtDateTime(dateTimeRaw),
        pickStr(c, ['staff', 'STAFF', 'ADDED_ADMIN_TYPE', 'staffType']),
        pickStr(c, ['salesExecutive', 'ADDED_BY_NAME', 'salesexecutive']),
        pickStr(c, ['customerType', 'CUSTOMER_CATEGORY']),
        pickStr(c, ['customerName', 'CUSTOMER_NAME']),
        pickStr(c, ['customerId', 'CUSTOMER_ID', 'objectID']),
        pickStr(c, ['phoneNumber', 'CUSTOMER_PHONE']),
        pickStr(c, ['serviceDay', 'DELIVERY_DAY']),
        pickStr(c, ['dsrBottles', 'DSR_BOTTLES']),
        pickStr(c, ['buildingName', 'BUILDING_NAME']),
        pickStr(c, ['floor', 'FLOOR']),
        pickStr(c, ['roomNumber', 'ROOM_NUMBER']),
        pickStr(c, ['shiftedRegion', 'SHIFTED_REGION']),
        pickStr(c, ['shiftedRoute', 'SHIFTED_ROUTE']),
        pickStr(c, ['shiftedAddress', 'SHIFTING_LOCATION']),
        pickStr(c, ['shiftedBuildingName', 'SHIFTED_BUILDING_NAME']),
        pickStr(c, ['shiftedBuildingNumber', 'SHIFTED_BUILDING_NUMBER']),
        pickStr(c, ['shiftedFloor', 'SHIFTED_FLOOR']),
        pickStr(c, ['shiftedRoomNumber', 'SHIFTED_ROOM_NUMBER']),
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