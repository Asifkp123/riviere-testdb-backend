const express = require('express');
const { downloadCouponRedemptionExcelBigQuery } = require('./admin/fetchCouponRedemptionBigQuery');

const router = express.Router();

// Main endpoint for Excel direct download powered by BigQuery
router.get('/coupon-redemption/excel-direct', (req, res) => {
  return downloadCouponRedemptionExcelBigQuery(req, res);
});

module.exports = router;
