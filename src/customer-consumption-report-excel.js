const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin');

const router = express.Router();

// ---------------- FIRESTORE ----------------
// Assumes admin.initializeApp() has already been called elsewhere in your
// app bootstrap. If not, initialize it once at startup, not per-request.
const db = admin.firestore();
const BILLS_COLLECTION = 'BILLS';

// ---------------- STAFF NAME LOOKUP ----------------
async function staffNameForCustomerReportFilter(staffIdOrName) {
  // TODO: implement real lookup
  return staffIdOrName;
}

// ---------------- BUILD FIRESTORE QUERY ----------------
// Only ONE inequality field and ONE array-contains are allowed per Firestore
// query. Anything beyond that is applied client-side in applyPostFilters().
async function buildBillsQuery(params) {
  const {
    routeQuery,
    regionQuery,
    customerTypeQuery,
    serviceDay,
    consumptionStatus,
    staffType,
    staffName,
    fromPetBottle,
    productCategory,
    fromDate,
    toDate,
  } = params;

  let ref = db.collection(BILLS_COLLECTION);

  ref = ref.where('STATUS', '==', 'COMPLETED');

  if (routeQuery && routeQuery !== 'Route') {
    ref = ref.where('ROUTE_NUMBER', '==', routeQuery);
  }
  if (regionQuery && regionQuery !== 'Region') {
    ref = ref.where('REGION', '==', regionQuery);
  }
  if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
    ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
  }
  if (consumptionStatus === true || consumptionStatus === 'true') {
    ref = ref.where('CONSUMPTION_STATUS', '==', 'LOW');
  }
  if (staffType && staffType !== 'Staff Type' && String(staffType).trim()) {
    ref = ref.where('ADDED_ADMIN_TYPE', '==', staffType);
  }
  if (staffName && String(staffName).trim()) {
    const resolvedStaffName = await staffNameForCustomerReportFilter(staffName);
    ref = ref.where('CUSTOMER_NAME', '==', resolvedStaffName);
  }
  if (fromPetBottle === 'Yes') {
    ref = ref.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
  }

  // ---- Only ONE array-contains allowed. serviceDay takes priority; ----
  // ---- productCategory (array form) falls back to post-filtering.   ----
  if (serviceDay && serviceDay !== 'Service Day') {
    ref = ref.where('DELIVERY_DAY', 'array-contains', serviceDay);
  } else if (
    productCategory &&
    productCategory !== 'Product' &&
    productCategory !== 'All' &&
    productCategory !== 'Coupon'
  ) {
    ref = ref.where('PRODUCT_CATEGORIES', 'array-contains', productCategory);
  }

  // ---- Only ONE inequality field allowed. Date range takes priority; ----
  // ---- FOC_BOTTLES / M_FOC_BOTTLES / PRODUCT_COUNT / COUPON_COUNT /   ----
  // ---- PET_BOTTLE_FOC_COUNT ">0" checks are done post-fetch.         ----
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);

    ref = ref
      .where('ADDED_BY_DATE_MILLIS', '>=', start.getTime())
      .where('ADDED_BY_DATE_MILLIS', '<=', end.getTime());
  }

  return ref.orderBy('ADDED_BY_DATE_MILLIS', 'desc');
}

