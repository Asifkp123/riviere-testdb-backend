const ExcelJS = require('exceljs');
const admin = require('../firebase');
const db = admin.firestore ? admin.firestore() : admin.db;

function parseDate(rawDate) {
  if (!rawDate) return null;
  if (typeof rawDate.toDate === 'function') {
    return rawDate.toDate();
  }
  if (rawDate instanceof Date) {
    return isNaN(rawDate.getTime()) ? null : rawDate;
  }
  if (typeof rawDate === 'string') {
    const parts = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/);
    if (parts) {
      const year = parseInt(parts[1], 10);
      const month = parseInt(parts[2], 10) - 1;
      const day = parseInt(parts[3], 10);
      const hour = parts[4] ? parseInt(parts[4], 10) : 0;
      const minute = parts[5] ? parseInt(parts[5], 10) : 0;
      const second = parts[6] ? parseInt(parts[6], 10) : 0;
      return new Date(year, month, day, hour, minute, second);
    }
    const d = new Date(rawDate);
    if (!isNaN(d.getTime())) return d;
  }
  return null;
}

function formatDate(date) {
  if (!date) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${d}/${m}/${y}`;
}

function formatTime(date) {
  if (!date) return '';
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const hoursStr = String(hours).padStart(2, '0');
  return `${hoursStr}:${minutes} ${ampm}`;
}

function formatDateTime(date) {
  if (!date) return '';
  return `${formatDate(date)} ${formatTime(date)}`;
}

async function downloadTransferReportExcel(req, res) {
  try {
    const filterType = req.query.filterType || req.query.filter || req.query.type || 'Inventory In';
    const fromDate = req.query.fromDate || req.query.startDate;
    const toDate = req.query.toDate || req.query.endDate;
    const regionId = req.query.regionId;
    const productId = req.query.productId;
    const productName = req.query.productName || '';
    const route = req.query.route || req.query.selectedRoute;
    const executive = req.query.executive || req.query.selectedExecutive;

    const todayStr = new Date().toISOString().slice(0, 10);
    const startStr = fromDate || todayStr;
    const endStr = toDate || todayStr;
    const queryFromDate = `${startStr} 00:00:00`;
    const queryToDate = `${endStr} 23:59:59`;

    const pNameLower = productName.trim().toLowerCase();
    const isFiveGallon = pNameLower.includes('five gallon') || pNameLower.includes('5 gallon') || pNameLower.includes('5-gallon') || pNameLower.includes('gallon');
    const isFilledBottle = pNameLower.includes('filled');
    const isEmptyBottle = pNameLower.includes('empty');
    const hasProductFilter = !!(productId && productId !== 'All');

    function isFilledMatch() {
      if (!hasProductFilter) return true;
      return isFilledBottle || (isFiveGallon && !isEmptyBottle);
    }

    function isEmptyMatch() {
      if (!hasProductFilter) return true;
      return isEmptyBottle || (isFiveGallon && !isFilledBottle);
    }

    function isOtherMatch(currId, currName) {
      if (!hasProductFilter) return true;
      if (isFiveGallon) return false;
      const nameLower = (currName || '').toLowerCase();
      return (currId && currId === productId) || (pNameLower && nameLower === pNameLower);
    }

    const rows = [];
    let headers = [];
    let sheetTitle = 'Transfer Report';

    if (filterType === 'Inventory In' || filterType === 'Inventory Out') {
      const isInventoryIn = filterType === 'Inventory In';
      const statusValue = isInventoryIn ? 'Inventory In' : 'OUT';
      sheetTitle = isInventoryIn ? 'Transfer Report - Inventory In' : 'Transfer Report - Inventory Out';
      headers = ['SL', 'Date', 'Time', 'Particulars', 'Item Code', 'Products', 'Count'];

      let query = db.collection('STOCK_TRANSFER')
        .where('INVENTORY_STATUS', '==', statusValue)
        .where('ADDED_DATE', '>=', queryFromDate)
        .where('ADDED_DATE', '<=', queryToDate);

      if (regionId && regionId.trim() !== '') {
        query = query.where('REGION_ID', '==', regionId);
      }

      query = query.orderBy('ADDED_DATE', 'desc');

      const snapshot = await query.get();
      let docIndex = 0;

      for (const doc of snapshot.docs) {
        const data = doc.data();
        const documentDate = parseDate(data.ADDED_DATE);
        if (!documentDate) continue;

        const dateStr = formatDate(documentDate);
        const timeStr = formatTime(documentDate);
        const unitName = data.UNIT_NAME || '';
        const purchaseFrom = data.PURCHASE_FROM || '';
        const particulars = (unitName === 'Purchase' && purchaseFrom.length > 0)
          ? `Purchase - (${purchaseFrom})`
          : unitName;

        const emptyBottles = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
        const filledBottles = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
        const tempRows = [];

        // Empty 5 Gallon Bottle
        if (emptyBottles > 0 && isEmptyMatch()) {
          const itemCode = data.EMPTY_FIVE_GALLON_BOTTLE_ITEM_CODE || data.emptyFiveGallonBottleItemCode || '';
          tempRows.push([dateStr, timeStr, particulars, itemCode, 'Empty 5 Gallon Bottle', emptyBottles]);
        }

        // Filled 5 Gallon Bottle
        if (filledBottles > 0 && isFilledMatch()) {
          const itemCode = data.FILLED_FIVE_GALLON_BOTTLE_ITEM_CODE || data.filledFiveGallonBottleItemCode || '';
          tempRows.push([dateStr, timeStr, particulars, itemCode, 'Filled 5 Gallon Bottle', filledBottles]);
        }

        // OTHER_PRODUCTS
        if (Array.isArray(data.OTHER_PRODUCTS)) {
          for (const product of data.OTHER_PRODUCTS) {
            const currentProductId = product.productId || '';
            const pName = product.productName || 'Unknown Product';

            if (isOtherMatch(currentProductId, pName)) {
              const qty = Number(product.quantity) || 0;
              if (qty > 0) {
                const itemCode = product.ITEM_CODE || product.itemCode || '';
                tempRows.push([dateStr, timeStr, particulars, itemCode, pName, qty]);
              }
            }
          }
        }

        // COUPONS
        if (Array.isArray(data.COUPONS)) {
          for (const coupon of data.COUPONS) {
            const couponId = coupon.couponId || coupon.COUPON_ID || '';
            const couponName = coupon.couponName || coupon.name || 'Unknown Coupon';

            if (isOtherMatch(couponId, couponName)) {
              const qty = Number(coupon.quantity) || 0;
              if (qty > 0) {
                const itemCode = coupon.ITEM_CODE || coupon.itemCode || '';
                tempRows.push([dateStr, timeStr, particulars, itemCode, couponName, qty]);
              }
            }
          }
        }

        for (const row of tempRows) {
          docIndex++;
          rows.push([docIndex, ...row]);
        }
      }

    } else if (filterType === 'Route') {
      sheetTitle = 'Transfer Report - Route';
      headers = ['SL', 'Date', 'Time', 'Requested Staff Type', 'Requested Staff Name', 'Approved Staff Name', 'Approved Date & Time', 'Routes', 'Item Code', 'Products', 'Loaded', 'Unloaded'];

      let query = db.collection('STOCK_TRANSFER')
        .where('TRANSFER_TO', '==', 'Route')
        .where('TRANSFER_STATUS', '==', 'Approved')
        .where('ADDED_DATE', '>=', queryFromDate)
        .where('ADDED_DATE', '<=', queryToDate);

      if (regionId && regionId.trim() !== '') {
        query = query.where('REGION_ID', '==', regionId);
      }

      query = query.orderBy('ADDED_DATE', 'desc');

      const snapshot = await query.get();
      let docIndex = 0;

      for (const doc of snapshot.docs) {
        const data = doc.data();
        const addedDate = parseDate(data.ADDED_DATE);
        if (!addedDate) continue;

        let routeNumber = '';
        if (data.TRANSFER_TO_ROUTE_NUMBER != null) {
          if (Array.isArray(data.TRANSFER_TO_ROUTE_NUMBER)) {
            routeNumber = data.TRANSFER_TO_ROUTE_NUMBER.length > 0 ? String(data.TRANSFER_TO_ROUTE_NUMBER[0]) : '';
          } else {
            routeNumber = String(data.TRANSFER_TO_ROUTE_NUMBER);
          }
        }

        if (route && route.trim() !== '' && route !== 'All' && route !== 'No assigned routes') {
          const rTarget = route.trim().toLowerCase();
          const rNum = routeNumber.trim().toLowerCase();
          const matches = rNum === rTarget ||
            (Array.isArray(data.TRANSFER_TO_ROUTE_NUMBER) && data.TRANSFER_TO_ROUTE_NUMBER.some(r => String(r).trim().toLowerCase() === rTarget));
          if (!matches) continue;
        }

        const approvedDate = parseDate(data.APPROVED_DATE);
        const formattedDate = formatDate(addedDate);
        const formattedTime = formatTime(addedDate);
        const approvedDateTimeStr = approvedDate ? formatDateTime(approvedDate) : '';
        const requestedStaffType = (data.ADDED_BY_TYPE != null && String(data.ADDED_BY_TYPE).trim() !== '') ? String(data.ADDED_BY_TYPE).trim() : '-';
        const requestedStaffName = (data.ADDED_BY_NAME != null && String(data.ADDED_BY_NAME).trim() !== '') ? String(data.ADDED_BY_NAME).trim() : '-';
        const approvedStaffName = (data.APPROVED_BY_NAME != null && String(data.APPROVED_BY_NAME).trim() !== '')
          ? String(data.APPROVED_BY_NAME).trim()
          : ((data.APPROVED_USER_NAME != null && String(data.APPROVED_USER_NAME).trim() !== '')
            ? String(data.APPROVED_USER_NAME).trim()
            : ((data.APPROVED_STAFF_NAME != null && String(data.APPROVED_STAFF_NAME).trim() !== '')
              ? String(data.APPROVED_STAFF_NAME).trim()
              : ((data.APPROVED_BY != null && String(data.APPROVED_BY).trim() !== '')
                ? String(data.APPROVED_BY).trim()
                : '-')));

        const filled = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
        const empty = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
        const transferType = (data.TRANSFER_TYPE || 'LOADED').toUpperCase();

        // Filled 5 Gallon Bottle
        if (isFilledMatch() && filled > 0) {
          docIndex++;
          const itemCode = data.FILLED_FIVE_GALLON_BOTTLE_ITEM_CODE || data.filledFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            requestedStaffType,
            requestedStaffName,
            approvedStaffName,
            approvedDateTimeStr,
            routeNumber,
            itemCode,
            'Filled 5 Gallon Bottle',
            transferType === 'LOADED' ? filled : 0,
            transferType === 'UNLOADED' ? filled : 0,
          ]);
        }

        // Empty 5 Gallon Bottle
        if (isEmptyMatch() && empty > 0) {
          docIndex++;
          const itemCode = data.EMPTY_FIVE_GALLON_BOTTLE_ITEM_CODE || data.emptyFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            requestedStaffType,
            requestedStaffName,
            approvedStaffName,
            approvedDateTimeStr,
            routeNumber,
            itemCode,
            'Empty 5 Gallon Bottle',
            transferType === 'LOADED' ? empty : 0,
            transferType === 'UNLOADED' ? empty : 0,
          ]);
        }

        // OTHER_PRODUCTS
        if (Array.isArray(data.OTHER_PRODUCTS)) {
          for (const product of data.OTHER_PRODUCTS) {
            const currentProductId = product.productId || '';
            const pName = product.productName || 'Unknown Product';

            if (isOtherMatch(currentProductId, pName)) {
              const quantity = Number(product.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                const productTransferType = (product.transferType || transferType).toUpperCase();
                const itemCode = product.ITEM_CODE || product.itemCode || '';
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  requestedStaffType,
                  requestedStaffName,
                  approvedStaffName,
                  approvedDateTimeStr,
                  routeNumber,
                  itemCode,
                  pName,
                  productTransferType === 'LOADED' ? quantity : 0,
                  productTransferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }

        // COUPONS
        if (Array.isArray(data.COUPONS)) {
          for (const coupon of data.COUPONS) {
            const couponId = coupon.couponId || coupon.COUPON_ID || '';
            const couponName = coupon.couponName || coupon.name || 'Unknown Coupon';

            if (isOtherMatch(couponId, couponName)) {
              const quantity = Number(coupon.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                const couponTransferType = (coupon.transferType || transferType).toUpperCase();
                const itemCode = coupon.ITEM_CODE || coupon.itemCode || '';
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  requestedStaffType,
                  requestedStaffName,
                  approvedStaffName,
                  approvedDateTimeStr,
                  routeNumber,
                  itemCode,
                  couponName,
                  couponTransferType === 'LOADED' ? quantity : 0,
                  couponTransferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }
      }

    } else if (filterType === 'SalesExecutive' || filterType === 'Executive') {
      sheetTitle = 'Transfer Report - Executive';
      headers = ['SL', 'Date', 'Time', 'Requested Staff Type', 'Requested Staff Name', 'Approved Staff Name', 'Approved Date & Time', 'Executive', 'Item Code', 'Products', 'Loaded', 'Unloaded'];

      let query = db.collection('STOCK_TRANSFER')
        .where('TRANSFER_TO', '==', 'Sales Executive')
        .where('TRANSFER_STATUS', '==', 'Approved')
        .where('ADDED_DATE', '>=', queryFromDate)
        .where('ADDED_DATE', '<=', queryToDate);

      if (regionId && regionId.trim() !== '') {
        query = query.where('REGION_ID', '==', regionId);
      }

      query = query.orderBy('ADDED_DATE', 'desc');

      const snapshot = await query.get();
      let docIndex = 0;

      for (const doc of snapshot.docs) {
        const data = doc.data();
        const addedDate = parseDate(data.ADDED_DATE);
        if (!addedDate) continue;

        const executiveName = data.TRANSFER_TO_STAFF_NAME || data.EXECUTIVE_NAME || data.STAFF_NAME || data.APPROVED_BY_NAME || '';

        if (executive && executive.trim() !== '' && executive !== 'All') {
          const execTarget = executive.trim().toLowerCase();
          const matchesExec = executiveName.toLowerCase().includes(execTarget) ||
            (data.APPROVED_BY_NAME && String(data.APPROVED_BY_NAME).toLowerCase().includes(execTarget)) ||
            (data.TRANSFER_TO_STAFF_NAME && String(data.TRANSFER_TO_STAFF_NAME).toLowerCase().includes(execTarget)) ||
            (data.STAFF_NAME && String(data.STAFF_NAME).toLowerCase().includes(execTarget));
          if (!matchesExec) continue;
        }

        const approvedDate = parseDate(data.APPROVED_DATE);
        const formattedDate = formatDate(addedDate);
        const formattedTime = formatTime(addedDate);
        const approvedDateTimeStr = approvedDate ? formatDateTime(approvedDate) : '';
        const requestedStaffType = (data.ADDED_BY_TYPE != null && String(data.ADDED_BY_TYPE).trim() !== '') ? String(data.ADDED_BY_TYPE).trim() : '-';
        const requestedStaffName = (data.ADDED_BY_NAME != null && String(data.ADDED_BY_NAME).trim() !== '') ? String(data.ADDED_BY_NAME).trim() : '-';
        const approvedStaffName = (data.APPROVED_BY_NAME != null && String(data.APPROVED_BY_NAME).trim() !== '')
          ? String(data.APPROVED_BY_NAME).trim()
          : ((data.APPROVED_USER_NAME != null && String(data.APPROVED_USER_NAME).trim() !== '')
            ? String(data.APPROVED_USER_NAME).trim()
            : ((data.APPROVED_STAFF_NAME != null && String(data.APPROVED_STAFF_NAME).trim() !== '')
              ? String(data.APPROVED_STAFF_NAME).trim()
              : ((data.APPROVED_BY != null && String(data.APPROVED_BY).trim() !== '')
                ? String(data.APPROVED_BY).trim()
                : '-')));
        const transferType = (data.TRANSFER_TYPE || 'LOADED').toUpperCase();

        const loadedFiveGallonBottle = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
        const emptyFiveGallonBottle = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;

        // Filled 5 Gallon Bottle
        if (isFilledMatch() && loadedFiveGallonBottle > 0) {
          docIndex++;
          const itemCode = data.FILLED_FIVE_GALLON_BOTTLE_ITEM_CODE || data.filledFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            requestedStaffType,
            requestedStaffName,
            approvedStaffName,
            approvedDateTimeStr,
            executiveName,
            itemCode,
            'Filled 5 Gallon Bottle',
            transferType === 'LOADED' ? loadedFiveGallonBottle : 0,
            transferType === 'UNLOADED' ? loadedFiveGallonBottle : 0,
          ]);
        }

        // Empty 5 Gallon Bottle
        if (isEmptyMatch() && emptyFiveGallonBottle > 0) {
          docIndex++;
          const itemCode = data.EMPTY_FIVE_GALLON_BOTTLE_ITEM_CODE || data.emptyFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            requestedStaffType,
            requestedStaffName,
            approvedStaffName,
            approvedDateTimeStr,
            executiveName,
            itemCode,
            'Empty 5 Gallon Bottle',
            transferType === 'LOADED' ? emptyFiveGallonBottle : 0,
            transferType === 'UNLOADED' ? emptyFiveGallonBottle : 0,
          ]);
        }

        // OTHER_PRODUCTS
        if (Array.isArray(data.OTHER_PRODUCTS)) {
          for (const product of data.OTHER_PRODUCTS) {
            const currentProductId = product.productId || '';
            const pName = product.productName || '';

            if (isOtherMatch(currentProductId, pName)) {
              const quantity = Number(product.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                const pTransferType = (product.transferType || transferType).toUpperCase();
                const itemCode = product.ITEM_CODE || product.itemCode || '';
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  requestedStaffType,
                  requestedStaffName,
                  approvedStaffName,
                  approvedDateTimeStr,
                  executiveName,
                  itemCode,
                  pName,
                  pTransferType === 'LOADED' ? quantity : 0,
                  pTransferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }

        // COUPONS
        if (Array.isArray(data.COUPONS)) {
          for (const coupon of data.COUPONS) {
            const couponId = coupon.couponId || coupon.COUPON_ID || '';
            const couponName = coupon.couponName || coupon.name || 'Unknown Coupon';

            if (isOtherMatch(couponId, couponName)) {
              const quantity = Number(coupon.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                const pTransferType = (coupon.transferType || transferType).toUpperCase();
                const itemCode = coupon.ITEM_CODE || coupon.itemCode || '';
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  requestedStaffType,
                  requestedStaffName,
                  approvedStaffName,
                  approvedDateTimeStr,
                  executiveName,
                  itemCode,
                  couponName,
                  pTransferType === 'LOADED' ? quantity : 0,
                  pTransferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }
      }

    } else if (filterType === 'Warehouse') {
      sheetTitle = 'Transfer Report - Warehouse';
      headers = ['SL', 'Date', 'Time', 'Approved Date & Time', 'Particulars', 'Item Code', 'Products', 'Loaded', 'Unloaded'];

      let query = db.collection('STOCK_TRANSFER')
        .where('ADDED_BY_TYPE', '==', 'Store Manager')
        .where('TRANSFER_STATUS', '==', 'Approved')
        .where('TYPE', '==', 'wareHouse')
        .where('ADDED_DATE', '>=', queryFromDate)
        .where('ADDED_DATE', '<=', queryToDate)
        .orderBy('ADDED_DATE', 'desc');

      const snapshot = await query.get();
      let docIndex = 0;

      for (const doc of snapshot.docs) {
        const data = doc.data();

        // Check region / participants match if regionId is supplied
        if (regionId && regionId.trim() !== '') {
          const docRegion = data.REGION_ID;
          const participants = Array.isArray(data.PARTICIPANTS) ? data.PARTICIPANTS : [];
          if (docRegion !== regionId && !participants.includes(regionId)) {
            continue;
          }
        }

        const addedDate = parseDate(data.ADDED_DATE);
        if (!addedDate) continue;

        const approvedDate = parseDate(data.APPROVED_DATE);
        const transferTo = data.TRANSFER_TO || '';
        const formattedDate = formatDate(addedDate);
        const formattedTime = formatTime(addedDate);
        const approvedDateTimeStr = approvedDate ? formatDateTime(approvedDate) : '';

        const loadedFiveGallonBottle = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
        const emptyFiveGallonBottle = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;

        // Filled 5 Gallon Bottle
        if (isFilledMatch() && loadedFiveGallonBottle > 0) {
          docIndex++;
          const itemCode = data.FILLED_FIVE_GALLON_BOTTLE_ITEM_CODE || data.filledFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            approvedDateTimeStr,
            transferTo,
            itemCode,
            'Filled 5 Gallon Bottle',
            loadedFiveGallonBottle,
            0,
          ]);
        }

        // Empty 5 Gallon Bottle
        if (isEmptyMatch() && emptyFiveGallonBottle > 0) {
          docIndex++;
          const itemCode = data.EMPTY_FIVE_GALLON_BOTTLE_ITEM_CODE || data.emptyFiveGallonBottleItemCode || '';
          rows.push([
            docIndex,
            formattedDate,
            formattedTime,
            approvedDateTimeStr,
            transferTo,
            itemCode,
            'Empty 5 Gallon Bottle',
            emptyFiveGallonBottle,
            0,
          ]);
        }

        // OTHER_PRODUCTS
        if (Array.isArray(data.OTHER_PRODUCTS)) {
          for (const product of data.OTHER_PRODUCTS) {
            const currentProductId = product.productId || '';
            const pName = product.productName || '';

            if (isOtherMatch(currentProductId, pName)) {
              const quantity = Number(product.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                const transferType = (product.transferType || '').toUpperCase();
                const itemCode = product.ITEM_CODE || product.itemCode || '';
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  approvedDateTimeStr,
                  transferTo,
                  itemCode,
                  pName,
                  transferType === 'LOADED' ? quantity : 0,
                  transferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }

        // COUPONS
        if (Array.isArray(data.COUPONS)) {
          const transferType = (data.TRANSFER_TYPE || 'LOADED').toUpperCase();
          for (const coupon of data.COUPONS) {
            const couponId = coupon.couponId || coupon.COUPON_ID || '';
            const couponName = coupon.couponName || coupon.name || 'Unknown Coupon';

            if (isOtherMatch(couponId, couponName)) {
              const quantity = Number(coupon.quantity) || 0;
              if (quantity > 0) {
                docIndex++;
                rows.push([
                  docIndex,
                  formattedDate,
                  formattedTime,
                  approvedDateTimeStr,
                  transferTo,
                  coupon.ITEM_CODE || coupon.itemCode || '',
                  couponName,
                  transferType === 'LOADED' ? quantity : 0,
                  transferType === 'UNLOADED' ? quantity : 0,
                ]);
              }
            }
          }
        }
      }
    }

    // ---- Create Workbook & Sheet ----
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(filterType.slice(0, 31));

    // Title & Info Rows
    worksheet.getCell('A1').value = sheetTitle;
    worksheet.getCell('A1').font = { bold: true, size: 14 };

    const formattedStartStr = formatDate(parseDate(startStr)) || startStr;
    const formattedEndStr = formatDate(parseDate(endStr)) || endStr;
    worksheet.getCell('A2').value = `Date Range: ${formattedStartStr} to ${formattedEndStr}`;
    worksheet.getCell('A2').font = { bold: true, size: 11 };

    let infoRow = 3;
    const filterInfo = [];
    if (route && route.trim() !== '' && route !== 'All') {
      filterInfo.push(`Route: ${route}`);
    }
    if (executive && executive.trim() !== '' && executive !== 'All') {
      filterInfo.push(`Executive: ${executive}`);
    }
    if (hasProductFilter && productName) {
      filterInfo.push(`Product: ${productName}`);
    }
    if (filterInfo.length > 0) {
      worksheet.getCell(`A${infoRow}`).value = filterInfo.join(' | ');
      worksheet.getCell(`A${infoRow}`).font = { italic: true, size: 10 };
      infoRow++;
    }

    const headerRowNumber = infoRow + 1;
    const headerRow = worksheet.getRow(headerRowNumber);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true, size: 11 };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9EAD3' },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } },
      };
    });

    // Add Data Rows
    worksheet.addRows(rows, 'i');

    const dataStartRow = headerRowNumber + 1;
    const dataEndRow = dataStartRow + rows.length - 1;

    for (let r = dataStartRow; r <= dataEndRow; r++) {
      const row = worksheet.getRow(r);
      const isEven = (r - dataStartRow) % 2 === 1;

      for (let c = 1; c <= headers.length; c++) {
        const cell = row.getCell(c);
        cell.font = { size: 10 };

        // Alignments matching table columns
        const headerName = headers[c - 1];
        if (headerName === 'SL' || headerName === 'Date' || headerName === 'Time' || headerName === 'Item Code' || headerName === 'Approved Date & Time') {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (headerName === 'Count' || headerName === 'Loaded' || headerName === 'Unloaded') {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }

        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: isEven ? 'FFF9F9F9' : 'FFFFFFFF' },
        };

        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE8E8E8' } },
          left: { style: 'thin', color: { argb: 'FFE8E8E8' } },
          bottom: { style: 'thin', color: { argb: 'FFE8E8E8' } },
          right: { style: 'thin', color: { argb: 'FFE8E8E8' } },
        };
      }
    }

    // Auto Column Widths
    worksheet.columns.forEach((col) => {
      let maxLen = 10;
      col.eachCell({ includeEmpty: true }, (cell, rowNumber) => {
        if (rowNumber < headerRowNumber) return;
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = Math.min(maxLen + 4, 40);
    });

    const safeFilterName = filterType.toLowerCase().replace(/\s+/g, '_');
    const fileName = `transfer_report_${safeFilterName}_${startStr}_to_${endStr}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();

  } catch (error) {
    console.error('STORE MANAGER TRANSFER REPORT EXCEL DOWNLOAD ERROR:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to generate Store Manager Transfer Report Excel file',
    });
  }
}

module.exports = downloadTransferReportExcel;
