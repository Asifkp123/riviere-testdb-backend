const express = require('express');
const algoliasearch = require('algoliasearch');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIA_API_KEY
);

// Index name confirmed from searchAllDepositReport(): 'bills filter'
const index = client.initIndex('bills filter');

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
// Direct 1:1 port of the filter-building logic inside
// searchAllDepositReport() (Dart). Preserves its exact behavior, including
// the fact that BUILDING_NAME only checks for emptiness (not a placeholder
// string like "Building Name"), unlike the other filterable fields — this
// matches the source as given, not a guess.
async function buildFilters(params) {
  const {
    regionQuery,
    routeQuery,
    customerTypeQuery,
    serviceDay,
    buildingNameQuery,
    buildingNumberQuery,
    staffType,
    staffName,
    fromDate,
    toDate,
    queryText,
  } = params;

  const filterableFields = {
    ROUTE_NUMBER: (!routeQuery || routeQuery === 'Route') ? null : routeQuery,
    REGION: (!regionQuery || regionQuery === 'Region') ? null : regionQuery,
    CUSTOMER_CATEGORY: (!customerTypeQuery || customerTypeQuery === 'Customer Type') ? null : customerTypeQuery,
    DELIVERY_DAY: (!serviceDay || serviceDay === 'Service Day') ? null : serviceDay,
    BUILDING_NAME: (!buildingNameQuery || !String(buildingNameQuery).trim()) ? null : buildingNameQuery,
    CUSTOMER_NAME: (!staffName || !String(staffName).trim()) ? null : staffName,
    BUILDING_NUMBER: (!buildingNumberQuery || !String(buildingNumberQuery).trim()) ? null : buildingNumberQuery,
    ADDED_ADMIN_TYPE: (!staffType || staffType === 'Staff Type' || !String(staffType).trim()) ? null : staffType,
  };

  const filtersList = [];

  Object.entries(filterableFields).forEach(([key, value]) => {
    if (value !== null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  });

  // ---- Date filter (ADDED_BY_DATE_MILLIS) ----
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    filtersList.push(
      `ADDED_BY_DATE_MILLIS >= ${from.getTime()} AND ADDED_BY_DATE_MILLIS <= ${to.getTime()}`
    );
  }

  // ---- Mandatory base filter, only applied when other filters/query exist ----
  // Matches the Dart source exactly: if there's nothing to filter or search
  // on, skip adding the base filter (and the caller returns [] below without
  // ever hitting Algolia).
  if (filtersList.length > 0 || (queryText && queryText.trim() !== '')) {
    const baseFilter =
      'STATUS:"COMPLETED" AND (AGREEMENT_TYPE:"NEW" OR AGREEMENT_TYPE:"EXTRA") AND FIVE_GALLON_BOTTLE.DEPOSIT > 0';
    filtersList.unshift(baseFilter);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
// Replaces the Dart SearchForHits + page/hitsPerPage pagination entirely —
// browseObjects streams every matching record internally, so there's no
// need for depositReportTotalPages / depositReportCurrentPageIndex here.
async function fetchAllDepositReportForExcel(params) {
  const filters = await buildFilters(params);
  const queryText = (params.queryText || '').trim();

  // Matches Dart: if filters is null/undefined AND there's no queryText,
  // skip the Algolia request entirely rather than sending an unfiltered
  // browse over the whole index.
  if (!filters && !queryText) {
    console.log('[deposit-report] No filters and no queryText — skipping Algolia request.');
    return [];
  }

  console.log('[deposit-report] queryText:', JSON.stringify(queryText));
  console.log('[deposit-report] filters:', filters);

  const hits = [];
  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  console.log('[deposit-report] total hits fetched:', hits.length);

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

// Mirrors the Dart `safeInt` helper exactly — handles int, double, numeric
// string, or null/garbage input.
function safeInt(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Math.trunc(value);
  if (typeof value === 'string') {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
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

// ---------------- DATE FORMAT HELPER ----------------
function fmt(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/deposit-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllDepositReportForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Deposit Report');

    const headers = [
      'Sl',
      'Region',
      'Route',
      'Deposit Amount',
      'Quantity',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Mobile Number',
      'Service Day',
      'DSR Bottles',
      'Building Name',
      'Building Number',
      'Floor',
      'Room Number',
      'Active Date',
    ];

    const lastColumn = getExcelColumnName(headers.length);

    // ---- Title ----
    sheet.mergeCells(`A1:${lastColumn}1`);
    sheet.getCell('A1').value = 'Deposit Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // ---- Header row (row 3) ----
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows ----
    const rows = excelDataList.map((c, idx) => {
      // Field name confirmed via the Dart filter syntax
      // "FIVE_GALLON_BOTTLE.DEPOSIT > 0" — the record field is FIVE_GALLON_BOTTLE
      // (an object with DEPOSIT / DEPOSIT_PRICE keys), matching
      // settlement.fiveGallonBottle?["DEPOSIT"] / ["DEPOSIT_PRICE"] in the model.
      const fiveGallonBottle = pick(c, ['FIVE_GALLON_BOTTLE', 'fiveGallonBottle']) || {};

      const depositQty = safeInt(pick(fiveGallonBottle, ['DEPOSIT', 'deposit']));
      const depositPrice = safeInt(pick(fiveGallonBottle, ['DEPOSIT_PRICE', 'depositPrice']));
      const totalDepositAmount = depositQty * depositPrice;

      const activeDateRaw = pick(c, ['activeDate', 'ADDED_BY_DATE']);

      return [
        String(idx + 1),
        pickStr(c, ['region', 'REGION']),
        pickStr(c, ['route', 'ROUTE', 'ROUTE_NUMBER', 'routeNumber']),
        `${totalDepositAmount} AED`,
        String(depositQty),
        pickStr(c, ['customerType', 'CUSTOMER_CATEGORY', 'customerCategory']),
        pickStr(c, ['customerName', 'CUSTOMER_NAME']),
        pickStr(c, ['customerID', 'customerId', 'CUSTOMER_ID', 'objectID']),
        pickStr(c, ['customerPhone', 'CUSTOMER_PHONE', 'mobileNumber']),
        pickStr(c, ['serviceDay', 'DELIVERY_DAY']),
        pickStr(c, ['dsrBottles', 'DSR_BOTTLES']),
        pickStr(c, ['buildingName', 'BUILDING_NAME']),
        pickStr(c, ['buildingNumber', 'BUILDING_NUMBER']),
        pickStr(c, ['floor', 'FLOOR']),
        pickStr(c, ['roomNumber', 'ROOM_NUMBER']),
        fmt(activeDateRaw),
      ];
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

    // ---- Auto fit-ish column widths ----
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
    });

    const fileName = `deposit_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('DEPOSIT REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;