// ---------------- CLIENT-SIDE POST FILTERS ----------------
// Handles everything that couldn't be expressed as a single Firestore
// inequality / array-contains clause above.
//
// FIXED SEMANTICS (previous version had these inverted, which zeroed out
// results whenever the UI's default filter value was "All"):
//   - productCategory: "All" (or unset) => no category-based filter at all.
//     "Product" => require PRODUCT_COUNT > 0. "Coupon" => require
//     COUPON_COUNT > 0. Any other specific value is already handled via
//     array-contains in buildBillsQuery, not here.
//   - foc: "All" (or unset) => no foc filter. "FOC" => require
//     FOC_BOTTLES > 0. Any other specific value => exact match against
//     FOC_BOTTLES.
//   - mFoc: same pattern as foc, against M_FOC_BOTTLES / "MFOC".
function applyPostFilters(docs, params) {
  const { serviceDay, productCategory, foc, mFoc, fromPetBottleFoc } = params;

  return docs.filter((doc) => {
    const data = doc.data();

    // If serviceDay used the one allowed array-contains slot, still apply
    // productCategory (array form) here.
    if (serviceDay && serviceDay !== 'Service Day') {
      if (
        productCategory &&
        productCategory !== 'Product' &&
        productCategory !== 'All' &&
        productCategory !== 'Coupon'
      ) {
        const cats = Array.isArray(data.PRODUCT_CATEGORIES) ? data.PRODUCT_CATEGORIES : [];
        if (!cats.includes(productCategory)) return false;
      }
    }

    // "All" (or unset) => no product-category-based filter at all.
    if (productCategory === 'Product') {
      const count = Number(data.PRODUCT_COUNT || 0);
      if (!(count > 0)) return false;
    } else if (productCategory === 'Coupon') {
      const count = Number(data.COUPON_COUNT || 0);
      if (!(count > 0)) return false;
    }

    // "All" (or unset) => no foc filter. "FOC" => require FOC_BOTTLES > 0.
    // Any other specific value => exact match against FOC_BOTTLES.
    if (foc && foc !== 'All') {
      if (foc === 'FOC') {
        const count = Number(data.FOC_BOTTLES || 0);
        if (!(count > 0)) return false;
      } else if (String(data.FOC_BOTTLES) !== String(foc)) {
        return false;
      }
    }

    // Same pattern for mFoc.
    if (mFoc && mFoc !== 'All') {
      if (mFoc === 'MFOC') {
        const count = Number(data.M_FOC_BOTTLES || 0);
        if (!(count > 0)) return false;
      } else if (String(data.M_FOC_BOTTLES) !== String(mFoc)) {
        return false;
      }
    }

    if (fromPetBottleFoc && fromPetBottleFoc === 'All') {
      const count = Number(data.PET_BOTTLE_FOC_COUNT || 0);
      if (!(count > 0)) return false;
    }

    return true;
  });
}

