const express = require('express');
const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const router = express.Router();
const db = admin.firestore();

// ---------------- HELPER FUNCTIONS ----------------
function formatFileName(prefix, type, status) {
  const cleanType = String(type || '').toLowerCase().replace('petbottle', 'pet_bottle');
  const cleanStatus = String(status || '').toLowerCase();
  return `${prefix}_${cleanType}_${cleanStatus}.xlsx`;
}

function parseDate(val) {
  if (!val) return null;
  if (val.toDate && typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (typeof val === 'number') {
    return new Date(val);
  }
  if (typeof val === 'string') {
    if (/^\d+$/.test(val)) return new Date(parseInt(val, 10));
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (val instanceof Date) return val;
  return null;
}

function formatDate(val) {
  const d = parseDate(val);
  if (!d) return val ? String(val) : '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

function formatDateTime(val) {
  const d = parseDate(val);
  if (!d) return val ? String(val) : '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  let hour = d.getHours();
  const period = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  const hourStr = String(hour).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hourStr}:${minute} ${period}`;
}

function extractFirstNonEmpty(values) {
  for (const v of values) {
    if (v !== undefined && v !== null) {
      const str = String(v).trim();
      if (str && str !== 'null' && str !== 'undefined') {
        return str;
      }
    }
  }
  return '—';
}

function getCustomerCodeOrId(data) {
  if (!data) return '';
  const code = extractFirstNonEmpty([
    data.CUSTOMER_CODE,
    data.customerCode,
    data.customer_code,
    data.CODE,
    data.Code,
  ]);
  if (code !== '—') return code;

  const id = extractFirstNonEmpty([
    data.CUSTOMER_ID,
    data.customerId,
    data.customer_id,
  ]);
  if (id !== '—') return id;

  return '';
}

function findFirstDate(candidates) {
  for (const c of candidates) {
    const d = parseDate(c);
    if (d) return d;
  }
  return null;
}

function isAllOrIgnored(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === '' ||
    s === 'all' ||
    s === 'region' ||
    s === 'route' ||
    s === 'routes' ||
    s === 'null' ||
    s === 'undefined'
  );
}

function isRegionMatch(docData, targetRegion) {
  if (isAllOrIgnored(targetRegion)) {
    return true;
  }
  const tReg = String(targetRegion).trim().toLowerCase();
  const docRegion = String(
    docData.REGION || docData.REGION_NAME || docData.REGION_ID || docData.region || ''
  ).trim().toLowerCase();
  return docRegion === tReg;
}

function isRouteMatch(docData, targetRoute) {
  if (isAllOrIgnored(targetRoute)) {
    return true;
  }
  const tRoute = String(targetRoute).trim().toLowerCase();
  const docRoute = String(
    docData.ROUTE_NUMBER || docData.ROUTE || docData.routeNumber || docData.route || ''
  ).trim().toLowerCase();
  return docRoute === tRoute;
}

// ---------------- 1. PRICE REQUEST REPORT EXCEL (ADMIN) ----------------
router.get('/price-request-report/excel-direct', async (req, res) => {
  try {
    const {
      regionId,
      region,
      type = 'WATER_PRICE',
      status = 'ALL',
      route = 'All',
      fromDate,
      toDate,
      searchText = '',
    } = req.query;

    const selectedRegion = region || regionId || 'All';

    const fromDt = fromDate ? new Date(fromDate) : null;
    let toDt = toDate ? new Date(toDate) : null;
    if (toDt) {
      toDt.setHours(23, 59, 59, 999);
    }

    const isWater = type === 'WATER_PRICE';
    const collectionName = isWater
      ? 'WATER_PRICE_DISCOUNT_APPROVALS'
      : 'PETBOTTLE_PRICE_DISCOUNT_APPROVALS';

    let queryRef = db.collection(collectionName);

    const snapshot = await queryRef.get();
    let rowsData = [];

    const searchLower = searchText.trim().toLowerCase();

    if (isWater) {
      snapshot.forEach((doc) => {
        const data = doc.data() || {};

        if (!isRegionMatch(data, selectedRegion)) return;
        if (!isRouteMatch(data, route)) return;

        const addedByDate = parseDate(data.ADDED_BY_DATE);

        // Date range filter
        if (fromDt && addedByDate && addedByDate < fromDt) return;
        if (toDt && addedByDate && addedByDate > toDt) return;

        const approvalStatus = (data.APPROVAL_STATUS || 'PENDING').toUpperCase();
        if (status !== 'ALL' && approvalStatus !== status.toUpperCase()) return;

        let reqPrice = 0.0;
        if (data.REJECTED_CUSTOMER_PRICE && Number(data.REJECTED_CUSTOMER_PRICE) > 0) {
          reqPrice = Number(data.REJECTED_CUSTOMER_PRICE);
        } else if (data.DISCOUNT_PRICE && Number(data.DISCOUNT_PRICE) > 0) {
          reqPrice = Number(data.DISCOUNT_PRICE);
        } else if (data.REQUESTED_PRICE && Number(data.REQUESTED_PRICE) > 0) {
          reqPrice = Number(data.REQUESTED_PRICE);
        } else if (data.NEW_PRICE && Number(data.NEW_PRICE) > 0) {
          reqPrice = Number(data.NEW_PRICE);
        } else {
          reqPrice = Number(data.CUSTOMER_PRICE || 0.0);
        }

        const customerName = String(data.CUSTOMER_NAME || '');
        const customerId = getCustomerCodeOrId(data);
        const addedByName = String(data.ADDED_BY_NAME || '');
        const customerPhone = String(data.CUSTOMER_PHONE || '');
        const routeNumber = String(data.ROUTE_NUMBER || data.ROUTE || '');
        const currentPrice = Number(data.CURRENT_PRICE || data.ACTUAL_PRICE || 0.0);
        const regionName = String(data.REGION || data.REGION_NAME || data.REGION_ID || '—');

        if (
          searchLower &&
          !customerName.toLowerCase().includes(searchLower) &&
          !customerId.toLowerCase().includes(searchLower) &&
          !addedByName.toLowerCase().includes(searchLower)
        ) {
          return;
        }

        const approvedByName = extractFirstNonEmpty([
          data.APPROVED_BY_NAME,
          data.APPROVED_REJECTED_BY_NAME,
          data.AUTHORITY_NAME,
          data.APPROVED_BY,
          data.REJECTED_BY_NAME,
          data.REJECTED_BY,
        ]);

        const approvedDate = findFirstDate([
          data.APPROVED_TIME,
          data.APPROVED_DATE,
          data.APPROVED_REJECTED_DATE,
          data.APPROVED_REJECTED_DATE_MILLIS,
          data.REJECTED_TIME,
          data.REJECTED_DATE,
        ]);

        let approvedPrice = '—';
        if (approvalStatus === 'APPROVED') {
          const apVal =
            data.APPROVED_PRICE ||
            data.APPROVED_AMOUNT ||
            data.DISCOUNT_PRICE ||
            data.NEW_PRICE ||
            data.CUSTOMER_PRICE ||
            data.REQUESTED_PRICE;
          if (apVal !== undefined && apVal !== null && apVal !== '') {
            approvedPrice = Number(apVal).toFixed(2);
          } else {
            approvedPrice = reqPrice.toFixed(2);
          }
        }

        rowsData.push({
          customerId,
          customerName,
          customerPhone,
          regionName,
          routeNumber,
          currentPrice,
          requestedPrice: reqPrice,
          approvedPrice,
          approvalStatus,
          addedByName,
          addedByDate: addedByDate ? formatDateTime(addedByDate) : '',
          approvedByName,
          approvedByDate: approvedDate ? formatDateTime(approvedDate) : '—',
        });
      });
    } else {
      // PET BOTTLE PRICE
      snapshot.forEach((doc) => {
        const data = doc.data() || {};

        if (!isRegionMatch(data, selectedRegion)) return;
        if (!isRouteMatch(data, route)) return;

        const addedByDate = parseDate(data.ADDED_BY_DATE);

        if (fromDt && addedByDate && addedByDate < fromDt) return;
        if (toDt && addedByDate && addedByDate > toDt) return;

        const productsMap = data.PRODUCTS || data.products || {};
        const productKeys = Object.keys(productsMap);

        const regionName = String(data.REGION || data.REGION_NAME || data.REGION_ID || '—');

        if (productKeys.length > 0) {
          for (const productKey of productKeys) {
            const productData = productsMap[productKey] || {};
            const itemStatus = (
              productData.APPROVAL_STATUS ||
              data.APPROVAL_STATUS ||
              'PENDING'
            ).toUpperCase();

            if (status !== 'ALL' && itemStatus !== status.toUpperCase()) continue;

            const customerName = String(data.CUSTOMER_NAME || '');
            const customerId = getCustomerCodeOrId(data);
            const addedByName = String(data.ADDED_BY_NAME || '');
            const productName = String(
              productData.PRODUCT_NAME ||
                productData.NAME ||
                data.PRODUCT_NAME ||
                productKey ||
                '—'
            );

            if (
              searchLower &&
              !customerName.toLowerCase().includes(searchLower) &&
              !customerId.toLowerCase().includes(searchLower) &&
              !addedByName.toLowerCase().includes(searchLower) &&
              !productName.toLowerCase().includes(searchLower)
            ) {
              continue;
            }

            const reqPrice = Number(
              productData.REQUESTED_PRICE ||
                productData.PRODUCT_PRICE ||
                productData.PRICE ||
                data.PRODUCT_PRICE ||
                data.CUSTOMER_PRICE ||
                0.0
            );

            const currentPrice = Number(
              productData.CURRENT_PRICE ||
                productData.ACTUAL_PRICE ||
                data.ACTUAL_PRICE ||
                data.CURRENT_PRICE ||
                0.0
            );

            const customerPhone = String(data.CUSTOMER_PHONE || '');
            const routeNumber = String(data.ROUTE_NUMBER || data.ROUTE || '');

            const approvedByName = extractFirstNonEmpty([
              productData.APPROVED_BY_NAME,
              productData.APPROVED_REJECTED_BY_NAME,
              productData.APPROVED_BY,
              productData.AUTHORITY_NAME,
              data.APPROVED_BY_NAME,
              data.APPROVED_REJECTED_BY_NAME,
              data.AUTHORITY_NAME,
              data.APPROVED_BY,
              data.REJECTED_BY_NAME,
              data.REJECTED_BY,
            ]);

            const approvedDate = findFirstDate([
              productData.APPROVED_DATE,
              productData.APPROVED_TIME,
              productData.APPROVED_REJECTED_DATE,
              productData.APPROVED_REJECTED_DATE_MILLIS,
              data.APPROVED_DATE,
              data.APPROVED_TIME,
              data.APPROVED_REJECTED_DATE,
              data.APPROVED_REJECTED_DATE_MILLIS,
              data.REJECTED_TIME,
              data.REJECTED_DATE,
            ]);

            let approvedPrice = '—';
            if (itemStatus === 'APPROVED') {
              const apVal =
                productData.APPROVED_PRICE ||
                productData.APPROVED_AMOUNT ||
                productData.REQUESTED_PRICE ||
                productData.PRICE ||
                data.APPROVED_PRICE ||
                data.APPROVED_AMOUNT ||
                data.CUSTOMER_PRICE;
              if (apVal !== undefined && apVal !== null && apVal !== '') {
                approvedPrice = Number(apVal).toFixed(2);
              } else {
                approvedPrice = reqPrice.toFixed(2);
              }
            }

            rowsData.push({
              customerId,
              customerName,
              customerPhone,
              regionName,
              routeNumber,
              productName,
              currentPrice,
              requestedPrice: reqPrice,
              approvedPrice,
              approvalStatus: itemStatus,
              addedByName,
              addedByDate: addedByDate ? formatDateTime(addedByDate) : '',
              approvedByName,
              approvedByDate: approvedDate ? formatDateTime(approvedDate) : '—',
            });
          }
        } else {
          const itemStatus = String(data.APPROVAL_STATUS || 'PENDING').toUpperCase();
          if (status !== 'ALL' && itemStatus !== status.toUpperCase()) return;

          const customerName = String(data.CUSTOMER_NAME || '');
          const customerId = getCustomerCodeOrId(data);
          const addedByName = String(data.ADDED_BY_NAME || '');
          const productName = String(data.PRODUCT_NAME || '—');
          const customerPhone = String(data.CUSTOMER_PHONE || '');
          const routeNumber = String(data.ROUTE_NUMBER || data.ROUTE || '');
          const reqPrice = Number(data.REQUESTED_PRICE || data.CUSTOMER_PRICE || 0.0);
          const currentPrice = Number(data.CURRENT_PRICE || data.ACTUAL_PRICE || 0.0);

          if (
            searchLower &&
            !customerName.toLowerCase().includes(searchLower) &&
            !customerId.toLowerCase().includes(searchLower) &&
            !addedByName.toLowerCase().includes(searchLower)
          ) {
            return;
          }

          const approvedByName = extractFirstNonEmpty([
            data.APPROVED_BY_NAME,
            data.APPROVED_REJECTED_BY_NAME,
            data.AUTHORITY_NAME,
            data.APPROVED_BY,
            data.REJECTED_BY_NAME,
            data.REJECTED_BY,
          ]);

          const approvedDate = findFirstDate([
            data.APPROVED_TIME,
            data.APPROVED_DATE,
            data.APPROVED_REJECTED_DATE,
            data.APPROVED_REJECTED_DATE_MILLIS,
            data.REJECTED_TIME,
            data.REJECTED_DATE,
          ]);

          let approvedPrice = '—';
          if (itemStatus === 'APPROVED') {
            const apVal = data.APPROVED_PRICE || data.APPROVED_AMOUNT || data.CUSTOMER_PRICE;
            approvedPrice = apVal !== undefined && apVal !== null && apVal !== '' ? Number(apVal).toFixed(2) : reqPrice.toFixed(2);
          }

          rowsData.push({
            customerId,
            customerName,
            customerPhone,
            regionName,
            routeNumber,
            productName,
            currentPrice,
            requestedPrice: reqPrice,
            approvedPrice,
            approvalStatus: itemStatus,
            addedByName,
            addedByDate: addedByDate ? formatDateTime(addedByDate) : '',
            approvedByName,
            approvedByDate: approvedDate ? formatDateTime(approvedDate) : '—',
          });
        }
      });
    }

    // Sort by customer name
    rowsData.sort((a, b) => a.customerName.localeCompare(b.customerName));

    // Create Excel Workbook
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const typeTitle = isWater ? 'Water Price' : 'Pet Bottle Price';
    const statusTitle =
      status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();

    sheet.getCell('A1').value = `${typeTitle} Request Report (${statusTitle})`;
    sheet.getCell('A1').font = { bold: true, size: 14 };

    const displayRegion = isAllOrIgnored(selectedRegion) ? 'All Regions' : selectedRegion;
    const displayRoute = isAllOrIgnored(route) ? 'All Routes' : route;
    const dateRangeText =
      fromDt && toDt
        ? `${formatDate(fromDt)} - ${formatDate(toDt)}`
        : 'All Dates';
    sheet.getCell('A2').value = `Region: ${displayRegion} | Date Range: ${dateRangeText} | Route: ${displayRoute}`;

    const isApproved = status.toUpperCase() === 'APPROVED';
    const isRejected = status.toUpperCase() === 'REJECTED';
    const isPending = status.toUpperCase() === 'PENDING';

    const staffDateHeaderName = isRejected
      ? 'Rejected Staff Name'
      : isApproved
      ? 'Approved Staff Name'
      : 'Approved / Rejected Staff Name';

    const dateHeaderName = isRejected
      ? 'Rejected Date & Time'
      : isApproved
      ? 'Approved Date & Time'
      : 'Approved / Rejected Date & Time';

    const headers = isWater
      ? [
          'SL',
          'Date & Time',
          'Region',
          'Route',
          'Staff Name',
          'Customer ID',
          'Customer Name',
          'Phone',
          'Requested Price',
          ...(isApproved ? ['Approved Price'] : []),
          ...(!isPending ? [staffDateHeaderName] : []),
          ...(!isPending ? [dateHeaderName] : []),
          'Status',
        ]
      : [
          'SL',
          'Date & Time',
          'Region',
          'Route',
          'Staff Name',
          'Customer ID',
          'Customer Name',
          'Phone',
          'Product',
          'Requested Price',
          ...(isApproved ? ['Approved Price'] : []),
          ...(!isPending ? [staffDateHeaderName] : []),
          ...(!isPending ? [dateHeaderName] : []),
          'Status',
        ];

    const headerRow = sheet.getRow(4);
    headers.forEach((h, colIdx) => {
      const cell = headerRow.getCell(colIdx + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'D9D9D9' },
      };
    });

    let rowIndex = 5;
    rowsData.forEach((item, idx) => {
      const row = sheet.getRow(rowIndex);
      if (isWater) {
        const rowValues = [
          idx + 1,
          item.addedByDate,
          item.regionName,
          item.routeNumber,
          item.addedByName,
          item.customerId,
          item.customerName,
          item.customerPhone,
          item.requestedPrice,
        ];
        if (isApproved) {
          rowValues.push(item.approvedPrice);
        }
        if (!isPending) {
          rowValues.push(item.approvedByName, item.approvedByDate);
        }
        rowValues.push(item.approvalStatus);
        row.values = rowValues;
      } else {
        const rowValues = [
          idx + 1,
          item.addedByDate,
          item.regionName,
          item.routeNumber,
          item.addedByName,
          item.customerId,
          item.customerName,
          item.customerPhone,
          item.productName,
          item.requestedPrice,
        ];
        if (isApproved) {
          rowValues.push(item.approvedPrice);
        }
        if (!isPending) {
          rowValues.push(item.approvedByName, item.approvedByDate);
        }
        rowValues.push(item.approvalStatus);
        row.values = rowValues;
      }
      rowIndex++;
    });

    // Auto-fit column widths
    sheet.columns.forEach((column, colIdx) => {
      if (colIdx === 0) {
        column.width = 6;
        return;
      }
      let maxLen = 10;
      column.eachCell({ includeEmpty: false }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      column.width = Math.min(maxLen + 5, 40);
    });

    const fileName = formatFileName('price_request_report_admin', type, status);
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);

    res.send(buffer);
  } catch (err) {
    console.error('PRICE REQUEST REPORT EXCEL ADMIN ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Price Request Excel report', details: err.message });
  }
});

// ---------------- 2. FOC REPORT EXCEL (ADMIN) ----------------
router.get('/foc-report/excel-direct', async (req, res) => {
  try {
    const {
      regionId,
      region,
      type = 'FOC',
      status = 'ALL',
      route = 'All',
      fromDate,
      toDate,
    } = req.query;

    const selectedRegion = region || regionId || 'All';

    const fromDt = fromDate ? new Date(fromDate) : null;
    let toDt = toDate ? new Date(toDate) : null;
    if (toDt) {
      toDt.setHours(23, 59, 59, 999);
    }

    let collectionName = 'FOC_REQUESTS';
    if (type === 'MARKETING_FOC') {
      collectionName = 'MARKETING_FOC_REQUESTS';
    } else if (type === 'PET_BOTTLE_FOC') {
      collectionName = 'PETBOTTLE_FOC_REQUESTS';
    }

    let queryRef = db.collection(collectionName);

    const snapshot = await queryRef.get();
    let exportList = [];

    const isApproved = status.toUpperCase() === 'APPROVED';
    const isRejected = status.toUpperCase() === 'REJECTED';
    const isPending = status.toUpperCase() === 'PENDING';

    const staffDateHeaderName = isRejected
      ? 'Rejected Staff Name'
      : isApproved
      ? 'Approved Staff Name'
      : 'Approved / Rejected Staff Name';

    const dateHeaderName = isRejected
      ? 'Rejected Date & Time'
      : isApproved
      ? 'Approved Date & Time'
      : 'Approved / Rejected Date & Time';

    snapshot.forEach((doc) => {
      const focData = doc.data() || {};

      if (!isRegionMatch(focData, selectedRegion)) return;
      if (!isRouteMatch(focData, route)) return;

      const addedDate = parseDate(focData.ADDED_DATE);

      if (fromDt && addedDate && addedDate < fromDt) return;
      if (toDt && addedDate && addedDate > toDt) return;

      const itemStatus = String(focData.STATUS || 'PENDING').toUpperCase();
      if (status !== 'ALL' && itemStatus !== status.toUpperCase()) return;

      const customerName = String(focData.CUSTOMER_NAME || '');
      const customerId = getCustomerCodeOrId(focData);
      const customerPhone = String(focData.WHATSAPP_NUMBER || focData.CUSTOMER_PHONE || '');
      const routeNumber = String(focData.ROUTE_NUMBER || focData.ROUTE || '');
      const regionName = String(focData.REGION || focData.REGION_NAME || focData.REGION_ID || '—');
      const addedByName = String(focData.ADDED_BY_NAME || '');
      const addedDateStr = addedDate ? formatDateTime(addedDate) : '';

      const approvedByName = extractFirstNonEmpty([
        focData.APPROVED_BY_NAME,
        focData.APPROVED_REJECTED_BY_NAME,
        focData.APPROVED_BY,
        focData.AUTHORITY_NAME,
        focData.REJECTED_BY_NAME,
        focData.REJECTED_BY,
      ]);

      const rawAppDate = findFirstDate([
        focData.APPROVED_TIME,
        focData.APPROVED_DATE,
        focData.APPROVED_REJECTED_DATE,
        focData.APPROVED_REJECTED_DATE_MILLIS,
        focData.REJECTED_TIME,
        focData.REJECTED_DATE,
      ]);
      const approvedDateStr = rawAppDate ? formatDateTime(rawAppDate) : '—';

      const approvedPrice =
        itemStatus === 'APPROVED'
          ? (focData.APPROVED_PRICE ||
              focData.APPROVED_AMOUNT ||
              focData.CUSTOMER_PRICE ||
              focData.PRICE ||
              '0.00').toString()
          : '—';

      if (type === 'PET_BOTTLE_FOC') {
        const rawProducts = focData.PET_BOTTLE_PRODUCTS || {};
        const productValues = Object.values(rawProducts);
        const productNames = productValues
          .map((p) => (p && (p.NAME || p.PRODUCT_NAME)) || '')
          .filter((n) => String(n).trim().length > 0)
          .join(', ');

        const totalFocQty = productValues.reduce(
          (sum, p) => sum + (Number(p && p.FOC_QUANTITY) || 0),
          0
        );

        exportList.push({
          customerId,
          customerName,
          customerPhone,
          regionName,
          routeNumber,
          productNames,
          totalFocQty,
          addedByName,
          addedDateStr,
          approvedPrice,
          approvedByName,
          approvedDateStr,
          status: itemStatus,
        });
      } else {
        const numberOfBottles = Number(focData.NUMBER_OF_BOTTLES || 0);

        exportList.push({
          customerId,
          customerName,
          customerPhone,
          regionName,
          routeNumber,
          numberOfBottles,
          addedByName,
          addedDateStr,
          approvedPrice,
          approvedByName,
          approvedDateStr,
          status: itemStatus,
        });
      }
    });

    exportList.sort((a, b) => a.customerName.localeCompare(b.customerName));

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    const typeTitle =
      type === 'FOC'
        ? 'FOC'
        : type === 'MARKETING_FOC'
        ? 'Marketing FOC'
        : 'Pet Bottle FOC';
    const statusTitle =
      status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();

    sheet.getCell('A1').value = `${typeTitle} Request Report (${statusTitle})`;
    sheet.getCell('A1').font = { bold: true, size: 14 };

    const displayRegion = isAllOrIgnored(selectedRegion) ? 'All Regions' : selectedRegion;
    const displayRoute = isAllOrIgnored(route) ? 'All Routes' : route;
    const dateRangeText =
      fromDt && toDt
        ? `${formatDate(fromDt)} - ${formatDate(toDt)}`
        : 'All Dates';
    sheet.getCell('A2').value = `Region: ${displayRegion} | Date Range: ${dateRangeText} | Route: ${displayRoute}`;

    let headers = [];
    if (type === 'PET_BOTTLE_FOC') {
      headers = [
        'SL',
        'Customer ID',
        'Customer Name',
        'Phone',
        'Region',
        'Route',
        'Product',
        'FOC Qty',
        'Added By',
        'Date',
        ...(isApproved ? ['Approved Price'] : []),
        ...(!isPending ? [staffDateHeaderName] : []),
        ...(!isPending ? [dateHeaderName] : []),
        'Status',
      ];
    } else {
      headers = [
        'SL',
        'Customer ID',
        'Customer Name',
        'Phone',
        'Region',
        'Route',
        'Bottles',
        'Added By',
        'Date',
        ...(isApproved ? ['Approved Price'] : []),
        ...(!isPending ? [staffDateHeaderName] : []),
        ...(!isPending ? [dateHeaderName] : []),
        'Status',
      ];
    }

    const headerRow = sheet.getRow(4);
    headers.forEach((h, colIdx) => {
      const cell = headerRow.getCell(colIdx + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'D9D9D9' },
      };
    });

    let rowIndex = 5;
    exportList.forEach((item, idx) => {
      const row = sheet.getRow(rowIndex);
      const rowCells = [
        idx + 1,
        item.customerId,
        item.customerName,
        item.customerPhone,
        item.regionName,
        item.routeNumber,
      ];

      if (type === 'PET_BOTTLE_FOC') {
        rowCells.push(item.productNames, item.totalFocQty);
      } else {
        rowCells.push(item.numberOfBottles);
      }

      rowCells.push(item.addedByName, item.addedDateStr);

      if (isApproved) {
        rowCells.push(item.approvedPrice);
      }

      if (!isPending) {
        rowCells.push(item.approvedByName, item.approvedDateStr);
      }

      rowCells.push(item.status);

      row.values = rowCells;
      rowIndex++;
    });

    sheet.columns.forEach((column, colIdx) => {
      if (colIdx === 0) {
        column.width = 6;
        return;
      }
      let maxLen = 10;
      column.eachCell({ includeEmpty: false }, (cell) => {
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      column.width = Math.min(maxLen + 5, 40);
    });

    const fileName = formatFileName('foc_report_admin', type, status);
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);

    res.send(buffer);
  } catch (err) {
    console.error('FOC REPORT EXCEL ADMIN ERROR:', err);
    res.status(500).json({ error: 'Failed to generate FOC Excel report', details: err.message });
  }
});

module.exports = router;
