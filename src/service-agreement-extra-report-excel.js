const express = require('express');
const algoliasearch = require('algoliasearch');

const router = express.Router();

// ---------------- ALGOLIA CLIENT ----------------
const client = algoliasearch(
  process.env.ALGOLIA_APP_ID,
  process.env.ALGOLIYA_AGREEMENT_API_KEY
);

const index = client.initIndex('service agreement advanced search');

// ---------------- DATE FORMAT HELPER ----------------
function fmtDateTime(millisOrDate) {
  if (!millisOrDate) return '';
  const d = new Date(millisOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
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
  return Number.isNaN(n) ? 0 : n;
}

// ---------------- BUILD ALGOLIA FILTER STRING ----------------
function buildFilters(params) {
  const {
    regionQuery,
    salesManQuery,
    customerTypeQuery,
    serviceDayQuery,
    productName,
    routeNumber,
    staffType,
    fromDate,
    toDate,
    serviceAgreementType,
  } = params;

  const filterableFields = {
    AGREEMENT_TYPE: (!serviceAgreementType || !serviceAgreementType.trim()) ? null : serviceAgreementType,
    ROUTE_NUMBER: (!routeNumber || routeNumber === 'Route') ? null : routeNumber,
    REGION: (!regionQuery || regionQuery === 'Region') ? null : regionQuery,
    ADDED_BY_NAME: (!salesManQuery || salesManQuery === 'Salesman') ? null : salesManQuery,
    CUSTOMER_CATEGORY: (!customerTypeQuery || customerTypeQuery === 'Customer Type') ? null : customerTypeQuery,
    DELIVERY_DAY: (!serviceDayQuery || serviceDayQuery === 'Service Day') ? null : serviceDayQuery,
    ADDED_ADMIN_TYPE: (!staffType || staffType === 'Staff Type') ? null : staffType,
    PRODUCT_IDS: (!productName || productName === 'Products') ? null : productName,
  };

  const filtersList = [];

  for (const [key, value] of Object.entries(filterableFields)) {
    if (value !== null && String(value).trim() !== '') {
      filtersList.push(`${key}:"${value}"`);
    }
  }

  // Date filter using ADDED_BY_DATE_MILLIS
  if (fromDate && toDate) {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const fromMillis = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0).getTime();
    const toMillis = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999).getTime();
    filtersList.push(`ADDED_BY_DATE_MILLIS >= ${fromMillis} AND ADDED_BY_DATE_MILLIS <= ${toMillis}`);
  }

  return filtersList.length ? filtersList.join(' AND ') : undefined;
}

// ---------------- FETCH ALL SERVICE AGREEMENTS (NO MANUAL PAGE LOOP) ----------------
// Uses Algolia's browseObjects, which streams every matching record
// internally — replaces the page++ / while(true) loop entirely.
async function fetchAllServiceAgreements(params) {
  const filters = buildFilters(params);
  const queryText = (params.queryText || '').trim();

  const hits = [];

  await index.browseObjects({
    query: queryText,
    filters,
    batch: (batchHits) => {
      hits.push(...batchHits);
    },
  });

  return hits;
}