// ---------------- FETCH ALL ROWS (PAGINATED, FILTERED PER PAGE) ----------------
// Firestore has no "browse all" helper like Algolia's browseObjects, so we
// page through with startAfter() using a reasonably large page size.
//
// IMPORTANT: each page is filtered and converted to plain data immediately,
// then the raw QueryDocumentSnapshot references for that page are dropped.
// The previous version accumulated every page's raw snapshots into one big
// array before filtering anything, which held far more in memory than
// necessary for large exports (raw snapshots carry more overhead than plain
// objects, and nothing was released until the very end).
async function fetchAllConsumptionReportForExcel(params) {
  const baseQuery = await buildBillsQuery(params);

  const PAGE_SIZE = 1000;
  const results = [];
  let lastDoc = null;
  let totalScanned = 0;

  while (true) {
    let pageQuery = baseQuery.limit(PAGE_SIZE);
    if (lastDoc) {
      pageQuery = pageQuery.startAfter(lastDoc);
    }

    const snapshot = await pageQuery.get();
    if (snapshot.empty) break;

    totalScanned += snapshot.docs.length;

    // Filter THIS page immediately and keep only plain data objects.
    const filteredPage = applyPostFilters(snapshot.docs, params);
    for (const doc of filteredPage) {
      const data = doc.data();
      results.push({ ...data, CUSTOMER_ID: data.CUSTOMER_ID ?? doc.id });
    }

    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    if (snapshot.docs.length < PAGE_SIZE) break;
  }

  console.log(`Total docs scanned from Firestore: ${totalScanned}`);
  console.log(`Total docs after post-filtering: ${results.length}`);

  return results;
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

function pickNum(obj, keys) {
  const v = pick(obj, keys);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pickArray(obj, keys) {
  const v = pick(obj, keys);
  return Array.isArray(v) ? v : [];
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
function fmt(dLike) {
  if (!dLike) return '';
  let d;
  if (typeof dLike === 'object') {
    if (typeof dLike.toDate === 'function') {
      d = dLike.toDate();
    } else if (dLike._seconds !== undefined) {
      d = new Date(Number(dLike._seconds) * 1000);
    } else if (dLike.seconds !== undefined) {
      d = new Date(Number(dLike.seconds) * 1000);
    } else if (dLike._nanoseconds !== undefined && dLike._seconds === undefined) {
      d = new Date(Math.floor(Number(dLike._nanoseconds) / 1000000));
    }
  }
  if (!d) {
    if (typeof dLike === 'number' || (typeof dLike === 'string' && /^\d+$/.test(dLike))) {
      const num = Number(dLike);
      d = new Date(num < 10000000000 ? num * 1000 : num);
    } else {
      d = new Date(dLike);
    }
  }
  if (!d || Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/customer-consumption-report/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const excelDataList = await fetchAllConsumptionReportForExcel(params);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customer Consumption Report');

    // ---------------- FIXED BASE HEADERS ----------------
    const headers = [
      'Sl',
      'Date',
      'Region',
      'Route',
      'Staff Type',
      'Staff Name',
      'Added By Staff Type',
      'Added By Staff Name',
      'Total Consumption',
      'Joined Date',
      'Customer Category',
      'Customer Type',
      'Customer Name',
      'Customer Code/ID',
      'Phone Number',
      'Service Day',
      'Customer Price',
      'Building Name',
      'Building Number',
      'Floor',
      'Room',
      'Location',
      'DSR Bottles',
      'Five Gallon',
      'MFOC',
      'FOC',
    ];

    const pickProductList = (obj) => {
      if (!obj) return [];
      const result = [];
      const sources = [
        obj.PRODUCTS || obj.products,
        obj.PET_BOTTLE_PRODUCTS || obj.petBottleProducts,
      ];
      for (let rawProds of sources) {
        if (!rawProds) continue;
        if (typeof rawProds === "string") {
          try { rawProds = JSON.parse(rawProds); } catch (e) {}
        }
        if (Array.isArray(rawProds)) {
          for (const p of rawProds) {
            if (!p) continue;
            result.push({
              name: String(p.NAME || p.name || p.PRODUCT_NAME || "").trim(),
              quantity: Number(p.QUANTITY ?? p.quantity ?? p.COUNT ?? p.count ?? 0),
              foc: Number(p.FOC ?? p.foc ?? p.FOC_COUNT ?? p.FOC_QUANTITY ?? 0),
            });
          }
        } else if (typeof rawProds === "object") {
          for (const key of Object.keys(rawProds)) {
            const p = rawProds[key];
            if (!p && p !== 0) continue;
            const name = typeof p === "object"
              ? String(p.NAME || p.name || p.PRODUCT_NAME || key || "").trim()
              : String(key || "").trim();
            const qty = typeof p === "object"
              ? Number(p.QUANTITY ?? p.quantity ?? p.COUNT ?? p.count ?? 0)
              : Number(p || 0);
            const foc = typeof p === "object"
              ? Number(p.FOC ?? p.foc ?? p.FOC_COUNT ?? p.FOC_QUANTITY ?? 0)
              : 0;
            result.push({ name, quantity: qty, foc });
          }
        }
      }
      return result;
    };

    const pickCouponList = (obj) => {
      if (!obj) return [];
      const result = [];
      const sources = [
        obj.COUPONS || obj.coupons,
        obj.COUPON_DATA || obj.couponData,
      ];
      for (let rawCoupons of sources) {
        if (!rawCoupons) continue;
        if (typeof rawCoupons === "string") {
          try { rawCoupons = JSON.parse(rawCoupons); } catch (e) {}
        }
        if (Array.isArray(rawCoupons)) {
          for (const c of rawCoupons) {
            if (!c) continue;
            result.push({
              name: String(c.NAME || c.name || c.COUPON_NAME || "").trim(),
              quantity: Number(c.QUANTITY ?? c.quantity ?? c.COUNT ?? c.count ?? 0),
            });
          }
        } else if (typeof rawCoupons === "object") {
          for (const key of Object.keys(rawCoupons)) {
            const c = rawCoupons[key];
            if (!c && c !== 0) continue;
            const name = typeof c === "object"
              ? String(c.NAME || c.name || c.COUPON_NAME || key || "").trim()
              : String(key || "").trim();
            const qty = typeof c === "object"
              ? Number(c.QUANTITY ?? c.quantity ?? c.COUNT ?? c.count ?? 0)
              : Number(c || 0);
            result.push({ name, quantity: qty });
          }
        }
      }
      return result;
    };

    // Helper to check if a product/coupon is already represented in the fixed columns (Five Gallon, FOC, MFOC)
    const isCoveredByFixedHeaders = (rawName) => {
      if (!rawName) return true;
      const clean = String(rawName).toLowerCase().replace(/[\s_-]+/g, "");
      if (clean === "fivegallon" || clean === "fivegallonbottle" || clean === "filledfivegallonbottle") return true;
      if (clean === "foc" || clean === "focbottles") return true;
      if (clean === "mfoc" || clean === "mfocbottles") return true;
      return false;
    };

    // Collect Unique Sold Products dynamically (products and coupons)
    const allProductNames = new Set();
    for (const c of excelDataList) {
      const prods = pickProductList(c);
      for (const p of prods) {
        if (!p || !p.name) continue;
        const isFoc = Number(p.foc || 0) > 0;
        const qty = Number(p.quantity || 0);
        if (qty > 0 && !isCoveredByFixedHeaders(p.name)) {
          allProductNames.add(p.name);
        }
        if (isFoc && !isCoveredByFixedHeaders(`${p.name} (FOC)`)) {
          allProductNames.add(`${p.name} (FOC)`);
        }
      }

      const coupons = pickCouponList(c);
      for (const cp of coupons) {
        if (!cp || !cp.name) continue;
        const qty = Number(cp.quantity || 0);
        if (qty > 0 && !isCoveredByFixedHeaders(cp.name)) {
          allProductNames.add(cp.name);
        }
      }
    }

    const productColumns = Array.from(allProductNames)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

    const allHeaderLabels = [...headers, ...productColumns];
    const lastColumn = getExcelColumnName(allHeaderLabels.length);

    // ---------------- FIXED HEADER ROW (row 1) ----------------
    const headerRow = sheet.getRow(1);
    allHeaderLabels.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C3F9D' } };
      cell.alignment = { vertical: 'middle' };
    });

    const formatServiceDay = (day) => {
      if (!day || !String(day).trim()) return '-';
      const parts = String(day).split(',').map((e) => e.trim()).filter(Boolean);
      return parts.map((d) => (d.length <= 3 ? d : d.substring(0, 3))).join(', ');
    };

    // ---------------- DATA ROWS ----------------
    const rows = excelDataList.map((c, idx) => {
      const rawTotal = pick(c, ['TOTAL_CONSUMPTION', 'totalConsumption']);
      const filledBottles = pickNum(c, ['FILLED_FIVE_GALLON_BOTTLE', 'filledFiveGallonBottle']);
      const focSold = pickNum(c, ['FOC_BOTTLES', 'focBottles', 'FOC', 'foc']);
      const mfocSold = pickNum(c, ['M_FOC_BOTTLES', 'mFocBottles', 'MFOC_BOTTLES', 'mfocBottles', 'M_FOC', 'MFOC', 'mfoc']);
      const totalConsumption = (rawTotal !== undefined && rawTotal !== null && rawTotal !== '')
        ? pickNum(c, ['TOTAL_CONSUMPTION', 'totalConsumption'])
        : (filledBottles + focSold + mfocSold);
      const fiveGallonCount = pickNum(c, ['FIVE_GALLON_TOTAL_COUNT', 'fiveGallonTotalCount']);
      const displayValue = fiveGallonCount > 0 ? fiveGallonCount : totalConsumption;
      const activeDateRaw = c.ADDED_BY_DATE || c.activeDate || c.ADDED_BY_DATE_MILLIS;
      const customerJoinedDateRaw = c.JOINED_DATE || c.CUSTOMER_JOINED_DATE || c.CUSTOMER_CREATED_DATE || c.JOINED_DATE_MILLIS;

      const customerCodeVal = pickStr(c, ['CUSTOMER_CODE', 'customerCode']);
      const customerIdVal = pickStr(c, ['CUSTOMER_ID', 'customerID', 'objectID', 'id']);
      const displayCustomerCode = customerCodeVal || customerIdVal || '-';

      const staffTypeVal = pickStr(c, ['ADDED_BY_DESIGNATION', 'ADDED_ADMIN_TYPE', 'addedByDesignation', 'addedAdminType']);
      const staffNameVal = pickStr(c, ['ADDED_BY_NAME', 'addedByName']);

      const addedByStaffTypeVal = pickStr(c, ['REFERAL_BY_STAFF_TYPE', 'referalByStaffType', 'REFERRAL_BY_STAFF_TYPE', 'referralByStaffType']) || '-';
      const addedByStaffNameVal = pickStr(c, ['REFERAL_BY_NAME', 'referalByName', 'REFERRAL_BY_NAME', 'referralByName']) || '-';

      let customerTypeVal = pickStr(c, ['CUSTOMER_TYPE', 'customerType']);
      if (!customerTypeVal || customerTypeVal === '-') {
        const types = [];
        if (String(c.CREDIT_CUSTOMER || c.creditCustomer || '').trim().toUpperCase() === 'YES') types.push('Credit Customer');
        if (String(c.PET_BOTTLE_CUSTOMER || c.petBottleCustomer || '').trim().toUpperCase() === 'YES') types.push('Pet Bottle Customer');
        if (String(c.ONE_TIME_CUSTOMER || c.oneTimeCustomer || '').trim().toUpperCase() === 'YES') types.push('One - time Customer');
        if (types.length > 0) {
          customerTypeVal = types.join(', ');
        } else {
          const cat = String(c.CUSTOMER_CATEGORY || c.customerCategory || '').trim().toLowerCase();
          if (cat.includes('one time') || cat.includes('one - time')) customerTypeVal = 'One - time Customer';
          else if (cat.includes('credit')) customerTypeVal = 'Credit Customer';
          else if (cat.includes('pet bottle')) customerTypeVal = 'Pet Bottle Customer';
          else customerTypeVal = '-';
        }
      }

      const fixedRowData = [
        String(idx + 1),                                                   // 1. Sl
        fmt(activeDateRaw),                                               // 2. Date
        pickStr(c, ['REGION', 'region']),                                 // 3. Region
        pickStr(c, ['ROUTE_NUMBER', 'route', 'routeNumber', 'ROUTE']),    // 4. Route
        staffTypeVal,                                                     // 5. Staff Type
        staffNameVal,                                                     // 6. Staff Name
        addedByStaffTypeVal,                                              // 7. Added By Staff Type
        addedByStaffNameVal,                                              // 8. Added By Staff Name
        totalConsumption ? String(totalConsumption) : '0',                // 9. Total Consumption
        fmt(customerJoinedDateRaw),                                       // 10. Joined Date
        pickStr(c, ['CUSTOMER_CATEGORY', 'customerCategory']),            // 11. Customer Category
        customerTypeVal,                                                  // 12. Customer Type
        pickStr(c, ['CUSTOMER_NAME', 'customerName', 'name']),           // 13. Customer Name
        displayCustomerCode,                                              // 14. Customer Code/ID
        pickStr(c, ['CUSTOMER_PHONE', 'customerPhone', 'PHONE_NUMBER', 'phoneNumber']), // 15. Phone Number
        formatServiceDay(pickStr(c, ['DELIVERY_DAY', 'serviceDay', 'deliveryDay'])), // 16. Service Day
        pickNum(c, ['CUSTOMER_PRICE', 'customerPrice']).toFixed(2),       // 17. Customer Price
        pickStr(c, ['BUILDING_NAME', 'buildingName']),                    // 18. Building Name
        pickStr(c, ['BUILDING_NUMBER', 'buildingNumber']),                // 19. Building Number
        pickStr(c, ['FLOOR', 'floor']),                                   // 20. Floor
        pickStr(c, ['ROOM_NUMBER', 'roomNumber', 'ROOM', 'room']),        // 21. Room
        pickStr(c, ['LOCATION', 'location', 'BUILDING_LOCATION', 'buildingLocation', 'STREET_NAME', 'street', 'ADDRESS', 'address']), // 22. Location
        String(pickNum(c, ['DSR_BOTTLES', 'dsrBottles', 'REQUIRED_BOTTLES'])), // 23. DSR Bottles
        filledBottles > 0 ? String(filledBottles) : '',                   // 24. Five Gallon
        String(mfocSold),                                                 // 25. MFOC
        String(focSold),                                                  // 26. FOC
      ];

      const productQtyMap = {};
      const prods = pickProductList(c);
      for (const p of prods) {
        if (!p) continue;
        const name = String(p.name || '').trim();
        if (!name) continue;
        const qty = Number(p.quantity || 0);
        const foc = Number(p.foc || 0);
        if (qty > 0) {
          productQtyMap[name] = String(qty);
        }
        if (foc > 0) {
          productQtyMap[`${name} (FOC)`] = String(foc);
        }
      }

      const cps = pickCouponList(c);
      for (const cp of cps) {
        if (!cp) continue;
        const name = String(cp.name || '').trim();
        if (!name) continue;
        const qty = Number(cp.quantity || 0);
        if (qty > 0) {
          productQtyMap[name] = String(qty);
        }
      }

      const productCells = productColumns.map((name) => productQtyMap[name] ?? '');

      return [...fixedRowData, ...productCells];
    });

    sheet.addRows(rows, 'i');

    // ---- Data rows styling: Arial 10, dark grey #333333, striped #F9FAFB every second row ----
    const dataStartRow = 2;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      const isStriped = (r - dataStartRow) % 2 === 1;
      const rowBg = isStriped ? 'FFF9FAFB' : 'FFFFFFFF';
      for (let c = 1; c <= allHeaderLabels.length; c++) {
        const cell = row.getCell(c);
        cell.font = { name: 'Arial', size: 10, color: { argb: 'FF333333' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
        cell.alignment = { vertical: 'middle' };
      }
    }

    const colWidths = allHeaderLabels.map((label, colIdx) => {
      let maxLen = String(label || '').length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });

    allHeaderLabels.forEach((_, i) => {
      sheet.getColumn(i + 1).width = colWidths[i];
    });

    const fileName = `customer_consumption_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('CUSTOMER CONSUMPTION EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;