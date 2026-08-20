const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin'); // assumes already initialized elsewhere

const router = express.Router();

const db = admin.firestore();
const COLLECTION_NAME = 'BULK_CHANGE';

// ---------------- FETCH ALL ROWS (PAGINATED, 500 PER BATCH) ----------------
const FETCH_BATCH_SIZE = 500;

async function fetchAllBulkChangesForExcel(params) {
  const { region } = params;

  try {
    console.log(`Querying Firestore ${COLLECTION_NAME} in batches of ${FETCH_BATCH_SIZE}...`);

    let baseQuery = db.collection(COLLECTION_NAME);

    if (region && region !== 'All' && region !== '') {
      baseQuery = baseQuery.where('from.REGION', '==', region);
    }

    baseQuery = baseQuery.orderBy('CHANGED_DATE', 'desc');

    const list = [];
    let lastDoc = null;
    let batchCount = 0;

    // Cursor-based pagination: fetch FETCH_BATCH_SIZE docs at a time
    while (true) {
      let batchQuery = baseQuery.limit(FETCH_BATCH_SIZE);

      if (lastDoc) {
        batchQuery = batchQuery.startAfter(lastDoc);
      }

      const snapshot = await batchQuery.get();
      batchCount++;

      if (snapshot.empty) {
        break;
      }

      snapshot.forEach((doc) => {
        const data = doc.data();
        const model = mapDocToBulkChangeReportModel(data);
        list.push(model);
      });

      lastDoc = snapshot.docs[snapshot.docs.length - 1];
      console.log(`Batch ${batchCount}: fetched ${snapshot.size} docs (total so far: ${list.length})`);

      // If we got fewer than the batch size, we've reached the end
      if (snapshot.size < FETCH_BATCH_SIZE) {
        break;
      }
    }

    console.log(`Firestore total hits: ${list.length} in ${batchCount} batch(es)`);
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
    changedCustomers: data.CHANGED_CUSTOMERS ?? 0,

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

// ---------------- STYLING HELPERS ----------------
const THIN_BORDER = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF2E86C1' }, // Strong blue
};

const SUB_HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFD6EAF8' }, // Light blue
};

const WHITE_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};

const HIGHLIGHT_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFF9C4' }, // Light yellow for changed values
};

const HEADER_FONT = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
const SUB_HEADER_FONT = { bold: true, size: 10, color: { argb: 'FF1A5276' } };
const FIELD_FONT = { size: 10, color: { argb: 'FF333333' } };
const FIELD_BOLD_FONT = { bold: true, size: 10, color: { argb: 'FF333333' } };

// The ordered list of fields to display as FROM → TO rows
const FIELD_ROWS = [
  { label: 'Region', fromKey: 'fromRegion', toKey: 'toRegion' },
  { label: 'Route', fromKey: 'fromRoute', toKey: 'toRoute' },
  { label: 'Location', fromKey: 'fromLocation', toKey: 'toLocation' },
  { label: 'Customer Price', fromKey: 'fromCustomerPrice', toKey: 'toCustomerPrice' },
  { label: 'Foc', fromKey: 'fromFoc', toKey: 'toFoc' },
  { label: 'Mfoc', fromKey: 'fromMfoc', toKey: 'toMfoc' },
  { label: 'Customer Status', fromKey: 'fromCustomerStatus', toKey: 'toCustomerStatus' },
  { label: 'Customer Category', fromKey: 'fromCustomerCategory', toKey: 'toCustomerCategory' },
  { label: 'Customer Type', fromKey: 'fromCustomerType', toKey: 'toCustomerType' },
  { label: 'Customer VAT Category', fromKey: 'fromVatCategory', toKey: 'toVatCategory' },
  { label: 'Section', fromKey: 'fromSection', toKey: 'toSection' },
  { label: 'Added By', fromKey: 'fromSalesExecutive', toKey: 'toSalesExecutive' },
  { label: 'Building', fromKey: 'fromBuilding', toKey: 'toBuilding' },
  { label: 'Building Number', fromKey: 'fromBuildingNumber', toKey: 'toBuildingNumber' },
  { label: 'Service Day', fromKey: 'fromServiceDay', toKey: 'toServiceDay', isArray: true },
];

/**
 * Apply border + fill + font to a cell.
 */
function styleCell(cell, { fill, font, alignment, border } = {}) {
  cell.border = border || THIN_BORDER;
  if (fill) cell.fill = fill;
  if (font) cell.font = font;
  cell.alignment = alignment || { vertical: 'middle', wrapText: true };
}

/**
 * Write one bulk-change block starting at `startRow`.
 * Returns the next available row number (after the empty separator row).
 *
 * Layout (3 columns: A = Field, B = FROM, C = TO):
 *   Row 1  – header (merged A-C): "1. Bulk Change  |  Date: …  |  Added By: …"
 *   Row 2  – sub-header: Field | FROM | TO
 *   Row 3+ – data rows, one per FIELD_ROWS entry
 *   +1     – empty separator row
 */
