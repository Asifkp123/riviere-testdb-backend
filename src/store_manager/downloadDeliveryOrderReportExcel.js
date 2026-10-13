const ExcelJS = require('exceljs');
const fetchDeliveryOrderReport = require('./fetchDeliveryOrderReport');

async function downloadDeliveryOrderReportExcel(req, res) {
  try {
    const { regionId, fromDate, toDate, selectedRoute, executiveIds, showAllRoutes } = req.query;

    if (!regionId || !fromDate || !toDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, fromDate, and toDate are required query parameters",
      });
    }

    // Call fetchDeliveryOrderReport with a high limit to get all matching rows for the report
    const reportData = await fetchDeliveryOrderReport({
      regionId,
      startDate: fromDate,
      endDate: toDate,
      selectedRoute: selectedRoute || "",
      executiveIds,
      showAllRoutes: showAllRoutes === "true" || showAllRoutes === true,
      page: 1,
      limit: 100000,
    });

    const routeDataList = reportData.routeDataList || [];
    const totalRow = reportData.totalRowData;

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Delivery Order Report');

    // ---- Date range text ----
    const dateRangeText = `${fromDate} to ${toDate}`;

    // Determine the header for the first column depending on filters (mirroring Dart logic)
    const isRouteActive = !!selectedRoute && selectedRoute.trim() !== '' && selectedRoute !== 'No assigned routes';
    const isExecActive = !!executiveIds && String(executiveIds).trim() !== '';

    let firstColumnHeader = 'Route';
    const shouldShowAllRoutes = showAllRoutes === "true" || showAllRoutes === true;
    if ((isRouteActive || shouldShowAllRoutes) && isExecActive) {
      firstColumnHeader = 'Route/Executive';
    } else if (isExecActive) {
      firstColumnHeader = 'Executive';
    }

    // Header column names matching the order in the web view
    const headers = [
      'Sl',
      firstColumnHeader,
      'Total Load',
      'Balance',
      'Damage',
      'Total Sales',
      'Empty Return',
      'New Agreements',
      'Extra Agreements',
      'Deposit',
      'Deposit Amount',
      'Return Agreements',
      'Deposit Return',
      'Deposit Return Amount',
      'Cancel Agreements',
      'Lost Agreements',
      'Missing',
      'Excess',
    ];

    // ---- Row 1: Title ----
    sheet.getCell('B1').value = 'Delivery Order Report';
    sheet.getCell('B1').font = { bold: true, size: 14 };

    // ---- Row 2: Date range ----
    sheet.getCell('B2').value = `Date Range: ${dateRangeText}`;
    sheet.getCell('B2').font = { bold: true, size: 11 };

    // ---- Row 4: Headers ----
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
      // Light blue-grey fill for headers
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD9EAD3' }
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } }
      };
    });

    const rows = [];
    const num = (val) => {
      const n = Number(val);
      return isNaN(n) ? 0 : n;
    };

    // ---- Data rows ----
    routeDataList.forEach((r, idx) => {
      rows.push([
        idx + 1, // Sl
        r.routeName || '',
        num(r.totalLoad),
        num(r.balance),
        num(r.damage),
        num(r.totalSales),
        num(r.emptyUnloaded),
        num(r.newAgreements),
        num(r.extraAgreements),
        num(r.depositCount),
        num(r.depositAmount),
        num(r.returnAgreements),
        num(r.depositReturnCount),
        num(r.depositReturnAmount),
        num(r.cancelAgreements),
        num(r.lostAgreements),
        num(r.missing),
        num(r.excess),
      ]);
    });

    // ---- Total Row ----
    if (totalRow) {
      rows.push([
        '', // Sl (empty for total row)
        'Total',
        num(totalRow.totalLoad),
        num(totalRow.balance),
        num(totalRow.damage),
        num(totalRow.totalSales),
        num(totalRow.emptyUnloaded),
        num(totalRow.newAgreements),
        num(totalRow.extraAgreements),
        num(totalRow.depositCount),
        num(totalRow.depositAmount),
        num(totalRow.returnAgreements),
        num(totalRow.depositReturnCount),
        num(totalRow.depositReturnAmount),
        num(totalRow.cancelAgreements),
        num(totalRow.lostAgreements),
        num(totalRow.missing),
        num(totalRow.excess),
      ]);
    }

    sheet.addRows(rows, 'i');

    // ---- Style data rows and total row ----
    const dataStartRow = 5;
    const totalRowIndex = dataStartRow + rows.length - 1;

    for (let r = dataStartRow; r <= totalRowIndex; r++) {
      const row = sheet.getRow(r);
      const isTotal = (r === totalRowIndex && totalRow);

      for (let c = 1; c <= headers.length; c++) {
        const cell = row.getCell(c);
        
        // Font
        cell.font = {
          bold: isTotal,
          size: 10
        };

        // Alignments
        if (c === 2) {
          // Route/Executive name left aligned
          cell.alignment = { horizontal: 'left' };
        } else if (c === 1) {
          // Serial number center aligned
          cell.alignment = { horizontal: 'center' };
        } else {
          // Numbers right aligned
          cell.alignment = { horizontal: 'right' };
        }

        // Fill background
        if (isTotal) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFEFEFEF' } // Light grey for totals
          };
        } else {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFFFFFF' } // White for data
          };
        }

        // Borders
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFECECEC' } },
          left: { style: 'thin', color: { argb: 'FFECECEC' } },
          bottom: { style: 'thin', color: { argb: 'FFECECEC' } },
          right: { style: 'thin', color: { argb: 'FFECECEC' } }
        };

        // Formatting currency columns (Deposit Amount & Deposit Return Amount)
        if (c === 11 || c === 14) {
          cell.numFmt = '#,##0.00';
        }
      }
    }

    // ---- Column widths auto fit ----
    sheet.columns.forEach((col, i) => {
      let maxLen = 10;
      // Skip B1/B2/B3 title cells from calculating column width for B
      col.eachCell({ includeEmpty: true }, (cell, rowNumber) => {
        if (rowNumber < 4) return;
        const len = cell.value ? String(cell.value).length : 0;
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 3;
    });

    const fileName = `delivery_order_report_${fromDate}_to_${toDate}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);
    res.end();

  } catch (error) {
    console.error('DELIVERY ORDER REPORT EXCEL DOWNLOAD ERROR:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to generate Excel report',
    });
  }
}

module.exports = downloadDeliveryOrderReportExcel;
