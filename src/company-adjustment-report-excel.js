const express = require('express');
const ExcelJS = require('exceljs');
const fetchCompanyAdjustmentReportBigQuery = require('./admin/fetchCompanyAdjustmentReportBigQuery');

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
  let hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy} ${hh}:${min}`;
}

function fmtDateOnly(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function extractOtherProducts(hit) {
  const raw = hit.OTHER_PRODUCTS;
  if (!raw) return [];
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'object') {
    list = Object.values(raw);
  }

  return list.map((item) => {
    if (!item || typeof item !== 'object') {
      return { productName: '-', quantity: 0, price: 0.0, totalAmount: 0.0 };
    }
    const price = Number(item.PRICE || item.price || item.AMOUNT || item.amount || 0);
    const quantity = Number(item.quantity || item.QUANTITY || 0);
    const productName = String(item.productName || item.PRODUCT_NAME || item.name || '-');
    const validPrice = Number.isNaN(price) ? 0.0 : price;
    const validQuantity = Number.isNaN(quantity) ? 0 : quantity;
    return {
      productName,
      quantity: validQuantity,
      price: validPrice,
      totalAmount: validPrice * validQuantity,
    };
  });
}

// ---------------- MAIN ENDPOINT ----------------
router.get('/shortage-excess-report-excel', async (req, res) => {
  try {
    const params = req.query;
    const startDate = params.startDate || params.fromDate;
    const endDate = params.endDate || params.toDate;

    const bqResult = await fetchCompanyAdjustmentReportBigQuery({
      ...params,
      startDate,
      endDate,
      isExport: true,
    });

    const allHits = bqResult.data || [];

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');

    // 🧾 Title
    sheet.getCell('A1').value = 'Company Adjustment Report';
    sheet.getCell('A1').font = { bold: true, size: 14 };

    // 📅 Date Range
    const dateRangeText =
      startDate && endDate
        ? `Date Range: ${fmtDateOnly(startDate)} - ${fmtDateOnly(endDate)}`
        : 'Date Range: -';
    sheet.getCell('A2').value = dateRangeText;

    // 🏷️ Headers
    const headers = [
      'SL',
      'Region',
      'Route',
      'Date&Time',
      'Staff Name',
      'Product',
      'Quantity',
      'Amount',
      'Status',
      'Remark',
    ];

    const headerRowIndex = 4;
    const headerRow = sheet.getRow(headerRowIndex);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9D9D9' },
      };
    });
    headerRow.commit();

    // 📊 Fill Data exactly matching fetch results & Flutter UI table rows
    let rowIndex = headerRowIndex + 1;
    let serial = 1;

    allHits.forEach((hit) => {
      const region = hit.REGION_NAME ? String(hit.REGION_NAME) : '';
      let route = '';
      if (Array.isArray(hit.ROUTE_NUMBER)) {
        route = hit.ROUTE_NUMBER.join(', ');
      } else if (hit.ROUTE_NUMBER !== undefined && hit.ROUTE_NUMBER !== null) {
        route = String(hit.ROUTE_NUMBER);
      }
      const dateTimeStr = fmtDateTime(hit.ADDED_DATE);
      const staffName = hit.ADDED_BY_NAME ? String(hit.ADDED_BY_NAME) : '';
      const status = hit.APPROVAL_STATUS ? String(hit.APPROVAL_STATUS) : '';
      const remark = hit.REMARK ? String(hit.REMARK) : (hit.remark ? String(hit.remark) : '');

      const products = extractOtherProducts(hit);

      if (products.length === 0) {
        const row = sheet.getRow(rowIndex);
        row.values = [
          serial,
          region,
          route,
          dateTimeStr,
          staffName,
          '-',
          '-',
          '-',
          status,
          remark,
        ];
        rowIndex++;
      } else {
        products.forEach((p) => {
          const row = sheet.getRow(rowIndex);
          row.values = [
            serial,
            region,
            route,
            dateTimeStr,
            staffName,
            p.productName,
            p.quantity,
            p.totalAmount.toFixed(2),
            status,
            remark,
          ];
          rowIndex++;
        });
      }

      serial++;
    });

    // 📏 Column widths
    const widths = [8, 16, 16, 20, 20, 28, 12, 14, 14, 24];
    widths.forEach((w, i) => {
      sheet.getColumn(i + 1).width = w;
    });

    const fileName = `Company_Adjustment_Report_${Date.now()}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('COMPANY ADJUSTMENT EXCEL DOWNLOAD ERROR:', err);
    res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
  }
});

module.exports = router;