// ---------------- PRODUCT QUANTITY HELPER ----------------
function getProductQuantity(item, productLabel) {
  if (productLabel === 'Five Gallon - Deposit') {
    return Number(pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE'])?.DEPOSIT ?? 0);
  }
  if (productLabel === 'Five Gallon - Facility') {
    return Number(pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE'])?.FACILITY ?? 0);
  }
  if (productLabel === 'Five Gallon - Sales') {
    return Number(pick(item, ['filledFiveGallonBottle', 'FILLED_FIVE_GALLON_BOTTLE']) ?? 0);
  }

  const products = pick(item, ['products', 'PRODUCTS']) || {};
  for (const key of Object.keys(products)) {
    const value = products[key];
    if (value && typeof value === 'object') {
      const name = value.NAME?.toString() || value.name?.toString() || key;
      if (name === productLabel) {
        return Number(value.QUANTITY ?? value.quantity ?? 0);
      }
    }
  }
  return 0;
}

// ---------------- UNIQUE PRODUCT NAMES (computed in one pass) ----------------
function getUniqueProductNames(list) {
  const productNames = new Set();

  for (const item of list) {
    const fiveGallon = pick(item, ['fiveGallonBottle', 'FIVE_GALLON_BOTTLE']) || {};
    if ((fiveGallon.DEPOSIT ?? 0) > 0) productNames.add('Five Gallon - Deposit');
    if ((fiveGallon.FACILITY ?? 0) > 0) productNames.add('Five Gallon - Facility');

    const filledFiveGallon = Number(pick(item, ['filledFiveGallonBottle', 'FILLED_FIVE_GALLON_BOTTLE']) ?? 0);
    if (filledFiveGallon > 0) productNames.add('Five Gallon - Sales');

    const products = pick(item, ['products', 'PRODUCTS']);
    if (products) {
      for (const key of Object.keys(products)) {
        const value = products[key];
        if (value && typeof value === 'object') {
          const name = value.NAME?.toString() || value.name?.toString() || key;
          const quantity = value.QUANTITY ?? value.quantity ?? 0;
          if (quantity > 0) productNames.add(name);
        }
      }
    }
  }

  return Array.from(productNames).sort();
}

// ---------------- CSV CELL ESCAPER ----------------
function csvCell(value) {
  return String(value ?? '')
    .replace(/,/g, ';')
    .replace(/[\n\r]+/g, ' ');
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/service-agreement-extra-csv-direct', async (req, res) => {
  try {
    const params = req.query;

    const exportData = await fetchAllServiceAgreements(params);
    const uniqueProducts = getUniqueProductNames(exportData);

    const headers = [
      'Sl',
      'Region',
      'Route',
      'Extra bottles',
      'Date & Time',
      'Staff',
      'Staff Type',
      'Customer Type',
      'Customer Name',
      'Customer ID',
      'Phone Number',
      'Email',
      'Service Day',
      'DSR Bottles',
      'Address',
      'Building Name',
      'Building Number',
      'Floor',
      'Room Number',
      ...uniqueProducts,
    ];

    const lines = [];
    lines.push('Service Agreement Report');
    lines.push('Agreement Type: Extra');
    lines.push('');
    lines.push(headers.map(csvCell).join(','));

    exportData.forEach((settlement, i) => {
      const addedByDate = pick(settlement, ['addedByDateString', 'addedByDate', 'ADDED_BY_DATE_MILLIS']);
      const dateTimeStr = typeof addedByDate === 'string' && Number.isNaN(Number(addedByDate))
        ? addedByDate
        : fmtDateTime(addedByDate);

      const extraDeposit = pickNum(settlement, ['extraDeposit', 'EXTRA_DEPOSIT']);
      const extraFacility = pickNum(settlement, ['extraFacility', 'EXTRA_FACILITY']);
      const extraBottlesText = String(extraDeposit + extraFacility);

      const row = [
        String(i + 1),
        pickStr(settlement, ['region', 'REGION']),
        pickStr(settlement, ['route', 'ROUTE_NUMBER']),
        extraBottlesText,
        dateTimeStr,
        pickStr(settlement, ['addedByName', 'ADDED_BY_NAME']),
        pickStr(settlement, ['addedByType', 'ADDED_ADMIN_TYPE']),
        pickStr(settlement, ['customerType', 'CUSTOMER_CATEGORY']),
        pickStr(settlement, ['customerName', 'CUSTOMER_NAME']),
        pickStr(settlement, ['customerId', 'CUSTOMER_ID', 'objectID']),
        pickStr(settlement, ['customerPhone', 'CUSTOMER_PHONE']),
        pickStr(settlement, ['customerEmail', 'CUSTOMER_EMAIL']),
        pickStr(settlement, ['serviceDay', 'DELIVERY_DAY']),
        pickStr(settlement, ['dsrBottle', 'DSR_BOTTLES']),
        pickStr(settlement, ['streetName', 'ADDRESS']),
        pickStr(settlement, ['buildingName', 'BUILDING_NAME']),
        pickStr(settlement, ['buildingNumber', 'BUILDING_NUMBER']),
        pickStr(settlement, ['floorNumber', 'FLOOR']),
        pickStr(settlement, ['roomNumber', 'ROOM_NUMBER']),
        ...uniqueProducts.map((p) => String(getProductQuantity(settlement, p))),
      ];

      lines.push(row.map(csvCell).join(','));
    });

    const csvBody = lines.join('\n');
    const bom = '\uFEFF'; // UTF-8 BOM so Excel reads it correctly
    const csvContent = bom + csvBody;

    const fileName = `service_agreement_extra_${fmtDateTime(new Date()).replace(/[/: ]/g, '').slice(0, 12)}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csvContent);
  } catch (err) {
    console.error('SERVICE AGREEMENT EXTRA CSV DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate CSV report', details: err.message });
  }
});

module.exports = router;