// src/routes/agreementRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
// Routes:
//   GET  /api/agreements/report         → JSON list from UPDATE_AGREEMENTS
//   GET  /api/agreements/report/excel   → .xlsx file download
// ─────────────────────────────────────────────────────────────────────────────

const { Router } = require('express');
const ExcelJS = require('exceljs');
const { fetchAllUpdateAgreementExcel } = require('./agreementService');

const router = Router();

// ────────────────────────────────────────────────────────────────────────────
// GET /api/agreements/report
// Returns a JSON array of agreement records.
//
// Query params (all optional):
//   queryText, region, route, customerType
// ────────────────────────────────────────────────────────────────────────────
router.get('/report', async (req, res) => {
  try {
    const params = {
      queryText:        req.query.queryText    || undefined,
      regionQuery:      req.query.region       || undefined,
      customerTypeQuery:req.query.customerType || undefined,
      routeNumber:      req.query.route        || undefined,
    };

    const agreements = await fetchAllUpdateAgreementExcel(params);
    res.json({
      success: true,
      total: agreements.length,
      data: agreements,
    });
  } catch (err) {
    console.error('GET /agreements/report error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/agreements/report/excel
// Streams an .xlsx file of UPDATE_AGREEMENTS to the client.
// ────────────────────────────────────────────────────────────────────────────
router.get('/report/excel', async (req, res) => {
  try {
    const params = {
      queryText:         req.query.queryText    || undefined,
      regionQuery:       req.query.region       || undefined,
      customerTypeQuery: req.query.customerType || undefined,
      routeNumber:       req.query.route        || undefined,
    };

    console.log('========== UPDATE AGREEMENT EXCEL DOWNLOAD STARTED ==========');
    const agreements = await fetchAllUpdateAgreementExcel(params);

    // Build Excel
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Update Agreements');

    const headers = [
      'Sl', 'Customer ID', 'Customer Name', 'Phone',
      'Region', 'Route', 'Customer Category', 'Added Date',
    ];

    // Title
    sheet.addRow(['Update Agreements Report']);
    sheet.mergeCells(`A1:${String.fromCharCode(64 + headers.length)}1`);
    sheet.getCell('A1').font      = { bold: true, size: 14, name: 'Calibri' };
    sheet.getCell('A1').alignment = { horizontal: 'center' };

    sheet.addRow([]); // blank

    // Header row
    const headerStyle = {
      font:      { bold: true, name: 'Calibri' },
      fill:      { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } },
      alignment: { horizontal: 'center', vertical: 'middle' },
    };
    const hRow = sheet.addRow(headers);
    hRow.eachCell(cell => {
      cell.font      = headerStyle.font;
      cell.fill      = headerStyle.fill;
      cell.alignment = headerStyle.alignment;
    });

    sheet.columns = headers.map(() => ({ width: 22 }));

    // Data rows
    agreements.forEach((a, i) => {
      const dateVal = a.addedDate
        ? new Date(typeof a.addedDate === 'number' ? a.addedDate : a.addedDate)
        : '';
      sheet.addRow([
        i + 1,
        a.customerId,
        a.customerName,
        a.customerPhone,
        a.region,
        a.route,
        a.customerCategory,
        dateVal ? dateVal.toLocaleDateString('en-GB') : '',
      ]);
    });

    sheet.views = [{ state: 'frozen', ySplit: 3 }];

    const buffer = await workbook.xlsx.writeBuffer();
    const today  = new Date().toISOString().slice(0, 10);
    const fileName = `update_agreements_report_${today}.xlsx`;

    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.byteLength);
    res.send(Buffer.from(buffer));

    console.log('========== UPDATE AGREEMENT EXCEL DOWNLOAD COMPLETED ==========');
  } catch (err) {
    console.error('GET /agreements/report/excel error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
