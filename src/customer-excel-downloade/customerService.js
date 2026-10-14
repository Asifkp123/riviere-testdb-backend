// src/services/customerService.js
// ─────────────────────────────────────────────────────────────────────────────
// Direct port of the Dart fetchAllCustomersForExcel() function.
// Builds a Firestore query from filter params, fetches all matching docs,
// then applies in-memory text search.
// ─────────────────────────────────────────────────────────────────────────────

const { db } = require('../firebase');
const { CustomerReportModel } = require('./CustomerReportModel');
const { staffNameForCustomerReportFilter } = require('./staffHelper');
const { productNameForCustomerReportFilter } = require('./productHelper');

/**
 * Maps lowercase category strings to Firestore search keywords.
 * Extend this to match your app's customerStatusSearchMap.
 */
const customerStatusSearchMap = {
  // 'vip': ['vip customer', 'vip'],
};

/**
 * Fetch all customer documents matching the provided filter params.
 *
 * @param {Object} params
 * @param {string}   [params.fromWhere]
 * @param {string}   [params.fromPetBottle]
 * @param {string}   [params.fromPetBottleFoc]
 * @param {string}   [params.queryText]           - In-memory text search
 * @param {string}   [params.regionQuery]
 * @param {string}   [params.salesExecutiveQuery]
 * @param {string}   [params.customerTypeQuery]
 * @param {string}   [params.serviceDayQuery]
 * @param {string}   [params.statusQuery]
 * @param {string}   [params.routeNumber]
 * @param {string}   [params.dsrBottlesQuery]
 * @param {string}   [params.building]
 * @param {string}   [params.buildingNumber]
 * @param {string}   [params.location]
 * @param {string}   [params.salesManQuery]
 * @param {Date}     [params.fromDate]
 * @param {Date}     [params.toDate]
 * @param {string}   [params.foc]
 * @param {string}   [params.mFoc]
 * @param {string}   [params.staffId]
 * @param {string}   [params.productQuery]
 * @param {string}   [params.customerPrice]
 * @param {string}   [params.customerStatus]
 * @param {string}   [params.customerVatCategory]
 * @param {string}   [params.customerCategory]
 * @param {string}   [params.customerType]
 * @param {string}   [params.customerLocation]
 * @param {string}   [params.customerBuildingName]
 * @param {string}   [params.customerBuildingNumber]
 * @param {string}   [params.staffTypeQuery]
 * @returns {Promise<CustomerReportModel[]>}
 */
