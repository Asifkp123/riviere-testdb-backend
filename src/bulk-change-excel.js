const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const COLLECTION_NAME = 'BULK_CHANGE';

// ---------------- FETCH ALL ROWS (NO MANUAL PAGE LOOP) ----------------
async function fetchAllBulkChangesForExcel(params) {
  const { region } = params;

  try {
    console.log(`Querying Firestore ${COLLECTION_NAME} directly...`);

    let query = db.collection(COLLECTION_NAME);

    if (region && region !== 'All' && region !== '') {
      query = query.where('from.REGION', '==', region);
    }

    query = query.orderBy('CHANGED_DATE', 'desc');

    const snapshot = await query.get();
    const list = [];

    snapshot.forEach((doc) => {
      const data = doc.data();
      const model = mapDocToBulkChangeReportModel(data);
      list.push(model);
    });

    console.log(`Firestore hits: ${list.length}`);
    return list;
  } catch (err) {
    console.error('Firestore BULK_CHANGE search error:', err);
    return [];
  }
}

function mapDocToBulkChangeReportModel(data) {
  const from = data.from || {};
  const to = data.to || {};

  const rawDate = data.CHANGED_DATE ?? data.ADDED_TIME;
  let addedTime = null;
  if (rawDate && typeof rawDate.toDate === 'function') {
    addedTime = rawDate.toDate();
  } else if (typeof rawDate === 'number') {
    addedTime = new Date(rawDate);
  } else if (typeof rawDate === 'string') {
    const parsed = new Date(rawDate);
    addedTime = Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return {
    addedTime,
    addedByName: data.ADDED_BY_NAME ?? '',

    // FROM
    fromRegion: from.REGION ?? '',
    fromRoute: from.ROUTE ?? '',
    fromLocation: from.LOCATION ?? '',
    fromSection: from.SECTION ?? '',
    fromBuilding: from.BUILDING ?? '',
    fromBuildingNumber: from.BUILDING_NUMBER ?? '',
    fromSalesExecutive: from.SALES_EXECUTIVE ?? '',
    fromServiceDay: Array.isArray(from.DELIVERY_DAY)
      ? from.DELIVERY_DAY
      : from.DELIVERY_DAY
      ? [from.DELIVERY_DAY]
      : [],
    fromCustomerPrice: from.CUSTOMER_PRICE ?? '',
    fromFoc: from.FOC ?? '',
    fromMfoc: from.MFOC ?? '',
    fromCustomerStatus: from.CUSTOMER_STATUS ?? '',
    fromCustomerCategory: from.CUSTOMER_CATEGORY ?? '',
    fromCustomerType: from.CUSTOMER_TYPE ?? '',
    fromVatCategory: from.CUSTOMER_VAT_CATEGORY ?? '',

    // TO
    toRegion: to.REGION ?? '',
    toRoute: to.ROUTE ?? '',
    toLocation: to.LOCATION ?? '',
    toSection: to.SECTION ?? '',
    toBuilding: to.BUILDING ?? '',
    toBuildingNumber: to.BUILDING_NUMBER ?? '',
    toSalesExecutive: to.SALES_EXECUTIVE ?? '',
    toServiceDay: Array.isArray(to.DELIVERY_DAY)
      ? to.DELIVERY_DAY
      : to.DELIVERY_DAY
      ? [to.DELIVERY_DAY]
      : [],
    toCustomerPrice: to.CUSTOMER_PRICE ?? '',
    toFoc: to.FOC ?? '',
    toMfoc: to.MFOC ?? '',
    toCustomerStatus: to.CUSTOMER_STATUS ?? '',
    toCustomerCategory: to.CUSTOMER_CATEGORY ?? '',
    toCustomerType: to.CUSTOMER_TYPE ?? '',
    toVatCategory: to.CUSTOMER_VAT_CATEGORY ?? '',

    serialNo: null,
  };
}

function assignBulkChangeSerialNumbers(list, start = 1) {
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

function fmtDate(d) {
  if (!d) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/bulk-change/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const allData = await fetchAllBulkChangesForExcel(params);

    assignBulkChangeSerialNumbers(allData, 1);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const headers = [
      'SL No',
      'Added Date',
      'Added By',

      // From
      'From Region',
      'From Route',
      'From Location',
      'From Section',
      'From Building',
      'From Building No',
      'From Added By',
      'From Service Day',
      'From Customer Price',
      'From Foc',
      'From Mfoc',
      'From Customer Status',
      'From Customer Category',
      'From Customer Type',
      'From VAT Category',

      // To
      'To Region',
      'To Route',
      'To Location',
      'To Section',
      'To Building',
      'To Building No',
      'To Added By',
      'To Service Day',
      'To Customer Price',
      'To Foc',
      'To Mfoc',
      'To Customer Status',
      'To Customer Category',
      'To Customer Type',
      'To VAT Category',
    ];

    // ---- TITLE ROW (row 2, merged across all columns) ----
    sheet.mergeCells(2, 1, 2, headers.length);
    const titleCell = sheet.getCell(2, 1);
    titleCell.value = 'BULK CHANGE REPORT';
    titleCell.font = { bold: true, size: 16, color: { argb: 'FF000000' } };
    titleCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    sheet.getRow(2).height = 28;

    // ---- Header row (row 4) ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF87CEEB' } };
    });

    // ---- Data rows ----
    const rows = allData.map((item) => [
      item.serialNo ?? '',
      fmtDate(item.addedTime),
      item.addedByName,

      // FROM
      item.fromRegion,
      item.fromRoute,
      item.fromLocation,
      item.fromSection,
      item.fromBuilding,
      item.fromBuildingNumber,
      item.fromSalesExecutive,
      (item.fromServiceDay || []).join(', '),
      item.fromCustomerPrice,
      item.fromFoc,
      item.fromMfoc,
      item.fromCustomerStatus,
      item.fromCustomerCategory,
      item.fromCustomerType,
      item.fromVatCategory,

      // TO
      item.toRegion,
      item.toRoute,
      item.toLocation,
      item.toSection,
      item.toBuilding,
      item.toBuildingNumber,
      item.toSalesExecutive,
      (item.toServiceDay || []).join(', '),
      item.toCustomerPrice,
      item.toFoc,
      item.toMfoc,
      item.toCustomerStatus,
      item.toCustomerCategory,
      item.toCustomerType,
      item.toVatCategory,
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

    const fileName = `bulk_change_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('BULK CHANGE EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;