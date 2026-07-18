const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();

// ---------------- FIREBASE ADMIN INIT ----------------
// Assumes admin.initializeApp() was already called in your main server file.
// If not, initialize here with your service account credentials:
// admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

const db = admin.firestore();
const COLLECTION_NAME = 'SHORTAGE_OR_EXCESS';

// ---------------- DATE HELPERS ----------------
function fmtDateTime(value) {
  if (!value) return '';

  // Firestore Timestamp object → convert to JS Date first
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';

  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12;
  hh = hh === 0 ? 12 : hh;
  return `${dd}-${mm}-${yyyy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
}

function fmtDateOnly(value) {
  if (!value) return '';
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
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

function pickNum(obj, keys, fallback = 0) {
  const v = pick(obj, keys);
  const n = Number(v);
  return Number.isNaN(n) ? fallback : n;
}

// ---------------- BUILD FIRESTORE QUERY (EQUIVALENT OF _searchMissingAdjustmentsFirestore) ----------------
function buildFirestoreQuery(params) {
  const {
    regionQuery,
    routeQuery,
    staff,
    staffType,
    status,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(COLLECTION_NAME);

  if (regionQuery && regionQuery !== 'Region' && regionQuery.trim()) {
    ref = ref.where('REGION_NAME', '==', regionQuery);
  }
  if (routeQuery && routeQuery !== 'Route' && routeQuery.trim()) {
    // ROUTE_NUMBER is stored as an array in Firestore (array-contains)
    ref = ref.where('ROUTE_NUMBER', 'array-contains', routeQuery);
  }
  if (staff && staff !== 'Staff Name' && staff.trim()) {
    ref = ref.where('ADDED_BY_NAME', '==', staff);
  }
  if (staffType && staffType !== 'Staff Type' && staffType.trim()) {
    ref = ref.where('ADDED_BY_TYPE', '==', staffType);
  }
 if (status && status.trim()) {
  let reportStatus = [status.toUpperCase()];

  if (status.toUpperCase() === "REJECTED") {
    reportStatus = ["REJECT", "REJECTED"];
  }

  ref = ref.where("APPROVAL_STATUS", "in", reportStatus);
}

if (productCategory && productCategory !== "All") {
  if (productCategory === "Product") {
    ref = ref.where("PRODUCT_COUNT", ">", 0);
  } else if (productCategory === "Coupon") {
    ref = ref.where("COUPON_COUNT", ">", 0);
  }
}

if (foc && foc !== "All") {
  if (foc === "FOC") {
    ref = ref.where("FOC_BOTTLES", ">", 0);
  }
}

if (mFoc && mFoc !== "All") {
  if (mFoc === "MFOC") {
    ref = ref.where("M_FOC_BOTTLES", ">", 0);
  }
}

if (fromPetBottleFoc === "All") {
  ref = ref.where("PET_BOTTLE_FOC_COUNT", ">", 0);
}
  if (fromDate && toDate) {
    const fromTimestamp = admin.firestore.Timestamp.fromDate(new Date(fromDate));
    const toTimestamp = admin.firestore.Timestamp.fromDate(new Date(toDate));
    ref = ref
      .where('ADDED_DATE', '>=', fromTimestamp)
      .where('ADDED_DATE', '<=', toTimestamp);
  }

  return ref;
}

// ---------------- CLIENT-SIDE "LEFTOVER" FILTERS ----------------
// Mirrors _missingAdjustmentMatchesLeftoverFilters — filters that Firestore
// can't do efficiently (nested product fields, loose/case-insensitive match).
function matchesLeftoverFilters(data, { approvalStatus, productCategory, quantity }) {
  if (approvalStatus && approvalStatus.trim()) {
    const docStatus = pickStr(data, ['APPROVAL_STATUS']).toUpperCase();
    if (docStatus !== approvalStatus.trim().toUpperCase()) return false;
  }

  // productCategory / quantity are checked per-product later (see filterProducts),
  // but if NONE of the products would match, the whole doc should be dropped.
  if ((productCategory && productCategory.trim()) || (quantity && quantity.toString().trim())) {
    const products = getOtherProducts(data);
    const anyMatch = products.some((p) => productMatches(p, { productCategory, quantity }));
    if (!anyMatch) return false;
  }

  return true;
}

function productMatches(product, { productCategory, quantity }) {
  if (productCategory && productCategory.trim()) {
    const cat = (product.productCategory || '').toString().toLowerCase();
    if (cat !== productCategory.trim().toLowerCase()) return false;
  }
  if (quantity && quantity.toString().trim()) {
    if (Number(product.quantity) !== Number(quantity)) return false;
  }
  return true;
}

// ---------------- PARSE OTHER_PRODUCTS (MAP OR LIST) INTO A FLAT LIST ----------------
function getOtherProducts(data) {
  const raw = data.OTHER_PRODUCTS;
  const products = [];

  if (!raw) return products;

  if (Array.isArray(raw)) {
    raw.forEach((value, idx) => {
      products.push(normalizeProduct(value, `Item ${idx + 1}`));
    });
  } else if (typeof raw === 'object') {
    Object.keys(raw).forEach((key) => {
      products.push(normalizeProduct(raw[key], key));
    });
  }

  return products;
}

function normalizeProduct(value, fallbackName) {
  if (value && typeof value === 'object') {
    return {
      productName: pickStr(value, ['PRODUCT_NAME', 'productName', 'name']) || fallbackName,
      quantity: pickNum(value, ['QUANTITY', 'quantity'], 0),
      price: pickNum(value, ['PRICE', 'AMOUNT', 'price', 'amount'], 0),
      productCategory: pickStr(value, ['PRODUCT_CATEGORY', 'productCategory', 'category']),
    };
  }
  return {
    productName: fallbackName,
    quantity: Number(value ?? 0) || 0,
    price: 0,
    productCategory: '',
  };
}

function filterProducts(products, { productCategory, quantity }) {
  if (!((productCategory && productCategory.trim()) || (quantity && quantity.toString().trim()))) {
    return products;
  }
  return products.filter((p) => productMatches(p, { productCategory, quantity }));
}

// ---------------- FETCH ALL SHORTAGE/EXCESS RECORDS ----------------
async function fetchAllShortageOrExcess(params) {
  const query = buildFirestoreQuery(params).limit(1000);
  const snapshot = await query.get();

  const hits = [];

  snapshot.forEach((doc) => {
    const data = doc.data();

    if (!data.OTHER_PRODUCTS) return;
    const raw = data.OTHER_PRODUCTS;
    if (Array.isArray(raw) && raw.length === 0) return;
    if (!Array.isArray(raw) && typeof raw === 'object' && Object.keys(raw).length === 0) return;

    if (!matchesLeftoverFilters(data, params)) return;

    hits.push({ id: pickStr(data, ['ID']) || doc.id, ...data });
  });

  return hits;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/shortage-excess-report-excel', async (req, res) => {
  try {
    const params = req.query;

    const allHits = await fetchAllShortageOrExcess(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    // 🧾 Title
    sheet.getCell('A1').value = 'Shortage / Excess Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // 📅 Date Range
    const dateRangeText =
      params.fromDate && params.toDate
        ? `Date Range: ${fmtDateOnly(params.fromDate)} - ${fmtDateOnly(params.toDate)}`
        : 'Date Range: -';
    sheet.getCell('A2').value = dateRangeText;

    // 🏷️ Headers
    const headers = [
      'SL',
      'Region',
      'Route',
      'Date & Time',
      'Staff Name',
      'Product',
      'Quantity',
      'Amount',
      'Status',
      'Remark',
    ];

    const headerRowIndex = 4;
    const headerRow = sheet.getRow(headerRowIndex);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9D9D9' },
      };
    });
    headerRow.commit();

    // 📊 Fill Data
    let rowIndex = headerRowIndex + 1;
    let serial = 1;

    allHits.forEach((hit) => {
      const region = pickStr(hit, ['REGION_NAME']);
      const route = Array.isArray(hit.ROUTE_NUMBER) ? hit.ROUTE_NUMBER.join(', ') : pickStr(hit, ['ROUTE_NUMBER']);
      const dateTimeStr = fmtDateTime(pick(hit, ['ADDED_DATE']));
      const staffName = pickStr(hit, ['ADDED_BY_NAME']);
      const status = pickStr(hit, ['APPROVAL_STATUS']);
      const remark = pickStr(hit, ['REMARK', 'remark']);

      const products = filterProducts(getOtherProducts(hit), params);

      if (products.length === 0) {
        const row = sheet.getRow(rowIndex);
        row.values = [serial, region, route, dateTimeStr, staffName, '-', '-', '-', status, remark];
        rowIndex++;
        serial++;
      } else {
        products.forEach((p) => {
          const row = sheet.getRow(rowIndex);
          row.values = [
            serial,
            region,
            route,
            dateTimeStr,
            staffName,
            p.productName,
            p.quantity,
            p.price.toFixed(2),
            status,
            remark,
          ];
          rowIndex++;
          serial++;
        });
      }
    });

    // 📏 Auto-fit-ish column widths
    const widths = [6, 16, 14, 20, 18, 24, 10, 10, 14, 24];
    widths.forEach((w, i) => {
      sheet.getColumn(i + 1).width = w;
    });

    const fileName = `Shortage_Excess_Report_${Date.now()}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('SHORTAGE/EXCESS EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;