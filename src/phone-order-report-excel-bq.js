const express = require('express');
const ExcelJS = require('exceljs');
const { BigQuery } = require('@google-cloud/bigquery');
const path = require('path');
const fs = require('fs');

const router = express.Router();

let bigquery;
try {
  const keyFilePath = path.join(__dirname, '../serviceAccountKey.json');
  const options = {
    projectId: process.env.BIGQUERY_PROJECT_ID || 'riviere-a1ff4',
  };
  if (fs.existsSync(keyFilePath)) {
    options.keyFilename = keyFilePath;
  }
  bigquery = new BigQuery(options);
} catch (err) {
  console.error('Error initializing BigQuery client in phone-order-report-excel:', err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || 'riviere-a1ff4';
const T_PHONE_ORDERS =
  process.env.BIGQUERY_PHONE_ORDERS_TABLE ||
  `${BQ_PROJECT}.PHONE_ORDERS.PHONE_ORDERS_raw_changelog`;

// ---------------- FREE-TEXT PARTIAL MATCH (queryText box) ----------------
// Applied on the parsed JSON data locally
function matchesFreeText(data, docId, q) {
  const needle = q.toLowerCase();
  const nameMatch = String(data.CUSTOMER_NAME ?? '').toLowerCase().includes(needle);
  const idMatch = String(data.CUSTOMER_ID ?? docId).toLowerCase().includes(needle);
  
  let phoneStr = '';
  if (Array.isArray(data.CUSTOMER_PHONE)) {
    phoneStr = data.CUSTOMER_PHONE.filter(Boolean).join(', ');
  } else if (data.CUSTOMER_PHONE) {
    phoneStr = String(data.CUSTOMER_PHONE);
  }
  const phoneMatch = phoneStr.toLowerCase().includes(needle);
  const codeMatch = String(data.CUSTOMER_CODE ?? '').toLowerCase().includes(needle);
  
  return nameMatch || idMatch || phoneMatch || codeMatch;
}

// ---------------- FETCH ALL ROWS (BIGQUERY EXPOSED) ----------------
// Walks BigQuery internally with filters; returns every matching
// row in one array so the Excel export gets the FULL filtered set.
async function fetchAllPhoneOrdersForExcel(params) {
  const {
    queryText,
    regionQuery,
    routeQuery,
    statusQuery,
    locationQuery,
    staffQuery,
    fromDate,
    toDate,
  } = params;

  if (!bigquery) {
    try {
      const { bigquery: sharedBigQuery } = require('./bigquery');
      bigquery = sharedBigQuery;
    } catch (err) {
      console.error('Failed to load shared bigquery:', err);
      throw new Error('BigQuery client not initialized');
    }
  }

  let normalizedStatus = statusQuery || '';
  if (normalizedStatus && normalizedStatus !== 'All') {
    if (normalizedStatus === 'RESCHEDULED') normalizedStatus = 'Rescheduled';
    normalizedStatus =
      normalizedStatus !== 'Rescheduled' ? normalizedStatus.toUpperCase() : normalizedStatus;
  } else {
    normalizedStatus = '';
  }

  const sqlQuery = `
    WITH latest_orders AS (
      SELECT
        document_id,
        data,
        operation,
        timestamp,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
      FROM \`${T_PHONE_ORDERS}\`
    )
    SELECT
      document_id,
      data
    FROM latest_orders
    WHERE rn = 1 AND (operation IS NULL OR operation != 'DELETE')
      AND (@statusQuery = '' OR JSON_VALUE(data, '$.PHONE_ORDER_STATUS') = @statusQuery)
      AND (@regionQuery = '' OR JSON_VALUE(data, '$.REGION_ID') = @regionQuery)
      AND (@routeQuery = '' OR JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeQuery)
      AND (@locationQuery = '' OR JSON_VALUE(data, '$.LOCATION') = @locationQuery)
      AND (@staffQuery = '' OR 
           JSON_VALUE(data, '$.ASSIGNED_STAFF_ID') = @staffQuery OR
           REGEXP_CONTAINS(JSON_EXTRACT(data, '$.ASSIGNED_STAFF_ID'), CONCAT('"', @staffQuery, '"'))
      )
      AND (@fromDate = '' OR COALESCE(
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE') AS TIMESTAMP),
        SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))
      ) >= SAFE_CAST(@fromDate AS TIMESTAMP))
      AND (@toDate = '' OR COALESCE(
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE') AS TIMESTAMP),
        SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))
      ) <= SAFE_CAST(@toDate AS TIMESTAMP))
    ORDER BY COALESCE(
        SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE') AS TIMESTAMP),
        SAFE.TIMESTAMP_SECONDS(CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64))
    ) DESC
  `;

  const fromDStr = fromDate ? new Date(fromDate).toISOString() : "";
  const toDStr = toDate ? new Date(toDate).toISOString() : "";

  const options = {
    query: sqlQuery,
    params: {
      statusQuery: normalizedStatus,
      regionQuery: regionQuery && regionQuery !== 'All' ? regionQuery : '',
      routeQuery: routeQuery && routeQuery !== 'Route' ? routeQuery : '',
      locationQuery: locationQuery && locationQuery !== 'All' ? locationQuery : '',
      staffQuery: staffQuery && staffQuery !== 'All' ? staffQuery : '',
      fromDate: fromDStr,
      toDate: toDStr,
    },
  };

  const [rows] = await bigquery.query(options);

  const q = (queryText || '').trim();
  const list = [];

  for (const row of rows) {
    let parsedData = {};
    try {
      parsedData = JSON.parse(row.data);
    } catch (e) {
      continue;
    }

    if (q && !matchesFreeText(parsedData, row.document_id, q)) {
      continue;
    }

    list.push({ ...parsedData, objectID: row.document_id });
  }

  console.log(`[phone-order-report-bq] total hits fetched: ${list.length}`);
  return list;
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
  let d;
  if (typeof dateLike.toDate === 'function') {
    d = dateLike.toDate();
  } else if (dateLike && typeof dateLike._seconds === 'number') {
    d = new Date(dateLike._seconds * 1000);
  } else {
    d = new Date(dateLike);
  }
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

// Mirrors Dart's DateFormat('dd/MM/yyyy hh:mm a') — 12-hour clock w/ AM/PM,
// matching what downloadFilteredPhoneordersAsExcel uses for the DATE column.
function fmtDateTime(dateLike) {
  if (!dateLike) return '';
  let d;
  if (typeof dateLike.toDate === 'function') {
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
  let hh = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/phone-order-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllPhoneOrdersForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const dateRangeText =
      params.fromDate && params.toDate
        ? `${fmt(params.fromDate)} - ${fmt(params.toDate)}`
        : 'All Dates';

    // Same header order as the Dart headers[] array.
    const headers = [
      'Date',
      'Customer Name',
      'Customer ID',
      'Customer Code',
      'Mobile Number',
      'Region',
      'Route',
      'Enquiry Added By',
      'Building Name',
      'Building No',
      'Floor No',
      'Room No',
      'DSR',
      'Price',
      'Five Gallon',
      'Delivery Time',
      'Status',
      'Cancel Reason',
      'Ordered By',
      'Order By Designation',
      'Acknowledgment Status',
      'Acknowledged Staff',
      'Rejected Staff',
    ];

    // ---- Row 1: Title (matches Dart rowIndex:0) ----
    sheet.getCell(1, 1).value = 'Phone Order Report';
    sheet.getCell(1, 1).font = { bold: true, size: 14 };

    // ---- Row 2: Date range (matches Dart rowIndex:1) ----
    sheet.getCell(2, 1).value = `Date Range: ${dateRangeText}`;
    sheet.getCell(2, 1).font = { bold: true };

    // ---- Row 4: Headers (matches Dart rowIndex:3) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    });

    // ---- Data rows starting at row 5 (matches Dart's row = 4, 0-indexed) ----
    const rows = excelDataList.map((c) => {
      const dateRaw = pick(c, ['ADDED_DATE']);
      const phoneRaw = c.CUSTOMER_PHONE;
      const phoneText = Array.isArray(phoneRaw)
        ? phoneRaw.filter(Boolean).join(', ')
        : pickStr(c, ['CUSTOMER_PHONE']);

      return [
        fmtDateTime(dateRaw) || '-',
        pickStr(c, ['CUSTOMER_NAME']) || '-',
        pickStr(c, ['CUSTOMER_ID', 'objectID']) || '-',
        pickStr(c, ['CUSTOMER_CODE']) || '-',
        phoneText || '-',
        pickStr(c, ['REGION', 'REGION_ID']) || '-',
        pickStr(c, ['ROUTE', 'ROUTE_NUMBER']) || '-',
        pickStr(c, ['ADDED_BY_NAME']) || '-',
        pickStr(c, ['BUILDING_NAME']) || '-',
        pickStr(c, ['BUILDING_NUMBER']) || '-',
        pickStr(c, ['FLOOR']) || '-',
        pickStr(c, ['ROOM_NUMBER']) || '-',
        pickStr(c, ['DSR_BOTTLE']) || '-',
        pickStr(c, ['CUSTOMER_PRICE']) || '-',
        pickStr(c, ['FIVE_GALLON_BOTTLE']) || '-',
        pickStr(c, ['DELIVERY_TIME']) || '-',
        pickStr(c, ['PHONE_ORDER_STATUS']) || '-',
        pickStr(c, ['CANCEL_REASON']) || '-',
        pickStr(c, ['ORDER_BY_NAME']) || '-',
        pickStr(c, ['ORDER_BY_DESIGNATION']) || '-',
        pickStr(c, ['ACKNOWLEDGMENT_STATUS']) || '-',
        pickStr(c, ['ACKNOWLEDGED_STAFF_NAME']) || '-',
        pickStr(c, ['REJECTED_STAFF_NAME']) || '-',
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

    const fileName = `phone_order_report_${fmt(new Date()).replace(/\\//g, '-')}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('PHONE ORDER REPORT EXCEL DOWNLOAD ERROR (BQ):', err);
    const details = err.message || String(err);
    res.status(500).json({ error: 'Failed to generate Excel report via BigQuery', details });
  }
});

module.exports = router;
