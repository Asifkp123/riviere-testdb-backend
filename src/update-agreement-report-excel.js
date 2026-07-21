const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIREBASE ADMIN INIT ----------------
// Assumes admin.initializeApp() was already called in your main server file.
// If not, initialize here with your service account credentials:
// admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

const db = admin.firestore();
const COLLECTION_NAME = 'UPDATE_AGREEMENTS';

// ---------------- DATE HELPERS ----------------
function fmtDate(value) {
  if (!value) return '';
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

// ---------------- DEFENSIVE FIELD PICKERS ----------------
function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
      return obj[k];
    }
  }
  return undefined;
}

function pickStr(obj, keys) {
  const v = pick(obj, keys);
  return v === undefined ? '' : String(v);
}

// ---------------- BUILD FIRESTORE QUERY (EQUIVALENT OF fetchAllUpdateAgreementExcel) ----------------
function buildFirestoreQuery(params) {
  const { regionQuery, routeNumber, customerTypeQuery } = params;

  let ref = db.collection(COLLECTION_NAME);

  if (regionQuery && regionQuery !== 'All' && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (routeNumber && routeNumber !== 'Route') {
    ref = ref.where('ROUTE_NUMBER', '==', routeNumber);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }

  const queryText = (params.queryText || '').trim();
  if (queryText) {
    // Naive prefix search on CUSTOMER_NAME (same trick as the Flutter version)
    ref = ref
      .where('CUSTOMER_NAME', '>=', queryText)
      .where('CUSTOMER_NAME', '<', queryText + '\uf8ff');
  }

  ref = ref.orderBy('ADDED_DATE', 'desc'); // Field must exist on all docs

  return ref;
}

// ---------------- FETCH ALL CUSTOMERS ----------------
async function fetchAllUpdateAgreementExcel(params) {
  const query = buildFirestoreQuery(params);
  const snapshot = await query.get();

  const customers = [];
  snapshot.forEach((doc) => {
    customers.push({ id: doc.id, ...doc.data() });
  });
  return customers;
}

// ---------------- PARSE A PRODUCTS MAP INTO { name -> qty } ----------------
function getProductQtyMap(productsMap) {
  const result = {};
  if (!productsMap || typeof productsMap !== 'object') return result;

  Object.keys(productsMap).forEach((key) => {
    const value = productsMap[key];
    try {
      const name = pickStr(value, ['NAME', 'name']);
      if (!name) return;
      const qty = pickStr(value, ['QUANTITY', 'quantity']);
      result[name] = qty;
    } catch (_) {
      // ignore malformed entries, same as the Flutter try/catch
    }
  });

  return result;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/update-agreement-report-excel', async (req, res) => {
  try {
    const params = req.query;

    const customers = await fetchAllUpdateAgreementExcel(params);

    // ------------------------------------------------
    // Collect all unique product names (updated + old)
    // ------------------------------------------------
    const allProducts = new Set();
    const allOldProducts = new Set();

    customers.forEach((customer) => {
      const products = pick(customer, ['PRODUCTS', 'products']);
      if (products && typeof products === 'object') {
        Object.values(products).forEach((value) => {
          try {
            const name = pickStr(value, ['NAME', 'name']);
            if (name) allProducts.add(name);
          } catch (_) {}
        });
      }

      const oldProducts = pick(customer, ['OLD_PRODUCTS', 'oldProducts']);
      if (oldProducts && typeof oldProducts === 'object') {
        Object.values(oldProducts).forEach((value) => {
          try {
            const name = pickStr(value, ['NAME', 'name']);
            if (name) allOldProducts.add(name);
          } catch (_) {}
        });
      }
    });

    const productHeaders = Array.from(allProducts).sort();
    const oldProductHeaders = Array.from(allOldProducts).sort();

    // ------------------------------------------------
    // Workbook / Sheet setup
    // ------------------------------------------------
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Update Agreement');

    // Title
    sheet.getCell('A1').value = 'Update Agreement Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };
    // Row 2 left blank intentionally

    // ------------------------------------------------
    // Headers (row 3)
    // ------------------------------------------------
    const headers = [
      'Sl',
      'Date',
      'Updated By',
      'Region',
      'Route',
      'Customer ID',
      'Name',
      'Phone',
      'Location',
      'Building Name',
      'Building Number',
      'Floor',
      'Room',
      ...oldProductHeaders,
      ...productHeaders.map((p) => `Updated ${p}`),
    ];

    const headerRowIndex = 3;
    const headerRow = sheet.getRow(headerRowIndex);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true, name: 'Calibri' };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });
    headerRow.commit();

    // ------------------------------------------------
    // Data rows
    // ------------------------------------------------
    let serial = 1;
    let rowIndex = headerRowIndex + 1;

    customers.forEach((customer) => {
      const productQtyMap = getProductQtyMap(pick(customer, ['PRODUCTS', 'products']));
      const productOldQtyMap = getProductQtyMap(pick(customer, ['OLD_PRODUCTS', 'oldProducts']));

      const customerCode = pickStr(customer, ['CUSTOMER_CODE', 'customerCode']);
      const customerId = pickStr(customer, ['CUSTOMER_ID', 'customerId']);

      const row = [
        serial++,
        fmtDate(pick(customer, ['ADDED_DATE', 'addedDate'])),
        pickStr(customer, ['ADDED_BY_NAME', 'addedBy']),
        pickStr(customer, ['REGION', 'region']),
        pickStr(customer, ['ROUTE_NUMBER', 'route']),
        customerCode || customerId,
        pickStr(customer, ['CUSTOMER_NAME', 'customerName']),
        pickStr(customer, ['CUSTOMER_PHONE', 'customerPhone']),
        pickStr(customer, ['LOCATION', 'location']),
        pickStr(customer, ['BUILDING_NAME', 'buildingName']),
        pickStr(customer, ['BUILDING_NUMBER', 'buildingNumber']),
        pickStr(customer, ['FLOOR', 'floor']),
        pickStr(customer, ['ROOM_NUMBER', 'roomNumber']),
      ];

      oldProductHeaders.forEach((p) => row.push(productOldQtyMap[p] || ''));
      productHeaders.forEach((p) => row.push(productQtyMap[p] || ''));

      sheet.getRow(rowIndex).values = row;
      rowIndex++;
    });

    // ------------------------------------------------
    // Column widths
    // ------------------------------------------------
    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = 40;
    });

    // ------------------------------------------------
    // Send file
    // ------------------------------------------------
    const fileName = `update_agreement_report_${fmtDate(new Date())}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('UPDATE AGREEMENT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;