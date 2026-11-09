const express = require('express');
const { downloadCouponCustomersExcelBigQuery } = require('./admin/fetchCouponCustomersBigQuery');

const router = express.Router();

// Main endpoint for Excel direct download powered by BigQuery
router.get('/customer-consumption-report/excel-direct', (req, res) => {
  return downloadCouponCustomersExcelBigQuery(req, res);
});

module.exports = router;
