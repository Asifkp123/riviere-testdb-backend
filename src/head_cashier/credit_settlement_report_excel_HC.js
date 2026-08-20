const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('firebase-admin');

const router = express.Router();
const COLLECTION_NAME = 'CREDIT_SETTLEMENT';

function getDb() {
  return admin.apps.length ? admin.firestore() : admin.initializeApp().firestore();
}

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

function formatTime(val) {
  const d = parseDate(val);
  if (!d) return '';
  let hour = d.getHours();
  const minute = String(d.getMinutes()).padStart(2, '0');
  const period = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${period}`;
}

function safeNum(val) {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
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
  const rawRoute = docData.ROUTE_NUMBER ?? docData.ROUTE ?? docData.STAFF_ROUTE ?? docData.routeNumber ?? docData.route;
  if (Array.isArray(rawRoute)) {
    return rawRoute.some((r) => {
      const s = String(r).trim().toLowerCase();
      return s === tRoute || s === `route ${tRoute}` || tRoute === `route ${s}`;
    });
  }
  if (rawRoute !== null && rawRoute !== undefined) {
    const s = String(rawRoute).trim().toLowerCase();
    return s === tRoute || s === `route ${tRoute}` || tRoute === `route ${s}`;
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
  const docRole = String(docData.STAFF_JOB_ROLE ?? docData.staffJobRole ?? docData.JOB_ROLE ?? docData.SEARCH_TYPE ?? '').trim().toLowerCase();
  if (tRole === 'executive' || tRole === 'sales executive') {
    return docRole.includes('executive');
  }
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
    const docStaffName = String(docData.STAFF_NAME ?? docData.staffName ?? docData.SALESMAN_NAME ?? docData.salesmanName ?? '').trim().toLowerCase();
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
    const docCashierName = String(docData.ADDED_BY_NAME ?? docData.CASHIER ?? docData.cashier ?? '').trim().toLowerCase();
    if (!docCashierName.includes(tCashierName)) return false;
  }
  return true;
}

// ---------------- EXCEL EXPORT HANDLER (HEAD CASHIER) ----------------

async function handleCreditSettlementReportExcelHC(req, res) {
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

    console.log('[HC] Fetching CREDIT_SETTLEMENT for Excel export with filters:', {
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

    let queryRef = getDb().collection(COLLECTION_NAME).where('TYPE', '==', 'SETTLED');

    if (selectedRegion && !isAllOrIgnored(selectedRegion) && selectedRegion !== 'Region') {
      queryRef = queryRef.where('REGION_ID', '==', selectedRegion);
    }

    const snapshot = await queryRef.get();
    let records = [];

    snapshot.forEach((doc) => {
      const data = doc.data() || {};
      data.id = doc.id;

      if (!isRegionMatch(data, selectedRegion)) return;
      if (!isRouteMatch(data, selectedRoute)) return;
      if (!isStaffTypeMatch(data, selectedStaffRole)) return;
      if (!isStaffMatch(data, staffId, targetStaffName)) return;
      if (!isCashierMatch(data, cashierId, targetCashierName)) return;

      const addedDate = parseDate(data.ADDED_BY_DATE) || parseDate(data.ADDED_DATE) || parseDate(data.SETTLEMENT_DATE) || parseDate(data.CREATED_AT);
      if (fromD && addedDate && addedDate < fromD) return;
      if (toD && addedDate && addedDate > toD) return;
      if ((fromD || toD) && !addedDate) return;

      if (searchFilter) {
        const staffStr = String(data.STAFF_NAME || data.SALESMAN_NAME || data.salesmanName || '').toLowerCase();
        const cashierStr = String(data.ADDED_BY_NAME || data.CASHIER || data.cashier || '').toLowerCase();
        const routeStr = Array.isArray(data.ROUTE_NUMBER)
          ? data.ROUTE_NUMBER.join(' ').toLowerCase()
          : String(data.STAFF_ROUTE || data.ROUTE_NUMBER || '').toLowerCase();
        if (!staffStr.includes(searchFilter) && !cashierStr.includes(searchFilter) && !routeStr.includes(searchFilter)) {
          return;
        }
      }

      records.push({
        doc: data,
        dateObj: addedDate,
      });
    });

    records.sort((a, b) => {
      const timeA = a.dateObj ? a.dateObj.getTime() : 0;
      const timeB = b.dateObj ? b.dateObj.getTime() : 0;
      return timeB - timeA;
    });

    let totalCreditAmount = 0;
    let totalAmountPaid = 0;
    let totalCreditBalance = 0;

    records.forEach(({ doc }) => {
      const crAmt = safeNum(doc.TOTAL_CREDIT ?? doc.CREDIT_AMOUNT ?? doc.CREDIT ?? doc.CREDIT_SETTLEMENT_AMOUNT);
      const paidAmt = safeNum(doc.RECEIVED_AMOUNT ?? doc.CASH_RECEIVED ?? doc.AMOUNT_PAID);
      const balAmt = safeNum(doc.PENDING_AMOUNT ?? doc.CREDIT_BALANCE ?? doc.BALANCE_AMOUNT);

      totalCreditAmount += crAmt;
      totalAmountPaid += paidAmt;
      totalCreditBalance += balAmt;
    });

    // ---------------- BUILD WORKBOOK ----------------
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Riviere Water System';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Credit Settlement');

    // Title
    sheet.mergeCells('A1:I1');
    const titleCell = sheet.getCell('A1');
    titleCell.value = reportTitle || 'Head Cashier Credit Settlement Report';
    titleCell.font = { name: 'Arial', size: 16, bold: true, color: { argb: 'FF1F4E79' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 30;

    // Generated Date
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

    sheet.getCell(`A${curRow}`).value = 'Description';
    sheet.getCell(`B${curRow}`).value = 'Amount (AED)';
    sheet.getCell(`A${curRow}`).font = { name: 'Arial', size: 11, bold: true };
    sheet.getCell(`B${curRow}`).font = { name: 'Arial', size: 11, bold: true };
    sheet.getCell(`A${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    sheet.getCell(`B${curRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    curRow++;

    const summaryRows = [
      ['Total Credit Amount', totalCreditAmount.toFixed(2)],
      ['Total Amount Paid', totalAmountPaid.toFixed(2)],
      ['Total Credit Balance', totalCreditBalance.toFixed(2)],
    ];

    summaryRows.forEach(([desc, amt]) => {
      sheet.getCell(`A${curRow}`).value = desc;
      sheet.getCell(`B${curRow}`).value = Number(amt);
      sheet.getCell(`B${curRow}`).numFmt = '#,##0.00';
      sheet.getCell(`B${curRow}`).alignment = { horizontal: 'right' };
      sheet.getCell(`A${curRow}`).font = { name: 'Arial', size: 10 };
      sheet.getCell(`B${curRow}`).font = { name: 'Arial', size: 10 };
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
    sheet.mergeCells(`A${curRow}:I${curRow}`);
    sheet.getRow(curRow).height = 24;
    curRow++;

    // Table Headers (9 columns)
    const headers = [
      'Sl No',
      'Date',
      'Time',
      'Cashier',
      'Route',
      'Salesman',
      'Credit Amount',
      'Amount Paid',
      'Credit Balance',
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
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin' },
        bottom: { style: 'thin' },
        left: { style: 'thin' },
        right: { style: 'thin' },
      };
    });
    tableHeaderRow.height = 28;
    curRow++;

    // Populate Rows
    records.forEach(({ doc, dateObj }, index) => {
      const routeStr = doc.STAFF_ROUTE || (Array.isArray(doc.ROUTE_NUMBER) ? doc.ROUTE_NUMBER.join(', ') : String(doc.ROUTE_NUMBER || ''));
      const timeStr = doc.ADDED_BY_TIME || doc.ADDED_TIME || (dateObj ? formatTime(dateObj) : '');

      const crAmt = safeNum(doc.TOTAL_CREDIT ?? doc.CREDIT_AMOUNT ?? doc.CREDIT ?? doc.CREDIT_SETTLEMENT_AMOUNT);
      const paidAmt = safeNum(doc.RECEIVED_AMOUNT ?? doc.CASH_RECEIVED ?? doc.AMOUNT_PAID);
      const balAmt = safeNum(doc.PENDING_AMOUNT ?? doc.CREDIT_BALANCE ?? doc.BALANCE_AMOUNT);

      const rowValues = [
        index + 1,
        dateObj ? formatDate(dateObj) : (doc.DATE || ''),
        timeStr,
        doc.ADDED_BY_NAME || doc.CASHIER || '',
        routeStr,
        doc.STAFF_NAME || doc.SALESMAN_NAME || '',
        crAmt.toFixed(2),
        paidAmt.toFixed(2),
        balAmt.toFixed(2),
      ];

      const row = sheet.getRow(curRow);
      row.values = rowValues;
      row.height = 22;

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
        if (colIdx === 1 || colIdx === 2 || colIdx === 3) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colIdx >= 7 && colIdx <= 9) {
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
      totalCreditAmount.toFixed(2),
      totalAmountPaid.toFixed(2),
      totalCreditBalance.toFixed(2),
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
      if (colIdx >= 7 && colIdx <= 9) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    }

    // Auto-fit columns
    sheet.columns.forEach((column, colIdx) => {
      let maxLen = headers[colIdx] ? headers[colIdx].length : 10;
      column.eachCell({ includeEmpty: false }, (cell) => {
        const str = cell.value ? String(cell.value) : '';
        if (str.length > maxLen) maxLen = str.length;
      });
      column.width = Math.min(Math.max(maxLen + 4, 12), 35);
    });

    const fileName = `credit_settlement_report_${formatDate(new Date()).replace(/\//g, '-')}.xlsx`;
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);

    res.send(buffer);
  } catch (err) {
    console.error('HEAD CASHIER CREDIT SETTLEMENT REPORT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Head Cashier Credit Settlement Report Excel', details: err.message });
  }
}

router.get('/excel-direct', handleCreditSettlementReportExcelHC);
router.get('/credit-settlement-report/excel-direct', handleCreditSettlementReportExcelHC);

module.exports = router;
