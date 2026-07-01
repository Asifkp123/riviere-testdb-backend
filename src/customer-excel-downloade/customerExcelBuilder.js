// src/excel/customerExcelBuilder.js
// ─────────────────────────────────────────────────────────────────────────────
// Ports downloadCustomerDetailsListAsExcel() from Dart.
// Uses ExcelJS (instead of the Dart `excel` package) to build the .xlsx file
// in memory and returns the raw Buffer so the route handler can stream it to
// the HTTP response.
// ─────────────────────────────────────────────────────────────────────────────

const ExcelJS = require('exceljs');
const { db } = require('../firebase');
const { fetchAllCustomersForExcel } = require('./customerService');
const { chunkList } = require('./chunkList');
const { computeInHandFromAgreements, extractCustomerProducts } = require('./inHandHelper');

/**
 * Builds a customer-details Excel report and returns it as a Buffer.
 *
 * @param {Object} filterParams  - Same shape as fetchAllCustomersForExcel params
 * @returns {Promise<Buffer>}
 */
async function buildCustomerDetailsExcel(filterParams = {}) {
  // ── Step 1: Fetch customers ──────────────────────────────────────────────
  const customers = await fetchAllCustomersForExcel(filterParams);
  console.log(`Total customers fetched => ${customers.length}`);

  // ── Step 2: Resolve inHand products ─────────────────────────────────────
  const inHandMap = {};

  // Pre-fill from model if already present
  for (const c of customers) {
    if (c.inHandProducts && Object.keys(c.inHandProducts).length > 0) {
      inHandMap[c.customerId] = c.inHandProducts;
    }
  }

  const missingIds = customers
    .filter(c => !inHandMap[c.customerId])
    .map(c => c.customerId)
    .filter(Boolean);

  console.log(`Customers missing inHand => ${missingIds.length}`);

  if (missingIds.length > 0) {
    const chunks = chunkList(missingIds, 10); // Firestore whereIn limit = 10

    const results = await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const snap = await db
            .collection('SERVICE_AGREEMENTS')
            .where('CUSTOMER_ID', 'in', chunk)
            .get();

          // Group docs by CUSTOMER_ID
          const byCustomer = {};
          for (const doc of snap.docs) {
            const cid = (doc.data()['CUSTOMER_ID'] ?? '').toString();
            if (cid) {
              if (!byCustomer[cid]) byCustomer[cid] = [];
              byCustomer[cid].push(doc);
            }
          }

          // Compute inHand per customer
          const partial = {};
          for (const [id, docs] of Object.entries(byCustomer)) {
            partial[id] = computeInHandFromAgreements(docs);
          }
          return partial;
        } catch (e) {
          console.error('Error fetching SERVICE_AGREEMENTS chunk:', e);
          return {};
        }
      })
    );

    // Merge all partial maps
    for (const partial of results) {
      Object.assign(inHandMap, partial);
    }
  }

  console.log(`inHandMap resolved for => ${Object.keys(inHandMap).length} customers`);

  // ── Step 3: Build Excel workbook ─────────────────────────────────────────
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Customer Report API';
  workbook.created  = new Date();

  const sheet = workbook.addWorksheet('Customer Details');

  // ── Header style ──────────────────────────────────────────────────────────
  const headerStyle = {
    font:      { bold: true, name: 'Calibri', size: 11 },
    fill:      { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
    border: {
      top:    { style: 'thin' },
      left:   { style: 'thin' },
      bottom: { style: 'thin' },
      right:  { style: 'thin' },
    },
  };

  // ── Title row ────────────────────────────────────────────────────────────
  sheet.addRow(['Customer Details Report']);
  sheet.mergeCells('A1:O1');
  const titleCell = sheet.getCell('A1');
  titleCell.font      = { bold: true, size: 14, name: 'Calibri' };
  titleCell.alignment = { horizontal: 'center' };

  sheet.addRow([]); // blank row

  // ── Column headers ───────────────────────────────────────────────────────
  const headers = [
    'Sl', 'Customer Name', 'Phone', 'Building Name', 'Building Number',
    'Floor', 'Room', 'Region', 'Route', 'Customer ID',
    'Price (AED)', 'FOC', 'MFOC', 'In-Hand Product', 'In-Hand Qty',
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.eachCell(cell => {
    cell.font      = headerStyle.font;
    cell.fill      = headerStyle.fill;
    cell.alignment = headerStyle.alignment;
    cell.border    = headerStyle.border;
  });

  // Set column widths
  sheet.columns = headers.map(() => ({ width: 22 }));

  // ── Data rows ────────────────────────────────────────────────────────────
  let serial = 1;

  for (const c of customers) {
    const inHand = inHandMap[c.customerId] ?? {};
    const customerProducts = extractCustomerProducts(inHand);

    const baseRow = [
      null,               // serial – filled below
      c.customerName,
      c.customerPhone,
      c.buildingName,
      c.buildingNumber,
      c.floor,
      c.roomNumber,
      c.region,
      c.route,
      c.customerId,
      c.customerPrice,
      c.foc,
      c.mFoc,
    ];

    if (customerProducts.length === 0) {
      sheet.addRow([serial++, ...baseRow.slice(1), '-', '-']);
    } else {
      for (const prod of customerProducts) {
        sheet.addRow([
          serial++,
          ...baseRow.slice(1),
          prod.name,
          prod.quantity === 0 ? '-' : prod.quantity,
        ]);
      }
    }
  }

  // ── Freeze the header row ────────────────────────────────────────────────
  sheet.views = [{ state: 'frozen', ySplit: 3 }];

  // ── Serialise to Buffer ──────────────────────────────────────────────────
  const buffer = await workbook.xlsx.writeBuffer();
  console.log('Excel buffer size:', buffer.byteLength);
  return buffer;
}

module.exports = { buildCustomerDetailsExcel };
