const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const COLLECTION_NAME = 'CANCELLED_DSR';

const fetchCancelledDsrReportBigQuery = require('./admin/fetchCancelledDsrReportBigQuery');

// ---------------- FETCH ALL ROWS VIA BIGQUERY ----------------
async function fetchAllCancelledDsrForExcel(params) {
  try {
    console.log('Fetching all Cancelled DSR for Excel from BigQuery...');
    const result = await fetchCancelledDsrReportBigQuery({
      ...params,
      isExport: true,
    });

    const list = (result.data || []).map((data) => {
      let cancelledDate = null;
      if (data.CANCELLED_DATE) {
        cancelledDate = new Date(data.CANCELLED_DATE);
      }
      return mapDocToCancelledDsrReportModel(data, cancelledDate);
    });

    console.log(`BigQuery hits for Excel: ${list.length}`);
    return list;
  } catch (err) {
    console.error('BigQuery CANCELLED_DSR Excel fetch error:', err);
    return [];
  }
}

function mapDocToCancelledDsrReportModel(data, cancelledDate) {
  const rawCode = (data.CUSTOMER_CODE && String(data.CUSTOMER_CODE).trim() !== "" && String(data.CUSTOMER_CODE).toLowerCase() !== "null" && String(data.CUSTOMER_CODE).toLowerCase() !== "undefined" && String(data.CUSTOMER_CODE).trim() !== "-")
    ? String(data.CUSTOMER_CODE).trim()
    : (data.customerCode && String(data.customerCode).trim() !== "" && String(data.customerCode).toLowerCase() !== "null" && String(data.customerCode).toLowerCase() !== "undefined" && String(data.customerCode).trim() !== "-")
      ? String(data.customerCode).trim()
      : "";

  const rawId = (data.CUSTOMER_ID && String(data.CUSTOMER_ID).trim() !== "" && String(data.CUSTOMER_ID).toLowerCase() !== "null" && String(data.CUSTOMER_ID).toLowerCase() !== "undefined" && String(data.CUSTOMER_ID).trim() !== "-")
    ? String(data.CUSTOMER_ID).trim()
    : (data.customerId && String(data.customerId).trim() !== "" && String(data.customerId).toLowerCase() !== "null" && String(data.customerId).toLowerCase() !== "undefined" && String(data.customerId).trim() !== "-")
      ? String(data.customerId).trim()
      : (data.id && String(data.id).trim() !== "" && String(data.id).toLowerCase() !== "null" && String(data.id).toLowerCase() !== "undefined" && String(data.id).trim() !== "-")
        ? String(data.id).trim()
        : "";

  const effectiveCustomerId = rawCode || rawId || "";

  const rawType = data.CANCELLED_TYPE ?? data.CANCELLATION_TYPE ?? '';
  let effectiveCancelledType = rawType;
  if (!effectiveCancelledType || effectiveCancelledType === '-') {
    const reasonLower = (data.CANCELLED_REASON || '').toLowerCase();
    const unavailableReasons = [
      'call is not answered', 'switch off', 'door closed', 
      'gated community', 'building with no access', 'shift location', 
      'not available', 'wrong number', 'bottle loss'
    ];
    if (unavailableReasons.some(r => reasonLower.includes(r))) {
      effectiveCancelledType = 'Customer Unavailable';
    } else if (reasonLower && reasonLower !== '-') {
      effectiveCancelledType = 'Customer Cancelled';
    }
  }

  return {
    region: data.REGION ?? "",
    route: data.ROUTE ?? "",
    customerId: effectiveCustomerId,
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
    cancelledType: effectiveCancelledType,
    cancelledReason: data.CANCELLED_REASON ?? '',
    cancelledStaff: data.CANCELLED_STAFF ?? '',
    staffType: data.CANCELLED_STAFF_TYPE ?? data.CANCELLED_STAFF_ROLE ?? '',
    followUpStaff: data.FOLLOWUP_STAFF ?? '',
    followUpRemark: data.FOLLOWUP_REMARK ?? '',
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
  const dateObj = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dateObj.getTime())) return '';
  const options = {
    timeZone: 'Asia/Dubai',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  };
  const formatter = new Intl.DateTimeFormat('en-GB', options);
  const parts = formatter.formatToParts(dateObj);
  const getPart = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  const day = getPart('day');
  const month = getPart('month');
  const year = getPart('year');
  const hour = getPart('hour');
  const minute = getPart('minute');
  const dayPeriod = (getPart('dayPeriod') || '').toUpperCase();
  return `${day}/${month}/${year} ${hour}:${minute} ${dayPeriod}`;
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
      'Customer ID',
      'Customer Name',
      'Customer Phone',
      'Location',
      'Building Name',
      'Building Number',
      'Room',
      'Service Day',
      'Cancelled Type',
      'Cancelled Reason',
      'Cancelled Staff',
      'Staff Type',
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
      item.customerId,
      item.customerName,
      item.customerPhone,
      item.location,
      item.buildingName,
      item.buildingNumber,
      item.room,
      (item.serviceDay || []).join(', '),
      item.cancelledType,
      item.cancelledReason,
      item.cancelledStaff,
      item.staffType ?? '',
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