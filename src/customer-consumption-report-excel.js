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

    // ---------------- EXACT 28 HEADERS ----------------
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
      'AA Coupon',
      'AB Coupon',
      '500ml (12 Pcs)',
    ];

    const lastColumn = getExcelColumnName(headers.length);

    // ---------------- FIXED HEADER ROW (row 1) ----------------
    const headerRow = sheet.getRow(1);
    headers.forEach((h, i) => {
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

    const getCouponQty = (c, targetName) => {
      let qty = 0;
      const targetClean = targetName.toLowerCase().replace(/[\s_-]+/g, '');
      const maps = [c.COUPON_DATA, c.couponData, c.COUPONS, c.coupons];
      for (const m of maps) {
        if (m && typeof m === 'object' && !Array.isArray(m)) {
          for (const k of Object.keys(m)) {
            if (k.toLowerCase().replace(/[\s_-]+/g, '') === targetClean) {
              const item = m[k];
              const q = Number(item?.QUANTITY ?? item?.quantity ?? item?.COUNT ?? item?.count ?? item ?? 0);
              if (Number.isFinite(q) && q > 0) qty += q;
            }
          }
        }
      }
      if (qty === 0) {
        const coupons = pickArray(c, ['COUPONS', 'coupons']);
        for (const cp of coupons) {
          const name = String((cp && cp.name) || (cp && cp.NAME) || '').trim();
          if (name.toLowerCase().replace(/[\s_-]+/g, '') === targetClean) {
            const q = Number(cp.quantity || cp.QUANTITY || 0);
            if (Number.isFinite(q) && q > 0) qty += q;
          }
        }
      }
      return qty > 0 ? String(qty) : '';
    };

    const get500ml12Qty = (c) => {
      let qty = 0;
      const isMatch = (name) => {
        if (!name) return false;
        const clean = String(name).toLowerCase().replace(/[\s_-]+/g, '');
        return (clean.includes('500') && clean.includes('12')) || clean.includes('500ml(12pcs)') || clean.includes('500(12pcs)');
      };
      const maps = [c.PET_BOTTLE_PRODUCTS, c.petBottleProducts, c.PRODUCTS, c.products];
      for (const m of maps) {
        if (m && typeof m === 'object' && !Array.isArray(m)) {
          for (const k of Object.keys(m)) {
            if (isMatch(k) || (m[k] && isMatch(m[k].NAME || m[k].name || m[k].PRODUCT_NAME))) {
              const item = m[k];
              const q = Number(item?.QUANTITY ?? item?.quantity ?? item?.COUNT ?? item?.count ?? item?.FOC ?? item?.foc ?? item ?? 0);
              if (Number.isFinite(q) && q > 0) qty += q;
            }
          }
        }
      }
      if (qty === 0) {
        const prods = pickArray(c, ['PRODUCTS', 'products']);
        for (const p of prods) {
          const name = String((p && p.name) || (p && p.NAME) || '').trim();
          if (isMatch(name)) {
            const q = Number(p.quantity || p.QUANTITY || p.foc || 0);
            if (Number.isFinite(q) && q > 0) qty += q;
          }
        }
      }
      return qty > 0 ? String(qty) : '';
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

      return [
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
        getCouponQty(c, 'AA Coupon'),                                     // 27. AA Coupon
        getCouponQty(c, 'AB Coupon'),                                     // 28. AB Coupon
        get500ml12Qty(c),                                                 // 29. 500ml (12 Pcs)
      ];
    });

    sheet.addRows(rows, 'i');

    // ---- Data rows styling: Arial 10, dark grey #333333, striped #F9FAFB every second row ----
    const dataStartRow = 2;
    const dataEndRow = dataStartRow + rows.length - 1;
    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = sheet.getRow(r);
      const isStriped = (r - dataStartRow) % 2 === 1;
      const rowBg = isStriped ? 'FFF9FAFB' : 'FFFFFFFF';
      for (let c = 1; c <= headers.length; c++) {
        const cell = row.getCell(c);
        cell.font = { name: 'Arial', size: 10, color: { argb: 'FF333333' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
        cell.alignment = { vertical: 'middle' };
      }
    }

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || '').length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });

    headers.forEach((_, i) => {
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