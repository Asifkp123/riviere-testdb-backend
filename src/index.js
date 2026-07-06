const express = require("express");
const path = require("path");
require('dotenv').config({ path: path.join(__dirname, '.env') });
const cors = require("cors");
const compression = require("compression");
const todayDeliveryOverview = require("./today_delivery_overview");
const updateFiveGallonStock = require("./stock-update");
const decrementInStocks = require("./decrementInStock.js");
const { fetchSalesClearance, deleteSaleBackend } = require("./sales-clearance");
const decrementInStockTest = require("./decrementInStockTest");
const updateFiveGallonStockTest = require("./updateFivegallonStockTest");
const customerRoutes = require("./customer-excel-downloade/customerRoutes");
const agreementRoutes = require("./customer-excel-downloade/agreementRoutes");
const customerReportRouter = require("./customer-report-downloade");
const customerAgreementNewExcel = require("./service-agreement-new-report-excel");
const customerAgreementExtraExcel = require("./service-agreement-extra-report-excel");
const customerAgreementReturnExcel = require("./service-agreement-return-report-excel");
const customerAgreementLostExcel = require("./service-agreement-lost-report-excel");
const customerAgreementCancelExcel = require("./service-agreement-cancel-report-excel");
const existingCustomerExcel = require("./existing-customer-report-excel");
const customerCunsumptionExcel = require("./customer-consumption-report-excel");
const cancelledDsrExcel = require("./cancelled-dsr-excel");
const depositReportExcel = require("./deposit-report-excel");
const shiftedCustomerReportExcel = require("./shifted-customer-report-excel");
const newEnquiriesReportExcel = require("./new-enquiries-report-excel");
const couponCustomerReportExcel = require("./coupon-customer-report-excel");
const couponRedemptionReportExcel = require("./customer-redemption-report-excel");
const couponIssueReportExcel = require("./coupon-issue-report-excel");
const dsrClearanceExcel = require("./dsr-clearance-excel-report");
const fetchSeOrRouteSalesReportForCashier = require("./cashier_region_sale_report/fetchSeOrRouteSalesReportForCashier");
const fetchSeOrRouteSalesReportForHeadCashier = require("./head_cashier_total_sales_report/fetchSeOrRouteSalesReportForHeadCashier");
const fetchTotalProductsFromTotalSalesForHC = require("./head_cashier_total_sales_report/fetchTotalProductsFromTotalSalesForHC");
const fetchCustomersByCashReceivedForHC = require("./head_cashier_total_sales_report/fetchCustomersByCashReceivedForHC");
const fetchCustomersByPaymentTypeForHeadCashier = require("./head_cashier_total_sales_report/fetchCustomersByPaymentTypeForHeadCashier");
const fetchShortageOrExcessForHeadCashier = require("./head_cashier_total_sales_report/fetchShortageOrExcessForHeadCashier");
const fetchCouponReportsByRouteHeadCashier = require("./head_cashier_total_sales_report/fetchCouponReportsByRouteHeadCashier");
const fetchCouponSalesForHeadCashierNew = require("./head_cashier_total_sales_report/fetchCouponSalesForHeadCashierNew");
const fetchDepositReturnsHeadCash = require("./head_cashier_total_sales_report/fetchDepositReturnsHeadCash");
const fetchCustomersCreditDash = require("./head_cashier_total_sales_report/fetchCustomersCreditDash");
const fetchTotalProductsFromTotalSalesForCashier = require("./cashier_region_sale_report/fetchTotalProductsFromTotalSalesForCashier");
const incrementReceiverStockDriver = require("./Driver-StockUpdating/incrementReceiverStockDriver");
const incrementInStockExecutive = require("./salesExecutiveStockUpdate/incrementInStockExecutive");
const fetchCustomersByCashReceivedForCashier = require("./cashier_region_sale_report/fetchCustomersByCashReceivedForCashier");
const fetchCustomersByPaymentTypeForCashier = require("./cashier_region_sale_report/fetchCustomersByPaymentTypeForCashier");
const fetchShortageOrExcessForCashier = require("./cashier_region_sale_report/fetchShortageOrExcessForCashier");
const fetchCouponReportsByRouteCashier = require("./cashier_region_sale_report/fetchCouponReportsByRouteCashier");
const fetchCouponBookSalesForCashier = require("./cashier_region_sale_report/fetchCouponBookSalesForCashier");
const fetchDepositReturnsCashier = require("./cashier_region_sale_report/fetchDepositReturnsCashier");
const fetchCustomersCreditDashForCashier = require("./cashier_region_sale_report/fetchCustomersCreditDashForCashier");
const lostAdjustmentReportExcel = require("./lost-adjustment-report-excel");
const app = express();
app.use(compression({
  level: 6,
  threshold: 0
}));
// app.use(cors());
app.use(cors({
  origin: true,                
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Accept",
    "Origin"
  ],
  exposedHeaders: ["Content-Length", "X-Requested-With"]
}));

app.use(express.json());

app.get("/api/today-delivery-overview", async (req, res) => {
  try {
    const { regionId, startDate, endDate } = req.query;

    const data = await todayDeliveryOverview(
      regionId,
      startDate,
      endDate
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error:", error.message);

    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});




app.post("/api/update-five-gallon-stock", (req, res) => updateFiveGallonStock(req, res));
app.post("/api/update-five-gallon-stock-test", (req, res) => updateFiveGallonStockTest(req, res));
app.post("/api/decrement-in-stocks", (req, res) => decrementInStocks(req, res));
app.post("/api/fetch-sales-clearance", (req, res) => fetchSalesClearance(req, res));
app.post("/api/delete-sale", (req, res) => deleteSaleBackend(req, res));
app.post("/api/decrement-in-stocks-test", (req, res) => decrementInStockTest(req, res));
app.get("/api/health", (req, res) => res.status(200).json({ status: "ok" }));
app.use("/api/customers", customerRoutes);   // GET /api/customers/report
// GET /api/customers/report/excel
app.use("/api/agreements", agreementRoutes);  // GET /api/agreements/report
app.use("/api/customers/report", customerReportRouter);
app.use("/api/service-agreements/report/new", customerAgreementNewExcel);
app.use("/api/service-agreements/report/extra", customerAgreementExtraExcel);
app.use("/api/service-agreements/report/return", customerAgreementReturnExcel);
app.use("/api/service-agreements/report/lost", customerAgreementLostExcel);
app.use("/api/service-agreements/report/cancel", customerAgreementCancelExcel);
app.use("/api/existing-customers/report", existingCustomerExcel);
app.use("/api/consumption-report", customerCunsumptionExcel);
app.use("/api/cancelled-dsr-report", cancelledDsrExcel);
app.use("/api/deposit", depositReportExcel);
app.use("/api/shifted-customers/report", shiftedCustomerReportExcel);
app.use("/api/new-enquiries/report", newEnquiriesReportExcel);
app.use("/api/coupon-customers/report", couponCustomerReportExcel);
app.use("/api/coupon-redemptions/report", couponRedemptionReportExcel);
app.use("/api/coupon-issues/report", couponIssueReportExcel);
app.use("/api/dsr-clearance/report", dsrClearanceExcel);
app.use("/api/lost-adjustment/report", lostAdjustmentReportExcel);
const PORT = process.env.PORT || 8080;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
