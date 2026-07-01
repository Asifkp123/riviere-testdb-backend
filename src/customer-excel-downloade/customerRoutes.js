// src/routes/customerRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
// Routes:
//   GET  /api/customers/report          → JSON list of customers
//   GET  /api/customers/report/excel    → .xlsx file download
// ─────────────────────────────────────────────────────────────────────────────

const { Router } = require('express');
const { fetchAllCustomersForExcel } = require('./customerService');      // same folder, no change
const { buildCustomerDetailsExcel } = require('./customerExcelBuilder'); // same folder, no change

const router = Router();

// ── Helper: parse query params into the filter object ─────────────────────────
function buildFilterParams(query) {
  return {
    fromWhere:              query.fromWhere              || undefined,
    fromPetBottle:          query.fromPetBottle          || undefined,
    fromPetBottleFoc:       query.fromPetBottleFoc       || undefined,
    queryText:              query.queryText              || undefined,
    regionQuery:            query.region                 || undefined,
    salesExecutiveQuery:    query.salesExecutive         || undefined,
    customerTypeQuery:      query.customerType           || undefined,
    serviceDayQuery:        query.serviceDay             || undefined,
    statusQuery:            query.status                 || undefined,
    routeNumber:            query.route                  || undefined,
    dsrBottlesQuery:        query.dsrBottles             || undefined,
    building:               query.building               || undefined,
    buildingNumber:         query.buildingNumber         || undefined,
    location:               query.location               || undefined,
    salesManQuery:          query.salesMan               || undefined,
    fromDate:               query.fromDate ? new Date(query.fromDate) : undefined,
    toDate:                 query.toDate   ? new Date(query.toDate)   : undefined,
    foc:                    query.foc                    || undefined,
    mFoc:                   query.mFoc                   || undefined,
    staffId:                query.staffId                || undefined,
    productQuery:           query.product                || undefined,
    customerPrice:          query.customerPrice          || undefined,
    customerStatus:         query.customerStatus         || undefined,
    customerVatCategory:    query.vatCategory            || undefined,
    customerCategory:       query.customerCategory       || undefined,
    customerType:           query.customerTypeFlag       || undefined,
    customerLocation:       query.customerLocation       || undefined,
    customerBuildingName:   query.customerBuildingName   || undefined,
    customerBuildingNumber: query.customerBuildingNumber || undefined,
    staffTypeQuery:         query.staffType              || undefined,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// GET /api/customers/report
// Returns a JSON array of CustomerReportModel objects matching the filters.
//
// Query params (all optional):
//   queryText, region, status, route, building, buildingNumber, location,
//   customerType, serviceDay, salesExecutive, salesMan, staffId, staffType,
//   product, customerPrice, vatCategory, customerCategory, customerLocation,
//   customerStatus, fromDate (ISO), toDate (ISO), foc, mFoc,
//   fromPetBottle (Yes), fromWhere (Existing), fromPetBottleFoc
// ────────────────────────────────────────────────────────────────────────────
router.get('/report', async (req, res) => {
  try {
    const params = buildFilterParams(req.query);
    const customers = await fetchAllCustomersForExcel(params);
    res.json({
      success: true,
      total: customers.length,
      data: customers,
    });
  } catch (err) {
    console.error('GET /customers/report error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// GET /api/customers/report/excel
// Streams an .xlsx file to the client.
//
// Same query params as /report.
// ────────────────────────────────────────────────────────────────────────────
router.get('/report/excel', async (req, res) => {
  try {
    const params = buildFilterParams(req.query);

    console.log('========== CUSTOMER DETAILS EXCEL DOWNLOAD STARTED ==========');
    const buffer = await buildCustomerDetailsExcel(params);

    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '-');
    const fileName = `customer_details_report_${today}.xlsx`;

    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.byteLength);

    res.send(Buffer.from(buffer));
    console.log('========== CUSTOMER DETAILS EXCEL DOWNLOAD COMPLETED ==========');
  } catch (err) {
    console.error('GET /customers/report/excel error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
