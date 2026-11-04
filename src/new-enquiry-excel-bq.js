const express = require('express');
const ExcelJS = require('exceljs');
const fetchNewEnquiriesBigQuery = require('./admin/fetchNewEnquiriesBigQuery');

const router = express.Router();

async function fetchAllEnquiriesForExcelBigQuery(params) {
  try {
    console.log('[enquiry-report-excel-bq] Fetching enquiries for Excel via BigQuery with params:', JSON.stringify(params));
    const result = await fetchNewEnquiriesBigQuery({
      ...params,
      isExport: true,
    });

    const list = result.data || [];
    console.log(`[enquiry-report-excel-bq] total hits fetched from BigQuery: ${list.length}`);
    return list;
  } catch (err) {
    console.error('[enquiry-report-excel-bq] Error fetching from BigQuery:', err);
    throw err;
  }
}

// ---------------- HELPERS ----------------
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

function fmt(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  let d;
  if (typeof dateLike === 'number') {
    d = new Date(dateLike);
  } else if (dateLike && typeof dateLike.toDate === 'function') {
    d = dateLike.toDate();
  } else if (dateLike && typeof dateLike._seconds === 'number') {
    d = new Date(dateLike._seconds * 1000);
  } else {
    d = new Date(dateLike);
  }
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/enquiry-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllEnquiriesForExcelBigQuery(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const dateRangeText =
      params.fromDate && params.toDate
        ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
        : 'All Dates';

    const headers = [
      'DATE',
      'REGION',
      'ROUTE',
      'CUSTOMER ID',
      'CUST TYPE',
      'CUST NAME',
      'BUILDING NAME',
      'BUILDING NUMBER',
      'LOCATION',
      'FLOOR',
      'ROOM',
      'PHONE NUMBER',
      'EMAIL',
      'REQUIRED BOTTLES',
      'PRICE',
      'ENQUIRY STATUS',
      'ADDED BY',
    ];

    // ---- Row 1: Title ----
    sheet.getCell(1, 1).value = 'Enquiry Details Report (BigQuery)';
    sheet.getCell(1, 1).font = { bold: true, size: 14 };

    // ---- Row 2: Date range ----
    sheet.getCell(2, 1).value = `Date Range: ${dateRangeText}`;
    sheet.getCell(2, 1).font = { bold: true };

    // ---- Row 4: Headers ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows starting at row 5 ----
    const rows = excelDataList.map((c) => {
      const dateRaw = pick(c, ['ENQUIRY_DATE_MILLIS', 'ENQUIRY_DATE', 'ADDED_BY_DATE_MILLIS', 'CREATED_AT_MILLIS', 'CREATED_AT']);
      const phoneRaw = c.CUSTOMER_PHONE;
      const phoneText = Array.isArray(phoneRaw) ? phoneRaw.filter(Boolean).join(', ') : pickStr(c, ['CUSTOMER_PHONE']);

      const rawCode = pickStr(c, ['CUSTOMER_CODE', 'customerCode', 'CUSTOMER_NUMBER', 'CUST_CODE', 'custCode']);
      const validCode = (rawCode && rawCode !== 'null' && rawCode !== '-') ? String(rawCode).trim() : '';

      const rawId = pickStr(c, ['CUSTOMER_ID', 'customerId', 'objectID', 'id', 'ENQUIRY_ID']);
      const validId = (rawId && rawId !== 'null' && rawId !== '-') ? String(rawId).trim() : '';

      // In the CUSTOMER ID column: if CUSTOMER_CODE is null, show CUSTOMER_ID
      const customerIdOrCode = validCode || validId || '-';

      return [
        fmtDateTime(dateRaw) || '-',
        pickStr(c, ['REGION']) || '-',
        pickStr(c, ['ROUTE_NUMBER']) || '-',
        customerIdOrCode,
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerType']) || '-',
        pickStr(c, ['CUSTOMER_NAME']) || '-',
        pickStr(c, ['BUILDING_NAME']) || '-',
        pickStr(c, ['BUILDING_NUMBER']) || '-',
        pickStr(c, ['LOCATION']) || '-',
        pickStr(c, ['FLOOR']) || '-',
        pickStr(c, ['ROOM_NUMBER']) || '-',
        phoneText || '-',
        pickStr(c, ['EMAIL_ID']) || '-',
        pickStr(c, ['REQUIRED_BOTTLES']) || '-',
        pickStr(c, ['CUSTOMER_PRICE']) || '-',
        pickStr(c, ['ENQUIRY_STATUS']) || '-',
        pickStr(c, ['ADDED_BY_NAME', 'salesExecutive']) || '-',
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- White background for data rows ----
    const dataStartRow = 5;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= headers.length; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    // ---- Column widths ----
    sheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 2;
    });

    const fileName = `enquiry_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('ENQUIRY REPORT EXCEL DOWNLOAD BIGQUERY ERROR:', err);
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report via BigQuery', details });
  }
});

module.exports = router;
