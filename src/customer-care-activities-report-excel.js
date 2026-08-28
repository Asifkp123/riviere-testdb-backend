const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin');

const router = express.Router();
const db = admin.firestore();
const COLLECTION_NAME = 'CUSTOMER_CARE_LOGS';

// ---------------- EXCEL COLUMN NAME HELPER ----------------
function getExcelColumnName(index) {
  let columnName = '';
  let tempIndex = index;
  while (tempIndex > 0) {
    const remainder = (tempIndex - 1) % 26;
    columnName = String.fromCharCode(65 + remainder) + columnName;
    tempIndex = Math.floor((tempIndex - 1) / 26);
  }
  return columnName;
}

// ---------------- DATE & VALUE HELPERS ----------------
function parseDate(dateLike) {
  if (!dateLike) return null;
  if (dateLike instanceof Date) return dateLike;
  if (typeof dateLike.toDate === 'function') return dateLike.toDate();
  if (typeof dateLike === 'object' && (dateLike._seconds !== undefined || dateLike.seconds !== undefined)) {
    const s = dateLike._seconds !== undefined ? dateLike._seconds : dateLike.seconds;
    const ns = dateLike._nanoseconds !== undefined ? dateLike._nanoseconds : (dateLike.nanoseconds || 0);
    return new Date(s * 1000 + ns / 1000000);
  }
  if (typeof dateLike === 'string') {
    const trimmed = dateLike.trim();
    if (!trimmed || trimmed === 'null' || trimmed === '-') return null;
    const isoDate = new Date(trimmed);
    if (!isNaN(isoDate.getTime())) return isoDate;

    // Try dd-MM-yyyy or dd/MM/yyyy
    const parts = trimmed.split(/[-/]/);
    if (parts.length === 3) {
      const d = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      let y = parseInt(parts[2], 10);
      if (y < 100) y += 2000;
      const parsed = new Date(y, m, d);
      if (!isNaN(parsed.getTime())) return parsed;
    }
  }
  return null;
}

