const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin');

const router = express.Router();
const db = admin.firestore();
const COLLECTION_NAME = 'CASHIER_SETTLEMENT';

// ---------------- HELPER FUNCTIONS ----------------

function parseDate(val) {
  if (!val) return null;
  if (val.toDate && typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (typeof val === 'number') {
    return new Date(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return new Date(parseInt(trimmed, 10));

    // Handle YYYY-MM-DD or YYYY-MM-DD HH:mm:ss in local time
    const ymdMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (ymdMatch) {
      const year = parseInt(ymdMatch[1], 10);
      const month = parseInt(ymdMatch[2], 10) - 1;
      const day = parseInt(ymdMatch[3], 10);
      const hour = ymdMatch[4] ? parseInt(ymdMatch[4], 10) : 0;
      const min = ymdMatch[5] ? parseInt(ymdMatch[5], 10) : 0;
      const sec = ymdMatch[6] ? parseInt(ymdMatch[6], 10) : 0;
      const d = new Date(year, month, day, hour, min, sec);
      if (!isNaN(d.getTime())) return d;
    }

    // Handle DD-MM-YYYY or DD/MM/YYYY in local time
    const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (dmyMatch) {
      const day = parseInt(dmyMatch[1], 10);
      const month = parseInt(dmyMatch[2], 10) - 1;
      const year = parseInt(dmyMatch[3], 10);
      const hour = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
      const min = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
      const sec = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
      const d = new Date(year, month, day, hour, min, sec);
      if (!isNaN(d.getTime())) return d;
    }

    const isoCandidate = trimmed.includes(' ') ? trimmed.replace(' ', 'T') : trimmed;
    const d = new Date(isoCandidate);
    if (!isNaN(d.getTime())) return d;
    const directD = new Date(trimmed);
    if (!isNaN(directD.getTime())) return directD;
  }
  if (val instanceof Date && !isNaN(val.getTime())) return val;
  return null;
}

function formatDate(val) {
  const d = parseDate(val);
  if (!d) return val ? String(val) : '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

function safeNum(val) {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function safeInt(val) {
  if (val === null || val === undefined) return 0;
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : 0;
}

function isAllOrIgnored(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return s === '' || s === 'all' || s === 'select' || s === 'null' || s === 'undefined';
}

function isRouteMatch(docData, targetRoute) {
  if (isAllOrIgnored(targetRoute) || targetRoute === 'Select Routes' || targetRoute === 'Select Route' || targetRoute === 'Route') {
    return true;
  }
  const tRoute = String(targetRoute).trim().toLowerCase();
  const rawRoute = docData.ROUTE_NUMBER ?? docData.ROUTE ?? docData.routeNumber ?? docData.route;
  if (Array.isArray(rawRoute)) {
    return rawRoute.some((r) => String(r).trim().toLowerCase() === tRoute);
  }
  if (typeof rawRoute === 'string') {
    return String(rawRoute).trim().toLowerCase() === tRoute;
  }
  return false;
}

function isRegionMatch(docData, targetRegion) {
  if (isAllOrIgnored(targetRegion) || targetRegion === 'Region') {
    return true;
  }
  const tRegion = String(targetRegion).trim().toLowerCase();
  const regId = String(docData.REGION_ID ?? docData.regionId ?? '').trim().toLowerCase();
  const regName = String(docData.REGION ?? docData.region ?? '').trim().toLowerCase();
  return regId === tRegion || regName === tRegion;
}

function isStaffTypeMatch(docData, targetStaffType) {
  if (isAllOrIgnored(targetStaffType) || targetStaffType === 'Staff Type') {
    return true;
  }
  const tRole = String(targetStaffType).trim().toLowerCase();
  const docRole = String(docData.STAFF_JOB_ROLE ?? docData.staffJobRole ?? docData.JOB_ROLE ?? '').trim().toLowerCase();
  return docRole === tRole;
}

function isStaffMatch(docData, targetStaffId, targetStaffName) {
  if (targetStaffId && !isAllOrIgnored(targetStaffId)) {
    const tStaffId = String(targetStaffId).trim().toLowerCase();
    const docStaffId = String(docData.STAFF_ID ?? docData.staffId ?? '').trim().toLowerCase();
    if (docStaffId !== tStaffId) return false;
  }
  if (targetStaffName && !isAllOrIgnored(targetStaffName)) {
    const tStaffName = String(targetStaffName).trim().toLowerCase();
    const docStaffName = String(docData.STAFF_NAME ?? docData.staffName ?? docData.STAFF ?? '').trim().toLowerCase();
    if (!docStaffName.includes(tStaffName)) return false;
  }
  return true;
}

function isCashierMatch(docData, targetCashierId, targetCashierName) {
  if (targetCashierId && !isAllOrIgnored(targetCashierId) && targetCashierId !== 'Select Cashier') {
    const tCashierId = String(targetCashierId).trim().toLowerCase();
    const docCashierId = String(docData.CASHIER_ID ?? docData.cashierId ?? '').trim().toLowerCase();
    if (docCashierId !== tCashierId) return false;
  }
  if (targetCashierName && !isAllOrIgnored(targetCashierName) && targetCashierName !== 'Select Cashier') {
    const tCashierName = String(targetCashierName).trim().toLowerCase();
    const docCashierName = String(docData.CASHIER ?? docData.cashier ?? '').trim().toLowerCase();
    if (!docCashierName.includes(tCashierName)) return false;
  }
  return true;
}

// ---------------- EXCEL EXPORT HANDLER (BM) ----------------

async function handleSettlementReportExcelBM(req, res) {
  try {
    const {
      regionId,
      region,
      userRegion,
      route,
      routeNo,
      routeNumber,
      staffJobRole,
      staffType,
      staffId,
      staffName,
      staff,
      selectedStaff,
      cashierId,
      cashier,
      selectedCashier,
      fromDate,
      toDate,
      startDate,
      endDate,
      singleDate,
      selectedMonth,
      queryText,
      searchText,
      reportTitle,
    } = req.query;

    const selectedRegion = regionId || region || userRegion;
    const selectedRoute = routeNo || routeNumber || route;
    const selectedStaffRole = staffJobRole || staffType;
    const targetStaffName = staffName || staff || selectedStaff;
    const targetCashierName = cashier || selectedCashier;
    const fromDateParam = fromDate || startDate;
    const toDateParam = toDate || endDate;
    const searchFilter = (searchText || queryText || '').trim().toLowerCase();

    let fromD = null;
    let toD = null;

    if (fromDateParam || toDateParam) {
      if (fromDateParam) {
        fromD = parseDate(fromDateParam);
        if (fromD) fromD = new Date(fromD.getFullYear(), fromD.getMonth(), fromD.getDate(), 0, 0, 0, 0);
      }
      if (toDateParam) {
        toD = parseDate(toDateParam);
        if (toD) toD = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59, 999);
      }
    } else if (singleDate) {
      const sD = parseDate(singleDate);
      if (sD) {
        fromD = new Date(sD.getFullYear(), sD.getMonth(), sD.getDate(), 0, 0, 0, 0);
        toD = new Date(sD.getFullYear(), sD.getMonth(), sD.getDate(), 23, 59, 59, 999);
      }
    } else if (selectedMonth) {
      const mD = parseDate(selectedMonth);
      if (mD) {
        fromD = new Date(mD.getFullYear(), mD.getMonth(), 1, 0, 0, 0, 0);
        const lastDay = new Date(mD.getFullYear(), mD.getMonth() + 1, 0).getDate();
        toD = new Date(mD.getFullYear(), mD.getMonth(), lastDay, 23, 59, 59, 999);
      }
    }

    console.log('[BM] Fetching CASHIER_SETTLEMENT for Excel export with filters:', {
      selectedRegion,
      selectedRoute,
      selectedStaffRole,
      staffId,
      targetStaffName,
      cashierId,
      targetCashierName,
      fromD,
      toD,
      searchFilter,
    });

    let queryRef = db.collection(COLLECTION_NAME);

    // If region filter is provided and not All, use server-side filter
    if (selectedRegion && !isAllOrIgnored(selectedRegion) && selectedRegion !== 'Region') {
      let regionToFilter = selectedRegion;
      if (!/^\d+$/.test(String(selectedRegion).trim())) {
        try {
          const regSnap = await db.collection('REGIONS').where('REGION_NAME', '==', selectedRegion).limit(1).get();
          if (!regSnap.empty) {
            regionToFilter = regSnap.docs[0].id;
          }
        } catch (e) {
          console.warn('[BM] Could not resolve region name to ID:', e.message);
        }
      }
      if (/^\d+$/.test(String(regionToFilter).trim())) {
        queryRef = queryRef.where('REGION_ID', '==', String(regionToFilter).trim());
      } else {
        queryRef = queryRef.where('REGION', '==', regionToFilter);
      }
    }
    if (selectedStaffRole && !isAllOrIgnored(selectedStaffRole) && selectedStaffRole !== 'Staff Type') {
      let roleToFilter = selectedStaffRole;
      if (roleToFilter.toLowerCase() === 'executive' || roleToFilter.toLowerCase() === 'sales executive') {
        roleToFilter = 'Sales Executive';
      }
      queryRef = queryRef.where('STAFF_JOB_ROLE', '==', roleToFilter);
    }
    if (cashierId && !isAllOrIgnored(cashierId) && cashierId !== 'Select Cashier') {
      queryRef = queryRef.where('CASHIER_ID', '==', cashierId);
    }

    const snapshot = await queryRef.get();
    let records = [];

    snapshot.forEach((doc) => {
      const data = doc.data() || {};
      data.id = doc.id;

      // Post-query filtering for robust criteria matching
      if (!isRegionMatch(data, selectedRegion)) return;
      if (!isRouteMatch(data, selectedRoute)) return;
      if (!isStaffTypeMatch(data, selectedStaffRole)) return;
      if (!isStaffMatch(data, staffId, targetStaffName)) return;
      if (!isCashierMatch(data, cashierId, targetCashierName)) return;

      // Date check
      const addedDate = parseDate(data.ADDED_DATE) || parseDate(data.CREATED_AT) || parseDate(data.SETTLEMENT_DATE) || parseDate(data.DATE);
      if (fromD && addedDate && addedDate < fromD) return;
      if (toD && addedDate && addedDate > toD) return;
      if ((fromD || toD) && !addedDate) return;

      // Search text filter
      if (searchFilter) {
        const staffStr = String(data.STAFF_NAME || data.staffName || '').toLowerCase();
        const cashierStr = String(data.CASHIER || data.cashier || '').toLowerCase();
        const routeStr = Array.isArray(data.ROUTE_NUMBER)
          ? data.ROUTE_NUMBER.join(' ').toLowerCase()
          : String(data.ROUTE_NUMBER || '').toLowerCase();
        if (!staffStr.includes(searchFilter) && !cashierStr.includes(searchFilter) && !routeStr.includes(searchFilter)) {
          return;
        }
      }

      records.push({
        doc: data,
        dateObj: addedDate,
      });
    });

    // Sort descending by date
    records.sort((a, b) => {
      const timeA = a.dateObj ? a.dateObj.getTime() : 0;
      const timeB = b.dateObj ? b.dateObj.getTime() : 0;
      return timeB - timeA;
    });

    // Calculate totals for summary and footer
    let totalSalesByCard = 0;
    let totalSalesByCardCount = 0;
    let totalCorporateCustomer = 0;
    let totalCorporateCustomerCount = 0;
    let totalSalesByCash = 0;
    let totalSalesByCashCount = 0;
    let totalSalesAmount = 0;
    let totalReceivedAmount = 0;
    let totalSalesByCouponAmount = 0;
    let totalSalesByCouponCount = 0;
    let totalSalesByCredit = 0;
    let totalSalesByCreditCount = 0;
    let totalPenalty = 0;
    let totalPenaltyCount = 0;
    let totalDepositReturned = 0;
    let totalDepositReturnedCount = 0;
    let totalCouponBookSale = 0;
    let totalCouponBookSaleCount = 0;
    let totalShortage = 0;
    let totalShortageCount = 0;
    let totalCredit = 0;
    let totalExcess = 0;

    records.forEach(({ doc }) => {
      const sCard = safeNum(doc.SALES_BY_CARD);
      const sCardCount = safeInt(doc.SALES_BY_CARD_COUNT);
      const corpAmt = safeNum(doc.CORPORATE_CUSTOMER_AMOUNT ?? doc.SALES_BY_CREDIT);
      const corpCount = safeInt(doc.CORPORATE_CUSTOMER_COUNT ?? doc.SALES_BY_CREDIT_COUNT);
      const sCash = safeNum(doc.SALES_BY_CASH);
      const sCashCount = safeInt(doc.SALES_BY_CASH_COUNT);
      const totSale = safeNum(doc.TOTAL_SALES_AMOUNT);
      const recAmt = safeNum(doc.RECEIVED_AMOUNT ?? doc.CASH_RECEIVED);
      const sCoupon = safeNum(doc.SALES_BY_COUPON_AMOUNT);
      const sCouponCount = safeInt(doc.SALES_BY_COUPON_COUNT);
      const sCredit = safeNum(doc.SALES_BY_CREDIT);
      const sCreditCount = safeInt(doc.SALES_BY_CREDIT_COUNT);
      const pen = safeNum(doc.COMPANY_ADJUSTMENT ?? doc.PENALTY);
      const penCount = safeInt(doc.PENALTY_COUNT);
      const depRet = safeNum(doc.DEPOSIT_RETURNED_AMOUNT);
      const depRetCount = safeInt(doc.DEPOSIT_RETURNED_COUNT);
      const cBook = safeNum(doc.COUPON_BOOK_SALE_AMOUNT);
      const cBookCount = safeInt(doc.COUPON_BOOK_SALE_COUNT);
      const shAmt = safeNum(doc.SHORTAGE_AMOUNT);
      const shCount = safeInt(doc.SHORTAGE_COUNT);
      const crAmt = safeNum(doc.CREDIT_AMOUNT ?? doc.PENDING_AMOUNT);

      totalSalesByCard += sCard;
      totalSalesByCardCount += sCardCount;
      totalCorporateCustomer += corpAmt;
      totalCorporateCustomerCount += corpCount;
      totalSalesByCash += sCash;
      totalSalesByCashCount += sCashCount;
      totalSalesAmount += totSale;
      totalReceivedAmount += recAmt;
      totalSalesByCouponAmount += sCoupon;
      totalSalesByCouponCount += sCouponCount;
      totalSalesByCredit += sCredit;
      totalSalesByCreditCount += sCreditCount;
      totalPenalty += pen;
      totalPenaltyCount += penCount;
      totalDepositReturned += depRet;
      totalDepositReturnedCount += depRetCount;
      totalCouponBookSale += cBook;
      totalCouponBookSaleCount += cBookCount;
      totalShortage += shAmt;
      totalShortageCount += shCount;
      totalCredit += crAmt;
      totalExcess += safeNum(doc.EXCESS_AMOUNT ?? doc.excessAmount);
    });

    // ---------------- BUILD WORKBOOK ----------------
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Riviere Water System';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Settlement Report');

    // Title Row
    sheet.mergeCells('A1:W1');
    const titleCell = sheet.getCell('A1');
    titleCell.value = reportTitle || 'Cashier Settlement Report';
    titleCell.font = { name: 'Arial', size: 16, bold: true, color: { argb: 'FF1F4E79' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 30;

    // Generated Date Row
    sheet.getCell('A2').value = `Generated Date: ${formatDate(new Date())} ${new Date().toLocaleTimeString()}`;
    sheet.getCell('A2').font = { name: 'Arial', size: 10, italic: true, bold: true };
    sheet.getRow(2).height = 20;

    // SUMMARY Section
    let curRow = 4;
    sheet.getCell(`A${curRow}`).value = 'SUMMARY';
    sheet.getCell(`A${curRow}`).font = { name: 'Arial', size: 13, bold: true };
    sheet.getCell(`A${curRow}`).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD3D3D3' },
    };
    sheet.mergeCells(`A${curRow}:B${curRow}`);
    curRow++;

    // Summary Header
    sheet.getCell(`A${curRow}`).value = 'Description';
    sheet.getCell(`B${curRow}`).value = 'Amount (AED)';
    sheet.getCell(`A${curRow}`).font = { name: 'Arial', size: 11, bold: true };
    sheet.getCell(`B${curRow}`).font = { name: 'Arial', size: 11, bold: true };
    sheet.getCell(`A${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    sheet.getCell(`B${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    curRow++;

    const summaryRows = [
      ['Total Sales by Card', totalSalesByCard.toFixed(2)],
      ['Total Corporate Customer', totalCorporateCustomer.toFixed(2)],
      ['Total Sales by Cash', totalSalesByCash.toFixed(2)],
      ['Total Sales Amount', totalSalesAmount.toFixed(2)],
      ['Total Received Amount', totalReceivedAmount.toFixed(2)],
      ['Total Sales by Coupon', totalSalesByCouponAmount.toFixed(2)],
      ['Total Credit', totalCredit.toFixed(2)],
      ['Total Deposit Returned', totalDepositReturned.toFixed(2)],
      ['Total Shortage', totalShortage.toFixed(2)],
    ];

    summaryRows.forEach(([desc, amt]) => {
      sheet.getCell(`A${curRow}`).value = desc;
      sheet.getCell(`B${curRow}`).value = Number(amt);
      sheet.getCell(`B${curRow}`).numFmt = '#,##0.00';
      sheet.getCell(`B${curRow}`).alignment = { horizontal: 'right' };
      curRow++;
    });

    curRow += 2;

    // DETAILED RECORDS Header
    sheet.getCell(`A${curRow}`).value = 'DETAILED RECORDS';
    sheet.getCell(`A${curRow}`).font = { name: 'Arial', size: 13, bold: true };
    sheet.getCell(`A${curRow}`).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFD3D3D3' },
    };
    sheet.mergeCells(`A${curRow}:W${curRow}`);
    sheet.getRow(curRow).height = 24;
    curRow++;

    // Table Column Headers (19 columns)
    const headers = [
      'Sl No',
      'Date',
      'Time',
      'Route',
      'Cashier',
      'Staff',
      'Sales by Card',
      'Corporate Customer',
      'Sales by Cash',
      'Total Sales Amount',
      'Total Received Amount',
      'Sales by Coupon',
      'Sales By Credit',
      'Bottle Loss',
      'Deposit Return',
      'Coupon Book Sale',
      'Shortage',
      'Credit',
      'Credit Party',
    ];

    const tableHeaderRow = sheet.getRow(curRow);
    headers.forEach((h, idx) => {
      const cell = tableHeaderRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF1F4E79' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9E1F2' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin' },
        bottom: { style: 'thin' },
        left: { style: 'thin' },
        right: { style: 'thin' },
      };
    });
    tableHeaderRow.height = 28;
    curRow++;

    // Populate Table Rows
    records.forEach(({ doc, dateObj }, index) => {
      const routeStr = Array.isArray(doc.ROUTE_NUMBER)
        ? doc.ROUTE_NUMBER.join(', ')
        : String(doc.ROUTE_NUMBER || '');

      const sCard = safeNum(doc.SALES_BY_CARD);
      const sCardCount = safeInt(doc.SALES_BY_CARD_COUNT);
      const corpAmt = safeNum(doc.CORPORATE_CUSTOMER_AMOUNT ?? doc.SALES_BY_CREDIT);
      const corpCount = safeInt(doc.CORPORATE_CUSTOMER_COUNT ?? doc.SALES_BY_CREDIT_COUNT);
      const sCash = safeNum(doc.SALES_BY_CASH);
      const sCashCount = safeInt(doc.SALES_BY_CASH_COUNT);
      const totSale = safeNum(doc.TOTAL_SALES_AMOUNT);
      const recAmt = safeNum(doc.RECEIVED_AMOUNT ?? doc.CASH_RECEIVED);
      const sCoupon = safeNum(doc.SALES_BY_COUPON_AMOUNT);
      const sCouponCount = safeInt(doc.SALES_BY_COUPON_COUNT);
      const sCredit = safeNum(doc.SALES_BY_CREDIT);
      const sCreditCount = safeInt(doc.SALES_BY_CREDIT_COUNT);
      const pen = safeNum(doc.COMPANY_ADJUSTMENT ?? doc.PENALTY);
      const penCount = safeInt(doc.PENALTY_COUNT);
      const depRet = safeNum(doc.DEPOSIT_RETURNED_AMOUNT);
      const depRetCount = safeInt(doc.DEPOSIT_RETURNED_COUNT);
      const cBook = safeNum(doc.COUPON_BOOK_SALE_AMOUNT);
      const cBookCount = safeInt(doc.COUPON_BOOK_SALE_COUNT);
      const shAmt = safeNum(doc.SHORTAGE_AMOUNT);
      const shCount = safeInt(doc.SHORTAGE_COUNT);
      const crAmt = safeNum(doc.CREDIT_AMOUNT ?? doc.PENDING_AMOUNT);

      const rowValues = [
        index + 1,
        dateObj ? formatDate(dateObj) : (doc.DATE || ''),
        doc.ADDED_TIME || doc.ADDED_BY_TIME || '',
        routeStr,
        doc.CASHIER || '',
        doc.STAFF_NAME || '',
        `${sCard.toFixed(2)} (${sCardCount})`,
        `${corpAmt.toFixed(2)} (${corpCount})`,
        `${sCash.toFixed(2)} (${sCashCount})`,
        totSale.toFixed(2),
        recAmt.toFixed(2),
        `${sCoupon.toFixed(2)} (${sCouponCount})`,
        `${sCredit.toFixed(2)} (${sCreditCount})`,
        `${pen.toFixed(2)} (${penCount})`,
        `${depRet.toFixed(2)} (${depRetCount})`,
        `${cBook.toFixed(2)} (${cBookCount})`,
        `${shAmt.toFixed(2)} (${shCount})`,
        crAmt.toFixed(2),
        doc.CASHIER || '',
      ];

      const row = sheet.getRow(curRow);
      row.values = rowValues;
      row.height = 22;

      // Alternating row styling
      const isEven = index % 2 === 0;
      const bgArgb = isEven ? 'FFFFFFFF' : 'FFF9FBFD';

      for (let colIdx = 1; colIdx <= headers.length; colIdx++) {
        const cell = row.getCell(colIdx);
        cell.font = { name: 'Arial', size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
          right: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        };
        // Alignment
        if (colIdx === 1 || colIdx === 2 || colIdx === 3) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colIdx >= 7 && colIdx <= 18) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }
      }
      curRow++;
    });

    // Total Row
    const totalRowValues = [
      'TOTAL',
      '',
      '',
      '',
      '',
      '',
      `${totalSalesByCard.toFixed(2)} (${totalSalesByCardCount})`,
      `${totalCorporateCustomer.toFixed(2)} (${totalCorporateCustomerCount})`,
      `${totalSalesByCash.toFixed(2)} (${totalSalesByCashCount})`,
      totalSalesAmount.toFixed(2),
      totalReceivedAmount.toFixed(2),
      `${totalSalesByCouponAmount.toFixed(2)} (${totalSalesByCouponCount})`,
      `${totalSalesByCredit.toFixed(2)} (${totalSalesByCreditCount})`,
      `${totalPenalty.toFixed(2)} (${totalPenaltyCount})`,
      `${totalDepositReturned.toFixed(2)} (${totalDepositReturnedCount})`,
      `${totalCouponBookSale.toFixed(2)} (${totalCouponBookSaleCount})`,
      `${totalShortage.toFixed(2)} (${totalShortageCount})`,
      totalCredit.toFixed(2),
      '',
    ];

    const totalRow = sheet.getRow(curRow);
    totalRow.values = totalRowValues;
    totalRow.height = 26;

    for (let colIdx = 1; colIdx <= headers.length; colIdx++) {
      const cell = totalRow.getCell(colIdx);
      cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF000000' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD3D3D3' } };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF000000' } },
        bottom: { style: 'medium', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
      };
      if (colIdx >= 7 && colIdx <= 18) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    }

    // Auto-fit column widths based on content
    sheet.columns.forEach((column, colIdx) => {
      let maxLen = headers[colIdx] ? headers[colIdx].length : 10;
      column.eachCell({ includeEmpty: false }, (cell) => {
        const str = cell.value ? String(cell.value) : '';
        if (str.length > maxLen) maxLen = str.length;
      });
      column.width = Math.min(Math.max(maxLen + 4, 12), 35);
    });

    const fileName = `settlement_report_${formatDate(new Date()).replace(/\//g, '-')}.xlsx`;
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);

    res.send(buffer);
  } catch (err) {
    console.error('BM SETTLEMENT REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate BM Settlement Report Excel', details: err.message });
  }
}

// Register routes
router.get('/excel-direct', handleSettlementReportExcelBM);
router.get('/settlement-report/excel-direct', handleSettlementReportExcelBM);

module.exports = router;