async function fetchAllCustomersForExcel(params = {}) {
  const {
    fromWhere,
    fromPetBottle,
    fromPetBottleFoc,
    queryText,
    regionQuery,
    salesExecutiveQuery,
    customerTypeQuery,
    serviceDayQuery,
    statusQuery,
    routeNumber,
    dsrBottlesQuery,
    building,
    buildingNumber,
    location,
    salesManQuery,
    fromDate,
    toDate,
    foc,
    mFoc,
    staffId,
    productQuery,
    customerPrice,
    customerStatus,
    customerVatCategory,
    customerCategory,
    customerType,
    customerLocation,
    customerBuildingName,
    customerBuildingNumber,
    staffTypeQuery,
  } = params;

  try {
    let query = db.collection('CUSTOMERS');

    // ── Status ──────────────────────────────────────────────────────────────
    if (statusQuery && statusQuery.trim() && statusQuery !== 'Status') {
      const trimmed = statusQuery.trim().toLowerCase();
      const mappedStatus =
        trimmed === 'active'   ? 'ACTIVE'   :
        trimmed === 'inactive' ? 'INACTIVE' :
        trimmed === 'onvacation' || trimmed === 'vacation' ? 'VACATION' :
        statusQuery.trim();
      query = query.where('CUSTOMER_STATUS', '==', mappedStatus);
    }

    // Override if customerStatus param also provided
    if (customerStatus && customerStatus.trim()) {
      query = query.where('CUSTOMER_STATUS', '==', customerStatus.trim());
    }

    // ── Customer Type / Category ─────────────────────────────────────────────
    if (customerTypeQuery && customerTypeQuery.trim() && customerTypeQuery !== 'Customer Type') {
      const trimmed = customerTypeQuery.trim().toLowerCase();
      const mappedType =
        trimmed === 'corporate customer' ? 'Corporate Customer' :
        trimmed === 'watch man' || trimmed === 'watchman' ? 'Watchman' :
        customerTypeQuery.trim();
      query = query.where('CUSTOMER_CATEGORY', '==', mappedType);
    }

    // ── Region ───────────────────────────────────────────────────────────────
    if (regionQuery && regionQuery.trim() &&
        regionQuery.trim() !== 'Region' && regionQuery.trim() !== 'All') {
      query = query.where('REGION', '==', regionQuery.trim());
    }

    // ── Route Number ─────────────────────────────────────────────────────────
    if (routeNumber && routeNumber.trim() && routeNumber !== 'Route') {
      query = query.where('ROUTE_NUMBER', '==', routeNumber.trim());
    }

    // ── Staff / Sales Executive / Sales Man ──────────────────────────────────
    let resolvedStaffName = null;
    if (staffId && staffId.trim()) {
      resolvedStaffName = staffNameForCustomerReportFilter(staffId);
    } else if (salesExecutiveQuery && salesExecutiveQuery.trim() && salesExecutiveQuery !== 'Sales Executive') {
      resolvedStaffName = staffNameForCustomerReportFilter(salesExecutiveQuery);
    } else if (salesManQuery && salesManQuery.trim() && salesManQuery !== 'Sales Man') {
      resolvedStaffName = staffNameForCustomerReportFilter(salesManQuery);
    }
    if (resolvedStaffName && resolvedStaffName.trim()) {
      query = query.where('ADDED_BY_NAME', '==', resolvedStaffName.trim());
    }

    // ── Service Day ──────────────────────────────────────────────────────────
    if (serviceDayQuery && String(serviceDayQuery).trim() && serviceDayQuery !== 'Service Day' && serviceDayQuery !== 'All') {
      const rawDays = Array.isArray(serviceDayQuery) ? serviceDayQuery : String(serviceDayQuery).split(',');
      const days = rawDays
        .map(d => String(d).trim())
        .filter(d => d && d !== 'All' && d !== 'Service Day');

      const normalizeDay = (d) => d ? d.charAt(0).toUpperCase() + d.slice(1).toLowerCase() : '';

      if (days.length === 1) {
        const day = normalizeDay(days[0]) || days[0];
        query = query.where('DELIVERY_DAY', 'array-contains', day);
      } else if (days.length > 1) {
        const targetDays = Array.from(new Set([
          ...days.map(d => normalizeDay(d) || d),
          ...days
        ])).slice(0, 30);
        query = query.where('DELIVERY_DAY', 'array-contains-any', targetDays);
      }
    }

    // ── DSR Bottles ──────────────────────────────────────────────────────────
    if (dsrBottlesQuery && dsrBottlesQuery.trim()) {
      const val = parseInt(dsrBottlesQuery.trim(), 10);
      if (!isNaN(val)) {
        query = query.where('DSR_BOTTLES', '==', val);
      }
    }

    // ── Staff Type ───────────────────────────────────────────────────────────
    if (staffTypeQuery && staffTypeQuery.trim() && staffTypeQuery !== 'Staff Type') {
      query = query.where('ADDED_ADMIN_TYPE', '==', staffTypeQuery.trim());
    }

    // ── Existing Customer ────────────────────────────────────────────────────
    if (fromWhere === 'Existing') {
      query = query
        .where('EXISTING_CUSTOMER', '==', 'YES')
        .where('CALL_TYPE', '==', 'EXISTING CUSTOMER');
    }

    // ── Pet Bottle ───────────────────────────────────────────────────────────
    if (fromPetBottle === 'Yes') {
      query = query.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
    }

    // ── Customer Type flags ──────────────────────────────────────────────────
    if (customerType === 'Pet Bottle Customer') {
      query = query.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
    } else if (customerType === 'Credit Customer') {
      query = query.where('CREDIT_CUSTOMER', '==', 'YES');
    } else if (customerType === 'One Time Customer') {
      query = query.where('ONE_TIME_CUSTOMER', '==', 'YES');
    }

    // ── Location ─────────────────────────────────────────────────────────────
    if (customerLocation && customerLocation.trim() &&
        customerLocation !== 'All' && customerLocation !== 'Location') {
      query = query.where('LOCATION', '==', customerLocation.trim());
    }

    // ── Customer Price ───────────────────────────────────────────────────────
    if (customerPrice && customerPrice.trim()) {
      const price = parseFloat(customerPrice.trim());
      if (!isNaN(price)) {
        query = query.where('CUSTOMER_PRICE', '==', price);
      }
    }

    // ── Building Name ────────────────────────────────────────────────────────
    if (building && building.trim() && building !== 'All' && building !== 'Building Name') {
      query = query.where('BUILDING_NAME', '==', building.trim());
    }

    // ── Building Number ──────────────────────────────────────────────────────
    if (buildingNumber && buildingNumber.trim() &&
        buildingNumber !== 'All' && buildingNumber !== 'Building Number') {
      query = query.where('BUILDING_NUMBER', '==', buildingNumber.trim());
    }

    // ── VAT Category ─────────────────────────────────────────────────────────
    if (customerVatCategory && customerVatCategory.trim()) {
      query = query.where('CUSTOMER_TAX_CATEGORY', '==', customerVatCategory.trim());
    }

    // ── Product ───────────────────────────────────────────────────────────────
    const productName = productNameForCustomerReportFilter(productQuery);
    if (productName) {
      query = query.where('PRODUCT_NAMES', 'array-contains', productName);
    }

    // ── NOTE: foc / mFoc / customerCategory / fromPetBottleFoc filters ──────
    // In the original Dart code these calls were missing `query =` so they had
    // no effect. They are preserved here as no-ops with a comment.
    // If you need them, assign: query = query.where(...)
    // e.g.:
    // if (fromPetBottleFoc && fromPetBottleFoc !== '') { ... }
    // if (foc && foc.trim()) { ... }
    // if (mFoc && mFoc.trim()) { ... }
    // if (customerCategory) { ... }

    // ── Date Range ───────────────────────────────────────────────────────────
    if (fromDate && toDate) {
      const fromMillis = new Date(
        fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate(),
        0, 0, 0
      ).getTime();
      const toMillis = new Date(
        toDate.getFullYear(), toDate.getMonth(), toDate.getDate(),
        23, 59, 59, 999
      ).getTime();
      query = query
        .where('ADDED_DATE', '>=', fromMillis)
        .where('ADDED_DATE', '<=', toMillis);
    }

    // ── Fetch ────────────────────────────────────────────────────────────────
    const snapshot = await query.get();
    console.log(`Firebase fetch => total docs: ${snapshot.docs.length}`);

    let customers = snapshot.docs.map(doc =>
      CustomerReportModel.fromMap(doc.data())
    );

    // ── In-memory: FOC / MFOC filters ──────────────────────────────────────
    if (foc && foc.trim()) {
      const f = foc.trim();
      if (f === 'FOC') {
        customers = customers.filter(c => Number(c.approvedFocBottles ?? 0) > 0);
      } else if (f !== 'All') {
        customers = customers.filter(c => String(c.approvedFocBottles ?? '') === f);
      }
    }
    if (mFoc && mFoc.trim()) {
      const m = mFoc.trim();
      if (m === 'MFOC') {
        customers = customers.filter(c => Number(c.approvedMarketingFocBottles ?? 0) > 0);
      } else if (m !== 'All') {
        customers = customers.filter(c => String(c.approvedMarketingFocBottles ?? '') === m);
      }
    }

    // ── In-memory: text search (queryText) ──────────────────────────────────
    if (queryText && queryText.trim()) {
      const q = queryText.trim().toLowerCase();
      customers = customers.filter(c =>
        (c.customerName?.toLowerCase().includes(q)) ||
        (c.customerId?.toLowerCase().includes(q)) ||
        (c.customerCode?.toLowerCase().includes(q)) ||
        (Array.isArray(c.customerPhoneNumbers)
          ? c.customerPhoneNumbers.map(String).join(',').toLowerCase().includes(q)
          : String(c.customerPhoneNumbers || '').toLowerCase().includes(q)) ||
        (String(c.customerPhone || '').toLowerCase().includes(q))
      );
    }

    // ── In-memory: Service Day list filter safeguard ───────────────────────
    if (serviceDayQuery && String(serviceDayQuery).trim() && serviceDayQuery !== 'Service Day' && serviceDayQuery !== 'All') {
      const rawDays = Array.isArray(serviceDayQuery) ? serviceDayQuery : String(serviceDayQuery).split(',');
      const selectedDays = rawDays
        .map(d => String(d).trim().toLowerCase())
        .filter(d => d && d !== 'all' && d !== 'service day');

      if (selectedDays.length > 0) {
        customers = customers.filter(c => {
          const days = Array.isArray(c.deliveryDay)
            ? c.deliveryDay.map(d => String(d).trim().toLowerCase())
            : (c.deliveryDay ? [String(c.deliveryDay).trim().toLowerCase()] : []);
          return days.some(d => selectedDays.includes(d));
        });
      }
    }

    console.log(`TOTAL CUSTOMERS FOR EXCEL => ${customers.length}`);
    return customers;

  } catch (e) {
    console.error('fetchAllCustomersForExcel error:', e);
    return [];
  }
}

module.exports = { fetchAllCustomersForExcel };