function formatDate(dateLike) {
  const d = parseDate(dateLike);
  if (!d) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function formatTime(timeVal, dateFallback) {
  if (timeVal && typeof timeVal === 'string' && timeVal.trim() && timeVal !== 'null' && timeVal !== '-') {
    const trimmed = timeVal.trim();
    try {
      const parsedTime = new Date(`2000-01-01T${trimmed.includes(' ') ? trimmed.split(' ')[0] : trimmed}`);
      if (!isNaN(parsedTime.getTime())) {
        let hours = parsedTime.getHours();
        const minutes = String(parsedTime.getMinutes()).padStart(2, '0');
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        return `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
      }
    } catch (_) {}
    return trimmed;
  }
  const d = parseDate(dateFallback);
  if (d) {
    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
  }
  return '-';
}

function getAgentName(c) {
  const name =
    c.ADDED_BY_NAME ||
    c.AGENT_NAME ||
    c.agentName ||
    c.STAFF_NAME ||
    c.CALL_ATTENDED_BY ||
    c.CUSTOMER_CARE_AGENT ||
    c.ATTENDED_BY;
  if (!name || name === 'null' || name === '-') return '-';
  return String(name).trim();
}

function getCustomerPhone(c) {
  if (Array.isArray(c.CUSTOMER_PHONE_NUMBERS) && c.CUSTOMER_PHONE_NUMBERS.length > 0) {
    return String(c.CUSTOMER_PHONE_NUMBERS[0]);
  }
  if (c.CUSTOMER_PHONE && c.CUSTOMER_PHONE !== 'null') {
    return String(c.CUSTOMER_PHONE);
  }
  if (c.customerPhoneNumber) {
    if (Array.isArray(c.customerPhoneNumber) && c.customerPhoneNumber.length > 0) {
      return String(c.customerPhoneNumber[0]);
    }
    return String(c.customerPhoneNumber);
  }
  return '-';
}

function getServiceDay(c) {
  const day = c.DELIVERY_DAY || c.CUSTOMER_DELIVERY_DAY || c.SERVICE_DAY || c.deliveryDay;
  if (Array.isArray(day)) {
    return day.join(', ');
  }
  if (day && day !== 'null') return String(day);
  return '-';
}

function getAssignedToDisplay(c) {
  if (c.ASSIGNED_TO && c.ASSIGNED_TO.toString().trim() === 'Customer Care') {
    return 'Customer Care';
  }
  if (Array.isArray(c.ASSIGNED_EXECUTIVE_STAFF_NAME) && c.ASSIGNED_EXECUTIVE_STAFF_NAME.length > 0) {
    const val = c.ASSIGNED_EXECUTIVE_STAFF_NAME.filter((n) => n && n !== '-').join(', ');
    if (val) return val;
  }
  if (Array.isArray(c.ASSIGNED_STAFF_NAME) && c.ASSIGNED_STAFF_NAME.length > 0) {
    const val = c.ASSIGNED_STAFF_NAME.filter((n) => n && n !== '-').join(', ');
    if (val) return val;
  }
  if (c.ASSIGNED_ROUTE && c.ASSIGNED_ROUTE !== '-' && c.ASSIGNED_ROUTE !== 'null') {
    return String(c.ASSIGNED_ROUTE);
  }
  if (c.ASSIGNED_TO && c.ASSIGNED_TO !== '-' && c.ASSIGNED_TO !== 'null') {
    return String(c.ASSIGNED_TO);
  }
  if (c.ROLE && c.ROLE !== '-' && c.ROLE !== 'null') {
    return String(c.ROLE);
  }
  if (c.ATTENDED_BY && c.ATTENDED_BY !== '-' && c.ATTENDED_BY !== 'null') {
    return String(c.ATTENDED_BY);
  }
  return '-';
}

function getProductsAndQuantities(c) {
  const productNames = [];
  const quantities = [];

  // Check productModel / products array
  const products = c.PRODUCT_MODEL || c.ORDERED_PRODUCTS || c.PRODUCTS || c.products;
  if (Array.isArray(products)) {
    products.forEach((p) => {
      const name = p.productName || p.PRODUCT_NAME || p.name || '';
      const qty = p.quantity !== undefined ? p.quantity : (p.QUANTITY !== undefined ? p.QUANTITY : 0);
      if (name && Number(qty) > 0) {
        productNames.push(name);
        quantities.push(String(qty));
      }
    });
  } else if (products && typeof products === 'object') {
    Object.entries(products).forEach(([key, val]) => {
      if (val && typeof val === 'object') {
        const name = val.productName || val.name || key;
        const qty = val.quantity || val.return || val.QUANTITY || 0;
        if (Number(qty) > 0) {
          productNames.push(name);
          quantities.push(String(qty));
        }
      }
    });
  }

  // 5 Gallon
  if (c.FIVE_GALLON_COUNT && Number(c.FIVE_GALLON_COUNT) > 0) {
    productNames.push('5 Gallon Bottle');
    quantities.push(String(c.FIVE_GALLON_COUNT));
  } else if (c.fiveGallon && Number(c.fiveGallon) > 0) {
    productNames.push('5 Gallon Bottle');
    quantities.push(String(c.fiveGallon));
  }

  // Check PRODUCT_RETURN_DATA
  const retData = c.PRODUCT_RETURN_DATA || c.productReturnData;
  if (retData && typeof retData === 'object') {
    if (retData.fiveGallonBottle && retData.fiveGallonBottle.return > 0) {
      productNames.push('5 Gallon Bottle');
      quantities.push(String(retData.fiveGallonBottle.return));
    }
    if (retData.products && typeof retData.products === 'object') {
      Object.entries(retData.products).forEach(([pName, pData]) => {
        if (pData && pData.return > 0) {
          productNames.push(pName);
          quantities.push(String(pData.return));
        }
      });
    }
  }

  return {
    products: productNames.length > 0 ? productNames.join('\n') : (c.PRODUCTS_DESCRIPTION || '-'),
    quantities: quantities.length > 0 ? quantities.join('\n') : '-',
  };
}

function getStatusForDoc(c) {
  const callType = (c.CALL_TYPE || '').toUpperCase();
  switch (callType) {
    case 'PHONEORDER':
      return c.PHONE_ORDER_STATUS || c.PHONE_ORDER_DELIVERY_STATUS || c.CALLED_STATUS || 'Pending';
    case 'TICKET':
      return c.CALL_TYPE_STATUS || c.COMPLAINT_STATUS || c.CALLED_STATUS || 'Pending';
    case 'OTHERCALL':
      return c.CALL_TYPE_STATUS || c.CALLED_STATUS || 'Pending';
    case 'SHIFT_LOCATION':
      return c.SHIFTED_STATUS || c.CALLED_STATUS || 'Pending';
    case 'NEW CUSTOMER':
    case 'SERVICE_REQUEST':
    case 'NEW_CONNECTION':
      return c.CUSTOMER_STATUS || c.CALLED_STATUS || 'Pending';
    case 'PRODUCT RETURN':
      return c.RETURN_STATUS || c.CALLED_STATUS || 'Pending';
    case 'MARK VACATION':
      return c.VACATION_STATUS || 'ON_VACATION';
    default:
      return c.CALL_TYPE_STATUS || c.CALLED_STATUS || c.STATUS || 'Pending';
  }
}

// ---------------- FREE-TEXT FILTER ----------------
function matchesFreeText(data, docId, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  const name = String(data.CUSTOMER_NAME || data.customerName || '').toLowerCase();
  const id = String(data.CUSTOMER_ID || data.customerId || docId || '').toLowerCase();
  const code = String(data.CUSTOMER_CODE || data.customerCode || '').toLowerCase();
  const phone = getCustomerPhone(data).toLowerCase();
  const building = String(data.BUILDING_NAME || data.customerBuildingName || '').toLowerCase();
  const orderNum = String(data.ORDER_NUMBER || '').toLowerCase();

  return (
    name.includes(needle) ||
    id.includes(needle) ||
    code.includes(needle) ||
    phone.includes(needle) ||
    building.includes(needle) ||
    orderNum.includes(needle)
  );
}

// ---------------- DATA FETCHER (ALL ROWS MATCHING FILTERS) ----------------
async function fetchAllActivitiesForExcel(params) {
  const {
    callType,
    regionQuery,
    routeQuery,
    statusQuery,
    channelQuery,
    acknowledgementQuery,
    addedByQuery,
    productIdQuery,
    complaintTypeQuery,
    queryText,
    fromDate,
    toDate,
  } = params;

  const resolvedCallType = (callType || 'ALL').trim().toUpperCase();
  const fromD = fromDate ? parseDate(fromDate) : null;
  const toD = toDate ? parseDate(toDate) : null;
  const q = (queryText || '').trim();

  let baseRef = db.collection(COLLECTION_NAME);

  if (resolvedCallType !== 'ALL' && resolvedCallType !== 'ALL ACTIVITIES') {
    if (resolvedCallType === 'MARK VACATION' || resolvedCallType === 'ON VACATION') {
      baseRef = baseRef
        .where('CALL_TYPE', '==', 'MARK VACATION')
        .where('VACATION_STATUS', '==', 'ON_VACATION');
    } else {
      baseRef = baseRef.where('CALL_TYPE', '==', resolvedCallType);
    }
  }

  if (regionQuery && regionQuery !== 'Select Region' && regionQuery !== 'Region' && regionQuery !== 'All') {
    baseRef = baseRef.where('REGION', '==', regionQuery);
  }

  if (channelQuery && channelQuery !== 'Channel' && channelQuery !== 'All') {
    baseRef = baseRef.where('SELECTED_CHANNEL', '==', channelQuery);
  }

  if (addedByQuery && addedByQuery !== 'Added By' && addedByQuery !== 'All') {
    baseRef = baseRef.where('ADDED_BY_NAME', '==', addedByQuery);
  }

  if (routeQuery && routeQuery !== 'Select Route' && routeQuery !== 'Route' && routeQuery !== 'All') {
    if (resolvedCallType === 'SHIFT_LOCATION') {
      baseRef = baseRef.where('SHIFTED_ROUTE', '==', routeQuery);
    } else {
      baseRef = baseRef.where('ROUTE_NUMBER', '==', routeQuery);
    }
  }

  if (productIdQuery && productIdQuery !== 'Product' && productIdQuery !== 'All') {
    baseRef = baseRef.where('PRODUCTS_IDS', 'array-contains', productIdQuery);
  }

  if (complaintTypeQuery && complaintTypeQuery !== 'Complaint' && complaintTypeQuery !== 'All') {
    baseRef = baseRef.where('MAIN_ISSUE_ID', '==', complaintTypeQuery);
  }

  // If date filters apply and callType != SHIFT_LOCATION
  if (fromD && toD && resolvedCallType !== 'SHIFT_LOCATION') {
    const fromTimestamp = admin.firestore.Timestamp.fromDate(fromD);
    const endOfDay = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59, 999);
    const toTimestamp = admin.firestore.Timestamp.fromDate(endOfDay);
    baseRef = baseRef.where('EFFECTIVE_DATE', '>=', fromTimestamp).where('EFFECTIVE_DATE', '<=', toTimestamp);
  }

  const BATCH_SIZE = 500;
  const MAX_BATCHES = 400; // up to 200,000 documents

  let query = baseRef.orderBy('EFFECTIVE_DATE', 'desc');
  let list = [];
  let lastDoc = null;
  let batchesTried = 0;

  while (true) {
    if (batchesTried >= MAX_BATCHES) {
      console.warn(`[customer-care-activities-report] Hit safety batch cap (${MAX_BATCHES})`);
      break;
    }
    batchesTried++;

    let batchQuery = query.limit(BATCH_SIZE);
    if (lastDoc) batchQuery = batchQuery.startAfter(lastDoc);

    let snapshot;
    try {
      snapshot = await batchQuery.get();
    } catch (err) {
      console.error('[customer-care-activities-report] Batch query error, trying without order:', err.message);
      // Fallback query if composite index on EFFECTIVE_DATE is missing with multiple filters
      try {
        let fallbackQuery = baseRef.limit(BATCH_SIZE);
        if (lastDoc) fallbackQuery = fallbackQuery.startAfter(lastDoc);
        snapshot = await fallbackQuery.get();
      } catch (innerErr) {
        console.error('[customer-care-activities-report] Fallback error:', innerErr.message);
        throw innerErr;
      }
    }

    if (snapshot.empty) break;
    lastDoc = snapshot.docs[snapshot.docs.length - 1];

    snapshot.forEach((doc) => {
      const data = doc.data();

      // SHIFT_LOCATION custom date matching (checks EFFECTIVE_DATE or RESCHEDULED_DATE)
      if (resolvedCallType === 'SHIFT_LOCATION' && (fromD || toD)) {
        const effDate = parseDate(data.EFFECTIVE_DATE);
        const reschedDate = parseDate(data.RESCHEDULED_DATE);
        let matchFrom = true;
        let matchTo = true;

        if (fromD) {
          const effMatch = effDate && effDate >= fromD;
          const reschedMatch = reschedDate && reschedDate >= fromD;
          matchFrom = effMatch || reschedMatch;
        }
        if (toD) {
          const endOfDay = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59, 999);
          const effMatch = effDate && effDate <= endOfDay;
          const reschedMatch = reschedDate && reschedDate <= endOfDay;
          matchTo = effMatch || reschedMatch;
        }
        if (!matchFrom || !matchTo) return;
      }

      // Status Filter
      if (statusQuery && statusQuery !== 'Status' && statusQuery !== 'All') {
        const normStatus = statusQuery.toUpperCase();
        const docStatus = getStatusForDoc(data).toUpperCase();
        if (docStatus !== normStatus) return;
      }

      // Acknowledgement Filter
      if (acknowledgementQuery && acknowledgementQuery !== 'Acknowledgement' && acknowledgementQuery !== 'All') {
        const ack = (data.ACKNOWLEDGMENT_STATUS || 'PENDING').toUpperCase();
        if (ack !== acknowledgementQuery.toUpperCase()) return;
      }

      // Free-text query
      if (q && !matchesFreeText(data, doc.id, q)) return;

      list.push({ ...data, objectID: doc.id, _id: doc.id });
    });

    if (snapshot.docs.length < BATCH_SIZE) break;
  }

  console.log(`[customer-care-activities-report] Total matched records fetched: ${list.length}`);
  return list;
}

// ---------------- MAIN EXCEL GENERATION ENDPOINT ----------------
router.get('/excel-direct', async (req, res) => {
  try {
    const params = req.query;
    const resolvedType = (params.callType || 'ALL').trim().toUpperCase();

    const excelDataList = await fetchAllActivitiesForExcel(params);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Riviere Customer Care';
    workbook.created = new Date();

    const sheetName = resolvedType.length > 30 ? resolvedType.substring(0, 30) : resolvedType;
    const sheet = workbook.addWorksheet(sheetName);

    // Define Header Configurations matching Dart callTypeConfigurations exactly
    const configurations = {
      ALL: {
        title: 'All Activities Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Service Day',
          'Date',
          'Time',
          'Effective Date',
          'Customer Message',
          'Call Type',
          'Assigned To',
          'Status',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || c.CUSTOMER_TYPE || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getServiceDay(c),
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE || c.SHIFTING_DATE),
          c.CUSTOMER_MESSAGE || '-',
          c.CALL_TYPE || '-',
          getAssignedToDisplay(c),
          getStatusForDoc(c),
        ],
      },
      TICKET: {
        title: 'Tickets Raised Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'Building Name',
          'Floor Number',
          'Room Number',
          'Ticket Raised Date',
          'Ticket Raised Time',
          'Effective Date',
          'Complaint Category',
          'Complaint Type',
          'Category of Issue',
          'Complaint Brief',
          'Assigned To',
          'Follow Up By',
          'Called By',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          c.MAIN_ISSUE || c.mainIssue || '-',
          c.SUB_ISSUE || c.subIssue || '-',
          c.SUB_DETAIL_ISSUE || c.subDetailIssue || '-',
          c.COMPLAINT_BRIEF || c.complaintBrief || c.ISSUE || '-',
          getAssignedToDisplay(c),
          c.ATTENDED_BY || c.attentingBy || '-',
          c.CALLED_BY || c.calledBy || '-',
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      'MARK VACATION': {
        title: 'On Vacation Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'Date',
          'Time',
          'Effective Date',
          'Vacation Start Date',
          'Vacation End Date',
          'Next Delivery Date',
          'Assigned To',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          formatDate(c.VACATION_FROM),
          formatDate(c.VACATION_TO),
          formatDate(c.VACATION_NEXT_DELIVERY_DATE),
          getAssignedToDisplay(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      OTHERCALL: {
        title: 'Other Calls Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'Date',
          'Time',
          'Effective Date',
          'Follow up By',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          c.ATTENDED_BY || c.attentingBy || '-',
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      'NEW CUSTOMER': {
        title: 'New Customer Report',
        headers: [
          'Sl. No',
          'Agent Name',
          'Region',
          'Route',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'DSR Bottles',
          'Address',
          'Building Name',
          'Floor',
          'Room No',
          'Date Of Enquiry',
          'Follow Up Date',
          'Effective Date',
          '5 Gallon Water',
          'Mini dispenser',
          'Assigned To',
          'Follow up by',
          'Customer Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          getAgentName(c),
          c.REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.DSR_BOTTLES || 0,
          [c.STREET_NAME, c.MAIN_ROAD, c.LAND_MARK].filter(Boolean).join(', ') || '-',
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.CREATED_AT || c.DATE),
          formatDate(c.DELIVERY_DATE || c.FOLLOW_UP_DATE),
          formatDate(c.EFFECTIVE_DATE),
          c.FIVE_GALLON_COUNT || c.fiveGallon || '0',
          c.MINI_DISPENSER_COUNT || c.minidispenser || '0',
          getAssignedToDisplay(c),
          c.ATTENDED_BY || c.attentingBy || '-',
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      SHIFT_LOCATION: {
        title: 'Location Shifted Report',
        headers: [
          'Sl. No',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'DSR Bottles',
          'Previous Region',
          'Previous Route',
          'Previous Building',
          'Previous Floor',
          'Previous Room',
          'Date',
          'Time',
          'Effective Date',
          'Shifted Region',
          'Shifted Route',
          'Location',
          'Shifted Building',
          'Shifted Floor',
          'Shifted Room',
          'Assigned To',
          'Customer Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.DSR_IN_SHIFT || c.dsrShift || '0',
          c.REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE || c.SHIFTING_DATE),
          c.SHIFTED_REGION || '-',
          c.SHIFTED_ROUTE || '-',
          c.LOCATION || c.SHIFTING_LOCATION || '-',
          c.SHIFTED_BUILDING_NAME || '-',
          c.SHIFTED_FLOOR || '-',
          c.SHIFTED_ROOM_NUMBER || '-',
          getAssignedToDisplay(c),
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      PHONEORDER: {
        title: 'Phone Orders Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'DSR Bottles',
          'Building Name',
          'Floor Number',
          'Room Number',
          'Products',
          'Quantity',
          'Payment Type',
          'Urgent Order',
          'Date of Order',
          'Time of Order',
          'Effective Date',
          'Assigned To',
          'Accepted By',
          'Date of Delivery',
          'Time of Delivery',
          'Delivered By',
          'Remarks',
          'Delivery Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => {
          const prodInfo = getProductsAndQuantities(c);
          return [
            idx + 1,
            c.REGION || c.CUSTOMER_REGION || '-',
            c.ROUTE_NUMBER || c.ROUTE || '-',
            getAgentName(c),
            c.CUSTOMER_CATEGORY || '-',
            c.CUSTOMER_NAME || '-',
            c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
            getCustomerPhone(c),
            getServiceDay(c),
            c.DSR_BOTTLES || '0',
            c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
            c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
            c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
            prodInfo.products,
            prodInfo.quantities,
            c.PAYMENT_TYPE || '-',
            c.URGENT_ORDER ? 'YES' : 'NO',
            formatDate(c.DATE || c.CREATED_AT),
            formatTime(c.TIME, c.CREATED_AT),
            formatDate(c.EFFECTIVE_DATE),
            getAssignedToDisplay(c),
            c.ACKNOWLEDGED_BY || c.acknowledgedBy || '-',
            formatDate(c.PHONE_ORDER_DELIVERY_DATE || c.DELIVERY_DATE),
            c.DELIVERY_TIME || c.deliveryTime || '-',
            c.COMPLETED_BY || c.completedBy || '-',
            c.REMARKS || c.remark || '-',
            getStatusForDoc(c),
            c.CUSTOMER_MESSAGE || '-',
          ];
        },
      },
      'PRODUCT RETURN': {
        title: 'Product Return Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'DSR Bottles',
          'Building Name',
          'Floor Number',
          'Room Number',
          'Payment Type',
          'Urgent Order',
          'Date of Order',
          'Time of Order',
          'Effective Date',
          'Assigned To',
          'Date of Delivery',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.DSR_BOTTLES || '0',
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          c.PAYMENT_TYPE || '-',
          c.URGENT_ORDER ? 'YES' : 'NO',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          getAssignedToDisplay(c),
          formatDate(c.PHONE_ORDER_DELIVERY_DATE || c.DELIVERY_DATE || c.RETURN_DATE),
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      SERVICE_REQUEST: {
        title: 'Service Request Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'Building Name',
          'Floor Number',
          'Room Number',
          'Requested Date',
          'Requested Time',
          'Effective Date',
          'Complaint Category',
          'Complaint',
          'Assigned To',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          c.MAIN_ISSUE || c.mainIssue || '-',
          c.COMPLAINT_BRIEF || c.complaintBrief || c.ISSUE || '-',
          getAssignedToDisplay(c),
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      NEW_CONNECTION: {
        title: 'New Connection Report',
        headers: [
          'Sl. No',
          'Region',
          'Route',
          'Agent Name',
          'Customer Type',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'New Region',
          'New Route',
          'New Customer Type',
          'New Customer Name',
          'Service Day',
          'New Building Name',
          'Floor Number',
          'Room Number',
          'Date',
          'Time',
          'Effective Date',
          'Assigned To',
          'Follow up By',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          c.REGION || c.CUSTOMER_REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          getAgentName(c),
          c.CUSTOMER_CATEGORY || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          c.ADDED_BY_REGION || c.newRegion || '-',
          c.ADDED_BY_ROUTE || c.newRoute || '-',
          c.ADDED_BY_CUSTOMER_TYPE || c.newCustomerCategory || '-',
          c.ADDED_BY_CUSTOMER_NAME || c.newCustomerName || '-',
          getServiceDay(c),
          c.ADDED_BY_BUILDING_NAME || c.newBuildingName || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          getAssignedToDisplay(c),
          c.ATTENDED_BY || c.attentingBy || '-',
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
      'EXISTING CUSTOMER': {
        title: 'Existing Customer Report',
        headers: [
          'Sl. No',
          'Agent Name',
          'Region',
          'Route',
          'Customer Name',
          'Customer Code',
          'Mobile Number',
          'Service Day',
          'DSR Bottles',
          'Building Name',
          'Floor Number',
          'Room Number',
          'Date',
          'Time',
          'Effective Date',
          'Assigned To',
          'Follow up by',
          'Status',
          'Customer Message',
        ],
        mapRow: (c, idx) => [
          idx + 1,
          getAgentName(c),
          c.REGION || '-',
          c.ROUTE_NUMBER || c.ROUTE || '-',
          c.CUSTOMER_NAME || '-',
          c.CUSTOMER_CODE || c.CUSTOMER_ID || '-',
          getCustomerPhone(c),
          getServiceDay(c),
          c.DSR_BOTTLES || 0,
          c.BUILDING_NAME || c.CUSTOMER_BUILDING_NAME || '-',
          c.FLOOR || c.CUSTOMER_FLOOR_NO || '-',
          c.ROOM_NUMBER || c.CUSTOMER_ROOM_NO || '-',
          formatDate(c.DATE || c.CREATED_AT),
          formatTime(c.TIME, c.CREATED_AT),
          formatDate(c.EFFECTIVE_DATE),
          getAssignedToDisplay(c),
          c.ATTENDED_BY || c.attentingBy || '-',
          getStatusForDoc(c),
          c.CUSTOMER_MESSAGE || '-',
        ],
      },
    };

    const config = configurations[resolvedType] || configurations.ALL;
    const headers = config.headers;
    const lastCol = getExcelColumnName(headers.length);

    // Row 1: Merged Title
    sheet.mergeCells(`A1:${lastCol}1`);
    const titleCell = sheet.getCell('A1');
    titleCell.value = `${config.title} (${excelDataList.length} records)`;
    titleCell.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    titleCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F4E78' },
    };
    sheet.getRow(1).height = 35;

    // Row 2: Headers
    const headerRow = sheet.getRow(2);
    headers.forEach((headerText, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = headerText;
      cell.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2F5597' },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      };
    });
    headerRow.height = 28;

    // Data Rows
    excelDataList.forEach((item, idx) => {
      const rowValues = config.mapRow(item, idx);
      const row = sheet.addRow(rowValues);
      row.height = 24;

      const isEven = idx % 2 === 0;
      const bgArgb = isEven ? 'FFFFFFFF' : 'FFF9FBFD';

      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.alignment = {
          vertical: 'middle',
          horizontal: colNumber === 1 ? 'center' : 'left',
          wrapText: true,
        };
        cell.font = { size: 10 };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: bgArgb },
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          right: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        };
      });
    });

    // Auto Column Widths
    sheet.columns.forEach((column) => {
      let maxLen = 15;
      column.eachCell({ includeEmpty: true }, (cell, rowNumber) => {
        if (rowNumber > 1) {
          const valStr = cell.value ? String(cell.value) : '';
          const lines = valStr.split('\n');
          lines.forEach((line) => {
            if (line.length > maxLen) maxLen = line.length;
          });
        }
      });
      column.width = Math.min(Math.max(maxLen + 4, 15), 45);
    });

    // Freeze header rows
    sheet.views = [{ state: 'frozen', ySplit: 2 }];

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `${resolvedType}_Activities_Report_${Date.now()}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.status(200).send(buffer);
  } catch (err) {
    console.error('CUSTOMER CARE ACTIVITIES REPORT EXCEL ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;
