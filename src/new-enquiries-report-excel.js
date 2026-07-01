const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

// Index name confirmed from searchNewEnquiry(): 'new enquiry reports filter base'
const index = client.initIndex('new enquiry reports filter base');

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct 1:1 port of the filter-building logic inside searchNewEnquiry()
// (Dart). Preserves its exact behavior.
function buildFilters(params) {
  const {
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

  const filterableFields = {
    ROUTE_NUMBER: (!routeNumber || routeNumber === 'Route') ? null : routeNumber,
    REGION: (!regionQuery || regionQuery === 'Region') ? null : regionQuery,
    ADDED_BY_NAME: (!salesExecutiveQuery || salesExecutiveQuery === 'Staff Name') ? null : salesExecutiveQuery,
    ADDED_ADMIN_TYPE: (!staffType || staffType === 'Staff Type') ? null : staffType,
    CUSTOMER_CATEGORY: (!customerTypeQuery || customerTypeQuery === 'Customer Type') ? null : customerTypeQuery,
    LOCATION: (!locationQuery || locationQuery === '') ? null : locationQuery,
    CUSTOMER_NAME: (!customerNameQuery || !String(customerNameQuery).trim()) ? null : customerNameQuery,
  };

  const filtersList = [];

  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value !== null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  if (fromPetBottle === 'Yes') {
    filtersList.push('PET_BOTTLE_CUSTOMER:"YES"');
  }

  if (fromPetBottleFoc && fromPetBottleFoc !== '') {
    if (fromPetBottleFoc === 'All') filtersList.push('PET_BOTTLE_FOC_COUNT > 0');
  }

  // ---- FOC filter ----
  if (foc && foc !== 'FOC') {
    if (foc === 'All') filtersList.push('EXTRA_APPROVED_FOC_COUNT > 0');
    else filtersList.push(`EXTRA_APPROVED_FOC_COUNT:"${foc}"`);
  }

  // ---- MFOC filter ----
  if (mFoc && mFoc !== 'MFOC') {
    if (mFoc === 'All') filtersList.push('NUMBER_OF_MARKETING_FOC_BOTTLES > 0');
    else filtersList.push(`NUMBER_OF_MARKETING_FOC_BOTTLES:"${mFoc}"`);
  }

  // ---- Date filter (ENQUIRY_DATE) ----
  if (fromDate && toDate) {
    const from = new Date(fromDate).getTime();
    const to = new Date(toDate).getTime();
    filtersList.push(`ENQUIRY_DATE >= ${from} AND ENQUIRY_DATE <= ${to}`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart page/hitsPerPage pagination entirely — browseObjects
// streams every matching record internally in one call.
async function fetchAllNewEnquiriesForExcel(params) {
  const filters = buildFilters(params);
  const queryText = (params.queryText || '').trim();

  // Matches Dart: if filters is null/undefined AND there's no queryText,
  // skip the Algolia request entirely.
  if (!filters && !queryText) {
    console.log('[new-enquiry-report] No filters and no queryText — skipping Algolia request.');
    return [];
  }

  console.log('[new-enquiry-report] queryText:', JSON.stringify(queryText));
  console.log('[new-enquiry-report] filters:', filters);

  const hits = [];
  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  console.log('[new-enquiry-report] total hits fetched:', hits.length);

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
      const dateTimeRaw = pick(c, ['dateTime', 'DATE_TIME', 'ENQUIRY_DATE', 'enquiryDate']);

      // Dart calls enquiry.serviceDay.join(', ') — the model field is a
      // List, not a single string. Handled defensively here in case the
      // Algolia record stores it as either an array or a plain string.
      const serviceDayRaw = pick(c, ['serviceDay', 'DELIVERY_DAY', 'SERVICE_DAY']);
      const serviceDayText = Array.isArray(serviceDayRaw)
        ? serviceDayRaw.filter(Boolean).join(', ')
        : (serviceDayRaw || '');

      return [
        pickStr(c, ['region', 'REGION']) || '-',
        pickStr(c, ['route', 'ROUTE', 'ROUTE_NUMBER']) || '-',
        fmtDateTime(dateTimeRaw),
        pickStr(c, ['staffType', 'STAFF_TYPE', 'ADDED_ADMIN_TYPE']) || '-',
        pickStr(c, ['salesExecutive', 'SALES_EXECUTIVE', 'ADDED_BY_NAME']) || '-',
        pickStr(c, ['customerType', 'CUSTOMER_CATEGORY']) || '-',
        pickStr(c, ['customerName', 'CUSTOMER_NAME']) || '-',
        pickStr(c, ['customerId', 'CUSTOMER_ID', 'objectID']) || '-',
        pickStr(c, ['phoneNumber', 'CUSTOMER_PHONE']) || '-',
        serviceDayText,
        pickStr(c, ['dsrBottles', 'DSR_BOTTLES']) || '-',
        pickStr(c, ['address', 'BUILDING_LOCATION']) || '-',
        pickStr(c, ['buildingName', 'BUILDING_NAME']) || '-',
        pickStr(c, ['buildingNumber', 'BUILDING_NUMBER']) || '-',
        pickStr(c, ['floor', 'FLOOR']) || '-',
        pickStr(c, ['roomNumber', 'ROOM_NUMBER']) || '-',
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
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;