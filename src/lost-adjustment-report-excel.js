const express = require('express');
const fetchLostAdjustmentReportBigQuery = require('./admin/fetchLostAdjustmentReportBigQuery');

const router = express.Router();

function fmtDateTime(value) {
  if (!value) return '';

  let d;
  if (typeof value === 'object') {
    if (value._seconds !== undefined) d = new Date(value._seconds * 1000);
    else if (value.seconds !== undefined) d = new Date(value.seconds * 1000);
    else if (typeof value.toDate === 'function') d = value.toDate();
    else d = new Date(value);
  } else if (typeof value === 'number') {
    d = new Date(value < 10000000000 ? value * 1000 : value);
  } else {
    d = new Date(value);
  }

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

// ---------------- PARSE LOST_PRODUCTS_NOT_GIVEN MAP INTO A LIST ----------------
function getLostProducts(hit) {
  const lostMap = hit.LOST_PRODUCTS_NOT_GIVEN || {};
  const products = [];

  for (const key of Object.keys(lostMap)) {
    const value = lostMap[key];

    if (value && typeof value === 'object') {
      const productName = value.PRODUCT_NAME?.toString() || value.name?.toString() || key;
      const quantity = Number(value.QUANTITY ?? value.quantity ?? 0);
      products.push({ productName, quantity });
    } else {
      products.push({ productName: key, quantity: Number(value ?? 0) });
    }
  }

  return products;
}

// ---------------- ASSIGN SERIAL NUMBERS ----------------
function assignLostSerialNumbers(list, start = 1) {
  list.forEach((item, i) => {
    item.serialNo = start + i;
  });
}

// ---------------- CSV CELL ESCAPER ----------------
function csvCell(value) {
  return String(value ?? '')
    .replace(/,/g, ';')
    .replace(/[\n\r]+/g, ' ');
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/lost-adjustment-report-csv-direct', async (req, res) => {
  try {
    const params = req.query;

    const bqResult = await fetchLostAdjustmentReportBigQuery({
      ...params,
      isExport: true,
    });

    const allHits = bqResult.data || [];
    assignLostSerialNumbers(allHits, 1);

    const headers = [
      'SL',
      'Date & Time',
      'Region',
      'Route',
      'Staff Type',
      'Staff Name',
      'Customer Name',
      'Customer Code/ID',
      'Phone Number',
      'Product',
      'Quantity',
    ];

    const lines = [];
    lines.push('Lost Adjustment Report');
    lines.push('');
    lines.push(headers.map(csvCell).join(','));

    allHits.forEach((item) => {
      const serial = item.serialNo;
      const dateTimeStr = fmtDateTime(pick(item, ['CREATED_AT', 'createdAt']));
      const region = pickStr(item, ['REGION', 'region']);
      const route = pickStr(item, ['ROUTE_NUMBER', 'route', 'ROUTE']);
      const staffType = pickStr(item, ['ADDED_ADMIN_TYPE', 'addedByType', 'STAFF_TYPE']);
      const staffName = pickStr(item, ['ADDED_BY_NAME', 'SALES_EXECUTIVE', 'salesExecutive', 'STAFF_NAME']);
      const customerName = pickStr(item, ['CUSTOMER_NAME', 'customerName']);
      const custCode = pick(item, ['CUSTOMER_CODE', 'customerCode']);
      const custId = pick(item, ['CUSTOMER_ID', 'objectID', 'id']);
      const customerCodeOrId = (custCode && String(custCode).trim() !== '' && String(custCode).trim() !== '-')
        ? String(custCode).trim()
        : (custId && String(custId).trim() !== '' && String(custId).trim() !== '-' ? String(custId).trim() : '-');
      const phoneNumber = pickStr(item, ['CUSTOMER_PHONE', 'phoneNumber']);

      const lostProducts = getLostProducts(item);

      if (lostProducts.length === 0) {
        lines.push([
          serial,
          dateTimeStr,
          region,
          route,
          staffType,
          staffName,
          customerName,
          customerCodeOrId,
          phoneNumber,
          '-',
          '-',
        ].map(csvCell).join(','));
      } else {
        lostProducts.forEach((p, i) => {
          lines.push([
            i === 0 ? serial : '',
            i === 0 ? dateTimeStr : '',
            i === 0 ? region : '',
            i === 0 ? route : '',
            i === 0 ? staffType : '',
            i === 0 ? staffName : '',
            i === 0 ? customerName : '',
            i === 0 ? customerCodeOrId : '',
            i === 0 ? phoneNumber : '',
            p.productName,
            p.quantity,
          ].map(csvCell).join(','));
        });
      }
    });

    const csvBody = lines.join('\n');
    const bom = '\uFEFF';
    const csvContent = bom + csvBody;

    const fileName = `Lost_Adjustment_Report_${Date.now()}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csvContent);
  } catch (err) {
    console.error('LOST ADJUSTMENT CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

module.exports = router;