function writeBlock(sheet, item, startRow) {
  let row = startRow;

  // ── Header row (merged across 3 columns) ──────────────────────────────
  sheet.mergeCells(row, 1, row, 3);
  const headerCell = sheet.getCell(row, 1);
  const dateStr = fmtDate(item.addedTime);
  const custCount = item.changedCustomers || 0;
  headerCell.value = `${item.serialNo}. Bulk Change   |   Date: ${dateStr}   |   Added By: ${item.addedByName}   |   Customers: ${custCount}`;
  styleCell(headerCell, { fill: HEADER_FILL, font: HEADER_FONT, alignment: { horizontal: 'left', vertical: 'middle' } });
  // Merged cells still need borders on B & C
  styleCell(sheet.getCell(row, 2), { fill: HEADER_FILL, font: HEADER_FONT });
  styleCell(sheet.getCell(row, 3), { fill: HEADER_FILL, font: HEADER_FONT });
  sheet.getRow(row).height = 24;
  row++;

  // ── Sub-header row: Field | FROM | TO ──────────────────────────────────
  const subHeaders = ['Field', 'FROM', 'TO'];
  subHeaders.forEach((text, i) => {
    const cell = sheet.getCell(row, i + 1);
    cell.value = text;
    styleCell(cell, {
      fill: SUB_HEADER_FILL,
      font: SUB_HEADER_FONT,
      alignment: { horizontal: 'center', vertical: 'middle' },
    });
  });
  sheet.getRow(row).height = 20;
  row++;

  // ── Data rows ──────────────────────────────────────────────────────────
  for (const field of FIELD_ROWS) {
    let fromVal = item[field.fromKey];
    let toVal = item[field.toKey];

    // Convert arrays (service day) to comma-separated string
    if (field.isArray) {
      fromVal = Array.isArray(fromVal) ? fromVal.join(', ') : (fromVal || '');
      toVal = Array.isArray(toVal) ? toVal.join(', ') : (toVal || '');
    }

    fromVal = fromVal ?? '';
    toVal = toVal ?? '';

    // Determine if value changed
    const changed = String(fromVal) !== String(toVal);

    // Field label (column A)
    const fieldCell = sheet.getCell(row, 1);
    fieldCell.value = field.label;
    styleCell(fieldCell, { fill: WHITE_FILL, font: FIELD_BOLD_FONT });

    // FROM value (column B)
    const fromCell = sheet.getCell(row, 2);
    fromCell.value = fromVal;
    styleCell(fromCell, { fill: WHITE_FILL, font: FIELD_FONT, alignment: { horizontal: 'center', vertical: 'middle' } });

    // TO value (column C) — highlight yellow if changed
    const toCell = sheet.getCell(row, 3);
    toCell.value = toVal;
    styleCell(toCell, {
      fill: changed ? HIGHLIGHT_FILL : WHITE_FILL,
      font: FIELD_FONT,
      alignment: { horizontal: 'center', vertical: 'middle' },
    });

    row++;
  }

  // ── Empty separator row ────────────────────────────────────────────────
  row++;

  return row;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/bulk-change/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const allData = await fetchAllBulkChangesForExcel(params);

    assignBulkChangeSerialNumbers(allData, 1);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Bulk Change Report');

    // ── Column widths (3 columns: Field, FROM, TO) ───────────────────────
    sheet.getColumn(1).width = 28; // Field
    sheet.getColumn(2).width = 30; // FROM
    sheet.getColumn(3).width = 30; // TO

    // ── Title row (row 1, merged across 3 columns) ──────────────────────
    sheet.mergeCells(1, 1, 1, 3);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = 'BULK CHANGE REPORT';
    titleCell.font = { bold: true, size: 16, color: { argb: 'FF1A5276' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 36;

    // ── Subtitle row (row 2) — date & filter info ───────────────────────
    sheet.mergeCells(2, 1, 2, 3);
    const subtitleCell = sheet.getCell(2, 1);
    const regionFilter = params.region && params.region !== 'All' && params.region !== '' ? params.region : 'All Regions';
    subtitleCell.value = `Generated: ${fmtDate(new Date())}   |   Region: ${regionFilter}   |   Total Records: ${allData.length}`;
    subtitleCell.font = { size: 10, italic: true, color: { argb: 'FF666666' } };
    subtitleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(2).height = 22;

    // ── Write each bulk change block starting from row 4 ─────────────────
    let currentRow = 4;
    for (const item of allData) {
      currentRow = writeBlock(sheet, item, currentRow);
    }

    // ── Generate file ────────────────────────────────────────────────────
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