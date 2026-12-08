const { handleGenerateCustomerCode, startCustomerCodeListener } = require("./customerCodeService");
const fetchReActiveReportBigQuery = require('./admin/fetchReActiveReportBigQuery');
const { fetchRouteDetailsOverviewBigQuery } = require('./admin/fetchRouteDetailsOverviewBigQuery');
const fetchDsrClearanceReportBigQuery = require('./admin/fetchDsrClearanceReportBigQuery');
const fetchCancelledDsrReportBigQuery = require('./admin/fetchCancelledDsrReportBigQuery');
const { fetchExistingCustomersBigQuery } = require("./admin/fetchExistingCustomersBigQuery");
const { fetchFocRequestReportBigQuery } = require("./admin/fetchFocRequestReportBigQuery");
const { fetchFocRequestReportBigQueryGM } = require("./general_manager/fetchFocRequestReportBigQueryGM");
const { fetchFocRequestReportBigQueryBM } = require("./branch_manager/fetchFocRequestReportBigQueryBM");
const { fetchPriceRequestReportBigQuery } = require("./admin/fetchPriceRequestReportBigQuery");
const { fetchPriceRequestReportBigQueryGM } = require("./general_manager/fetchPriceRequestReportBigQueryGM");
const { fetchPriceRequestReportBigQueryBM } = require("./branch_manager/fetchPriceRequestReportBigQueryBM");
const { fetchCustomersBigQueryBM } = require("./branch_manager/fetchCustomersBigQueryBM");
const ExcelJS = require('exceljs');
const fetchCustomerConsumptionBigQuery = require('./admin/fetchCustomerConsumptionBigQuery');
const fetchShiftedCustomersBigQuery = require('./admin/fetchShiftedCustomersBigQuery');
const fetchNewEnquiriesBigQuery = require('./admin/fetchNewEnquiriesBigQuery');
const fetchAllCustomersBigQuery = require('./admin/fetchAllCustomersBigQuery');
const fetchDepositReportBigQuery = require('./admin/fetchDepositReportBigQuery');
const fetchCouponIssueReportBigQuery = require('./admin/fetchCouponIssueReportBigQuery');

const { generateDepositReportExcel } = require('./admin/adminDepositReportExcel');
const { searchCustomersBigQuery } = require('./admin/adminCustomerController');
const { customersAdvancedSearch } = require('./salesMan/customersAdvancedSearchController');
const { searchCustomersCustomerCareBigQuery } = require('./admin/customerCareCustomerController');
const { searchCustomerCareAdvBigQuery } = require('./customer_care/customer_care_customers_adv_search');
const { searchStaffBigQuery } = require('./admin/adminStaffController');
const express = require("express");
const path = require("path");
require('dotenv').config({ path: path.join(__dirname, '.env') });
const cors = require("cors");
const compression = require("compression");

const {
  startNotificationListener,
  sendPhoneOrderNotificationBackend
} = require("./notifications/notificationTrigger");
startNotificationListener();
startCustomerCodeListener();

// Initialize automated daily cron jobs (e.g. Customers, Service Agreements, Bills & Shifted Customers BigQuery Snapshots at 03:00-03:15 PM UAE Time)
const { executeCustomerSnapshotRefresh } = require("./cron/customerSnapshotCron");
const { executeServiceAgreementSnapshotRefresh } = require("./cron/serviceAgreementSnapshotCron");
const { executeBillsSnapshotRefresh } = require("./cron/billsSnapshotCron");
const { executeShiftedCustomersSnapshotRefresh } = require("./cron/shiftedCustomersSnapshotCron");
const { executeEnquiriesSnapshotRefresh } = require("./cron/enquiriesSnapshotCron");
const { executeServiceRequestSnapshotRefresh } = require("./cron/serviceRequestSnapshotCron");
const { executeComplaintsSnapshotRefresh } = require("./cron/complaintsSnapshotCron");
const { executeLostAdjustmentSnapshotRefresh } = require("./cron/lostAdjustmentSnapshotCron");
const { executePriceRequestSnapshotRefresh } = require("./cron/priceRequestSnapshotCron");
const { executeFocRequestSnapshotRefresh } = require("./cron/focRequestSnapshotCron");
const { executeCancelledDsrSnapshotRefresh } = require("./cron/cancelledDsrSnapshotCron");
const { executeReactiveCustomersSnapshotRefresh } = require("./cron/reactiveCustomersSnapshotCron");
const {
  initStartupMasterCatchup,
  executeSequentialSnapshots,
} = require("./cron/masterSnapshotRunner");
const { executeEffectiveDateNotificationDispatch } = require("./cron/effectiveDateNotificationCron");
const {
  executePhoneOrderAutoFix,
  startPhoneOrderAutoFixListener,
} = require("./cron/phoneOrderAutoFixCron");
const {
  executeQualityTaskAutoFix,
  startQualityTaskAutoFixListener,
} = require("./cron/qualityTaskAutoFixCron");
const {
  startRouteInspectionResetCron,
  startDriverInspectionResetCron,
  executeRouteInspectionReset,
  executeDriverInspectionReset,
  initStartupRouteInspectionCatchup,
} = require("./cron/resetDriverInspectionCron");

// Start real-time Phone Order auto-fix listener (automatically fixes stuck/reassigned orders in real-time)
startPhoneOrderAutoFixListener();

// Start real-time Quality & Replacement task auto-fix listener (auto-approves tasks assigned to routes for existing APKs)
startQualityTaskAutoFixListener();
executeQualityTaskAutoFix("STARTUP");

// Start daily route vehicle inspection reset cron (00:01 UAE Time)
startRouteInspectionResetCron();

// Run startup catch-up for daily route inspections (e.g. if Cloud Run cold-started after 00:01)
initStartupRouteInspectionCatchup();

// Run automated stale snapshot audit & catch-up for all 12 tables (low cost: only refreshes > 24h stale)
initStartupMasterCatchup();

const todayDeliveryOverview = require("./today_delivery_overview");
const todayDeliveryOverviewBigQuery = require("./today_delivery_overview_bigquery");
const todayDeliveryOverviewGM = require("./today_delivery_overview_gm");
const todayDeliveryOverviewGMBigQuery = require("./today_delivery_overview_gm_bigquery");
const updateFiveGallonStock = require("./stock-update");

const decrementInStocks = require("./decrementInStock.js");
const { fetchSalesClearance, deleteSaleBackend } = require("./sales-clearance");
const decrementInStockTest = require("./decrementInStockTest");
const searchCustomersOrBuildingInDriver = require("./customer-building-search-in-driver");
const selectAllCustomersId = require("./fetchAllCustomerIdBulkChange");
const { fetchPendingTasksHeaderCount } = require("./pendingTasksHeaderCount");
const { fetchInitialCouponCustomers, fetchCouponCustomerAtPage } = require("./fetch-coupon-customer-report-fetch"); // ADD THIS LINE
const updateFiveGallonStockTest = require("./updateFivegallonStockTest");
const customerRoutes = require("./customer-excel-downloade/customerRoutes");
const agreementRoutes = require("./customer-excel-downloade/agreementRoutes");
const customerReportRouter = require("./customer-report-downloade");
const serviceAgreementExcel = require("./service-agreement-report-excel");
const existingCustomerExcel = require("./existing-customer-report-excel");
const customerCunsumptionExcel = require("./customer-consumption-report-excel");
const cancelledDsrExcel = require("./cancelled-dsr-excel");
const depositReportExcel = require("./deposit-report-excel");
const shiftedCustomerReportExcel = require("./shifted-customer-report-excel");
const newEnquiriesReportExcel = require("./new-enquiries-report-excel");
const { generateNewEnquiriesExcel } = require("./branch_manager/new_enquiries_excel_BM");
const { fetchNewEnquiriesBigQueryBM } = require("./branch_manager/fetchNewEnquiriesBigQueryBM");
const { generateNewCustomersExcel } = require("./branch_manager/fetchNewCustomersBigQueryBM_excel");
const { fetchNewCustomersBigQueryBM } = require("./branch_manager/fetchNewCustomersBigQueryBM");
const couponCustomerReportExcel = require("./coupon-customer-report-excel");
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
const couponRedemptionReportExcel = require("./customer-redemption-report-excel");
const couponIssueReportExcel = require("./coupon-issue-report-excel");
const dsrClearanceExcel = require("./dsr-clearance-excel-report");
const customerComplaintsExcel = require("./customer-complaints-report-excel");
const fetchRegionSalesCashSheetSummaryData = require("./cashier_region_report_excel_pdf/downloadRegionSalesReportCashSheetExcel");
const fetchRegionSalesReportData = require("./cashier_region_report_excel_pdf/downloadRegionSalesReportExcel");
const companyAdjustmentExcelReport = require("./company-adjustment-report-excel");
const adminPriceRequestReportExcel = require("./admin/adminPriceRequestReportExcel");
const adminFocRequestReportExcel = require("./admin/adminFocRequestReportExcel");
const enquiryReportExcel = require("./new-enquiry-excel");
const enquiryReportExcelBQ = require("./new-enquiry-excel-bq");
const phoneOrderReportExcel = require("./phone-order-report-excel-bq");
const sameCustomerReportExcel = require("./same-customer-report-excel");
const fetchDeliveryOrderReport = require("./store_manager/fetchDeliveryOrderReport");
const downloadDeliveryOrderReportExcel = require("./store_manager/downloadDeliveryOrderReportExcel");
const downloadTransferReportExcel = require("./store_manager/downloadTransferReportExcel");
const { fetchRouteTableStats } = require("./store_operator/fetchRouteTableStats");
const updateAgreementReportExcel = require("./update-agreement-report-excel");
const dsrClearanceExcelAdmin = require("./dsr-clearance-excel");
const customerCareActivitiesReportExcel = require("./customer-care-activities-report-excel");
const bulkChangeExcel = require("./bulk-change-excel");
const { customersPortalHandler, upload } = require("./CustomersPortal/customersPortal")
const fetchAllSalesCountAndAmounts = require("./finance_manager/fetchAllSalesCountAndAmounts");
const fetchAllSalesCountAndAmountsBigQuery = require("./finance_manager/fetchAllSalesCountAndAmountsBigQuery");
const fetchAllSalesCountAndAmountsRegionWise = require("./finance_manager/fetchAllSalesCountAndAmountsRegionWise");
const fetchAllSalesCountAndAmountsRegionWiseBigQuery = require("./finance_manager/fetchAllSalesCountAndAmountsRegionWiseBigQuery");
const fetchGlobalTotalProductsFromTotalSalesForHC = require("./finance_manager/fetchTotalProductsFromTotalSalesForHC");
const fetchGlobalTotalProductsFromTotalSalesForHCBigQuery = require("./finance_manager/fetchTotalProductsFromTotalSalesForHCBigQuery");
const fetchRegionTotalProductsFromTotalSalesForBM = require("./finance_manager/fetchTotalProductsFromTotalSalesForBM");
const fetchRegionTotalProductsFromTotalSalesForBMBigQuery = require("./finance_manager/fetchTotalProductsFromTotalSalesForBMBigQuery");
const fetchGlobalCustomersByCashReceivedForHC = require("./finance_manager/fetchCustomersByCashReceivedForHC");
const fetchGlobalCustomersByCashReceivedForHCBigQuery = require("./finance_manager/fetchCustomersByCashReceivedForHCBigQuery");
const fetchRegionCustomersByCashReceivedForBM = require("./finance_manager/fetchCustomersByCashReceivedForBM");
const fetchRegionCustomersByCashReceivedForBMBigQuery = require("./finance_manager/fetchCustomersByCashReceivedForBMBigQuery");
const fetchGlobalCustomersByPaymentType = require("./finance_manager/fetchCustomersByPaymentType");
const fetchGlobalCustomersByPaymentTypeBigQuery = require("./finance_manager/fetchCustomersByPaymentTypeBigQuery");
const fetchRegionCustomersByPaymentTypeForBM = require("./finance_manager/fetchCustomersByPaymentTypeForBM");
const fetchRegionCustomersByPaymentTypeForBMBigQuery = require("./finance_manager/fetchCustomersByPaymentTypeForBMBigQuery");
const fetchGlobalShortageOrExcess = require("./finance_manager/fetchShortageOrExcess");
const fetchGlobalShortageOrExcessBigQuery = require("./finance_manager/fetchShortageOrExcessBigQuery");
const fetchRegionShortageOrExcessForBM = require("./finance_manager/fetchShortageOrExcessForBM");
const fetchRegionShortageOrExcessForBMBigQuery = require("./finance_manager/fetchShortageOrExcessForBMBigQuery");
const fetchCouponReportsFM = require("./finance_manager/fetchCouponReportsFM");
const fetchCouponReportsBigQuery = require("./finance_manager/fetchCouponReportsBigQuery");
const fetchCustomersCredit = require("./finance_manager/fetchCustomersCredit");
const fetchCustomersCreditBigQuery = require("./finance_manager/fetchCustomersCreditBigQuery");
const fetchCustomersCreditForBM = require("./finance_manager/fetchCustomersCreditForBM");
const fetchCustomersCreditForBMBigQuery = require("./finance_manager/fetchCustomersCreditForBMBigQuery");
const fetchDepositReturns = require("./finance_manager/fetchDepositReturns");
const fetchDepositReturnsForBM = require("./finance_manager/fetchDepositReturnsForBM");
const fetchDepositReturnsBigQuery = require("./finance_manager/fetchDepositReturnsBigQuery");
const fetchDepositReturnsForBMBigQuery = require("./finance_manager/fetchDepositReturnsForBMBigQuery");
const fetchCouponBookSalesForFinAll = require("./finance_manager/fetchCouponBookSalesForFinAll");
const fetchCouponBookSalesForFinAllBigQuery = require("./finance_manager/fetchCouponBookSalesForFinAllBigQuery");
const fetchCouponBookSalesForCash = require("./finance_manager/fetchCouponBookSalesForCash");
const fetchCouponBookSalesForCashBigQuery = require("./finance_manager/fetchCouponBookSalesForCashBigQuery");
const fetchCouponBookSalesRouteOrUser = require("./cashier_region_sale_report/fetchCouponBookSales");
const fetchCouponBookSalesRouteOrUserBigQuery = require("./cashier_region_sale_report/fetchCouponBookSalesBigQuery");
const fetchSalesCountAndAmountsByRegion = require("./branch_manager/fetchSalesCountAndAmountsByRegion");
const fetchCouponSalesForBM = require("./branch_manager/fetchCouponSalesForBM");
const priceFocExcel = require("./branch_manager/price_foc_excel");
const priceFocExcelGM = require("./general_manager/price_foc_excel_GM");
const priceFocExcelAdmin = require("./admin/price_foc_excel_admin.js");
const { fetchCancelledOrdersStatusCounts } = require("./admin/fetchCancelledOrdersStatusCounts");
const { fetchRescheduledOrdersStatusCounts } = require("./admin/fetchRescheduledOrdersStatusCounts");
const { fetchBuildingNamesBigQuery } = require("./admin/fetchBuildingNamesBigQuery");
const { fetchLocationsByRegionBigQuery } = require("./admin/fetchLocationsByRegionBigQuery");
const { fetchActivityCountBigQuery } = require("./admin/fetchActivityCountBigQuery");
const { fetchActivitiesBigQuery } = require("./admin/fetchActivitiesBigQuery");
const { fetchPendingTasksBigQuery } = require("./admin/fetchPendingTasksBigQuery");
const { fetchTicketCountsBigQuery } = require("./admin/fetchTicketCountsBigQuery");
const fetchServiceAgreementsBigQuery = require("./admin/fetchServiceAgreementsBigQuery");
const fetchServiceAgreementSummaryBigQuery = require("./admin/fetchServiceAgreementSummaryBigQuery");
const fetchServiceAgreementsBigQueryBM = require("./branch_manager/fetchServiceAgreementsBigQueryBM");
const fetchServiceReportBigQuery = require("./admin/fetchServiceReportBigQuery");
const fetchAdminRoutesBigQuery = require("./admin/fetchAdminRoutesBigQuery");
const fetchComplaintReportBigQuery = require("./admin/fetchComplaintReportBigQuery");

const fetchAllStaffBigQuery = require("./admin/fetchStaffReportFromBigQuery");
const { generateStaffReportExcel } = require("./admin/adminstaffExcel");
const { generateRouteChecklistExcel } = require("./fleet_manager/fleetManagerRouteChecklistExcel");
const fetchCompanyAdjustmentReportBigQuery = require("./admin/fetchCompanyAdjustmentReportBigQuery");
const fetchLostAdjustmentReportBigQuery = require("./admin/fetchLostAdjustmentReportBigQuery");
const fetchPerformanceReportBigQuery = require("./admin/fetchPerformanceReportBigQuery");
const couponStockTransfer = require("./CouponStockUpdating/couponStockUpdating");
const fetchCouponSales = require("./general_manager/fetchCouponSales");
const fetchSalesReportForGM = require("./general_manager/fetchSalesReportForGM");
const incrementReceiverStockDriverTest = require("./Driver-StockUpdating-Testing/incrementReceiverStockDriver-Test");
const incrementInStockExecutiveTest = require("./salesExecutiveStockUpdate-Test/incrementInStockExecutive-Test");
const fetchCashierSettlementReport = require("./general_manager/fetchCashierSettlementReport");
const fetchCreditSettlementGm = require("./general_manager/fetchCreditSettlementGm");
const settlementReportExcelGM = require("./general_manager/settlement_report_excel_GM");
const settlementReportExcelBM = require("./branch_manager/settlement_report_excel_BM");
const creditSettlementReportExcelGM = require("./general_manager/credit_settlement_report_excel_GM");
const creditSettlementReportExcelBM = require("./branch_manager/credit_settlement_report_excel_BM");
const inventoryReportExcelBM = require("./branch_manager/inventory_report_excel_BM");
const settlementReportExcelHC = require("./head_cashier/settlement_report_excel_HC");
const creditSettlementReportExcelHC = require("./head_cashier/credit_settlement_report_excel_HC");
const fetchSalesReport = require("./salesMan/fetchSalesReport");
const fetchCreditAmount = require("./salesMan/fetchCreditAmount");
const getDriverStockHome = require("./salesMan/getDriverStockHome");
const fetchServiceAgreementsForSalesMan = require("./salesMan/fetchServiceAgreementsForSalesMan");
const decrementInStockBigquery = require("./decrementInStockBigquery");
const couponSaleStockModule = require("./CouponNewLogic/couponSaleStock");
const updateFiveGallonStockBigquery = require("./updateFiveGallonStockBigquery");
const { fetchAllTabsCountBigQuery } = require("./sales_manager/fetchAllTabsCountBigQuery");
const { fetchProductSalesReportBigQuery } = require("./sales_manager/fetchProductSalesReportBigQuery");
const { fetchTotalProductSalesAmountBigQuery } = require("./sales_manager/fetchTotalProductSalesAmountBigQuery");
console.log("couponSaleStock module keys:", Object.keys(couponSaleStockModule));
const couponSaleStock =
  typeof couponSaleStockModule === "function"
    ? couponSaleStockModule
    : couponSaleStockModule.couponSaleStock;
console.log("couponSaleStock:", typeof couponSaleStock);


console.log("fetchSalesReport:", typeof fetchSalesReport);
console.log("fetchCreditAmount:", typeof fetchCreditAmount);
console.log("getDriverStockHome:", typeof getDriverStockHome);
const app = express();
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
  exposedHeaders: ["Content-Length", "X-Requested-With", "Content-Disposition"]
}));
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use((req, res, next) => {
  if (req.originalUrl.includes("decrement")) {
    console.log(
      "CALLER >>>", req.originalUrl,
      "| ip:", req.ip,
      "| ua:", req.headers["user-agent"],
      "| route:", req.body?.routeNumber,
      "| billId:", req.body?.billId,
      "| origin:", req.headers["origin"]
    );
  }
  next();
});
app.post("/api/decrement-in-stocks-bigquery", decrementInStockBigquery);
app.post("/api/update-five-gallon-stock-bigquery", updateFiveGallonStockBigquery);
app.post("/api/fetch-cashier-settlement-report", fetchCashierSettlementReport);
app.post("/api/fetch-credit-settlement-report", fetchCreditSettlementGm);
app.post("/api/increment-receiver-stock-driver-test", incrementReceiverStockDriverTest);
app.post("/api/increment-in-stock-executive-test", incrementInStockExecutiveTest);
app.post("/api/fetch-sales-report", fetchSalesReport);
app.post("/api/fetch-credit-amount", fetchCreditAmount);
app.post("/api/get-driver-stock-home", getDriverStockHome);
app.post("/api/fetch-service-agreements-salesman", fetchServiceAgreementsForSalesMan);
app.post("/api/coupon-sale-stock", couponSaleStock);


app.use(compression({
  level: 6,
  threshold: 0
}));
// app.use(cors());


app.use(express.json(


));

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

app.get("/api/today-delivery-overview-bigquery", async (req, res) => {
  try {
    const {
      regionId,
      startDate,
      endDate,
      startMillis,
      endMillis,
      startDateStr,
      endDateStr,
      startOfDay,
      endOfDay,
      today,
    } = req.query;

    const data = await todayDeliveryOverviewBigQuery(
      regionId,
      startDate,
      endDate,
      {
        startMillis,
        endMillis,
        startDateStr,
        endDateStr,
        startOfDay,
        endOfDay,
        today,
      }
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/today-delivery-overview-bigquery:", error.message);

    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/today-delivery-overview-gm", async (req, res) => {
  try {
    const { regionId, startDate, endDate } = req.query;

    const data = await todayDeliveryOverviewGM(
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

app.get("/api/today-delivery-overview-gm-bigquery", async (req, res) => {
  try {
    const { regionId, startDate, endDate } = req.query;

    const data = await todayDeliveryOverviewGMBigQuery(
      regionId,
      startDate,
      endDate
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/today-delivery-overview-gm-bigquery:", error.message);

    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/today-delivery-count-progress-bigquery", async (req, res) => {
  try {
    const {
      regionId,
      startDate,
      endDate,
      startMillis,
      endMillis,
      startDateStr,
      endDateStr,
      startOfDay,
      endOfDay,
      today,
      forceRefresh,
    } = req.query;

    const data = await todayDeliveryOverviewBigQuery(
      regionId,
      startDate,
      endDate,
      {
        startMillis,
        endMillis,
        startDateStr,
        endDateStr,
        startOfDay,
        endOfDay,
        today,
        forceRefresh: forceRefresh === "true" || forceRefresh === true,
        includeRouteProgress: true,
      }
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/today-delivery-count-progress-bigquery:", error.message);

    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/sales-manager/all-tabs-count-bigquery", async (req, res) => {
  try {
    const data = await fetchAllTabsCountBigQuery(req.query);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Error in /api/sales-manager/all-tabs-count-bigquery:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/sales-manager/product-sales-report-bigquery", async (req, res) => {
  try {
    const data = await fetchProductSalesReportBigQuery(req.query);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Error in /api/sales-manager/product-sales-report-bigquery:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/sales-manager/total-product-sales-amount-bigquery", async (req, res) => {
  try {
    const data = await fetchTotalProductSalesAmountBigQuery(req.query);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Error in /api/sales-manager/total-product-sales-amount-bigquery:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});


app.post("/api/notifications/send-phone-order", sendPhoneOrderNotificationBackend);
app.post("/api/import", (req, res, next) => {
  req.setTimeout(10 * 60 * 1000);
  res.setTimeout(10 * 60 * 1000);
  console.log("==================================================");
  console.log("🚀 Route POST /api/import hit!");
  console.log("==================================================");
  upload.single("excelFile")(req, res, (err) => {
    if (err) {
      console.error("❌ Multer upload error in /api/import:", err);
      return res.status(400).json({ error: `File upload error: ${err.message}` });
    }
    return customersPortalHandler(req, res, next);
  });
});
app.post("/api/update-five-gallon-stock", (req, res) => updateFiveGallonStock(req, res));
app.post("/api/update-five-gallon-stock-test", (req, res) => updateFiveGallonStockTest(req, res));
app.post("/api/decrement-in-stocks", (req, res) => decrementInStocks(req, res));
app.post("/api/fetch-sales-clearance", (req, res) => fetchSalesClearance(req, res));
app.post("/api/delete-sale", (req, res) => deleteSaleBackend(req, res));
app.post("/api/decrement-in-stocks-test", (req, res) => decrementInStockTest(req, res));
app.post("/api/search-customers", (req, res) => searchCustomersOrBuildingInDriver(req, res)); // ADD THIS LINE
app.post("/api/customers-advanced-search", (req, res) => customersAdvancedSearch(req, res));
app.post("/api/salesman/customers-advanced-search", (req, res) => customersAdvancedSearch(req, res));
app.post("/api/admin/search-customers-bigquery", (req, res) => searchCustomersBigQuery(req, res));
app.post("/api/search-customers-bigquery", (req, res) => searchCustomersBigQuery(req, res));
app.post("/api/salesman/search-customers-bigquery", (req, res) => searchCustomersBigQuery(req, res));
app.post("/api/customer-care/search-customers-bigquery", (req, res) => searchCustomersCustomerCareBigQuery(req, res));
app.post("/api/customer-care/customers-adv-search-bigquery", (req, res) => searchCustomerCareAdvBigQuery(req, res));
app.post("/api/customer-care/customer-care-customers-adv-search", (req, res) => searchCustomerCareAdvBigQuery(req, res));
app.post("/api/select-all-customers-id", (req, res) => selectAllCustomersId(req, res));
app.post("/api/coupon-customers/initial", (req, res) => fetchInitialCouponCustomers(req, res)); // ADD THIS LINE
app.post("/api/coupon-customers/page", (req, res) => fetchCouponCustomerAtPage(req, res)); // ADD THIS LINE
app.get("/api/health", (req, res) => res.status(200).json({ status: "ok" }));

// Endpoint to manually or via Cloud Scheduler trigger Phone Orders Auto-Fix
app.all("/api/cron/auto-fix-phone-orders", async (req, res) => {
  try {
    const result = await executePhoneOrderAutoFix("HTTP_TRIGGER");
    res.status(result.success ? 200 : 500).json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Endpoint to manually or via Cloud Scheduler trigger Daily Driver / Route Inspection Reset
const handleRouteInspectionReset = async (req, res) => {
  try {
    const triggerType = req.query.trigger || req.body?.trigger || "HTTP_TRIGGER";
    const force = req.query.force === "true" || req.body?.force === true;
    console.log(`📡 [HTTP CRON TRIGGER] Triggering Daily Driver / Route Inspection Reset (${triggerType}, force=${force})...`);
    const result = await executeRouteInspectionReset(triggerType, { force });
    res.status(result.success ? 200 : 500).json(result);
  } catch (error) {
    console.error("❌ [HTTP CRON TRIGGER] Route inspection reset failed:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};
app.all("/api/cron/reset-driver-inspections", handleRouteInspectionReset);
app.all("/api/cron/reset-route-inspections", handleRouteInspectionReset);

// Master Cron Endpoint to trigger all snapshots sequentially (For Cloud Scheduler / Manual Trigger)
app.all("/api/cron/refresh-all-snapshots", async (req, res) => {
  const force = req.query.force === "true" || req.body?.force === true;
  const key = req.query.key || req.body?.key;
  const forceKeys = key ? key.split(",").map((k) => k.trim()) : [];

  console.log(`📡 [HTTP CRON TRIGGER] Received request to refresh snapshots (force=${force}, keys=${forceKeys.join(",") || "ALL"})`);

  try {
    const result = await executeSequentialSnapshots({
      onlyStale: !force,
      forceKeys,
      triggerType: "HTTP_TRIGGER",
    });

    res.status(result.success ? 200 : 500).json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
app.use("/api/customers", customerRoutes);   // GET /api/customers/report
// GET /api/customers/report/excel
app.use("/api/agreements", agreementRoutes);  // GET /api/agreements/report
app.use("/api/customers/report", customerReportRouter);
app.use("/api/service-agreements/report", serviceAgreementExcel);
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
app.use("/api/company-adjustment/report", companyAdjustmentExcelReport);
app.use("/api/customer-complaints/report", customerComplaintsExcel);
app.use("/api/enquiries/report", enquiryReportExcel);
app.use("/api/enquiries-bq/report", enquiryReportExcelBQ);
app.use("/api/phone-orders/report", phoneOrderReportExcel);
app.use("/api/same-customers/report", sameCustomerReportExcel);
app.use("/api/update-agreement/report", updateAgreementReportExcel);
app.use("/api/dsr-clearance-admin/report", dsrClearanceExcelAdmin);
app.use("/api/bulk-change/report", bulkChangeExcel);
app.use("/api/customer-care/activities/report", customerCareActivitiesReportExcel);
app.use("/api/activities/report", customerCareActivitiesReportExcel);
app.use("/api/price-foc", priceFocExcel);
app.use("/api/price-foc-gm", priceFocExcelGM);//sreerag
app.use("/api/price-foc-admin", priceFocExcelAdmin);
app.use("/api/admin/price-request-report", adminPriceRequestReportExcel);
app.use("/api/admin/foc-request-report", adminFocRequestReportExcel);

app.use("/api/settlement-report", settlementReportExcelGM);
app.use("/api/general-manager/settlement-report", settlementReportExcelGM);
app.use("/api/branch-manager/settlement-report", settlementReportExcelBM);
app.use("/api/credit-settlement-report", creditSettlementReportExcelGM);
app.use("/api/general-manager/credit-settlement-report", creditSettlementReportExcelGM);
app.use("/api/branch-manager/credit-settlement-report", creditSettlementReportExcelBM);
app.use("/api/branch-manager/inventory-report", inventoryReportExcelBM);
app.use("/api/head-cashier/settlement-report", settlementReportExcelHC);
app.use("/api/cashier/settlement-report", settlementReportExcelHC);
app.use("/api/head-cashier/credit-settlement-report", creditSettlementReportExcelHC);
app.post("/api/increment-receiver-stock-driver", (req, res) => incrementReceiverStockDriver(req, res));
app.post("/api/approve-executive-coupon-transfer", (req, res) => couponStockTransfer.approveExecutiveCouponTransfer(req, res));
app.post("/api/approve-driver-coupon-transfer", (req, res) => couponStockTransfer.approveDriverCouponTransfer(req, res));
app.post("/api/approve-salesman-coupon-transfer", (req, res) => couponStockTransfer.approveSalesmanCouponTransfer(req, res));
app.get("/count-stocks", async (req, res) => {
  try {
    const result = await countStocksAndSubs();

    res.json({
      success: true,
      result: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});
app.post("/api/increment-in-stock-executive", async (req, res) => {
  try {
    await incrementInStockExecutive(req, res);

  } catch (e) {
    console.log(`Error in increment-in-stock-executive route: ${e}`);
    if (!res.headersSent) {
      return res.status(500).json({ message: e.message || "Internal server error." });
    }
  }
});
app.get("/api/delivery-order-report/data", async (req, res) => {
  try {
    const { regionId, fromDate, toDate, selectedRoute, executiveIds, page, limit } = req.query;

    if (!regionId || !fromDate || !toDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, fromDate, and toDate are required query parameters",
      });
    }

    const reportData = await fetchDeliveryOrderReport({
      regionId,
      startDate: fromDate,
      endDate: toDate,
      selectedRoute: selectedRoute || "",
      executiveIds,
      page: page || 1,
      limit: limit || 10,
    });

    res.status(200).json({
      success: true,
      ...reportData,
    });
  } catch (error) {
    console.error("Error fetching delivery order report:", error.message);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/delivery-order-report/excel-direct", downloadDeliveryOrderReportExcel);
app.get("/api/store-manager/transfer-report/excel-direct", downloadTransferReportExcel);
app.get("/api/transfer-report/excel-direct", downloadTransferReportExcel);
app.post("/api/store-operator/route-table-stats", fetchRouteTableStats);
app.get("/api/store-operator/route-table-stats", fetchRouteTableStats);



app.get("/api/se-or-route-sales-report-cashier", async (req, res) => {
  try {
    const { regionId, startDate, endDate, routeNumber, staffId, cashierId } = req.query;

    const data = await fetchSeOrRouteSalesReportForCashier({
      regionId,
      startDate,
      endDate,
      routeNumber,
      staffId,
      cashierId,
    });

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

app.get("/api/se-or-route-sales-report-head-cashier", async (req, res) => {
  try {
    const { regionId, startDate, endDate, routeNumber, staffId } = req.query;

    const data = await fetchSeOrRouteSalesReportForHeadCashier({
      regionId,
      startDate,
      endDate,
      routeNumber,
      staffId,
    });

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/se-or-route-sales-report-head-cashier:", error.message);

    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/total-products-from-total-sales-head-cashier", async (req, res) => {
  try {
    const { regionId, routeNumber, startDate, endDate } = req.query;

    if (!regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, startDate and endDate are required query params",
      });
    }

    const data = await fetchTotalProductsFromTotalSalesForHC({
      regionId,
      routeNumber,
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/total-products-from-total-sales-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/customers-by-cash-received-head-cashier", async (req, res) => {
  try {
    const { regionId, routeNumber, startDate, endDate } = req.query;

    if (!regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCustomersByCashReceivedForHC({
      regionId,
      routeNumber,
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-by-cash-received-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/customers-by-payment-type-head-cashier", async (req, res) => {
  try {
    const { fromWhere, regionId, startDate, endDate, routeNumber, staffId } = req.query;

    if (!fromWhere || !regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "fromWhere, regionId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCustomersByPaymentTypeForHeadCashier({
      fromWhere,
      regionId,
      startDate,
      endDate,
      routeNumber,
      staffId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-by-payment-type-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/shortage-or-excess-head-cashier", async (req, res) => {
  try {
    const { regionId, type, startDate, endDate } = req.query;

    if (!regionId || !type) {
      return res.status(400).json({
        success: false,
        message: "regionId and type are required query parameters",
      });
    }

    const data = await fetchShortageOrExcessForHeadCashier({
      regionId,
      type,
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/shortage-or-excess-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/coupon-reports-by-route-head-cashier", async (req, res) => {
  try {
    const { startDate, endDate, regionID, from, staffId } = req.query;

    if (!regionID || !from || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionID, from, startDate, and endDate are required query parameters",
      });
    }

    const data = await fetchCouponReportsByRouteHeadCashier({
      startDate,
      endDate,
      regionID,
      from,
      staffId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/coupon-reports-by-route-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/coupon-sales-head-cashier", async (req, res) => {
  try {
    const { regionId, startDate, endDate, routeNumber, staffId } = req.query;

    if (!regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, startDate, and endDate are required query parameters",
      });
    }

    const data = await fetchCouponSalesForHeadCashierNew({
      regionId,
      startDate,
      endDate,
      routeNumber,
      staffId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/coupon-sales-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/deposit-returns-head-cashier", async (req, res) => {
  try {
    const { regionId, startDate, endDate, routeNumber } = req.query;

    if (!regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, startDate, and endDate are required query parameters",
      });
    }

    const data = await fetchDepositReturnsHeadCash({
      regionId,
      startDate,
      endDate,
      routeNumber,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/deposit-returns-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/customers-credit-dash-head-cashier", async (req, res) => {
  try {
    const { regionId, startDate, endDate, routeNumber } = req.query;

    if (!regionId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, startDate, and endDate are required query parameters",
      });
    }

    const data = await fetchCustomersCreditDash({
      regionId,
      startDate,
      endDate,
      routeNumber,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-credit-dash-head-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/total-products-from-total-sales-cashier", async (req, res) => {
  try {
    console.log("API HIT");

    console.log("Before function");

    const data = await fetchTotalProductsFromTotalSalesForCashier({
      regionId: req.query.regionId,
      routeNumber: req.query.routeNumber,
      cashierId: req.query.cashierId,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      selectedSalesExecutiveId: req.query.selectedSalesExecutiveId,
    });

    console.log("After function");
    console.log("Sending response");

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/customers-by-cash-received-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/customers-by-cash-received-cashier", req.query);

    const {
      regionId,
      routeNumber,
      cashierId,
      startDate,
      endDate,
      selectedSalesExecutiveId,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "regionId, cashierId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCustomersByCashReceivedForCashier({
      regionId,
      routeNumber,
      cashierId,
      startDate,
      endDate,
      selectedSalesExecutiveId,
    });

    console.log(
      `Returning ${data.length} customer(s) for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-by-cash-received-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/customers-by-payment-type-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/customers-by-payment-type-cashier", req.query);

    const {
      fromWhere,
      regionId,
      routeNumber,
      startDate,
      endDate,
      staffId,
      cashierId,
    } = req.query;

    if (!fromWhere || !regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "fromWhere, regionId, cashierId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCustomersByPaymentTypeForCashier({
      fromWhere,
      regionId,
      routeNumber,
      startDate,
      endDate,
      staffId,
      cashierId,
    });

    console.log(
      `Returning ${data.length} customer(s) for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-by-payment-type-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/shortage-or-excess-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/shortage-or-excess-cashier", req.query);

    const {
      regionId,
      routeNumber,
      type,
      startDate,
      endDate,
      staffId,
      cashierId,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate || !type) {
      return res.status(400).json({
        success: false,
        message:
          "regionId, cashierId, startDate, endDate and type are required query params",
      });
    }

    const data = await fetchShortageOrExcessForCashier({
      regionId,
      routeNumber,
      type,
      startDate,
      endDate,
      staffId,
      cashierId,
    });

    console.log(
      `Returning ${data.length} shortage/excess record(s) for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/shortage-or-excess-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/coupon-reports-by-route-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/coupon-reports-by-route-cashier", req.query);

    const {
      regionID,
      routeNumber,
      from,
      startDate,
      endDate,
      cashierId,
    } = req.query;

    if (!regionID || !cashierId || !startDate || !endDate || !from) {
      return res.status(400).json({
        success: false,
        message:
          "regionID, cashierId, startDate, endDate and from are required query params",
      });
    }

    const data = await fetchCouponReportsByRouteCashier({
      regionID,
      routeNumber,
      from,
      startDate,
      endDate,
      cashierId,
    });

    console.log(
      `Returning coupon reports for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/coupon-reports-by-route-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/coupon-book-sales-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/coupon-book-sales-cashier", req.query);

    const {
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "regionId, cashierId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCouponBookSalesForCashier({
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    });

    console.log(
      `Returning coupon book sales for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/coupon-book-sales-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/coupon-book-sales-user-route", async (req, res) => {
  try {
    console.log("API HIT: /api/coupon-book-sales-user-route", req.query);
    const { userOrRouteId, isRoute, startDate, endDate, useBigQuery } = req.query;

    if (!userOrRouteId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "userOrRouteId, startDate and endDate are required query params",
      });
    }

    let data;
    if (useBigQuery === 'true') {
      data = await fetchCouponBookSalesRouteOrUserBigQuery({ userOrRouteId, isRoute, startDate, endDate });
    } else {
      data = await fetchCouponBookSalesRouteOrUser({ userOrRouteId, isRoute, startDate, endDate });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/coupon-book-sales-user-route:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/deposit-returns-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/deposit-returns-cashier", req.query);

    const {
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "regionId, cashierId, startDate and endDate are required query params",
      });
    }

    const data = await fetchDepositReturnsCashier({
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    });

    console.log(
      `Returning deposit returns for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/deposit-returns-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/customers-credit-dash-cashier", async (req, res) => {
  try {
    console.log("API HIT: /api/customers-credit-dash-cashier", req.query);

    const {
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message:
          "regionId, cashierId, startDate and endDate are required query params",
      });
    }

    const data = await fetchCustomersCreditDashForCashier({
      regionId,
      routeNumber,
      startDate,
      endDate,
      cashierId,
    });

    console.log(
      `Returning credit dashboard records for cashier ${cashierId}`
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/customers-credit-dash-cashier:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/region-sales-cash-sheet-summary", async (req, res) => {
  try {
    console.log("API HIT: /api/region-sales-cash-sheet-summary", req.query);

    const {
      regionId,
      cashierId,
      startDate,
      endDate,
      selectedRoute,
      selectedSalesExecutiveId,
      routeList,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, cashierId, startDate, and endDate are required query parameters",
      });
    }

    let parsedRouteList = [];
    if (routeList) {
      if (typeof routeList === 'string') {
        parsedRouteList = routeList.split(',').map(r => r.trim()).filter(Boolean);
      } else if (Array.isArray(routeList)) {
        parsedRouteList = routeList;
      }
    }

    const data = await fetchRegionSalesCashSheetSummaryData({
      regionId,
      cashierId,
      startDate,
      endDate,
      selectedRoute,
      selectedSalesExecutiveId,
      availableRoutes: parsedRouteList,
    });

    console.log(`Returning region sales cash sheet summary data: ${data.dataRows.length} route rows, ${data.executiveRows.length} executive rows`);

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/region-sales-cash-sheet-summary:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/region-sales-report", async (req, res) => {
  try {
    console.log("API HIT: /api/region-sales-report", req.query);

    const {
      regionId,
      cashierId,
      startDate,
      endDate,
      selectedRoute,
      selectedSalesExecutiveId,
      routeList,
    } = req.query;

    if (!regionId || !cashierId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "regionId, cashierId, startDate, and endDate are required query parameters",
      });
    }

    let parsedRouteList = [];
    if (routeList) {
      if (typeof routeList === 'string') {
        parsedRouteList = routeList.split(',').map(r => r.trim()).filter(Boolean);
      } else if (Array.isArray(routeList)) {
        parsedRouteList = routeList;
      }
    }

    const data = await fetchRegionSalesReportData({
      regionId,
      cashierId,
      startDate,
      endDate,
      selectedRoute,
      selectedSalesExecutiveId,
      availableRoutes: parsedRouteList,
    });

    console.log(`Returning region sales report data: ${data.dataRows.length} route rows, ${data.executiveRows.length} executive rows`);

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/region-sales-report:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/all-sales-count-and-amounts", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchAllSalesCountAndAmounts({
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/all-sales-count-and-amounts:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/all-sales-count-and-amounts-bq", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchAllSalesCountAndAmountsBigQuery({
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/all-sales-count-and-amounts-bq:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-sales-count-and-amounts", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchAllSalesCountAndAmountsRegionWise({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-sales-count-and-amounts:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-sales-count-and-amounts-bq", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchAllSalesCountAndAmountsRegionWiseBigQuery({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-sales-count-and-amounts-bq:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/total-products-sales-history", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchGlobalTotalProductsFromTotalSalesForHC({
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/total-products-sales-history:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-total-products-sales-history", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchRegionTotalProductsFromTotalSalesForBM({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-total-products-sales-history:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/total-products-sales-history-bigquery", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchGlobalTotalProductsFromTotalSalesForHCBigQuery({
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/total-products-sales-history-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-total-products-sales-history-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchRegionTotalProductsFromTotalSalesForBMBigQuery({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-total-products-sales-history-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// app.get("/api/finance-manager/customers-by-cash-received", async (req, res) => {
//   try {
//     const { startDate, endDate } = req.query;
// 
//     if (!startDate || !endDate) {
//       return res.status(400).json({
//         success: false,
//         message: "startDate and endDate are required query parameters",
//       });
//     }
// 
//     const data = await fetchGlobalCustomersByCashReceivedForHC({
//       startDate,
//       endDate,
//     });
// 
//     return res.status(200).json({
//       success: true,
//       data,
//     });
//   } catch (error) {
//     console.error("Error in /api/finance-manager/customers-by-cash-received:", error);
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// });

// app.get("/api/finance-manager/region-wise-customers-by-cash-received", async (req, res) => {
//   try {
//     const { startDate, endDate, regionId } = req.query;
// 
//     if (!startDate || !endDate || !regionId) {
//       return res.status(400).json({
//         success: false,
//         message: "startDate, endDate and regionId are required query parameters",
//       });
//     }
// 
//     const data = await fetchRegionCustomersByCashReceivedForBM({
//       startDate,
//       endDate,
//       regionId,
//     });
// 
//     return res.status(200).json({
//       success: true,
//       data,
//     });
//   } catch (error) {
//     console.error("Error in /api/finance-manager/region-wise-customers-by-cash-received:", error);
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// });

app.get("/api/finance-manager/customers-by-cash-received-bigquery", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchGlobalCustomersByCashReceivedForHCBigQuery({
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/customers-by-cash-received-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-customers-by-cash-received-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchRegionCustomersByCashReceivedForBMBigQuery({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-customers-by-cash-received-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/customers-by-payment-type-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, fromWhere } = req.query;

    if (!startDate || !endDate || !fromWhere) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and fromWhere are required query parameters",
      });
    }

    const data = await fetchGlobalCustomersByPaymentTypeBigQuery({
      startDate,
      endDate,
      fromWhere,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/customers-by-payment-type-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// app.get("/api/finance-manager/customers-by-payment-type", async (req, res) => {
//   try {
//     const { startDate, endDate, fromWhere } = req.query;
// 
//     if (!startDate || !endDate || !fromWhere) {
//       return res.status(400).json({
//         success: false,
//         message: "startDate, endDate and fromWhere are required query parameters",
//       });
//     }
// 
//     const data = await fetchGlobalCustomersByPaymentType({
//       startDate,
//       endDate,
//       fromWhere,
//     });
// 
//     return res.status(200).json({
//       success: true,
//       data,
//     });
//   } catch (error) {
//     console.error("Error in /api/finance-manager/customers-by-payment-type:", error);
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// });

app.get("/api/finance-manager/region-wise-customers-by-payment-type-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, fromWhere, regionId } = req.query;

    if (!startDate || !endDate || !fromWhere || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate, fromWhere and regionId are required query parameters",
      });
    }

    const data = await fetchRegionCustomersByPaymentTypeForBMBigQuery({
      startDate,
      endDate,
      fromWhere,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-customers-by-payment-type-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// app.get("/api/finance-manager/region-wise-customers-by-payment-type", async (req, res) => {
//   try {
//     const { startDate, endDate, fromWhere, regionId } = req.query;
// 
//     if (!startDate || !endDate || !fromWhere || !regionId) {
//       return res.status(400).json({
//         success: false,
//         message: "startDate, endDate, fromWhere and regionId are required query parameters",
//       });
//     }
// 
//     const data = await fetchRegionCustomersByPaymentTypeForBM({
//       startDate,
//       endDate,
//       fromWhere,
//       regionId,
//     });
// 
//     return res.status(200).json({
//       success: true,
//       data,
//     });
//   } catch (error) {
//     console.error("Error in /api/finance-manager/region-wise-customers-by-payment-type:", error);
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// });

app.get("/api/finance-manager/shortage-or-excess", async (req, res) => {
  try {
    const { startDate, endDate, type } = req.query;

    if (!type) {
      return res.status(400).json({
        success: false,
        message: "type is a required query parameter",
      });
    }

    const data = await fetchGlobalShortageOrExcess({
      startDate,
      endDate,
      type,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/shortage-or-excess:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-shortage-or-excess", async (req, res) => {
  try {
    const { startDate, endDate, type, regionId } = req.query;

    if (!type || !regionId) {
      return res.status(400).json({
        success: false,
        message: "type and regionId are required query parameters",
      });
    }

    const data = await fetchRegionShortageOrExcessForBM({
      startDate,
      endDate,
      type,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-shortage-or-excess:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/shortage-or-excess-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, type } = req.query;

    if (!type) {
      return res.status(400).json({
        success: false,
        message: "type is a required query parameter",
      });
    }

    const data = await fetchGlobalShortageOrExcessBigQuery({
      startDate,
      endDate,
      type,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/shortage-or-excess-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-shortage-or-excess-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, type, regionId } = req.query;

    if (!type || !regionId) {
      return res.status(400).json({
        success: false,
        message: "type and regionId are required query parameters",
      });
    }

    const data = await fetchRegionShortageOrExcessForBMBigQuery({
      startDate,
      endDate,
      type,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-shortage-or-excess-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/coupon-reports", async (req, res) => {
  try {
    const { startDate, endDate, regionID, from, staffId } = req.query;

    if (!startDate || !endDate || !from) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and from are required query parameters",
      });
    }

    const data = await fetchCouponReportsFM({
      startDate,
      endDate,
      regionID: regionID || "",
      from,
      staffId: staffId || "",
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/coupon-reports:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/coupon-reports-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, regionID, from, staffId } = req.query;

    if (!startDate || !endDate || !from) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and from are required query parameters",
      });
    }

    const data = await fetchCouponReportsBigQuery({
      startDate,
      endDate,
      regionID: regionID || "",
      from,
      staffId: staffId || "",
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/coupon-reports-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/customers-credit", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    console.log("API HIT: /api/finance-manager/customers-credit", req.query);
    let data;
    if (req.query.useFirestore === "true") {
      data = await fetchCustomersCredit({ startDate, endDate });
    } else {
      data = await fetchCustomersCreditBigQuery({ startDate, endDate });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/customers-credit:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-customers-credit", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    console.log("API HIT: /api/finance-manager/region-wise-customers-credit", req.query);
    let data;
    if (req.query.useFirestore === "true") {
      data = await fetchCustomersCreditForBM({ startDate, endDate, regionId });
    } else {
      data = await fetchCustomersCreditForBMBigQuery({ startDate, endDate, regionId });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-customers-credit:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/customers-credit-bigquery", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchCustomersCreditBigQuery({ startDate, endDate });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/customers-credit-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-customers-credit-bigquery", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchCustomersCreditForBMBigQuery({ startDate, endDate, regionId });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-customers-credit-bigquery:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/deposit-returns", async (req, res) => {
  try {
    const { startDate, endDate, fromWhere, useBigQuery } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    let data;
    if (useBigQuery === 'true') {
      data = await fetchDepositReturnsBigQuery({
        fromWhere: fromWhere || "",
        startDate,
        endDate,
      });
    } else {
      data = await fetchDepositReturns({
        fromWhere: fromWhere || "",
        startDate,
        endDate,
      });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/deposit-returns:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/region-wise-deposit-returns", async (req, res) => {
  try {
    const { startDate, endDate, regionId, fromWhere, useBigQuery } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    let data;
    if (useBigQuery === 'true') {
      data = await fetchDepositReturnsForBMBigQuery({ fromWhere: fromWhere || "", startDate, endDate, regionId });
    } else {
      data = await fetchDepositReturnsForBM({ startDate, endDate, regionId });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-deposit-returns:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/finance-manager/coupon-book-sales", async (req, res) => {
  try {
    const { startDate, endDate, fromWhere, useBigQuery } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    let data;
    if (useBigQuery === 'true') {
      data = await fetchCouponBookSalesForFinAllBigQuery({ startDate, endDate, fromWhere: fromWhere || "COUPON" });
    } else {
      data = await fetchCouponBookSalesForFinAll({ startDate, endDate });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/coupon-book-sales:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});



app.get("/api/finance-manager/region-wise-coupon-book-sales", async (req, res) => {
  try {
    const { startDate, endDate, regionId, routeNumber, fromWhere, useBigQuery } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    let data;
    if (useBigQuery === 'true') {
      data = await fetchCouponBookSalesForCashBigQuery({ regionId, routeNumber: routeNumber || "", startDate, endDate, fromWhere: fromWhere || "COUPON" });
    } else {
      data = await fetchCouponBookSalesForCash({
        regionId,
        routeNumber: routeNumber || "",
        startDate,
        endDate,
      });
    }



    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/finance-manager/region-wise-coupon-book-sales:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/branch-manager/sales-count-and-amounts-by-region", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchSalesCountAndAmountsByRegion({
      startDate,
      endDate,
      regionId,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/branch-manager/sales-count-and-amounts-by-region:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/branch-manager/coupon-sales", async (req, res) => {
  try {
    const { startDate, endDate, regionId } = req.query;

    if (!startDate || !endDate || !regionId) {
      return res.status(400).json({
        success: false,
        message: "startDate, endDate and regionId are required query parameters",
      });
    }

    const data = await fetchCouponSalesForBM({ startDate, endDate, regionId });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/branch-manager/coupon-sales:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get("/api/general-manager/coupon-sales", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchCouponSales({ startDate, endDate });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/general-manager/coupon-sales:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.get(["/api/general-manager/sales-report", "/api/gm/sales-report"], async (req, res) => {
  try {
    const { regionId, startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "startDate and endDate are required query parameters",
      });
    }

    const data = await fetchSalesReportForGM({
      regionId,
      startDate,
      endDate,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Error in /api/general-manager/sales-report:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

app.post("/api/pending-tasks-header-count", fetchPendingTasksHeaderCount);
app.get("/api/pending-tasks-header-count", fetchPendingTasksHeaderCount);

app.get("/api/admin/cancelled-orders-status-counts", fetchCancelledOrdersStatusCounts);
app.post("/api/admin/cancelled-orders-status-counts", fetchCancelledOrdersStatusCounts);

app.get("/api/admin/rescheduled-orders-status-counts", fetchRescheduledOrdersStatusCounts);
app.post("/api/admin/rescheduled-orders-status-counts", fetchRescheduledOrdersStatusCounts);

app.get("/api/admin/fetch-building-names-bigquery", fetchBuildingNamesBigQuery);
app.post("/api/admin/fetch-building-names-bigquery", fetchBuildingNamesBigQuery);

app.get("/api/admin/fetch-locations-by-region-bigquery", fetchLocationsByRegionBigQuery);
app.post("/api/admin/fetch-locations-by-region-bigquery", fetchLocationsByRegionBigQuery);

app.get("/api/admin/fetch-activity-count-bigquery", fetchActivityCountBigQuery);
app.post("/api/admin/fetch-activity-count-bigquery", fetchActivityCountBigQuery);

app.get("/api/admin/fetch-activities-bigquery", fetchActivitiesBigQuery);
app.post("/api/admin/fetch-activities-bigquery", fetchActivitiesBigQuery);

app.get("/api/admin/fetch-pending-tasks-bigquery", fetchPendingTasksBigQuery);
app.post("/api/admin/fetch-pending-tasks-bigquery", fetchPendingTasksBigQuery);

app.get("/api/admin/fetch-ticket-counts-bigquery", fetchTicketCountsBigQuery);
app.post("/api/admin/fetch-ticket-counts-bigquery", fetchTicketCountsBigQuery);

app.get("/api/admin/staff-report-bigquery", async (req, res) => {
  try {
    const result = await fetchAllStaffBigQuery(req.query);
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in staff report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});
app.post("/api/admin/staff-report-bigquery", async (req, res) => {
  try {
    const result = await fetchAllStaffBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in staff report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.all("/api/admin/staff-report-bigquery/excel", generateStaffReportExcel);
app.all("/api/fleet-manager/route-checklist/excel", generateRouteChecklistExcel);

app.get("/api/admin/company-adjustment-report-bigquery", async (req, res) => {
  try {
    const result = await fetchCompanyAdjustmentReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in company adjustment report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});
app.post("/api/admin/company-adjustment-report-bigquery", async (req, res) => {
  try {
    const result = await fetchCompanyAdjustmentReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in company adjustment report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/lost-adjustment-report-bigquery", async (req, res) => {
  try {
    const result = await fetchLostAdjustmentReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in lost adjustment report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/lost-adjustment-report-bigquery", async (req, res) => {
  try {
    const result = await fetchLostAdjustmentReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in lost adjustment report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/refresh-lost-adjustment-snapshot", async (req, res) => {
  try {
    const result = await executeLostAdjustmentSnapshotRefresh("MANUAL_API_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing lost adjustment snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.all("/api/admin/lost-adjustment-report-bigquery/excel", async (req, res) => {
  console.log("📥 [LA EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [LA EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const result = await fetchLostAdjustmentReportBigQuery({
      ...params,
      isExport: true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [LA EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const pick = (obj, keys) => {
      for (const k of keys) {
        if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
          return obj[k];
        }
      }
      return undefined;
    };

    const pickStr = (obj, keys) => {
      const v = pick(obj, keys);
      return v === undefined ? "-" : String(v).trim();
    };

    const fmtDate = (dLike) => {
      if (!dLike) return "-";
      let d;
      if (typeof dLike === "object") {
        if (typeof dLike.toDate === "function") {
          d = dLike.toDate();
        } else if (dLike._seconds !== undefined) {
          d = new Date(Number(dLike._seconds) * 1000);
        } else if (dLike.seconds !== undefined) {
          d = new Date(Number(dLike.seconds) * 1000);
        } else if (dLike._nanoseconds !== undefined && dLike._seconds === undefined) {
          d = new Date(Math.floor(Number(dLike._nanoseconds) / 1000000));
        }
      }
      if (!d) {
        if (typeof dLike === "number" || (typeof dLike === "string" && /^\d+$/.test(dLike))) {
          const num = Number(dLike);
          d = new Date(num < 10000000000 ? num * 1000 : num);
        } else {
          d = new Date(dLike);
        }
      }
      if (!d || isNaN(d.getTime())) return "-";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      let hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, "0");
      const ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12;
      if (hours === 0) hours = 12;
      return `${dd}-${mm}-${yyyy} ${String(hours).padStart(2, "0")}:${minutes} ${ampm}`;
    };

    const columns = [
      { header: "SL", width: 8 },
      { header: "Date & Time", width: 22 },
      { header: "Region", width: 18 },
      { header: "Route", width: 14 },
      { header: "Staff Type", width: 18 },
      { header: "Staff Name", width: 22 },
      { header: "Customer Type", width: 20 },
      { header: "Customer Name", width: 24 },
      { header: "Customer Code/ID", width: 18 },
      { header: "Phone Number", width: 18 },
      { header: "Service Day", width: 18 },
      { header: "Product", width: 24 },
      { header: "Quantity", width: 14 },
    ];

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=" + "Lost_Adjustment_Report.xlsx"
    );

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Lost Adjustment Report");
    sheet.columns = columns.map((c) => ({ width: c.width }));

    // Header row (row 1)
    const headerRow = sheet.getRow(1);
    columns.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true };
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
    headerRow.commit();

    let slCount = 1;
    let excelRowNo = 2; // data starts at row 2 (one doc can produce several Excel rows)

    for (let r = 0; r < excelDataList.length; r++) {
      const doc = excelDataList[r];

      const serviceDayRaw = pick(doc, ["DELIVERY_DAY", "DELIVERY_DAYS", "SERVICE_DAY", "SERVICE_DAYS", "serviceDay"]);
      let serviceDayStr = "-";
      if (Array.isArray(serviceDayRaw)) {
        serviceDayStr = serviceDayRaw.filter(Boolean).join(", ");
      } else if (serviceDayRaw) {
        if (typeof serviceDayRaw === "string" && serviceDayRaw.startsWith("[")) {
          try {
            const parsed = JSON.parse(serviceDayRaw);
            if (Array.isArray(parsed)) serviceDayStr = parsed.join(", ");
            else serviceDayStr = String(serviceDayRaw);
          } catch (e) {
            serviceDayStr = String(serviceDayRaw);
          }
        } else {
          serviceDayStr = String(serviceDayRaw);
        }
      }

      const dateTimeStr = fmtDate(pick(doc, ["CREATED_AT", "CREATED_AT_MILLIS", "TIME_MILLIS", "ADDED_DATE", "ADDED_DATE_MILLIS", "DATE"]));

      const rawProducts = doc.LOST_PRODUCTS_NOT_GIVEN || doc.LOST_PRODUCTS || doc.PRODUCTS;
      let productList = [];
      if (rawProducts && typeof rawProducts === "object") {
        if (Array.isArray(rawProducts)) {
          productList = rawProducts;
        } else {
          productList = Object.entries(rawProducts).map(([key, val]) => ({
            PRODUCT_ID: key,
            ...(typeof val === "object" ? val : { PRODUCT_NAME: key, QUANTITY: val }),
          }));
        }
      }

      const custCode = pick(doc, ["CUSTOMER_CODE", "customerCode"]);
      const custId = pick(doc, ["CUSTOMER_ID", "customerId"]);
      const customerCodeOrId = (custCode && String(custCode).trim() !== "" && String(custCode).trim() !== "-")
        ? String(custCode).trim()
        : (custId && String(custId).trim() !== "" && String(custId).trim() !== "-" ? String(custId).trim() : "-");

      const region = pickStr(doc, ["REGION", "region"]);
      const route = pickStr(doc, ["ROUTE_NUMBER", "ROUTE", "route"]);
      const staffType = pickStr(doc, ["ADDED_ADMIN_TYPE", "STAFF_TYPE", "staffType", "staff"]);
      const staffName = pickStr(doc, ["ADDED_BY_NAME", "SALES_EXECUTIVE", "STAFF_NAME", "staffName"]);
      const customerType = pickStr(doc, ["CUSTOMER_CATEGORY", "CUSTOMER_TYPE", "customerType"]);
      const customerName = pickStr(doc, ["CUSTOMER_NAME", "customerName"]);
      const phone = pickStr(doc, ["CUSTOMER_PHONE", "PHONE_NUMBER", "phoneNumber"]);

      if (productList.length === 0) {
        const row = sheet.getRow(excelRowNo++);
        row.values = [
          slCount++,
          dateTimeStr,
          region,
          route,
          staffType,
          staffName,
          customerType,
          customerName,
          customerCodeOrId,
          phone,
          serviceDayStr,
          "-",
          "-",
        ];
        row.commit();
      } else {
        for (let pIdx = 0; pIdx < productList.length; pIdx++) {
          const prod = productList[pIdx];
          const row = sheet.getRow(excelRowNo++);
          row.values = [
            pIdx === 0 ? slCount++ : "",
            pIdx === 0 ? dateTimeStr : "",
            pIdx === 0 ? region : "",
            pIdx === 0 ? route : "",
            pIdx === 0 ? staffType : "",
            pIdx === 0 ? staffName : "",
            pIdx === 0 ? customerType : "",
            pIdx === 0 ? customerName : "",
            pIdx === 0 ? customerCodeOrId : "",
            pIdx === 0 ? phone : "",
            pIdx === 0 ? serviceDayStr : "",
            pickStr(prod, ["PRODUCT_NAME", "productName", "PRODUCT_ID", "name"]),
            Number(pick(prod, ["QUANTITY", "quantity", "NOT_GIVEN_QUANTITY"])) || 0,
          ];
          row.commit();
        }
      }

      if (r > 0 && r % 5000 === 0) {
        console.log(`✍️ [LA EXCEL] written ${r}/${excelDataList.length} docs (excel rows=${excelRowNo - 2}) heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [LA EXCEL] DONE docs=${excelDataList.length} excelRows=${excelRowNo - 2} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [LA EXCEL ERROR] lost adjustment BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});


// ================= PERFORMANCE REPORT BIGQUERY =================
app.get("/api/admin/performance-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPerformanceReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in performance report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/performance-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPerformanceReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in performance report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.all("/api/admin/performance-report-bigquery/excel", async (req, res) => {
  console.log("📥 [PF EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [PF EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const result = await fetchPerformanceReportBigQuery({
      ...params,
      isExport: true,
    });

    const data = result.data || [];
    console.log(`📊 [PF EXCEL] data rows: ${data.length}`);
    const tBuild = Date.now();

    // Collect all distinct product names and coupon categories
    const uniquePetSet = new Set();
    const uniqueOneTimeSet = new Set();
    const uniqueCouponSet = new Set();
    const uniqueAccessorySet = new Set();

    data.forEach((item) => {
      if (item.petProducts) Object.keys(item.petProducts).forEach((k) => uniquePetSet.add(k));
      if (item.oneTimeSaleProducts) Object.keys(item.oneTimeSaleProducts).forEach((k) => uniqueOneTimeSet.add(k));
      if (item.couponCategories) Object.keys(item.couponCategories).forEach((k) => uniqueCouponSet.add(k));
      if (item.accessoriesProducts) Object.keys(item.accessoriesProducts).forEach((k) => uniqueAccessorySet.add(k));
    });

    const petCols = uniquePetSet.size > 0 ? Array.from(uniquePetSet).sort() : ["Product"];
    const oneTimeCols = uniqueOneTimeSet.size > 0 ? Array.from(uniqueOneTimeSet).sort() : ["Product"];
    const couponCols = uniqueCouponSet.size > 0 ? Array.from(uniqueCouponSet).sort() : ["Coupon Category"];
    const accessoryCols = uniqueAccessorySet.size > 0 ? Array.from(uniqueAccessorySet).sort() : ["Product"];

    const petStart = 6;
    const petEnd = petStart + petCols.length - 1;
    const oneTimeStart = petEnd + 1;
    const oneTimeEnd = oneTimeStart + oneTimeCols.length - 1;
    const couponStart = oneTimeEnd + 1;
    const couponEnd = couponStart + couponCols.length - 1;
    const accStart = couponEnd + 1;
    const accEnd = accStart + accessoryCols.length - 1;
    const totalCols = accEnd;
    console.log(`📝 [PF EXCEL] columns planned: ${totalCols} (+${Date.now() - tBuild}ms)`);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=Performance_Report_Detailed.xlsx"
    );

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Performance Report");

    // Column widths + center alignment for every data cell (column-level style, no per-cell loop)
    sheet.columns = Array.from({ length: totalCols }, (_, i) => {
      const c = i + 1;
      let width = 20;
      if (c === 1) width = 16;
      else if (c === 2) width = 20;
      else if (c === 3) width = 24;
      else if (c === 4) width = 18;
      else if (c === 5) width = 16;
      return { width, style: { alignment: { horizontal: "center", vertical: "middle" } } };
    });

    // ---- ALL MERGES FIRST (before any row is committed) ----
    sheet.mergeCells(1, 1, 1, totalCols);
    sheet.mergeCells(2, 1, 3, 1);
    sheet.mergeCells(2, 2, 3, 2);
    sheet.mergeCells(2, 3, 3, 3);
    sheet.mergeCells(2, 4, 2, 5);
    if (petEnd >= petStart) sheet.mergeCells(2, petStart, 2, petEnd);
    if (oneTimeEnd >= oneTimeStart) sheet.mergeCells(2, oneTimeStart, 2, oneTimeEnd);
    if (couponEnd >= couponStart) sheet.mergeCells(2, couponStart, 2, couponEnd);
    if (accEnd >= accStart) sheet.mergeCells(2, accStart, 2, accEnd);

    // ---- Row 1: title ----
    const row1 = sheet.getRow(1);
    const titleCell = row1.getCell(1);
    titleCell.value = "Performance Report (Detailed)";
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    row1.commit();

    // ---- Row 2: top header ----
    const row2 = sheet.getRow(2);
    row2.getCell(1).value = "DATE";
    row2.getCell(2).value = "Staff Type";
    row2.getCell(3).value = "Staff Name";
    row2.getCell(4).value = "Total New Customer Count";
    if (petEnd >= petStart) row2.getCell(petStart).value = "PET";
    if (oneTimeEnd >= oneTimeStart) row2.getCell(oneTimeStart).value = "One Time Sale";
    if (couponEnd >= couponStart) row2.getCell(couponStart).value = "Coupons";
    if (accEnd >= accStart) row2.getCell(accStart).value = "Accessories";

    // ---- Row 3: sub-header ----
    const row3 = sheet.getRow(3);
    row3.getCell(4).value = "5 Gallon Facility";
    row3.getCell(5).value = "5 Gallon Deposit";
    petCols.forEach((colName, i) => { row3.getCell(petStart + i).value = colName; });
    oneTimeCols.forEach((colName, i) => { row3.getCell(oneTimeStart + i).value = colName; });
    couponCols.forEach((colName, i) => { row3.getCell(couponStart + i).value = colName; });
    accessoryCols.forEach((colName, i) => { row3.getCell(accStart + i).value = colName; });

    // bold + center for header rows 2 and 3 (all columns)
    [row2, row3].forEach((r) => {
      for (let c = 1; c <= totalCols; c++) {
        const cell = r.getCell(c);
        cell.font = { bold: true };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      }
      r.commit();
    });

    // ---- DATA ROWS (start row 4) ----
    for (let rIdx = 0; rIdx < data.length; rIdx++) {
      const item = data[rIdx];

      let dateStr = "-";
      if (item.dateString) {
        const parts = item.dateString.split("-");
        if (parts.length === 3) {
          dateStr = `${parts[2]}/${parts[1]}/${parts[0]}`;
        } else {
          dateStr = item.dateString;
        }
      } else if (item.date) {
        const d = new Date(item.date);
        if (!isNaN(d.getTime())) {
          dateStr = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
        }
      }

      const values = [
        dateStr,
        item.staffType || "-",
        item.staffName || "-",
        Number(item.fiveGallonFacilityCount) || 0,
        Number(item.fiveGallonDepositCount) || 0,
      ];
      petCols.forEach((colName) => values.push(Number(item.petProducts?.[colName]) || 0));
      oneTimeCols.forEach((colName) => values.push(Number(item.oneTimeSaleProducts?.[colName]) || 0));
      couponCols.forEach((colName) => values.push(Number(item.couponCategories?.[colName]) || 0));
      accessoryCols.forEach((colName) => values.push(Number(item.accessoriesProducts?.[colName]) || 0));

      const row = sheet.getRow(4 + rIdx);
      row.values = values;
      row.commit();

      if (rIdx > 0 && rIdx % 5000 === 0) {
        console.log(`✍️ [PF EXCEL] written ${rIdx}/${data.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [PF EXCEL] DONE rows=${data.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [PF EXCEL ERROR] performance report BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});


app.get("/api/admin/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/foc-request-report-bigquery/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));
app.get("/api/admin/foc-request-report/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));
app.get("/api/general-manager/foc-request-report-bigquery/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));
app.get("/api/gm/foc-request-report-bigquery/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));
app.get("/api/branch-manager/foc-request-report-bigquery/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));
app.get("/api/bm/foc-request-report-bigquery/excel", (req, res) => adminFocRequestReportExcel.generateFocRequestReportExcel(req, res));

app.all(["/api/branch-manager/customers-bigquery", "/api/bm/customers-bigquery"], async (req, res) => {
  return fetchCustomersBigQueryBM(req, res);
});

app.all(["/api/branch-manager/service-agreements-bigquery", "/api/bm/service-agreements-bigquery"], fetchServiceAgreementsBigQueryBM);

app.get("/api/branch-manager/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/branch-manager/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/bm/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/bm/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/general-manager/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/general-manager/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/gm/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/gm/foc-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchFocRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM FOC request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQuery({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/refresh-price-request-snapshot", async (req, res) => {
  try {
    const result = await executePriceRequestSnapshotRefresh("MANUAL_API_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing price request snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/admin/price-request-report-bigquery/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));
app.get("/api/admin/price-request-report/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));
app.get("/api/general-manager/price-request-report-bigquery/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));
app.get("/api/gm/price-request-report-bigquery/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));
app.get("/api/branch-manager/price-request-report-bigquery/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));
app.get("/api/bm/price-request-report-bigquery/excel", (req, res) => adminPriceRequestReportExcel.generatePriceRequestReportExcel(req, res));

app.get("/api/branch-manager/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/branch-manager/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/bm/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/bm/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryBM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in BM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/general-manager/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/general-manager/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/gm/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/gm/price-request-report-bigquery", async (req, res) => {
  try {
    const result = await fetchPriceRequestReportBigQueryGM({
      ...req.query,
      ...req.body,
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Error in GM Price request report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.post("/api/admin/refresh-customers-snapshot", async (req, res) => {
  try {
    const result = await executeCustomerSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing customers snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-service-agreements-snapshot", async (req, res) => {
  try {
    const result = await executeServiceAgreementSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing service agreements snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-bills-snapshot", async (req, res) => {
  try {
    const result = await executeBillsSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing bills snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-shifted-customers-snapshot", async (req, res) => {
  try {
    const result = await executeShiftedCustomersSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing shifted customers snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-enquiries-snapshot", async (req, res) => {
  try {
    const result = await executeEnquiriesSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing enquiries snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-service-request-snapshot", async (req, res) => {
  try {
    const result = await executeServiceRequestSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing service request snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-complaints-snapshot", async (req, res) => {
  try {
    const result = await executeComplaintsSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing complaints snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-lost-adjustment-snapshot", async (req, res) => {
  try {
    const result = await executeLostAdjustmentSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing lost adjustment snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-price-request-snapshot", async (req, res) => {
  try {
    const result = await executePriceRequestSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing price request snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-foc-request-snapshot", async (req, res) => {
  try {
    const result = await executeFocRequestSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing FOC request snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-cancelled-dsr-snapshot", async (req, res) => {
  try {
    const result = await executeCancelledDsrSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing cancelled DSR snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/trigger-effective-date-notifications", async (req, res) => {
  try {
    const result = await executeEffectiveDateNotificationDispatch("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error dispatching effective date notifications:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/admin/refresh-reactive-customers-snapshot", async (req, res) => {
  try {
    const result = await executeReactiveCustomersSnapshotRefresh("MANUAL_HTTP_TRIGGER");
    res.status(200).json(result);
  } catch (error) {
    console.error("Error refreshing reactive customers snapshot:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/admin/service-agreements-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      salesManQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDayQuery,
      routeNumber,
      productName,
      staffType,
      addedByStaffType,
      addedByStaff,
      serviceAgreementType,
      searchText,
      page,
      pageSize,
    } = req.query;

    const result = await fetchServiceAgreementsBigQuery({
      startDate,
      endDate,
      regionQuery,
      salesManQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDayQuery,
      routeNumber,
      productName,
      staffType,
      addedByStaffType,
      addedByStaff,
      serviceAgreementType,
      searchText,
      page,
      pageSize,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
      bigQueryStats: result.bigQueryStats,
    });
  } catch (error) {
    console.error("Error in service agreements report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/service-agreements-summary-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      addedByStaffType,
      addedByStaff,
      page,
      pageSize,
    } = req.query;

    const result = await fetchServiceAgreementSummaryBigQuery({
      startDate,
      endDate,
      regionQuery,
      addedByStaffType,
      addedByStaff,
      page,
      pageSize,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
      durationMs: result.durationMs,
    });
  } catch (error) {
    console.error("Error in service agreements summary BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

// =========================================================================
// SERVICE AGREEMENTS SUMMARY BIGQUERY EXCEL EXPORT (Streaming)
// =========================================================================
async function generateServiceAgreementsSummaryExcel(req, res) {
  console.log("📥 [SA SUMMARY EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [SA SUMMARY EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      regionQuery,
      addedByStaffType,
      addedByStaff,
    } = req.query;

    const result = await fetchServiceAgreementSummaryBigQuery({
      startDate,
      endDate,
      regionQuery,
      addedByStaffType,
      addedByStaff,
      isExport: true,
    });

    const exportData = result.data || [];
    console.log(`📊 [SA SUMMARY EXCEL] data rows: ${exportData.length}`);
    const tBuild = Date.now();

    const headers = [
      "SL",
      "Region",
      "Added By Staff Type",
      "Added By Staff Name",
      "New Count",
      "Cancel Count",
      "New Register Cancel",
    ];

    const getColName = (idx) => {
      let name = "";
      let n = idx;
      while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    };
    const lastColumn = getColName(headers.length);

    const rows = exportData.map((item, idx) => [
      idx + 1,
      item.region || "-",
      item.addedByStaffType || "-",
      item.addedByStaffName || "-",
      Number(item.newCount) || 0,
      Number(item.cancelCount) || 0,
      Number(item.newRegisterCancel) || 0,
    ]);

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || "").length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val !== undefined && val !== null ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 4, 12);
    });

    const now = new Date();
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const yyyy = now.getFullYear();
    const todayStr = `${dd}-${mm}-${yyyy}`;
    const fileName = `service_agreements_summary_report_${todayStr}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Service Agreements Summary");
    sheet.columns = headers.map((_, i) => ({ width: colWidths[i] }));

    // Title (row 1)
    sheet.mergeCells(`A1:${lastColumn}1`);
    const titleRow = sheet.getRow(1);
    titleRow.getCell(1).value = "Service Agreements Summary Report";
    titleRow.getCell(1).font = { bold: true, size: 14 };
    titleRow.commit();

    // Empty row 2
    sheet.getRow(2).commit();

    // Header row (row 3)
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9EAD3" } };
    });
    headerRow.commit();

    // Data rows (start row 4)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(4 + i);
      row.values = rows[i];
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [SA SUMMARY EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [SA SUMMARY EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [SA SUMMARY EXCEL ERROR] service agreements BigQuery Summary Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
}

app.get("/api/admin/service-agreements-summary-bigquery/excel", async (req, res) => {
  return generateServiceAgreementsSummaryExcel(req, res);
});

const PORT = process.env.PORT || 8080;

const parseNumSafe = (val) => {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Compute in-hand Five Gallon, MFOC, FOC, and Accessories quantities for one customer
 * from their CUSTOMERS doc and SERVICE_AGREEMENTS history.
 */
function computeInHandFromCustomerAndAgreements(custData, agreementDocs, fallbackRow = null) {
  let approvedFoc = 0;
  let approvedMfoc = 0;

  if (custData) {
    if (
      custData.DSR_STATUS === "DSR_CLEARED" ||
      custData.DSR_CLEARED === "YES" ||
      custData.DSR_CLEARED === true
    ) {
      return { fiveGallon: 0, mfoc: 0, foc: 0, accessories: {} };
    }
    approvedFoc = parseNumSafe(
      custData.APPROVED_FOC_BOTTLES ?? custData.NUMBER_OF_FOC_BOTTLES
    );
    approvedMfoc = parseNumSafe(
      custData.APPROVED_MARKETING_FOC_BOTTLES ??
      custData.NUMBER_OF_MARKETING_FOC_BOTTLES
    );
  } else if (fallbackRow) {
    approvedFoc = parseNumSafe(
      fallbackRow.APPROVED_FOC_BOTTLES ?? fallbackRow.NUMBER_OF_FOC_BOTTLES
    );
    approvedMfoc = parseNumSafe(
      fallbackRow.APPROVED_MARKETING_FOC_BOTTLES ??
      fallbackRow.NUMBER_OF_MARKETING_FOC_BOTTLES
    );
  }

  const mfoc = Math.trunc(approvedMfoc);
  const foc = Math.trunc(approvedFoc);

  if (!agreementDocs || agreementDocs.length === 0) {
    return { fiveGallon: 0, mfoc, foc, accessories: {} };
  }

  let depositIssuedCount = 0;
  let depositReturnCount = 0;
  let facilityIssuedCount = 0;
  let facilityReturnCount = 0;
  const productsMap = {};

  for (const map of agreementDocs) {
    const agreementType = String(map.AGREEMENT_TYPE || "");
    const existingCustomer = String(map.EXISTING_CUSTOMER || "");
    const isNewOrExtra = agreementType === "NEW" || agreementType === "EXTRA";

    if (map.FIVE_GALLON_BOTTLE && typeof map.FIVE_GALLON_BOTTLE === "object") {
      const bottleData = map.FIVE_GALLON_BOTTLE;
      const deposit = parseNumSafe(bottleData.DEPOSIT);
      const facility = parseNumSafe(bottleData.FACILITY);

      if (existingCustomer === "YES" && agreementType === "") {
        depositIssuedCount += deposit;
        facilityIssuedCount += facility;
      } else if (isNewOrExtra) {
        depositIssuedCount += deposit;
        facilityIssuedCount += facility;
      } else if (agreementType === "LOST") {
        depositIssuedCount -= deposit;
        facilityIssuedCount -= facility;
      } else if (agreementType === "RETURN" || agreementType === "CANCEL") {
        depositReturnCount += deposit;
        facilityReturnCount += facility;
      }
    }

    if (map.PRODUCTS && typeof map.PRODUCTS === "object") {
      for (const productData of Object.values(map.PRODUCTS)) {
        if (!productData || typeof productData !== "object") continue;

        const prodAgreementType = String(productData.AGREEMENT_TYPE || "");
        const inHandProductId = String(productData.INHAND_PRODUCT_ID || "");
        const quantity = parseNumSafe(productData.QUANTITY);
        const planType = String(productData.PLAN || "");

        if (prodAgreementType === "RETURN" && inHandProductId !== "") {
          let originalKey = "";
          for (const [k, prod] of Object.entries(productsMap)) {
            if ((prod.product_id || "") === inHandProductId) {
              originalKey = k;
              break;
            }
          }
          if (originalKey === "") {
            for (const [k, prod] of Object.entries(productsMap)) {
              const lowerName = String(prod.name || "").toLowerCase();
              if (
                lowerName.includes("fresh hot") ||
                lowerName.includes("cool dispenser")
              ) {
                originalKey = k;
                break;
              }
            }
          }
          if (originalKey !== "") {
            const orig = productsMap[originalKey];
            if (orig.facility.issued > 0) {
              orig.facility.issued -= quantity;
              orig.facility.return += quantity;
              orig.facility_inhand += quantity;
            } else if (orig.sale.issued > 0) {
              orig.sale.issued -= quantity;
              orig.sale.return += quantity;
              orig.sale_inhand += quantity;
            }
          }
          continue;
        }

        const category = String(productData.CATEGORY || "").trim();
        const productName = String(productData.NAME || "").trim();
        if (
          category.toLowerCase() === "accessories" &&
          productName !== "" &&
          productName !== "Tissue (5pcs)"
        ) {
          if (!productsMap[productName]) {
            productsMap[productName] = {
              name: productName,
              product_id: String(productData.PRODUCT_ID || ""),
              facility: { issued: 0, return: 0 },
              sale: { issued: 0, return: 0 },
              facility_inhand: 0,
              sale_inhand: 0,
            };
          }
          const product = productsMap[productName];
          if (existingCustomer === "YES" && prodAgreementType === "") {
            if (planType === "Facility") product.facility.issued += quantity;
            else if (planType === "Sale") product.sale.issued += quantity;
          } else {
            if (planType === "Facility") {
              if (isNewOrExtra) product.facility.issued += quantity;
              else if (prodAgreementType === "LOST") product.facility.issued -= quantity;
              else if (prodAgreementType === "RETURN" || prodAgreementType === "CANCEL") product.facility.return += quantity;
            } else if (planType === "Sale") {
              if (isNewOrExtra) product.sale.issued += quantity;
              else if (prodAgreementType === "LOST") product.sale.issued -= quantity;
              else if (prodAgreementType === "RETURN" || prodAgreementType === "CANCEL") product.sale.return += quantity;
            }
          }
        }
      }
    }
  }

  const depositNet = depositIssuedCount - depositReturnCount;
  const facilityNet = facilityIssuedCount - facilityReturnCount;
  const fiveGallon = Math.trunc(depositNet + facilityNet);

  const accessories = {};
  for (const [key, product] of Object.entries(productsMap)) {
    const facNet = product.facility.issued - (product.facility.return - product.facility_inhand);
    const saleNet = product.sale.issued - (product.sale.return - product.sale_inhand);
    const totalCount = Math.trunc(facNet + saleNet);
    if (totalCount > 0) {
      accessories[key] = totalCount;
    }
  }

  return { fiveGallon, mfoc, foc, accessories };
}

/**
 * Batch-enriches export rows with in-hand products from CUSTOMERS, PRODUCTS, and SERVICE_AGREEMENTS.
 */
async function enrichInHandProductsForExport(items, logTag = "EXCEL") {
  const inHandByCustomer = new Map();
  const accessoryNamesSet = new Set();

  try {
    const { db } = require("./firebase");
    if (db) {
      // 0. Fetch master Accessories list from PRODUCTS
      const productsSnap = await db
        .collection("PRODUCTS")
        .where("PRODUCT_CATEGORY_NAME", "==", "Accessories")
        .get();
      productsSnap.forEach((doc) => {
        const pData = doc.data();
        const pName = String(pData.PRODUCT_NAME || pData.NAME || "").trim();
        if (pName && pName !== "Tissue (5pcs)") {
          accessoryNamesSet.add(pName);
        }
      });

      if (items.length > 0) {
        const customerDocsMap = {};
        const agreementsByCustomer = {};

        const lookupIds = Array.from(
          new Set(
            items
              .map((c) => String(c.CUSTOMER_ID || c.customerId || c.CUSTOMER_CODE || c.customerCode || "").trim())
              .filter(Boolean)
          )
        );

        // 1. Batch fetch CUSTOMERS docs (chunks of 500)
        for (let i = 0; i < lookupIds.length; i += 500) {
          const refs = lookupIds.slice(i, i + 500).map((id) => db.collection("CUSTOMERS").doc(id));
          const snaps = await db.getAll(...refs);
          for (const snap of snaps) {
            if (snap.exists) customerDocsMap[snap.id] = snap.data();
          }
        }

        // 2. Batch fetch SERVICE_AGREEMENTS docs (chunks of 30, waves of 10)
        const idChunks = [];
        for (let i = 0; i < lookupIds.length; i += 30) {
          idChunks.push(lookupIds.slice(i, i + 30));
        }
        for (let w = 0; w < idChunks.length; w += 10) {
          const wave = idChunks.slice(w, w + 10);
          await Promise.all(
            wave.map(async (chunk) => {
              const snap = await db
                .collection("SERVICE_AGREEMENTS")
                .where("CUSTOMER_ID", "in", chunk)
                .get();
              snap.forEach((doc) => {
                const data = doc.data();
                const cid = String(data.CUSTOMER_ID || "").trim();
                if (cid) {
                  if (!agreementsByCustomer[cid]) agreementsByCustomer[cid] = [];
                  agreementsByCustomer[cid].push(data);
                }
              });
            })
          );
        }

        // 3. Compute Five Gallon, MFOC, FOC, and Accessories per customer
        for (const c of items) {
          const docId = String(c.CUSTOMER_ID || c.customerId || c.CUSTOMER_CODE || c.customerCode || "").trim();
          if (!docId || inHandByCustomer.has(docId)) continue;
          const custData = customerDocsMap[docId] || null;
          const agreements = agreementsByCustomer[docId] || agreementsByCustomer[String(c.CUSTOMER_ID || "").trim()] || [];
          const computed = computeInHandFromCustomerAndAgreements(custData, agreements, c);
          for (const accName of Object.keys(computed.accessories)) {
            if (accName && accName !== "Tissue (5pcs)") {
              accessoryNamesSet.add(accName);
            }
          }
          inHandByCustomer.set(docId, computed);
        }
      }
    }
  } catch (errEnrich) {
    console.error(`⚠️ [${logTag}] Error enriching inhand products from Firestore:`, errEnrich.message);
  }

  const accessoryColumns = Array.from(accessoryNamesSet).sort((a, b) => a.localeCompare(b));
  return { inHandByCustomer, accessoryColumns };
}

const server =
  // =========================================================================
  // SERVICE AGREEMENTS BIGQUERY EXCEL EXPORT (Streaming)
  // =========================================================================
  app.get("/api/admin/service-agreements-report-bigquery/excel", async (req, res) => {
    console.log("📥 [SA EXCEL ROUTE HIT]", JSON.stringify(req.query));
    if (String(req.query.serviceAgreementType || "").trim().toUpperCase() === "SUMMARY") {
      return generateServiceAgreementsSummaryExcel(req, res);
    }
    req.setTimeout(0);
    res.setTimeout(0);
    const hb = setInterval(() => {
      console.log(`⏳ [SA EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
    }, 5000);

    try {
      const {
        startDate,
        endDate,
        regionQuery,
        salesManQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDayQuery,
        routeNumber,
        productName,
        staffType,
        addedByStaffType,
        addedByStaff,
        serviceAgreementType,
        searchText,
      } = req.query;

      const result = await fetchServiceAgreementsBigQuery({
        startDate,
        endDate,
        regionQuery,
        salesManQuery,
        customerCategoryQuery,
        customerTypeQuery,
        serviceDayQuery,
        routeNumber,
        productName,
        staffType,
        addedByStaffType,
        addedByStaff,
        serviceAgreementType,
        searchText,
        isExport: true,
      });

      const exportData = result.data || [];
      console.log(`📊 [SA EXCEL] data rows: ${exportData.length}`);
      const tBuild = Date.now();

      const pickStr = (obj, keys) => {
        for (const k of keys) {
          if (obj && obj[k] !== undefined && obj[k] !== null) return String(obj[k]).trim();
        }
        return "";
      };

      const pickNum = (obj, keys) => {
        for (const k of keys) {
          if (obj && obj[k] !== undefined && obj[k] !== null) {
            const n = Number(obj[k]);
            if (Number.isFinite(n)) return n;
          }
        }
        return 0;
      };

      const fmtDate = (dLike) => {
        if (!dLike) return "";
        const d = dLike && typeof dLike.toDate === "function" ? dLike.toDate() : new Date(dLike);
        if (isNaN(d.getTime())) return String(dLike || "");
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        const hh = String(d.getHours()).padStart(2, "0");
        const min = String(d.getMinutes()).padStart(2, "0");
        return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
      };

      function getExcelColName(idx) {
        let name = "";
        let n = idx;
        while (n > 0) {
          const rem = (n - 1) % 26;
          name = String.fromCharCode(65 + rem) + name;
          n = Math.floor((n - 1) / 26);
        }
        return name;
      }

      // Collect Unique Products
      const productNamesSet = new Set();
      for (const item of exportData) {
        const fiveGallon = item.FIVE_GALLON_BOTTLE || item.fiveGallonBottle || {};
        if (Number(fiveGallon.DEPOSIT || 0) > 0) productNamesSet.add("Five Gallon - Deposit");
        if (Number(fiveGallon.FACILITY || 0) > 0) productNamesSet.add("Five Gallon - Facility");

        const rawProds = item.PRODUCTS || item.products;
        if (rawProds) {
          if (Array.isArray(rawProds)) {
            for (const p of rawProds) {
              if (!p) continue;
              const name = String(p.NAME || p.name || p.PRODUCT_NAME || "").trim();
              if (name) productNamesSet.add(name);
            }
          } else if (typeof rawProds === "object") {
            for (const key of Object.keys(rawProds)) {
              const p = rawProds[key];
              if (!p) continue;
              const name = String(p.NAME || p.name || p.PRODUCT_NAME || key || "").trim();
              if (name) productNamesSet.add(name);
            }
          }
        }
      }
      const dynamicProductColumns = Array.from(productNamesSet).sort();
      console.log(`📝 [SA EXCEL] product columns collected (+${Date.now() - tBuild}ms)`);

      const agrTypeUpper = String(serviceAgreementType || "").trim().toUpperCase();
      const isExtra = agrTypeUpper === "EXTRA";
      const isCancel = agrTypeUpper === "CANCEL" || agrTypeUpper === "CANCELLED";
      const isLost = agrTypeUpper === "LOST";
      const isReturn = agrTypeUpper === "RETURN";
      const includeInHandProducts = isExtra || isLost || isReturn;

      let inHandByCustomer = new Map();
      let accessoryColumns = [];
      const resolveInHandForItem = (item) => {
        const docKey = String(
          item.CUSTOMER_ID || item.customerId || item.CUSTOMER_CODE || item.customerCode || ""
        ).trim();
        return (
          inHandByCustomer.get(docKey) || {
            fiveGallon: 0,
            mfoc: Math.trunc(parseNumSafe(item.APPROVED_MARKETING_FOC_BOTTLES)),
            foc: Math.trunc(parseNumSafe(item.APPROVED_FOC_BOTTLES)),
            accessories: {},
          }
        );
      };

      let inHandHeaders = [];
      let activeAccessoryColumns = [];
      let hasFiveGallonCol = false;
      let hasMfocCol = false;
      let hasFocCol = false;
      if (includeInHandProducts) {
        ({ inHandByCustomer, accessoryColumns } = await enrichInHandProductsForExport(
          exportData,
          "SA EXCEL"
        ));
        const activeAccessorySet = new Set();
        for (const item of exportData) {
          const inHand = resolveInHandForItem(item);
          if (Number(inHand.fiveGallon || 0) > 0) hasFiveGallonCol = true;
          if (Number(inHand.mfoc || 0) > 0) hasMfocCol = true;
          if (Number(inHand.foc || 0) > 0) hasFocCol = true;
          if (inHand.accessories) {
            for (const [accName, qty] of Object.entries(inHand.accessories)) {
              if (Number(qty || 0) > 0) activeAccessorySet.add(accName);
            }
          }
        }
        activeAccessoryColumns = accessoryColumns.filter((accName) =>
          activeAccessorySet.has(accName)
        );
        inHandHeaders = [
          ...(hasFiveGallonCol ? ["Five Gallon"] : []),
          ...(hasMfocCol ? ["MFOC"] : []),
          ...(hasFocCol ? ["FOC"] : []),
          ...activeAccessoryColumns,
        ];
      }

      const headers = [
        "Sl",
        "Region",
        "Route",
        "Agreement Type",
        "Date & Time",
        ...(isLost ? ["Remarks"] : []),
        "Added By Staff Name",
        "Added By Staff Type",
        "Refferal Staff Name",
        "Refferal Staff Type",
        "Customer Category",
        "Customer Type",
        "Customer Name",
        "Customer Code/ID",
        "Phone Number",
        "Email",
        "Service Day",
        "DSR Bottles",
        ...(isReturn ? ["Return Amount"] : []),
        "Location",
        "Building Name",
        "Building Number",
        "Floor",
        "Room Number",
      ];

      const allHeaderLabels = [
        ...headers,
        ...dynamicProductColumns,
        ...inHandHeaders,
        ...(isCancel ? ["Remarks"] : []),
      ];
      const totalCols = allHeaderLabels.length;
      const lastColumn = getExcelColName(totalCols);

      const checkOneTime = (prods) => {
        if (!prods) return false;
        const isOT = (p) => {
          const plan = String(p?.PLAN || p?.plan || "").trim().toLowerCase();
          return plan === "one time" || plan === "one-time";
        };
        if (Array.isArray(prods)) return prods.some(isOT);
        if (typeof prods === "object") return Object.values(prods).some(isOT);
        return false;
      };

      // Data Rows
      const rows = exportData.map((item, idx) => {
        const rawDate =
          pickStr(item, ["ADDED_BY_DATE", "addedByDate"]) ||
          item["ADDED_BY_DATE_MILLIS"] ||
          (item["ADDED_BY_DATE"] && item["ADDED_BY_DATE"]["_seconds"] ? item["ADDED_BY_DATE"]["_seconds"] * 1000 : "");

        const petBottleCust = pickStr(item, ["PET_BOTTLE_CUSTOMER", "petBottleCustomer"]).toUpperCase();
        const creditCust = pickStr(item, ["CREDIT_CUSTOMER", "creditCustomer"]).toUpperCase();
        let determinedCustType = "";
        if (petBottleCust === "YES") {
          determinedCustType = "Pet Customer";
        } else if (creditCust === "YES") {
          determinedCustType = "Credit Customer";
        } else if (
          checkOneTime(item.PRODUCTS || item.products) ||
          checkOneTime(item.PET_BOTTLE_PRODUCTS || item.petBottleProducts)
        ) {
          determinedCustType = "One Time Customer";
        }

        const rowData = [
          String(idx + 1),
          pickStr(item, ["REGION", "region"]),
          pickStr(item, ["ROUTE_NUMBER", "route"]),
          pickStr(item, ["AGREEMENT_TYPE", "agreementType"]),
          fmtDate(rawDate),
          ...(isLost ? [pickStr(item, ["remark", "REMARKS", "remarks", "CANCELLED_REMARKS"])] : []),
          pickStr(item, ["ADDED_BY_NAME", "addedByName", "salesManName"]),
          pickStr(item, ["ADDED_ADMIN_TYPE", "addedByType", "staffType"]),
          pickStr(item, ["REFERAL_BY_NAME", "referalByName", "REFERRAL_BY_NAME", "referralByName", "ADDED_BY_NAME"]),
          pickStr(item, ["REFERAL_BY_STAFF_TYPE", "referalByStaffType", "REFERRAL_BY_STAFF_TYPE", "referralByStaffType", "ADDED_ADMIN_TYPE"]),
          pickStr(item, ["CUSTOMER_CATEGORY", "customerCategory", "customerType"]),
          determinedCustType,
          pickStr(item, ["CUSTOMER_NAME", "customerName"]),
          pickStr(item, ["CUSTOMER_CODE", "customerCode"]) || pickStr(item, ["CUSTOMER_ID", "customerId", "objectID"]),
          pickStr(item, ["CUSTOMER_PHONE", "customerPhone"]),
          pickStr(item, ["EMAIL_ID", "customerEmail"]),
          Array.isArray(item["DELIVERY_DAY"]) ? item["DELIVERY_DAY"].join(", ") : pickStr(item, ["DELIVERY_DAY", "serviceDay"]),
          String(pickNum(item, ["DSR_BOTTLES", "dsrBottle", "dsrBottles"])),
          ...(isReturn ? [pickNum(item, ["RETURN_AMOUNT", "returnAmount"]).toFixed(2)] : []),
          pickStr(item, ["ADDRESS", "streetName"]),
          pickStr(item, ["BUILDING_NAME", "buildingName"]),
          pickStr(item, ["BUILDING_NUMBER", "buildingNumber"]),
          pickStr(item, ["FLOOR", "floor"]),
          pickStr(item, ["ROOM_NUMBER", "roomNumber"]),
        ];

        const productQtyMap = {};
        const fiveGallon = item.FIVE_GALLON_BOTTLE || item.fiveGallonBottle || {};
        if (Number(fiveGallon.DEPOSIT || 0) > 0) productQtyMap["Five Gallon - Deposit"] = String(fiveGallon.DEPOSIT);
        if (Number(fiveGallon.FACILITY || 0) > 0) productQtyMap["Five Gallon - Facility"] = String(fiveGallon.FACILITY);

        const rawProds = item.PRODUCTS || item.products;
        if (rawProds) {
          const entries = Array.isArray(rawProds)
            ? rawProds.map((p) => [null, p])
            : typeof rawProds === "object"
              ? Object.entries(rawProds)
              : [];
          for (const [key, p] of entries) {
            if (!p) continue;
            const name = String(p.NAME || p.name || p.PRODUCT_NAME || key || "").trim();
            const qty = Number(p.QUANTITY || p.quantity || p.COUNT || 0);
            if (name && qty > 0) productQtyMap[name] = String(qty);
          }
        }

        const productCells = dynamicProductColumns.map((name) => productQtyMap[name] ?? "");
        const inHandCells = includeInHandProducts
          ? (() => {
            const inHand = resolveInHandForItem(item);
            const formatInHandQty = (val) => {
              const n = Number(val || 0);
              return n > 0 ? String(n) : "";
            };
            return [
              ...(hasFiveGallonCol ? [formatInHandQty(inHand.fiveGallon)] : []),
              ...(hasMfocCol ? [formatInHandQty(inHand.mfoc)] : []),
              ...(hasFocCol ? [formatInHandQty(inHand.foc)] : []),
              ...activeAccessoryColumns.map((accName) =>
                formatInHandQty(inHand.accessories && inHand.accessories[accName])
              ),
            ];
          })()
          : [];
        const cancelRemarkCell = isCancel ? [pickStr(item, ["remark", "REMARKS", "remarks", "CANCELLED_REMARKS"])] : [];
        return [...rowData, ...productCells, ...inHandCells, ...cancelRemarkCell];
      });
      console.log(`📝 [SA EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

      // Column widths
      const colWidths = allHeaderLabels.map((label, colIdx) => {
        let maxLen = String(label || "").length;
        for (const row of rows) {
          const val = row[colIdx];
          const len = val ? String(val).length : 0;
          if (len > maxLen) maxLen = len;
        }
        return Math.max(maxLen + 2, 12);
      });
      console.log(`📝 [SA EXCEL] widths done (+${Date.now() - tBuild}ms)`);

      const todayStr = fmtDate(new Date()).split(" ")[0].replace(/\//g, "-");
      const fileName = `service_agreements_report_${todayStr}.xlsx`;

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

      // STREAMING WRITER
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        stream: res,
        useStyles: true,
        useSharedStrings: false,
      });
      const sheet = workbook.addWorksheet("Service Agreements Report");
      sheet.columns = allHeaderLabels.map((_, i) => ({ width: colWidths[i] }));

      // Title (row 1)
      sheet.mergeCells(`A1:${lastColumn}1`);
      const titleRow = sheet.getRow(1);
      titleRow.getCell(1).value = "Service Agreements Report";
      titleRow.getCell(1).font = { bold: true, size: 14 };
      titleRow.commit();

      // Row 2: optional "Inhand Products" section header for EXTRA / LOST / RETURN
      const sectionRow = sheet.getRow(2);
      if (includeInHandProducts && inHandHeaders.length > 0) {
        const inHandStartColIdx = headers.length + dynamicProductColumns.length + 1;
        const inHandEndColIdx = inHandStartColIdx + inHandHeaders.length - 1;
        sheet.mergeCells(`${getExcelColName(inHandStartColIdx)}2:${getExcelColName(inHandEndColIdx)}2`);
        const sectionCell = sectionRow.getCell(inHandStartColIdx);
        sectionCell.value = "Inhand Products";
        sectionCell.font = { bold: true };
        sectionCell.alignment = { horizontal: "center", vertical: "middle" };
        sectionCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9EAD3" } };
      }
      sectionRow.commit();

      // Header row (row 3)
      const headerRow = sheet.getRow(3);
      allHeaderLabels.forEach((h, i) => {
        const cell = headerRow.getCell(i + 1);
        cell.value = h;
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9EAD3" } };
      });
      headerRow.commit();

      // Data rows (start row 4)
      for (let i = 0; i < rows.length; i++) {
        const row = sheet.getRow(4 + i);
        row.values = rows[i];
        row.commit();

        if (i > 0 && i % 5000 === 0) {
          console.log(`✍️ [SA EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
          await new Promise((resolve) => setImmediate(resolve));
        }
      }

      sheet.commit();
      await workbook.commit();
      console.log(`✅ [SA EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
    } catch (error) {
      console.error("❌ [SA EXCEL ERROR] service agreements BigQuery Excel export:", error.message, error.stack);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: error.message });
      } else {
        res.destroy(error);
      }
    } finally {
      clearInterval(hb);
    }
  });



server.timeout = 10 * 60 * 1000;
server.keepAliveTimeout = 10 * 60 * 1000;



app.get("/api/admin/service-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      staffType,
      staffName,
      technicianName,
      complaintType,
      serviceStatus,
      coolerCategory,
      standbyStatus,
      productName,
      productCategory,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport,
      isIndividual,
      exactMatch,
    } = req.query;

    const result = await fetchServiceReportBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      staffType,
      staffName,
      technicianName,
      complaintType,
      serviceStatus,
      coolerCategory,
      standbyStatus,
      productName,
      productCategory,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in service report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/service-report-bigquery/excel", async (req, res) => {
  console.log("📥 [SR EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [SR EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      staffType,
      staffName,
      technicianName,
      complaintType,
      serviceStatus,
      coolerCategory,
      standbyStatus,
      productName,
      productCategory,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isIndividual,
      exactMatch,
      isProductReport,
    } = req.query;
    const isProductReportExport = isProductReport === "true" || isProductReport === true;

    const result = await fetchServiceReportBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      staffType,
      staffName,
      technicianName,
      complaintType,
      serviceStatus,
      coolerCategory,
      standbyStatus,
      productName,
      productCategory,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isExport: true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    const exportData = result.data || [];
    console.log(`📊 [SR EXCEL] data rows: ${exportData.length}`);
    const tBuild = Date.now();

    const fmtDate = (dLike) => {
      if (!dLike) return "-";
      if (typeof dLike === "object" && dLike._seconds !== undefined) {
        const d = new Date(dLike._seconds * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}/${mm}/${yyyy}`;
      }
      if (typeof dLike === "number") {
        const d = new Date(dLike > 1e11 ? dLike : dLike * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}/${mm}/${yyyy}`;
      }
      const d = dLike && typeof dLike.toDate === "function" ? dLike.toDate() : new Date(dLike);
      if (isNaN(d.getTime())) return String(dLike || "-");
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    };

    const headers = [
      "SL",
      "Product",
      "Serial No",
      "Product Type",
      "Complaint",
      "Complaint Brief",
      "Customer Name",
      "Customer ID",
      "Region",
      "Route",
      "Salesman",
      "Technician",
      "Pickup Date",
      "Pending Date",
      "Postponed Date",
      "Returned Date",
      "Serviced Date",
      "Damage Date",
      "Damage Reason",
      "Spare Parts",
      "Service Amount",
    ];

    // Build all row values
    const rows = exportData.map((item, index) => {
      const sparePartsList = item.SPARE_PARTS_LIST;
      let sparePartsStr = "-";
      if (Array.isArray(sparePartsList) && sparePartsList.length > 0) {
        sparePartsStr = sparePartsList
          .map((p) => {
            const name = p.PRODUCT_NAME || p.productName || "";
            const qty = p.REQUESTED_QUANTITY || p.requestedQuantity || "";
            return qty ? `${name} x${qty}` : name;
          })
          .filter(Boolean)
          .join(", ");
      }

      const productsObj = item.PRODUCTS || item.products || {};
      const prodName = productsObj.PRODUCT_NAME || productsObj.productName || item.PRODUCT_NAME || "-";
      const serialNo = item.SERIAL_NUMBER || item.productSerialNumber || productsObj.SERIAL_NUMBER || "-";
      const prodType = productsObj.SALE_TYPE || productsObj.saleType || item.SALE_TYPE || "-";

      return [
        index + 1,
        prodName,
        serialNo,
        prodType,
        item.MAIN_ISSUE || item.COMPLAINT_TITLE || item.complaint || "-",
        item.COMPLAINT_BRIEF || item.COMPLAINT_DETAILS || item.complaintBrief || "-",
        item.CUSTOMER_NAME || item.customerName || "-",
        item.CUSTOMER_ID || item.CUSTOMER_CODE || item.customerId || "-",
        item.REGION || item.CUSTOMER_REGION || item.region || "-",
        item.ROUTE_NUMBER || item.ROUTE || item.route || "-",
        item.PICKED_UP_BY || item.ADDED_ADMIN_NAME || item.SALES_MAN || item.salesMan || "-",
        item.SERVICED_USER_NAME || item.IN_PROGRESS_USER_NAME || item.technicianName || "-",
        fmtDate(item.PICKED_UP_TIMESTAMP || item.PICKED_UP_DATE || item.pickupDate),
        fmtDate(item.PENDING_TIMESTAMP || item.pendingDate),
        fmtDate(item.POSTPONED_DATE_TIME || item.POSTPONED_TIME || item.postponedDate),
        fmtDate(item.RETURNED_TIME || item.RETURNED_TIMESTAMP || item.returnedDate),
        fmtDate(item.SERVICE_TIME || item.SERVICED_TIMESTAMP || item.servicedDate),
        fmtDate(item.DAMAGE_DATE || item.DAMAGE_TIMESTAMP || item.damageDate),
        item.DAMAGE_REASON || item.damageReason || "-",
        sparePartsStr,
        item.SERVICE_AMOUNT || item.serviceAmount || "-",
      ];
    });
    console.log(`📝 [SR EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    // Column widths (header + data, +4, min 12)
    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label).length;
      for (const row of rows) {
        const v = row[colIdx];
        const len = v ? String(v).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 4, 12);
    });
    console.log(`📝 [SR EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const todayStr = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}`;
    const fileName = `service_report_${todayStr}.xlsx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName}"`
    );

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Service Report");

    const dataBorder = {
      top: { style: "thin", color: { argb: "FFE5E7EB" } },
      bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
      left: { style: "thin", color: { argb: "FFE5E7EB" } },
      right: { style: "thin", color: { argb: "FFE5E7EB" } },
    };
    const whiteFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
    const stripeFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFB" } };

    // Column-level style: font + border + alignment + white fill (no per-cell loop)
    sheet.columns = headers.map((_, i) => ({
      width: colWidths[i],
      style: {
        font: { name: "Calibri", size: 10, color: { argb: "FF333333" } },
        fill: whiteFill,
        border: dataBorder,
        alignment: { vertical: "middle", horizontal: i === 0 ? "center" : "left" },
      },
    }));

    // Header row (row 1)
    const headerRow = sheet.getRow(1);
    headerRow.height = 26;
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF304BA5" } };
      cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", horizontal: "center" };
      cell.border = {
        top: { style: "thin", color: { argb: "FFCCCCCC" } },
        bottom: { style: "thin", color: { argb: "FFCCCCCC" } },
        left: { style: "thin", color: { argb: "FFCCCCCC" } },
        right: { style: "thin", color: { argb: "FFCCCCCC" } },
      };
    });
    headerRow.commit();

    // Data rows (start row 2)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(2 + i);
      row.height = 22;
      row.values = rows[i];

      // Zebra stripe: only odd-index rows get the light grey fill
      if (i % 2 === 1) {
        for (let c = 1; c <= headers.length; c++) {
          row.getCell(c).fill = stripeFill;
        }
      }
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [SR EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [SR EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [SR EXCEL ERROR] service report BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});

app.get("/api/admin/existing-customers-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      salesExecutiveQuery,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productQuery,
      location,
      buildingName,
      buildingNumber,
      statusQuery,
      queryText,
      page = 0,
      pageSize = 50,
    } = req.query;

    const result = await fetchExistingCustomersBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      salesExecutiveQuery,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productQuery,
      location,
      buildingName,
      buildingNumber,
      statusQuery,
      queryText,
      page: parseInt(page, 10) || 0,
      pageSize: parseInt(pageSize, 10) || 50,
      isExport: false,
    });

    return res.json(result);
  } catch (error) {
    console.error("Error in /api/admin/existing-customers-bigquery:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/admin/customer-consumption-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      createdStartDate,
      createdEndDate,
      purchaseStartDate,
      purchaseEndDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      addedByStaffType,
      addedByStaff,
      consumptionStatus,
      consumptionBottle,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productCategory,
      productName,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport,
      isIndividual,
      exactMatch,
    } = req.query;

    const result = await fetchCustomerConsumptionBigQuery({
      startDate,
      endDate,
      createdStartDate,
      createdEndDate,
      purchaseStartDate,
      purchaseEndDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      addedByStaffType,
      addedByStaff,
      consumptionStatus,
      consumptionBottle,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productCategory,
      productName,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in customer consumption report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/deposit-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      buildingName,
      buildingNumber,
      location,
      queryText,
      page,
      pageSize,
      isExport,
    } = req.query;

    const result = await fetchDepositReportBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      buildingName,
      buildingNumber,
      location,
      queryText,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in deposit report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});


app.get("/api/admin/coupon-issue-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      region,
      staffType,
      staff,
      couponName,
      search,
      page,
      pageSize,
      isExport,
    } = req.query;

    const result = await fetchCouponIssueReportBigQuery({
      startDate,
      endDate,
      region,
      staffType,
      staff,
      couponName,
      search,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in coupon issue report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/deposit-report-bigquery/excel", (req, res) => {
  return generateDepositReportExcel(req, res);
});



app.get("/api/admin/customer-consumption-report-bigquery/excel", async (req, res) => {
  console.log("📥 [EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      createdStartDate,
      createdEndDate,
      purchaseStartDate,
      purchaseEndDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      addedByStaffType,
      addedByStaff,
      consumptionStatus,
      consumptionBottle,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productCategory,
      productName,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isIndividual,
      exactMatch,
      isProductReport,
    } = req.query;
    const isProductReportExport = isProductReport === "true" || isProductReport === true;

    const result = await fetchCustomerConsumptionBigQuery({
      startDate,
      endDate,
      createdStartDate,
      createdEndDate,
      purchaseStartDate,
      purchaseEndDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      addedByStaffType,
      addedByStaff,
      consumptionStatus,
      consumptionBottle,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productCategory,
      productName,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isExport: true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const hasDateFilter = Boolean(
      (startDate && String(startDate).trim()) ||
      (endDate && String(endDate).trim()) ||
      (createdStartDate && String(createdStartDate).trim()) ||
      (createdEndDate && String(createdEndDate).trim()) ||
      (purchaseStartDate && String(purchaseStartDate).trim()) ||
      (purchaseEndDate && String(purchaseEndDate).trim())
    );

    if (hasDateFilter) {
      const getBillMillis = (c) => {
        if (!c) return 0;
        const m = Number(c.ADDED_BY_DATE_MILLIS);
        if (Number.isFinite(m) && m > 0) return m;
        const raw = c.ADDED_BY_DATE || c.activeDate;
        if (raw) {
          if (typeof raw === "object") {
            if (typeof raw.toDate === "function") return raw.toDate().getTime();
            if (raw._seconds !== undefined) return Number(raw._seconds) * 1000;
            if (raw.seconds !== undefined) return Number(raw.seconds) * 1000;
            if (raw._nanoseconds !== undefined) return Math.floor(Number(raw._nanoseconds) / 1000000);
          }
          if (typeof raw === "number") return raw < 10000000000 ? raw * 1000 : raw;
          if (typeof raw === "string" && /^\d+$/.test(raw)) {
            const num = Number(raw);
            return num < 10000000000 ? num * 1000 : num;
          }
          const parsed = new Date(raw).getTime();
          if (Number.isFinite(parsed) && !isNaN(parsed)) return parsed;
        }
        return 0;
      };

      excelDataList.sort((a, b) => {
        const codeA = String(a.CUSTOMER_CODE || a.customerCode || a.CUSTOMER_ID || a.customerID || a.objectID || "").trim();
        const codeB = String(b.CUSTOMER_CODE || b.customerCode || b.CUSTOMER_ID || b.customerID || b.objectID || "").trim();
        if (codeA !== codeB) {
          if (!codeA) return 1;
          if (!codeB) return -1;
          return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
        }

        const nameA = String(a.CUSTOMER_NAME || a.customerName || "").trim();
        const nameB = String(b.CUSTOMER_NAME || b.customerName || "").trim();
        if (nameA !== nameB) {
          if (!nameA) return 1;
          if (!nameB) return -1;
          return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: "base" });
        }

        const dateA = getBillMillis(a);
        const dateB = getBillMillis(b);
        if (dateA !== dateB) {
          return dateA - dateB;
        }

        const billA = String(a.BILL_ID || a.billId || a.id || "");
        const billB = String(b.BILL_ID || b.billId || b.id || "");
        return billA.localeCompare(billB, undefined, { numeric: true, sensitivity: "base" });
      });
    }

    // Helper pick functions
    const pickStr = (obj, keys) => {
      for (const k of keys) {
        if (obj && obj[k] !== undefined && obj[k] !== null) return String(obj[k]).trim();
      }
      return "";
    };

    const pickNum = (obj, keys) => {
      for (const k of keys) {
        if (obj && obj[k] !== undefined && obj[k] !== null) {
          const n = Number(obj[k]);
          if (Number.isFinite(n)) return n;
        }
      }
      return 0;
    };

    const pickProductList = (obj) => {
      if (!obj) return [];
      const result = [];
      const sources = [
        obj.PRODUCTS || obj.products,
        obj.PET_BOTTLE_PRODUCTS || obj.petBottleProducts,
      ];
      for (let rawProds of sources) {
        if (!rawProds) continue;
        if (typeof rawProds === "string") {
          try {
            rawProds = JSON.parse(rawProds);
          } catch (e) { }
        }
        if (Array.isArray(rawProds)) {
          for (const p of rawProds) {
            if (!p) continue;
            result.push({
              name: String(p.NAME || p.name || p.PRODUCT_NAME || "").trim(),
              quantity: Number(p.QUANTITY ?? p.quantity ?? p.COUNT ?? p.count ?? 0),
              foc: Number(p.FOC ?? p.foc ?? p.FOC_COUNT ?? p.FOC_QUANTITY ?? 0),
              price: Number(p.PRICE ?? p.price ?? 0),
              vatCategory: String(p.PRODUCT_VAT_CATEGORY ?? p.productVatCategory ?? "").trim(),
            });
          }
        } else if (typeof rawProds === "object") {
          for (const key of Object.keys(rawProds)) {
            const p = rawProds[key];
            if (!p && p !== 0) continue;
            const name = typeof p === "object"
              ? String(p.NAME || p.name || p.PRODUCT_NAME || key || "").trim()
              : String(key || "").trim();
            const qty = typeof p === "object"
              ? Number(p.QUANTITY ?? p.quantity ?? p.COUNT ?? p.count ?? 0)
              : Number(p || 0);
            const foc = typeof p === "object"
              ? Number(p.FOC ?? p.foc ?? p.FOC_COUNT ?? p.FOC_QUANTITY ?? 0)
              : 0;
            const price = typeof p === "object"
              ? Number(p.PRICE ?? p.price ?? 0)
              : 0;
            const vatCategory = typeof p === "object"
              ? String(p.PRODUCT_VAT_CATEGORY ?? p.productVatCategory ?? "").trim()
              : "";
            result.push({ name, quantity: qty, foc, price, vatCategory });
          }
        }
      }
      return result;
    };

    const pickCouponList = (obj) => {
      if (!obj) return [];
      const result = [];
      const rawCoupons = obj.COUPONS || obj.coupons || obj.COUPON_DATA || obj.couponData;
      if (rawCoupons) {
        let parsed = rawCoupons;
        if (typeof parsed === "string") {
          try {
            parsed = JSON.parse(parsed);
          } catch (e) { }
        }
        if (Array.isArray(parsed)) {
          for (const c of parsed) {
            if (!c) continue;
            result.push({
              name: String(c.NAME || c.name || c.COUPON_NAME || "").trim(),
              quantity: Number(c.QUANTITY ?? c.quantity ?? c.COUNT ?? c.count ?? 0),
              price: Number(c.PRICE ?? c.price ?? 0),
            });
          }
        } else if (typeof parsed === "object") {
          for (const key of Object.keys(parsed)) {
            const c = parsed[key];
            if (!c && c !== 0) continue;
            const name = typeof c === "object"
              ? String(c.NAME || c.name || c.COUPON_NAME || key || "").trim()
              : String(key || "").trim();
            const qty = typeof c === "object"
              ? Number(c.QUANTITY ?? c.quantity ?? c.COUNT ?? c.count ?? 0)
              : Number(c || 0);
            const price = typeof c === "object"
              ? Number(c.PRICE ?? c.price ?? 0)
              : 0;
            result.push({ name, quantity: qty, price });
          }
        }
      }
      return result;
    };

    const fmtDate = (dLike) => {
      if (!dLike) return "";
      let d;
      if (typeof dLike === "object") {
        if (typeof dLike.toDate === "function") {
          d = dLike.toDate();
        } else if (dLike._seconds !== undefined) {
          d = new Date(Number(dLike._seconds) * 1000);
        } else if (dLike.seconds !== undefined) {
          d = new Date(Number(dLike.seconds) * 1000);
        } else if (dLike._nanoseconds !== undefined && dLike._seconds === undefined) {
          d = new Date(Math.floor(Number(dLike._nanoseconds) / 1000000));
        }
      }
      if (!d) {
        if (typeof dLike === "number" || (typeof dLike === "string" && /^\d+$/.test(dLike))) {
          const num = Number(dLike);
          d = new Date(num < 10000000000 ? num * 1000 : num);
        } else {
          d = new Date(dLike);
        }
      }
      if (!d || isNaN(d.getTime())) return "";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    };

    function getExcelColName(idx) {
      let name = "";
      let n = idx;
      while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    }


    const headers = [
      "Sl",
      "Date",
      "Region",
      "Route",
      "Staff Type",
      "Staff Name",
      "Added By Staff Type",
      "Added By Staff Name",
      "Total Consumption",
      "Joined Date",
      "Customer Category",
      "Customer Type",
      "Customer Name",
      "Customer Code/ID",
      "Phone Number",
      "Service Day",
      "Customer Price",
      "Building Name",
      "Building Number",
      "Floor",
      "Room",
      "Location",
      "DSR Bottles",
      "Five Gallon",
      "MFOC",
      "FOC",
    ];

    // Helper to check if a product is already covered by fixed headers
    const isCoveredByFixedHeaders = (rawName) => {
      if (!rawName) return true;
      const clean = String(rawName).toLowerCase().replace(/[\s_-]+/g, "");
      if (clean === "fivegallon" || clean === "fivegallonbottle" || clean === "filledfivegallonbottle") return true;
      if (clean === "mfoc" || clean === "mfocbottles" || clean === "m_foc") return true;
      if (clean === "foc" || clean === "focbottles") return true;
      return false;
    };

    // Collect Unique Sold Products & Coupons dynamically from the current dataset
    const allProductNames = new Set();
    for (const c of excelDataList) {
      const prods = pickProductList(c);
      for (const p of prods) {
        if (!p || !p.name) continue;
        const isFoc = Number(p.foc || 0) > 0;
        const qty = Number(p.quantity || 0);
        if (qty > 0 && !isCoveredByFixedHeaders(p.name)) {
          allProductNames.add(p.name);
        }
        if (isFoc && !isCoveredByFixedHeaders(`${p.name} (FOC)`)) {
          allProductNames.add(`${p.name} (FOC)`);
        }
      }

      const coupons = pickCouponList(c);
      for (const cp of coupons) {
        if (!cp || !cp.name) continue;
        const qty = Number(cp.quantity || 0);
        if (qty > 0 && !isCoveredByFixedHeaders(cp.name)) {
          allProductNames.add(cp.name);
        }
      }
    }

    // Sort dynamic product columns alphabetically
    const productColumns = Array.from(allProductNames)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

    const allHeaderLabels = isProductReportExport
      ? [
        "SL",
        "Date",
        "Region",
        "Route",
        "Staff Type",
        "Staff Name",
        "Added By Staff Type",
        "Added By Staff Name",
        "Total Consumption",
        "Joined Date",
        "Customer Category",
        "Customer Type",
        "Customer Name",
        "Customer Code",
        "Phone Number",
        "Service Day",
        "Customer Price",
        "DSR Bottles",
        "Building Name",
        "Building Number",
        "Floor",
        "Room Number",
        "Products",
        "Quantity",
        "Price",
        "VAT",
      ]
      : [...headers, ...productColumns];
    const lastColumn = getExcelColName(allHeaderLabels.length);

    const fmtPrice = (val) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return "0";
      return Number.isInteger(n) ? String(n) : n.toFixed(2);
    };

    const formatServiceDay = (day) => {
      if (!day || !String(day).trim()) return "-";
      const parts = String(day).split(",").map(e => e.trim()).filter(Boolean);
      return parts.map(d => (d.length <= 3 ? d : d.substring(0, 3))).join(", ");
    };

    // Data Rows
    const rows = [];
    let slNo = 1;
    for (let idx = 0; idx < excelDataList.length; idx++) {
      const c = excelDataList[idx];
      const rawTotal = (c && c.TOTAL_CONSUMPTION !== undefined && c.TOTAL_CONSUMPTION !== null) ? c.TOTAL_CONSUMPTION : (c ? c.totalConsumption : undefined);
      const filledBottles = pickNum(c, ["FILLED_FIVE_GALLON_BOTTLE", "filledFiveGallonBottle", "FIVE_GALLON_TOTAL_COUNT", "fiveGallonTotalCount"]);
      const focSold = pickNum(c, ["FOC_BOTTLES", "focBottles", "FOC", "foc"]);
      const mfocSold = pickNum(c, ["M_FOC_BOTTLES", "mFocBottles", "MFOC_BOTTLES", "mfocBottles", "M_FOC", "MFOC", "mfoc"]);
      const totalConsumption = (rawTotal !== undefined && rawTotal !== null && rawTotal !== "")
        ? pickNum(c, ["TOTAL_CONSUMPTION", "totalConsumption"])
        : (filledBottles + focSold + mfocSold);

      const activeDateRaw = pickStr(c, ["ADDED_BY_DATE", "activeDate"]) || c["ADDED_BY_DATE_MILLIS"] || (c["ADDED_BY_DATE"] && c["ADDED_BY_DATE"]["_seconds"] ? c["ADDED_BY_DATE"]["_seconds"] * 1000 : "");
      const customerJoinedDateRaw = c.JOINED_DATE || c.CUSTOMER_JOINED_DATE || c.CUSTOMER_CREATED_DATE || c.JOINED_DATE_MILLIS;

      const customerCodeVal = pickStr(c, ["CUSTOMER_CODE", "customerCode"]);
      const customerIdVal = pickStr(c, ["CUSTOMER_ID", "customerID", "objectID", "id"]);
      const displayCustomerCode = customerCodeVal || customerIdVal || "-";

      const staffTypeVal = pickStr(c, ["ADDED_BY_DESIGNATION", "ADDED_ADMIN_TYPE", "addedByDesignation", "addedAdminType"]);
      const staffNameVal = pickStr(c, ["ADDED_BY_NAME", "addedByName"]);

      const addedByStaffTypeVal = pickStr(c, ["REFERAL_BY_STAFF_TYPE", "referalByStaffType", "REFERRAL_BY_STAFF_TYPE", "referralByStaffType", "ADDED_ADMIN_TYPE"]) || "-";
      const addedByStaffNameVal = pickStr(c, ["REFERAL_BY_NAME", "referalByName", "REFERRAL_BY_NAME", "referralByName", "ADDED_BY_NAME"]) || "-";

      if (isProductReportExport) {
        const lineItems = [];
        const taxCat = pickStr(c, ["TAX_CATEGORY", "taxCategory"]) || "-";
        const custPriceNum = pickNum(c, ["CUSTOMER_PRICE", "customerPrice"]);

        if (filledBottles > 0) {
          lineItems.push({
            name: "Five Gallon",
            qty: String(filledBottles),
            price: fmtPrice(custPriceNum),
            vat: taxCat,
          });
        }
        if (focSold > 0) {
          lineItems.push({
            name: "Foc",
            qty: String(focSold),
            price: "0",
            vat: "-",
          });
        }
        if (mfocSold > 0) {
          lineItems.push({
            name: "M Foc",
            qty: String(mfocSold),
            price: "0",
            vat: "-",
          });
        }
        const prods = pickProductList(c);
        for (const p of prods.filter((item) => item && Number(item.foc || 0) === 0)) {
          lineItems.push({
            name: String(p.name || "").trim(),
            qty: String(Number(p.quantity || 0)),
            price: fmtPrice(p.price),
            vat: p.vatCategory || "-",
          });
        }
        for (const p of prods.filter((item) => item && Number(item.foc || 0) > 0)) {
          lineItems.push({
            name: `${String(p.name || "").trim()} (FOC)`,
            qty: String(Number(p.foc || 0)),
            price: fmtPrice(p.price),
            vat: p.vatCategory || "-",
          });
        }
        const cps = pickCouponList(c);
        for (const cp of cps) {
          if (!cp) continue;
          lineItems.push({
            name: String(cp.name || "").trim(),
            qty: String(Number(cp.quantity || 0)),
            price: fmtPrice(cp.price),
            vat: "-",
          });
        }

        const baseCustomerCols = [
          fmtDate(activeDateRaw),
          pickStr(c, ["REGION", "region"]),
          pickStr(c, ["ROUTE_NUMBER", "route", "routeNumber", "ROUTE"]),
          staffTypeVal,
          staffNameVal,
          addedByStaffTypeVal,
          addedByStaffNameVal,
          totalConsumption ? String(totalConsumption) : "0",
          fmtDate(customerJoinedDateRaw),
          pickStr(c, ["CUSTOMER_CATEGORY", "customerCategory"]),
          pickStr(c, ["CUSTOMER_TYPE", "customerType"]),
          pickStr(c, ["CUSTOMER_NAME", "customerName", "name"]),
          displayCustomerCode,
          pickStr(c, ["CUSTOMER_PHONE", "customerPhone", "PHONE_NUMBER", "phoneNumber"]),
          formatServiceDay(pickStr(c, ["DELIVERY_DAY", "serviceDay", "deliveryDay"])),
          custPriceNum.toFixed(2),
          String(pickNum(c, ["DSR_BOTTLES", "dsrBottles", "REQUIRED_BOTTLES"])),
          pickStr(c, ["BUILDING_NAME", "buildingName"]),
          pickStr(c, ["BUILDING_NUMBER", "buildingNumber"]),
          pickStr(c, ["FLOOR", "floor"]),
          pickStr(c, ["ROOM_NUMBER", "roomNumber", "ROOM", "room"]),
        ];

        if (lineItems.length === 0) {
          rows.push([String(slNo++), ...baseCustomerCols, "", "", "", ""]);
        } else {
          for (const item of lineItems) {
            rows.push([
              String(slNo++),
              ...baseCustomerCols,
              item.name,
              item.qty,
              item.price,
              item.vat,
            ]);
          }
        }
        continue;
      }

      const fixedRowData = [
        String(idx + 1),                                                   // 1. Sl
        fmtDate(activeDateRaw),                                           // 2. Date
        pickStr(c, ["REGION", "region"]),                                 // 3. Region
        pickStr(c, ["ROUTE_NUMBER", "route", "routeNumber", "ROUTE"]),    // 4. Route
        staffTypeVal,                                                     // 5. Staff Type
        staffNameVal,                                                     // 6. Staff Name
        addedByStaffTypeVal,                                              // 7. Added By Staff Type
        addedByStaffNameVal,                                              // 8. Added By Staff Name
        totalConsumption ? String(totalConsumption) : "0",                // 9. Total Consumption
        fmtDate(customerJoinedDateRaw),                                   // 10. Joined Date
        pickStr(c, ["CUSTOMER_CATEGORY", "customerCategory"]),            // 11. Customer Category
        pickStr(c, ["CUSTOMER_TYPE", "customerType"]),                    // 12. Customer Type
        pickStr(c, ["CUSTOMER_NAME", "customerName", "name"]),           // 13. Customer Name
        displayCustomerCode,                                              // 14. Customer Code/ID
        pickStr(c, ["CUSTOMER_PHONE", "customerPhone", "PHONE_NUMBER", "phoneNumber"]), // 15. Phone Number
        formatServiceDay(pickStr(c, ["DELIVERY_DAY", "serviceDay", "deliveryDay"])), // 16. Service Day
        pickNum(c, ["CUSTOMER_PRICE", "customerPrice"]).toFixed(2),       // 17. Customer Price
        pickStr(c, ["BUILDING_NAME", "buildingName"]),                    // 18. Building Name
        pickStr(c, ["BUILDING_NUMBER", "buildingNumber"]),                // 19. Building Number
        pickStr(c, ["FLOOR", "floor"]),                                   // 20. Floor
        pickStr(c, ["ROOM_NUMBER", "roomNumber", "ROOM", "room"]),        // 21. Room
        pickStr(c, ["LOCATION", "location", "BUILDING_LOCATION", "buildingLocation", "STREET_NAME", "street", "ADDRESS", "address"]), // 22. Location
        String(pickNum(c, ["DSR_BOTTLES", "dsrBottles", "REQUIRED_BOTTLES"])), // 23. DSR Bottles
        filledBottles > 0 ? String(filledBottles) : "",                   // 24. Five Gallon
        String(mfocSold),                                                 // 25. MFOC
        String(focSold),                                                  // 26. FOC
      ];
      // Map dynamic product quantities
      const productQtyMap = {};
      const prods = pickProductList(c);
      for (const p of prods) {
        if (!p) continue;
        const name = String(p.name || "").trim();
        if (!name) continue;
        const qty = Number(p.quantity || 0);
        const foc = Number(p.foc || 0);
        if (qty > 0) {
          productQtyMap[name] = String(qty);
        }
        if (foc > 0) {
          productQtyMap[`${name} (FOC)`] = String(foc);
        }
      }

      const cps = pickCouponList(c);
      for (const cp of cps) {
        if (!cp) continue;
        const name = String(cp.name || "").trim();
        if (!name) continue;
        const qty = Number(cp.quantity || 0);
        if (qty > 0) {
          productQtyMap[name] = String(qty);
        }
      }

      const productCells = productColumns.map((name) => productQtyMap[name] ?? "");

      rows.push([...fixedRowData, ...productCells]);
    }
    console.log(`📝 [EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    // Column widths
    const colWidths = allHeaderLabels.map((label, colIdx) => {
      let maxLen = String(label || "").length;
      for (const row of rows) {
        const val = row[colIdx];
        if (val) {
          const lines = String(val).split("\n");
          for (const line of lines) {
            if (line.length > maxLen) maxLen = line.length;
          }
        }
      }
      return Math.max(maxLen + 2, 10);
    });
    console.log(`📝 [EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const todayStr = fmtDate(new Date()).replace(/\//g, "-");
    const fileName = isProductReportExport
      ? `product_report_${todayStr}.xlsx`
      : `customer_consumption_report_${todayStr}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    // STREAMING WRITER: rows go to the response as they are committed
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet(
      isProductReportExport ? "Product Report" : "Customer Consumption Report"
    );

    sheet.columns = allHeaderLabels.map((_, i) => ({ width: colWidths[i] }));

    const cellBorder = {
      top: { style: "thin", color: { argb: "FFD1D5DB" } },
      left: { style: "thin", color: { argb: "FFD1D5DB" } },
      bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
      right: { style: "thin", color: { argb: "FFD1D5DB" } },
    };

    // Header row (row 1): dark blue fill (#2C3F9D), white bold Arial 11
    const headerRow = sheet.getRow(1);
    allHeaderLabels.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { name: "Arial", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2C3F9D" } };
      cell.alignment = { vertical: "middle" };
      cell.border = {
        top: { style: "thin", color: { argb: "FF1E2D73" } },
        left: { style: "thin", color: { argb: "FF4A5FC1" } },
        bottom: { style: "thin", color: { argb: "FF1E2D73" } },
        right: { style: "thin", color: { argb: "FF4A5FC1" } },
      };
    });
    headerRow.commit();

    // Data rows (start row 2): Arial 10, dark grey text (#333333), striped rows (#F9FAFB every second row)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(2 + i);
      row.values = rows[i];

      const isStriped = i % 2 === 1;
      const rowBgColor = isStriped ? "FFF9FAFB" : "FFFFFFFF";

      for (let c = 1; c <= allHeaderLabels.length; c++) {
        const cell = row.getCell(c);
        cell.font = { name: "Arial", size: 10, color: { argb: "FF333333" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBgColor } };
        cell.alignment = { vertical: "middle" };
        cell.border = cellBorder;
      }

      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [EXCEL ERROR] customer consumption BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});


// ==================== SEARCH CUSTOMERS (BIGQUERY VIEW) ====================
app.post("/api/admin/search-customers-bigquery", (req, res) => searchCustomersBigQuery(req, res));
app.post("/api/customer-care/search-customers-bigquery", (req, res) => searchCustomersCustomerCareBigQuery(req, res));

// ==================== REFRESH CUSTOMERS SNAPSHOT (MANUAL ON-DEMAND TRIGGER) ====================
app.post("/api/admin/refresh-customers-snapshot", async (req, res) => {
  try {
    const result = await executeCustomerSnapshotRefresh("MANUAL_API_TRIGGER");
    return res.status(result.success ? 200 : 500).json(result);
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== SEARCH STAFF (BIGQUERY VIEW) ====================
app.post("/api/admin/search-staff-bigquery", (req, res) => searchStaffBigQuery(req, res));

// ==================== ALL CUSTOMERS REPORT (BIGQUERY) ====================
app.get("/api/admin/all-customers-report-bigquery", async (req, res) => {
  try {
    const result = await fetchAllCustomersBigQuery(req.query);

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in all customers report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/all-customers-report-bigquery/excel", async (req, res) => {
  console.log("📥 [AC EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [AC EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...req.query, isExport: true };
    const result = await fetchAllCustomersBigQuery(params);
    const excelDataList = result.data || [];
    console.log(`📊 [AC EXCEL] data rows: ${excelDataList.length}`);

    const extractFirstPositiveInt = (values) => {
      for (const v of values) {
        if (v === null || v === undefined) continue;
        if (typeof v === "number" && v > 0) return Math.floor(v);
        const str = String(v).trim();
        if (str !== "" && str !== "null") {
          const parsed = parseInt(str, 10);
          if (!isNaN(parsed) && parsed > 0) return parsed;
        }
      }
      return 0;
    };

    const parseMFocCount = (obj) => {
      if (!obj || typeof obj !== "object") return 0;
      const approved = extractFirstPositiveInt([
        obj.APPROVED_MARKETING_FOC_BOTTLES,
        obj.approved_marketing_foc_bottles,
        obj.approvedMarketingFocBottles,
        obj.NUMBER_OF_MARKETING_FOC_BOTTLES,
        obj.number_of_marketing_foc_bottles,
        obj.numberOfMarketingFocBottles,
        obj.M_FOC_BOTTLES,
        obj.m_foc_bottles,
        obj.MARKETING_FOC_BOTTLES,
        obj.marketing_foc_bottles,
        obj.marketingFocBottles,
        obj.MARKETING_FOC,
        obj.marketing_foc,
        obj.marketingFoc,
        obj.MFOC_BOTTLES,
        obj.mfoc_bottles,
        obj.MFOC_COUNT,
        obj.MFOC,
        obj.mFoc,
        obj.mfoc,
        obj.m_foc,
      ]);

      const extra = extractFirstPositiveInt([
        obj.EXTRA_MFOC_REQUESTED,
        obj.extra_mfoc_requested,
        obj.extraMfocRequested,
        obj.EXTRA_APPROVED_MFOC_COUNT,
        obj.extra_approved_mfoc_count,
        obj.extraApprovedMfocCount,
      ]);

      let nested = 0;
      let fg = obj.FIVE_GALLON_BOTTLE || obj.fiveGallonBottle;
      if (typeof fg === "string") {
        try { fg = JSON.parse(fg); } catch (e) { }
      }
      if (fg && typeof fg === "object") {
        nested = extractFirstPositiveInt([
          fg.APPROVED_MARKETING_FOC_BOTTLES,
          fg.approved_marketing_foc_bottles,
          fg.approvedMarketingFocBottles,
          fg.NUMBER_OF_MARKETING_FOC_BOTTLES,
          fg.number_of_marketing_foc_bottles,
          fg.EXTRA_MFOC_REQUESTED,
          fg.extra_mfoc_requested,
          fg.EXTRA_APPROVED_MFOC_COUNT,
          fg.extra_approved_mfoc_count,
          fg.M_FOC_BOTTLES,
          fg.m_foc_bottles,
          fg.MARKETING_FOC_BOTTLES,
          fg.marketing_foc_bottles,
          fg.MARKETING_FOC,
          fg.marketing_foc,
          fg.MFOC_BOTTLES,
          fg.MFOC,
          fg.M_FOC,
          fg.mFoc,
          fg.mfoc,
          fg.m_foc,
        ]);
      }

      if (approved > 0 && extra > 0 && approved !== extra) return approved + extra;
      if (approved > 0) return approved;
      if (extra > 0) return extra;
      if (nested > 0) return nested;
      return 0;
    };

    const parseFocCount = (obj) => {
      if (!obj || typeof obj !== "object") return 0;
      const approved = extractFirstPositiveInt([
        obj.APPROVED_FOC_BOTTLES,
        obj.approved_foc_bottles,
        obj.approvedFocBottles,
        obj.NUMBER_OF_FOC_BOTTLES,
        obj.number_of_foc_bottles,
        obj.numberOfFocBottles,
        obj.FOC_BOTTLES,
        obj.foc_bottles,
        obj.focBottles,
        obj.FOC,
        obj.foc,
      ]);

      const extra = extractFirstPositiveInt([
        obj.EXTRA_APPROVED_FOC_COUNT,
        obj.extra_approved_foc_count,
        obj.extraApprovedFocCount,
        obj.EXTRA_FOC_REQUESTED,
        obj.extra_foc_requested,
        obj.extraFocRequested,
      ]);

      let nested = 0;
      let fg = obj.FIVE_GALLON_BOTTLE || obj.fiveGallonBottle;
      if (typeof fg === "string") {
        try { fg = JSON.parse(fg); } catch (e) { }
      }
      if (fg && typeof fg === "object") {
        nested = extractFirstPositiveInt([
          fg.APPROVED_FOC_BOTTLES,
          fg.approved_foc_bottles,
          fg.approvedFocBottles,
          fg.EXTRA_APPROVED_FOC_COUNT,
          fg.extra_approved_foc_count,
          fg.EXTRA_FOC_REQUESTED,
          fg.extra_foc_requested,
          fg.FOC_BOTTLES,
          fg.foc_bottles,
          fg.FOC,
          fg.foc,
        ]);
      }

      if (approved > 0 && extra > 0 && approved != extra) return approved + extra;
      if (approved > 0) return approved;
      if (extra > 0) return extra;
      if (nested > 0) return nested;
      return 0;
    };

    // Enrich with PRODUCTS, FIVE_GALLON_BOTTLE, and COUPONS from Firestore if needed
    if (excelDataList.length > 0) {
      try {
        const { db } = require("./firebase");
        if (db) {
          // 1. Enrich CUSTOMERS doc (PRODUCTS & FIVE_GALLON_BOTTLE)
          const docRefs = excelDataList.map((c) => {
            const id = c.CUSTOMER_ID || c.customerId || c.CUSTOMER_CODE || c.customerCode || c.ENQUIRY_ID || c.enquiryId;
            return id ? db.collection("CUSTOMERS").doc(String(id)) : null;
          }).filter(Boolean);

          const chunkSize = 500;
          for (let i = 0; i < docRefs.length; i += chunkSize) {
            const chunk = docRefs.slice(i, i + chunkSize);
            const snapshots = await db.getAll(...chunk);
            snapshots.forEach((snap) => {
              if (snap.exists) {
                const data = snap.data();
                const matched = excelDataList.find(
                  (c) => (c.CUSTOMER_ID || c.customerId) === snap.id ||
                    (c.CUSTOMER_CODE || c.customerCode) === snap.id ||
                    (c.ENQUIRY_ID || c.enquiryId) === snap.id
                );
                if (matched && data) {
                  if (data.PRODUCTS || data.products || data.PRODUCT || data.product) matched.PRODUCTS = data.PRODUCTS || data.products || data.PRODUCT || data.product;
                  if (data.FIVE_GALLON_BOTTLE) matched.FIVE_GALLON_BOTTLE = data.FIVE_GALLON_BOTTLE;
                  const fCount = parseFocCount(data);
                  if (fCount > 0) matched.APPROVED_FOC_BOTTLES = fCount;
                  const mfCount = parseMFocCount(data);
                  if (mfCount > 0) matched.APPROVED_MARKETING_FOC_BOTTLES = mfCount;
                }
              }
            });
          }

          // Coupons are intentionally not fetched from Firestore for all customers report
        }
      } catch (errEnrich) {
        console.error("⚠️ [AC EXCEL] Error enriching products/coupons from Firestore:", errEnrich.message);
      }
    }

    const tBuild = Date.now();

    const headers = [
      "SL",
      "Added Date",
      "Region",
      "Route",
      "Customer Category",
      "Customer Type",
      "Customer Price",
      "Customer Name",
      "Customer Code/ID",
      "Phone Number",
      "Service Day",
      "DSR Bottles",
      "Deposit",
      "Facility",
      "Foc",
      "M-Foc",
      "Location",
      "Building Name",
      "Building Number",
      "Floor",
      "Room Number",
      "Sales Executive",
      "Joined Date",
      "Added By",
      "Status",
    ];

    const totalCols = headers.length;
    const getColName = (idx) => {
      let name = "";
      let n = idx;
      while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    };
    const lastCol = getColName(totalCols);

    const thinBorder = {
      top: { style: "thin", color: { argb: "FFD3D3D3" } },
      left: { style: "thin", color: { argb: "FFD3D3D3" } },
      bottom: { style: "thin", color: { argb: "FFD3D3D3" } },
      right: { style: "thin", color: { argb: "FFD3D3D3" } },
    };

    const headerBorder = {
      top: { style: "thin", color: { argb: "FF999999" } },
      left: { style: "thin", color: { argb: "FF999999" } },
      bottom: { style: "medium", color: { argb: "FF666666" } },
      right: { style: "thin", color: { argb: "FF999999" } },
    };

    const pickStrVal = (obj, keys) => {
      if (!obj) return "";
      for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return String(obj[k]).trim();
      }
      return "";
    };

    const fmtDateVal = (dateLike) => {
      if (!dateLike) return "-";
      const val = dateLike && dateLike.value ? dateLike.value : dateLike;
      if (val && typeof val === "object" && val._seconds !== undefined) {
        const d = new Date(val._seconds * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}-${mm}-${yyyy}`;
      }
      const d = typeof val === "object" && typeof val.toDate === "function"
        ? val.toDate()
        : (typeof val === "number" ? new Date(val < 10000000000 ? val * 1000 : val) : new Date(val));
      if (!d || Number.isNaN(d.getTime())) return "-";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    };

    const formatProducts = (row) => {
      const allItems = [];
      const productCounts = {};

      const parseIntSafe = (val) => {
        if (val === null || val === undefined) return 0;
        if (typeof val === "number") return Math.floor(val);
        const parsed = parseInt(val, 10);
        return isNaN(parsed) ? 0 : parsed;
      };

      // 1. FIVE_GALLON_BOTTLE as DSR
      let fgMap = row.FIVE_GALLON_BOTTLE || row.fiveGallonBottle;
      if (typeof fgMap === "string") {
        try { fgMap = JSON.parse(fgMap); } catch (e) { }
      }

      let deposit = 0;
      let facility = 0;
      let totalCount = 0;
      let hasDsr = false;

      let foc = parseFocCount(row);
      if (foc === 0 && fgMap && typeof fgMap === "object") {
        foc = parseFocCount(fgMap);
      }

      let mFoc = parseMFocCount(row);
      if (mFoc === 0 && fgMap && typeof fgMap === "object") {
        mFoc = parseMFocCount(fgMap);
      }

      if (fgMap && typeof fgMap === "object") {
        deposit = parseIntSafe(fgMap.DEPOSIT !== undefined ? fgMap.DEPOSIT : fgMap.deposit);
        facility = parseIntSafe(fgMap.FACILITY !== undefined ? fgMap.FACILITY : fgMap.facility);
        const rawTotal = fgMap.TOTAL_COUNT !== undefined ? fgMap.TOTAL_COUNT : fgMap.totalCount;
        totalCount = (rawTotal !== undefined && rawTotal !== null ? parseIntSafe(rawTotal) : (deposit + facility)) + foc + mFoc;
        if (totalCount > 0 || deposit > 0 || facility > 0 || foc > 0 || mFoc > 0) {
          hasDsr = true;
        }
      } else {
        const dsrBottles = parseIntSafe(row.DSR_BOTTLES !== undefined ? row.DSR_BOTTLES : row.dsrBottles);
        const depCount = parseIntSafe(row.DEPOSIT_COUNT !== undefined ? row.DEPOSIT_COUNT : (row.DEPOSIT || row.deposit));
        const facCount = parseIntSafe(row.FACILITY_COUNT !== undefined ? row.FACILITY_COUNT : (row.FACILITY || row.facility));
        deposit = depCount;
        facility = facCount;
        totalCount = deposit + facility + foc + mFoc;
        if (deposit === 0 && facility === 0 && dsrBottles > 0) {
          totalCount = dsrBottles + foc + mFoc;
        }
        if (totalCount > 0 || deposit > 0 || facility > 0 || foc > 0 || mFoc > 0) {
          hasDsr = true;
        }
      }

      if (hasDsr) {
        allItems.push(`DSR(${totalCount}) [Deposit: ${deposit}, Facility: ${facility}, Foc: ${foc}, M-Foc: ${mFoc}]`);
      }

      // Helper to extract item and consolidate by name
      const extractMapItem = (value, isCoupon = false) => {
        if (!value || isCoupon) return;
        let mapVal = value;
        if (typeof value === "string") {
          try { mapVal = JSON.parse(value); } catch (e) { }
        }
        if (!mapVal || typeof mapVal !== "object") return;

        const cat = String(
          mapVal.CATEGORY ||
          mapVal.category ||
          mapVal.PRODUCT_CATEGORY ||
          mapVal.productCategory ||
          mapVal.PRODUCT_CATEGORY_NAME ||
          mapVal.productCategoryName ||
          ""
        ).trim().toLowerCase();

        const cleanCat = cat.replace(/[\s_\-]/g, "");

        // Exclude coupons if present in products map
        if (cleanCat.includes("coupon") || mapVal.COUPON_NAME || mapVal.couponName || mapVal.TOTAL_LEAF || mapVal.LEAF_COUNT) {
          return;
        }

        // Exclude from 'PRODUCT' map whose CATEGORY is 'Pet Bottle'
        if (cleanCat === "petbottle" || cleanCat === "petbottles" || cleanCat === "pet" || cat.includes("pet bottle") || cat.includes("pet bottles")) {
          return;
        }

        const name = String(
          mapVal.NAME ||
          mapVal.name ||
          mapVal.PRODUCT_NAME ||
          mapVal.productName ||
          mapVal.COUPON_NAME ||
          mapVal.DESCRIPTION ||
          mapVal.description ||
          ""
        ).trim();

        if (!name) return;

        const rawQty = (mapVal.QUANTITY !== undefined ? mapVal.QUANTITY :
          (mapVal.quantity !== undefined ? mapVal.quantity :
            (mapVal.QTY !== undefined ? mapVal.QTY :
              (mapVal.qty !== undefined ? mapVal.qty : 0))));

        const qty = parseIntSafe(rawQty);
        if (qty > 0) {
          productCounts[name] = (productCounts[name] || 0) + qty;
        }
      };

      // 2. Extract PRODUCTS (excluding Pet Bottle category and coupons)
      const rawProducts = row.PRODUCTS || row.products || row.PRODUCT || row.product;
      if (rawProducts) {
        let pObj = rawProducts;
        if (typeof rawProducts === "string") {
          try { pObj = JSON.parse(rawProducts); } catch (e) { }
        }
        if (pObj && typeof pObj === "object") {
          Object.values(pObj).forEach((item) => extractMapItem(item, false));
        }
      }

      // Coupons are intentionally not displayed in Excel export

      // Add consolidated products
      for (const [pName, qty] of Object.entries(productCounts)) {
        allItems.push(`${pName}(${qty})`);
      }

      return allItems.length > 0 ? allItems.join(", ") : "-";
    };

    const getCustomerStatus = (c) => {
      const s = String(c.STATUS || c.status || "").trim().toUpperCase();
      const cs = String(c.CUSTOMER_STATUS || c.customerStatus || "").trim().toUpperCase();
      if (s === "CANCEL" || s === "CANCELLED" || cs === "CANCEL" || cs === "CANCELLED") {
        return "Cancelled";
      }

      const vac = String(c.VACATION_STATUS || c.vacationStatus || "").trim().toUpperCase();
      if (cs === "VACATION" || vac === "YES" || vac === "ON VACATION" || vac === "ON_VACATION" || vac === "VACATION") {
        return "On Vacation";
      }

      if (cs === "INACTIVE") return "Inactive";
      if (cs === "ACTIVE") return "Active";
      return cs || "Active";
    };

    const getCustomerType = (c) => {
      const types = [];
      const oneTime = String(c.ONE_TIME_CUSTOMER || c.oneTimeCustomer || "").trim().toUpperCase();
      const credit = String(c.CREDIT_CUSTOMER || c.creditCustomer || "").trim().toUpperCase();
      const petBottle = String(c.PET_BOTTLE_CUSTOMER || c.petBottleCustomer || "").trim().toUpperCase();
      const cat = String(c.CUSTOMER_CATEGORY || c.customerCategory || "").trim().toLowerCase();

      if (oneTime === "YES") types.push("One Time");
      if (credit === "YES") types.push("Credit");
      if (petBottle === "YES") types.push("PET Bottle");

      if (types.length > 0) return types.join(", ");

      if (cat.includes("one time") || cat.includes("one - time")) return "One Time";
      if (cat.includes("credit")) return "Credit";
      if (cat.includes("pet bottle")) return "PET Bottle";

      return "-";
    };

    const getCustomerPrice = (c) => {
      const val = c.CUSTOMER_PRICE !== undefined && c.CUSTOMER_PRICE !== null && c.CUSTOMER_PRICE !== ""
        ? c.CUSTOMER_PRICE
        : (c.customerPrice !== undefined && c.customerPrice !== null && c.customerPrice !== "" ? c.customerPrice : "");
      if (val === "" || val === null || val === undefined) return "0";
      const num = Number(val);
      if (!Number.isNaN(num)) {
        return num > 0 ? num.toFixed(2) : "0";
      }
      return String(val);
    };

    const rows = excelDataList.map((c, idx) => {
      const addedDateRaw = c.ADDED_DATE || c.enquiryDate || c.addedDate || c.ADDED_DATE_MILLIS || c.ADDED_BY_DATE_MILLIS;
      const serviceDayRaw = c.DELIVERY_DAY || c.serviceDay;
      const serviceDayStr = Array.isArray(serviceDayRaw)
        ? serviceDayRaw.join(", ")
        : (serviceDayRaw ? String(serviceDayRaw) : "-");

      const parseIntSafe = (val) => {
        if (val === null || val === undefined) return 0;
        if (typeof val === "number") return Math.floor(val);
        const parsed = parseInt(val, 10);
        return isNaN(parsed) ? 0 : parsed;
      };

      let fgMap = c.FIVE_GALLON_BOTTLE || c.fiveGallonBottle;
      if (typeof fgMap === "string") {
        try { fgMap = JSON.parse(fgMap); } catch (e) { }
      }

      let deposit = 0;
      let facility = 0;
      let totalDsr = 0;

      if (fgMap && typeof fgMap === "object") {
        deposit = parseIntSafe(fgMap.DEPOSIT !== undefined ? fgMap.DEPOSIT : fgMap.deposit);
        facility = parseIntSafe(fgMap.FACILITY !== undefined ? fgMap.FACILITY : fgMap.facility);
        const rawTotal = fgMap.TOTAL_COUNT !== undefined ? fgMap.TOTAL_COUNT : fgMap.totalCount;
        totalDsr = (rawTotal !== undefined && rawTotal !== null)
          ? parseIntSafe(rawTotal)
          : (deposit + facility);
      } else {
        const rawDsr = parseIntSafe(c.DSR_BOTTLES !== undefined ? c.DSR_BOTTLES : c.dsrBottles);
        const depCount = parseIntSafe(c.DEPOSIT_COUNT !== undefined ? c.DEPOSIT_COUNT : (c.DEPOSIT || c.deposit));
        const facCount = parseIntSafe(c.FACILITY_COUNT !== undefined ? c.FACILITY_COUNT : (c.FACILITY || c.facility));
        deposit = depCount;
        facility = facCount;
        if (deposit === 0 && facility === 0 && rawDsr > 0) {
          facility = rawDsr;
          totalDsr = rawDsr;
        } else {
          totalDsr = rawDsr > 0 ? rawDsr : (deposit + facility);
        }
      }

      return [
        String(idx + 1),
        fmtDateVal(addedDateRaw),
        pickStrVal(c, ["REGION", "region"]) || "-",
        pickStrVal(c, ["ROUTE_NUMBER", "ROUTE", "route"]) || "-",
        pickStrVal(c, ["CUSTOMER_CATEGORY", "customerCategory"]) || "-",
        getCustomerType(c),
        getCustomerPrice(c),
        pickStrVal(c, ["CUSTOMER_NAME", "customerName"]) || "-",
        pickStrVal(c, ["CUSTOMER_CODE", "customerCode"]) || pickStrVal(c, ["CUSTOMER_ID", "customerId"]) || "-",
        pickStrVal(c, ["CUSTOMER_PHONE", "customerPhone", "phoneNumber"]) || "-",
        serviceDayStr || "-",
        String(totalDsr),
        String(deposit),
        String(facility),
        pickStrVal(c, ["APPROVED_FOC_BOTTLES", "EXTRA_APPROVED_FOC_COUNT", "foc"]) || "0",
        pickStrVal(c, ["APPROVED_MARKETING_FOC_BOTTLES", "NUMBER_OF_MARKETING_FOC_BOTTLES", "mFoc"]) || "0",
        pickStrVal(c, ["LOCATION", "location", "STREET_NAME", "address"]) || "-",
        pickStrVal(c, ["BUILDING_NAME", "buildingName"]) || "-",
        pickStrVal(c, ["BUILDING_NUMBER", "buildingNumber"]) || "-",
        pickStrVal(c, ["FLOOR", "floor"]) || "-",
        pickStrVal(c, ["ROOM_NUMBER", "roomNumber"]) || "-",
        pickStrVal(c, ["SALES_EXECUTIVE", "salesexecutive", "salesExecutive", "salesMan", "salesman"]) || "-",
        fmtDateVal(c.CUSTOMER_JOINED_DATE || c.customerJoinedDate || c.JOINED_DATE || c.joinedDate),
        pickStrVal(c, ["ADDED_BY_NAME", "addedByName", "added_by_name"]) || "-",
        getCustomerStatus(c),
      ];
    });
    console.log(`📝 [AC EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    const defaultColWidths = [
      8,  // SL
      14, // Added Date
      16, // Region
      12, // Route
      20, // Customer Category
      16, // Customer Type
      14, // Customer Price
      26, // Customer Name
      18, // Customer Code/ID
      16, // Phone Number
      16, // Service Day
      12, // DSR Bottles
      12, // Deposit
      12, // Facility
      10, // Foc
      10, // M-Foc
      22, // Location
      22, // Building Name
      16, // Building Number
      10, // Floor
      14, // Room Number
      20, // Sales Executive
      14, // Joined Date
      20, // Added By
      14, // Status
    ];

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = Math.max(String(label || "").length, defaultColWidths[colIdx] || 12);
      const sampleLimit = Math.min(rows.length, 500);
      for (let r = 0; r < sampleLimit; r++) {
        const val = rows[r][colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.min(maxLen + 3, 40);
    });
    console.log(`📝 [AC EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const today = new Date();
    const dd = String(today.getDate()).padStart(2, "0");
    const mm = String(today.getMonth() + 1).padStart(2, "0");
    const yyyy = today.getFullYear();
    const fileName = "all_customers_report_" + dd + "-" + mm + "-" + yyyy + ".xlsx";

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("All Customers Report", {
      views: [{ showGridLines: true }],
    });

    // Column-level style = border + alignment for every data cell (no per-cell loop)
    sheet.columns = headers.map((_, i) => ({
      width: colWidths[i],
      style: {
        border: thinBorder,
        alignment: { vertical: "middle", horizontal: i === 0 ? "center" : "left" },
      },
    }));

    // Title (row 1)
    sheet.mergeCells(`A1:${lastCol}1`);
    const titleRow = sheet.getRow(1);
    const titleCell = titleRow.getCell(1);
    titleCell.value = "All Customers Report";
    titleCell.font = { bold: true, size: 14 };
    titleCell.border = {};
    titleCell.alignment = { vertical: "middle" };
    titleRow.commit();

    // Empty row 2
    sheet.getRow(2).commit();

    // Header row (row 3)
    const headerRow = sheet.getRow(3);
    headerRow.height = 26;
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true, color: { argb: "FF000000" }, size: 11 };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE8F0FE" },
      };
      cell.border = headerBorder;
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
    headerRow.commit();

    // Data rows (start row 4)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(4 + i);
      row.height = 20;
      row.values = rows[i];
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [AC EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [AC EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [AC EXCEL ERROR] all customers BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});



app.get("/api/admin/shifted-customers-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      shiftedRegionQuery,
      routeQuery,
      shiftedRouteQuery,
      customerTypeQuery,
      staffType,
      staffName,
      queryText,
      page,
      pageSize,
      isExport,
    } = req.query;

    const result = await fetchShiftedCustomersBigQuery({
      startDate,
      endDate,
      regionQuery,
      shiftedRegionQuery,
      routeQuery,
      shiftedRouteQuery,
      customerTypeQuery,
      staffType,
      staffName,
      queryText,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in shifted customers BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/shifted-customers-bigquery/excel", async (req, res) => {
  console.log("📥 [SH EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [SH EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      regionQuery,
      shiftedRegionQuery,
      routeQuery,
      shiftedRouteQuery,
      customerTypeQuery,
      staffType,
      staffName,
      queryText,
    } = req.query;

    const result = await fetchShiftedCustomersBigQuery({
      startDate,
      endDate,
      regionQuery,
      shiftedRegionQuery,
      routeQuery,
      shiftedRouteQuery,
      customerTypeQuery,
      staffType,
      staffName,
      queryText,
      isExport: true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [SH EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const pick = (obj, keys) => {
      for (const k of keys) {
        if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
          return obj[k];
        }
      }
      return undefined;
    };

    const pickStr = (obj, keys) => {
      const v = pick(obj, keys);
      return v === undefined ? "-" : String(v).trim();
    };

    const fmtDate = (dLike) => {
      if (!dLike) return "-";
      let d;
      if (typeof dLike === "object") {
        if (typeof dLike.toDate === "function") {
          d = dLike.toDate();
        } else if (dLike._seconds !== undefined) {
          d = new Date(Number(dLike._seconds) * 1000);
        } else if (dLike.seconds !== undefined) {
          d = new Date(Number(dLike.seconds) * 1000);
        } else if (dLike._nanoseconds !== undefined && dLike._seconds === undefined) {
          d = new Date(Math.floor(Number(dLike._nanoseconds) / 1000000));
        }
      }
      if (!d) {
        if (typeof dLike === "number" || (typeof dLike === "string" && /^\d+$/.test(dLike))) {
          const num = Number(dLike);
          d = new Date(num < 10000000000 ? num * 1000 : num);
        } else {
          d = new Date(dLike);
        }
      }
      if (!d || isNaN(d.getTime())) return "-";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      let hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, "0");
      const ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12;
      if (hours === 0) hours = 12;
      return `${dd}-${mm}-${yyyy} ${String(hours).padStart(2, "0")}:${minutes} ${ampm}`;
    };

    const formatServiceDay = (val) => {
      if (!val) return "-";
      if (Array.isArray(val)) return val.join(", ");
      return String(val);
    };

    const dateRange = startDate && endDate ? `${startDate} - ${endDate}` : "-";
    const titleText = "Shifted Customer Report";
    const dateRangeText = `Date Range: ${dateRange}`;

    const headers = [
      "SL",
      "Previous Region",
      "Previous Route",
      "Date&Time",
      "Staff Type",
      "Staff Name",
      "Previous Customer Type",
      "Customer Name",
      "Customer ID",
      "Phone Number",
      "Service Day",
      "DSR Bottles",
      "Building Name",
      "Floor",
      "Room Number",
      "Shifted Region",
      "Shifted Route",
      "Shifted Address",
      "Shifted Building Name",
      "Shifted Building Number",
      "Shifted Floor",
      "Shifted Room Number",
    ];

    const borderStyle = {
      top: { style: "thin", color: { argb: "FFD3D3D3" } },
      left: { style: "thin", color: { argb: "FFD3D3D3" } },
      bottom: { style: "thin", color: { argb: "FFD3D3D3" } },
      right: { style: "thin", color: { argb: "FFD3D3D3" } },
    };

    const headerBorderStyle = {
      top: { style: "thin", color: { argb: "FF999999" } },
      left: { style: "thin", color: { argb: "FF999999" } },
      bottom: { style: "thin", color: { argb: "FF999999" } },
      right: { style: "thin", color: { argb: "FF999999" } },
    };

    // Data rows
    const rows = excelDataList.map((c, idx) => {
      const dateTimeRaw = pick(c, ["CREATED_AT", "dateTime", "DATE_TIME", "createdAt", "TIME_MILLIS", "CREATED_AT_MILLIS"]);
      const staffTypeVal = Array.isArray(c.ADDED_ADMIN_TYPE) ? c.ADDED_ADMIN_TYPE.join(", ") : pickStr(c, ["ADDED_ADMIN_TYPE", "staff", "STAFF", "staffType"]);

      return [
        String(idx + 1),
        pickStr(c, ["REGION", "region"]),
        pickStr(c, ["ROUTE", "route"]),
        fmtDate(dateTimeRaw),
        staffTypeVal,
        pickStr(c, ["ADDED_BY_NAME", "salesExecutive", "salesexecutive"]),
        pickStr(c, ["CUSTOMER_CATEGORY", "customerType"]),
        pickStr(c, ["CUSTOMER_NAME", "customerName"]),
        pickStr(c, ["CUSTOMER_ID", "customerId", "objectID", "id"]),
        pickStr(c, ["CUSTOMER_PHONE", "phoneNumber"]),
        formatServiceDay(pick(c, ["DELIVERY_DAY", "serviceDay"])),
        pickStr(c, ["DSR_BOTTLES", "dsrBottles"]),
        pickStr(c, ["BUILDING_NAME", "buildingName"]),
        pickStr(c, ["FLOOR", "floor"]),
        pickStr(c, ["ROOM_NUMBER", "roomNumber"]),
        pickStr(c, ["SHIFTED_REGION", "shiftedRegion"]),
        pickStr(c, ["SHIFTED_ROUTE", "shiftedRoute"]),
        pickStr(c, ["SHIFTING_LOCATION", "shiftedAddress"]),
        pickStr(c, ["SHIFTED_BUILDING_NAME", "shiftedBuildingName"]),
        pickStr(c, ["SHIFTED_BUILDING_NUMBER", "shiftedBuildingNumber"]),
        pickStr(c, ["SHIFTED_FLOOR", "shiftedFloor"]),
        pickStr(c, ["SHIFTED_ROOM_NUMBER", "shiftedRoomNumber"]),
      ];
    });
    console.log(`📝 [SH EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    // Column widths (header + data; column B also counts title and date range, as before)
    const colWidths = headers.map((label, colIdx) => {
      let maxLen = Math.max(10, String(label).length);
      for (const row of rows) {
        const len = row[colIdx] ? String(row[colIdx]).length : 0;
        if (len > maxLen) maxLen = len;
      }
      if (colIdx === 1) {
        maxLen = Math.max(maxLen, titleText.length, dateRangeText.length);
      }
      return maxLen + 2;
    });
    console.log(`📝 [SH EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const todayStr = new Date().toISOString().slice(0, 10);
    const fileName = `shifted_customer_report_${todayStr}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Shifted Customer Report", {
      views: [{ showGridLines: true }],
    });

    // Column-level style: border for data cells (no per-cell loop)
    sheet.columns = headers.map((_, i) => ({
      width: colWidths[i],
      style: { border: borderStyle },
    }));

    // Row 1: title in B1
    const row1 = sheet.getRow(1);
    const titleCell = row1.getCell(2);
    titleCell.value = titleText;
    titleCell.font = { bold: true, size: 14 };
    titleCell.border = {};
    row1.commit();

    // Row 2: date range in B2
    const row2 = sheet.getRow(2);
    const rangeCell = row2.getCell(2);
    rangeCell.value = dateRangeText;
    rangeCell.font = { bold: true };
    rangeCell.border = {};
    row2.commit();

    // Row 3: empty
    sheet.getRow(3).commit();

    // Row 4: header
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = headerBorderStyle;
    });
    headerRow.commit();

    // Data rows (start row 5)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(5 + i);
      row.values = rows[i];
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [SH EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [SH EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [SH EXCEL ERROR] shifted customers BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});




// ==================== BRANCH & GENERAL MANAGER NEW ENQUIRIES BIGQUERY ====================
app.all(["/api/branch-manager/new-enquiries-bigquery", "/api/bm/new-enquiries-bigquery", "/api/gm/new-enquiries-bigquery", "/api/general-manager/new-enquiries-bigquery"], fetchNewEnquiriesBigQueryBM);

// ==================== ADMIN NEW ENQUIRIES BIGQUERY ====================
app.all("/api/admin/new-enquiries-bigquery", async (req, res) => {
  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      startDate,
      endDate,
      fromDate,
      toDate,
      regionQuery,
      region,
      regionName,
      regionId,
      routeQuery,
      routeNumber,
      rQuery,
      route,
      customerTypeQuery,
      customerType,
      staffType,
      staffName,
      sName,
      salesExecutiveQuery,
      locationQuery,
      location,
      customerName,
      customerNameQuery,
      buildingName,
      buildingNumber,
      enquiryStatus,
      status,
      oneTimeCustomer,
      fromPetBottle,
      isPetBottleCustomer,
      fromPetBottleFoc,
      isPetBottleFoc,
      petBottleFocQty,
      foc,
      mFoc,
      queryText,
      page,
      currentPage,
      limit,
      pageSize,
      isExport,
    } = params;

    const result = await fetchNewEnquiriesBigQuery({
      fromDate: fromDate || startDate,
      toDate: toDate || endDate,
      regionQuery: regionQuery || region || regionName,
      regionId,
      regionName: regionName || region || regionQuery,
      rQuery: rQuery || routeQuery || routeNumber || route,
      customerTypeQuery: customerTypeQuery || customerType,
      staffType,
      sName: sName || staffName || salesExecutiveQuery,
      locationQuery: locationQuery || location,
      customerName: customerName || customerNameQuery,
      buildingName,
      buildingNumber,
      enquiryStatus: enquiryStatus || status,
      oneTimeCustomer,
      fromPetBottle: fromPetBottle || isPetBottleCustomer,
      fromPetBottleFoc: fromPetBottleFoc || isPetBottleFoc,
      petBottleFocQty,
      foc,
      mFoc,
      queryText,
      currentPage: Number(currentPage || page) || 1,
      limit: Number(limit || pageSize) || 50,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in new enquiries BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

// ==================== NEW ENQUIRIES STREAMING BIGQUERY EXCEL ====================
app.all("/api/branch-manager/new-enquiries-bigquery/excel", generateNewEnquiriesExcel);
app.all("/api/branch-manager/enquiries/excel-direct", generateNewEnquiriesExcel);
app.all("/api/admin/new-enquiries-bigquery/excel", generateNewEnquiriesExcel);
app.all("/api/new-enquiries/report/new-enquiry-report/excel-direct", generateNewEnquiriesExcel);
app.all("/api/gm/new-enquiries-bigquery/excel", generateNewEnquiriesExcel);
app.all("/api/general-manager/new-enquiries-bigquery/excel", generateNewEnquiriesExcel);
// ==================== NEW CUSTOMERS STREAMING BIGQUERY EXCEL & DATA ====================
app.all(["/api/branch-manager/new-customers-bigquery", "/api/bm/new-customers-bigquery", "/api/admin/new-customers-bigquery", "/api/gm/new-customers-bigquery", "/api/general-manager/new-customers-bigquery"], fetchNewCustomersBigQueryBM);
app.all("/api/branch-manager/new-customers-bigquery/excel", generateNewCustomersExcel);
app.all("/api/branch-manager/new-customers/excel", generateNewCustomersExcel);
app.all("/api/branch-manager/new-customers/excel-direct", generateNewCustomersExcel);
app.all("/api/admin/new-customers-bigquery/excel", generateNewCustomersExcel);
app.all("/api/admin/new-customers/excel", generateNewCustomersExcel);
app.all("/api/admin/new-customers/excel-direct", generateNewCustomersExcel);
app.all("/api/gm/new-customers-bigquery/excel", generateNewCustomersExcel);
app.all("/api/general-manager/new-customers-bigquery/excel", generateNewCustomersExcel);
app.all("/api/new-customers/report/new-customers-report/excel-direct", generateNewCustomersExcel);
app.all("/api/new-customers/report/new-customer-report/excel-direct", generateNewCustomersExcel);
app.all("/api/new-customers/report/excel-direct", generateNewCustomersExcel);



app.get("/api/admin/existing-customers-bigquery/excel", async (req, res) => {
  console.log("📥 [EC EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [EC EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      salesExecutiveQuery,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productQuery,
      location,
      buildingName,
      buildingNumber,
      statusQuery,
      queryText,
    } = req.query;

    const result = await fetchExistingCustomersBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerCategoryQuery,
      customerTypeQuery,
      serviceDay,
      staffType,
      staffName,
      salesExecutiveQuery,
      dsrBottles,
      price,
      fromPetBottle,
      fromPetBottleFoc,
      petBottleFocQty,
      foc,
      focQty,
      mFoc,
      mFocQty,
      productQuery,
      location,
      buildingName,
      buildingNumber,
      statusQuery,
      queryText,
      isExport: true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [EC EXCEL] data rows: ${excelDataList.length}`);

    // Enrich Inhand Products from CUSTOMERS + SERVICE_AGREEMENTS
    const { inHandByCustomer, accessoryColumns } = await enrichInHandProductsForExport(
      excelDataList,
      "EC EXCEL"
    );

    const tBuild = Date.now();

    // Defensive field helpers
    const pickStr = (obj, keys) => {
      for (const k of keys) {
        if (obj && obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") {
          return String(obj[k]).trim();
        }
      }
      return "";
    };

    const fmtDate = (dateLike) => {
      if (!dateLike) return "-";
      let d = null;
      if (dateLike instanceof Date) d = dateLike;
      else if (dateLike && typeof dateLike.toDate === "function") d = dateLike.toDate();
      else if (dateLike && typeof dateLike === "object" && dateLike._seconds) {
        d = new Date(dateLike._seconds * 1000);
      } else if (typeof dateLike === "number" || (!isNaN(Number(dateLike)) && String(dateLike).length >= 10)) {
        const num = Number(dateLike);
        d = num < 10000000000 ? new Date(num * 1000) : new Date(num);
      } else {
        d = new Date(dateLike);
      }
      if (!d || isNaN(d.getTime())) return "-";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    };

    const formatServiceDay = (day) => {
      if (!day) return "-";
      if (Array.isArray(day)) {
        const cleaned = day.map(d => String(d).trim()).filter(Boolean);
        return cleaned.length > 0 ? cleaned.map(d => (d.length <= 3 ? d : d.substring(0, 3))).join(", ") : "-";
      }
      const parts = String(day).split(",").map(e => e.trim()).filter(Boolean);
      return parts.length > 0 ? parts.map(d => (d.length <= 3 ? d : d.substring(0, 3))).join(", ") : "-";
    };

    const getExcelColName = (index) => {
      let name = "";
      let n = index;
      while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    };

    const headers = [
      "SL",
      "Date",
      "Region",
      "Route",
      "Customer Code",
      "Customer Name",
      "Phone Number",
      "Location",
      "Building Name",
      "Building Number",
      "Floor",
      "Room",
      "Service Day",
      "Added By Staff Name",
      "Added By Staff Type",
      "Five Gallon",
      "MFOC",
      "FOC",
      ...accessoryColumns,
    ];

    const lastColumn = getExcelColName(headers.length);

    // Rows
    const rows = excelDataList.map((c, idx) => {
      const code = pickStr(c, ["CUSTOMER_CODE", "customerCode"]);
      const id = pickStr(c, ["CUSTOMER_ID", "customerId", "id", "objectID"]);
      const displayCode = code || id || "-";

      const dateRaw = c.ADDED_DATE || c.ADDED_BY_DATE || c.ADDED_DATE_MILLIS || c.ADDED_BY_DATE_MILLIS || c.CUSTOMER_JOINED_DATE;
      const addedByName = pickStr(c, ["ADDED_BY_NAME", "addedByName", "ADDED_BY", "addedBy", "SALESMAN", "salesman", "SALES_MAN", "salesMan", "SALES_EXECUTIVE", "salesExecutive"]) || "-";
      const addedByType = pickStr(c, ["ADDED_ADMIN_TYPE", "addedAdminType", "addedType"]) || "-";
      const locationVal = pickStr(c, ["LOCATION", "location", "ADDRESS", "address", "STREET_NAME", "street"]) || "-";

      const docKey = String(c.CUSTOMER_ID || c.customerId || c.CUSTOMER_CODE || c.customerCode || "").trim();
      const inHand = inHandByCustomer.get(docKey) || {
        fiveGallon: 0,
        mfoc: Math.trunc(parseNumSafe(c.APPROVED_MARKETING_FOC_BOTTLES)),
        foc: Math.trunc(parseNumSafe(c.APPROVED_FOC_BOTTLES)),
        accessories: {},
      };

      return [
        String(idx + 1),
        fmtDate(dateRaw),
        pickStr(c, ["REGION", "region"]) || "-",
        pickStr(c, ["ROUTE_NUMBER", "ROUTE", "route", "routeNumber"]) || "-",
        displayCode,
        pickStr(c, ["CUSTOMER_NAME", "customerName", "name"]) || "-",
        pickStr(c, ["CUSTOMER_PHONE", "customerPhone", "phone", "PHONE_NUMBER"]) || "-",
        locationVal,
        pickStr(c, ["BUILDING_NAME", "buildingName"]) || "-",
        pickStr(c, ["BUILDING_NUMBER", "buildingNumber"]) || "-",
        pickStr(c, ["FLOOR", "floor"]) || "-",
        pickStr(c, ["ROOM_NUMBER", "roomNumber", "room"]) || "-",
        formatServiceDay(c.DELIVERY_DAY || c.serviceDay || c.deliveryDay),
        addedByName,
        addedByType,
        String(inHand.fiveGallon || 0),
        String(inHand.mfoc || 0),
        String(inHand.foc || 0),
        ...accessoryColumns.map((accName) => String((inHand.accessories && inHand.accessories[accName]) || 0)),
      ];
    });
    console.log(`📝 [EC EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || "").length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 2, 10);
    });
    console.log(`📝 [EC EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const todayStr = fmtDate(new Date()).replace(/\//g, "-");
    const fileName = `existing_customers_report_${todayStr}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Existing Customers Report");

    // Column-level style: white fill for data cells (no per-cell loop)
    sheet.columns = headers.map((_, i) => ({
      width: colWidths[i],
      style: { fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } } },
    }));

    // Title (row 1)
    sheet.mergeCells(`A1:${lastColumn}1`);
    const titleRow = sheet.getRow(1);
    titleRow.getCell(1).value = "Existing Customers Report";
    titleRow.getCell(1).font = { bold: true, size: 14 };
    titleRow.commit();

    // Empty row 2
    sheet.getRow(2).commit();

    // Header row (row 3)
    const headerRow = sheet.getRow(3);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9EAD3" } };
    });
    headerRow.commit();

    // Data rows (start row 4)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(4 + i);
      row.values = rows[i];
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [EC EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [EC EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [EC EXCEL ERROR] existing customers BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});

// CANCELLED DSR REPORT BIGQUERY

app.all("/api/admin/cancelled-dsr-report-bigquery", async (req, res) => {
  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      startDate,
      endDate,
      fromDate,
      toDate,
      regionQuery,
      region,
      routeQuery,
      route,
      customerTypeQuery,
      customerType,
      customerCategory,
      serviceDayQuery,
      serviceDay,
      staffType,
      staffTypeQuery,
      staff,
      staffName,
      cancelType,
      cancelReason,
      cancelledReason,
      queryText,
      page,
      currentPage,
      limit,
      pageSize,
      isExport,
    } = params;

    const result = await fetchCancelledDsrReportBigQuery({
      fromDate: fromDate || startDate,
      toDate: toDate || endDate,
      regionQuery: regionQuery || region,
      routeQuery: routeQuery || route,
      customerTypeQuery: customerTypeQuery || customerType || customerCategory,
      serviceDayQuery: serviceDayQuery || serviceDay,
      staffType: staffType || staffTypeQuery,
      staff: staff || staffName,
      cancelType: cancelType || cancelReason || cancelledReason || params.CANCELLED_REASON || params.cancelled_reason,
      queryText,
      page: page !== undefined ? page : (currentPage ? Number(currentPage) - 1 : 0),
      pageSize: Number(pageSize || limit) || 50,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json(result);
  } catch (error) {
    console.error("Error in Cancelled DSR report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.all("/api/admin/cancelled-dsr-report-bigquery/excel", async (req, res) => {
  console.log("📥 [CD EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [CD EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      startDate,
      endDate,
      fromDate,
      toDate,
      regionQuery,
      region,
      routeQuery,
      route,
      customerTypeQuery,
      customerType,
      customerCategory,
      serviceDayQuery,
      serviceDay,
      staffType,
      staffTypeQuery,
      staff,
      staffName,
      cancelType,
      cancelReason,
      cancelledReason,
      queryText,
    } = params;

    const result = await fetchCancelledDsrReportBigQuery({
      fromDate: fromDate || startDate,
      toDate: toDate || endDate,
      regionQuery: regionQuery || region,
      routeQuery: routeQuery || route,
      customerTypeQuery: customerTypeQuery || customerType || customerCategory,
      serviceDayQuery: serviceDayQuery || serviceDay,
      staffType: staffType || staffTypeQuery,
      staff: staff || staffName,
      cancelType: cancelType || cancelReason || cancelledReason,
      queryText,
      isExport: true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [CD EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const columns = [
      { header: "SL", width: 8 },
      { header: "Cancelled Date", width: 22 },
      { header: "Region", width: 18 },
      { header: "Route", width: 14 },
      { header: "Customer ID", width: 18 },
      { header: "Customer Name", width: 24 },
      { header: "Customer Phone", width: 18 },
      { header: "Location", width: 22 },
      { header: "Building Name", width: 22 },
      { header: "Building Number", width: 18 },
      { header: "Room", width: 12 },
      { header: "Service Day", width: 20 },
      { header: "Cancelled Type", width: 20 },
      { header: "Cancelled Reason", width: 26 },
      { header: "Cancelled Staff", width: 22 },
      { header: "Follow Up Staff", width: 22 },
      { header: "Follow Up Remark", width: 26 },
    ];

    function formatDate(raw) {
      if (!raw) return "-";
      const d = new Date(raw);
      if (isNaN(d.getTime())) return String(raw);
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      let hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, "0");
      const ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12;
      hours = hours ? hours : 12;
      const strHours = String(hours).padStart(2, "0");
      return `${day}/${month}/${year} ${strHours}:${minutes} ${ampm}`;
    }

    // "valid" = non-empty, not null/undefined/- text
    const validStr = (v) => {
      if (!v) return "";
      const s = String(v).trim();
      const l = s.toLowerCase();
      return s !== "" && l !== "null" && l !== "undefined" && s !== "-" ? s : "";
    };

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=cancelled_dsr_report_${Date.now()}.xlsx`
    );

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Cancelled DSR Report");

    // Column-level style: vertical middle for data cells (no per-row style)
    sheet.columns = columns.map((c) => ({
      width: c.width,
      style: { alignment: { vertical: "middle" } },
    }));

    // Header row (row 1)
    const headerRow = sheet.getRow(1);
    columns.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    });
    headerRow.commit();

    // Data rows (start row 2)
    for (let index = 0; index < excelDataList.length; index++) {
      const item = excelDataList[index];

      const serviceDays = Array.isArray(item.SERVICE_DAY)
        ? item.SERVICE_DAY.join(", ")
        : (item.SERVICE_DAY || "-");

      const rawCode = validStr(item.CUSTOMER_CODE) || validStr(item.customerCode);
      const rawId = validStr(item.CUSTOMER_ID) || validStr(item.customerId) || validStr(item.id);
      const effectiveCustomerId = rawCode || rawId || "-";

      const row = sheet.getRow(2 + index);
      row.values = [
        index + 1,
        formatDate(item.CANCELLED_DATE),
        item.REGION || "-",
        item.ROUTE || "-",
        effectiveCustomerId,
        item.CUSTOMER_NAME || "-",
        item.CUSTOMER_PHONE || "-",
        item.LOCATION || "-",
        item.BUILDING_NAME || "-",
        item.BUILDING_NUMBER || "-",
        item.ROOM || "-",
        serviceDays,
        item.CANCELLED_TYPE || item.CANCELLATION_TYPE || "-",
        item.CANCELLED_REASON || "-",
        item.CANCELLED_STAFF || "-",
        item.FOLLOWUP_STAFF || "-",
        item.FOLLOWUP_REMARK || "-",
      ];
      row.commit();

      if (index > 0 && index % 5000 === 0) {
        console.log(`✍️ [CD EXCEL] written ${index}/${excelDataList.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [CD EXCEL] DONE rows=${excelDataList.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [CD EXCEL ERROR] Cancelled DSR Excel BigQuery:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});

// ==================================================================
// DSR CLEARANCE REPORT BIGQUERY
// ==================================================================
app.all("/api/admin/dsr-clearance-report-bigquery", async (req, res) => {
  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      startDate,
      endDate,
      fromDate,
      toDate,
      regionQuery,
      region,
      routeQuery,
      routeNumber,
      route,
      statusQuery,
      status,
      selectedStaff,
      staffName,
      staff,
      salesExecutiveQuery,
      customerName,
      customerTypeQuery,
      customerType,
      customerCategory,
      queryText,
      page,
      currentPage,
      limit,
      pageSize,
      isExport,
    } = params;

    const result = await fetchDsrClearanceReportBigQuery({
      fromDate: fromDate || startDate,
      toDate: toDate || endDate,
      regionQuery: regionQuery || region,
      routeQuery: routeQuery || routeNumber || route,
      statusQuery: statusQuery || status,
      selectedStaff: selectedStaff || staffName || staff || salesExecutiveQuery || customerName,
      customerTypeQuery: customerTypeQuery || customerType || customerCategory,
      queryText,
      page: page !== undefined ? page : (currentPage ? Number(currentPage) - 1 : 0),
      pageSize: Number(pageSize || limit) || 50,
      isExport: isExport === "true" || isExport === true,
    });

    res.status(200).json(result);
  } catch (error) {
    console.error("Error in DSR clearance report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.all("/api/admin/dsr-clearance-report-bigquery/excel", async (req, res) => {
  console.log("📥 [DSR EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [DSR EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      startDate,
      endDate,
      fromDate,
      toDate,
      regionQuery,
      region,
      routeQuery,
      routeNumber,
      route,
      statusQuery,
      status,
      selectedStaff,
      staffName,
      staff,
      salesExecutiveQuery,
      customerName,
      customerTypeQuery,
      customerType,
      customerCategory,
      queryText,
    } = params;

    const result = await fetchDsrClearanceReportBigQuery({
      fromDate: fromDate || startDate,
      toDate: toDate || endDate,
      regionQuery: regionQuery || region,
      routeQuery: routeQuery || routeNumber || route,
      statusQuery: statusQuery || status,
      selectedStaff: selectedStaff || staffName || staff || salesExecutiveQuery || customerName,
      customerTypeQuery: customerTypeQuery || customerType || customerCategory,
      queryText,
      isExport: true,
    });

    const excelDataList = result.data || [];
    console.log(`📊 [DSR EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const columns = [
      { header: "SL", width: 8 },
      { header: "Requested Date", width: 22 },
      { header: "Region", width: 18 },
      { header: "Route", width: 14 },
      { header: "Sales Executive", width: 22 },
      { header: "Executive Remark", width: 24 },
      { header: "Sales Manager", width: 22 },
      { header: "Sales Manager Remark", width: 24 },
      { header: "Customer Type", width: 20 },
      { header: "Customer Name", width: 24 },
      { header: "Customer ID", width: 18 },
      { header: "Phone Number", width: 18 },
      { header: "Service Day", width: 18 },
      { header: "DSR Bottles", width: 14 },
      { header: "Location", width: 26 },
      { header: "Building Name", width: 22 },
      { header: "Building Number", width: 18 },
      { header: "Floor", width: 12 },
      { header: "Room Number", width: 14 },
      { header: "Cleared Date", width: 22 },
      { header: "Cleared By", width: 20 },
      { header: "Product", width: 24 },
      { header: "Quantity", width: 12 },
    ];

    const fmtDate = (dVal) => {
      if (!dVal && dVal !== 0) return "-";
      let dt = null;
      if (typeof dVal === "object" && dVal !== null) {
        if (dVal._seconds !== undefined && dVal._seconds !== null) {
          dt = new Date(dVal._seconds * 1000);
        } else if (dVal.seconds !== undefined && dVal.seconds !== null) {
          dt = new Date(dVal.seconds * 1000);
        } else if (dVal._milliseconds !== undefined && dVal._milliseconds !== null) {
          dt = new Date(dVal._milliseconds);
        } else if (dVal.milliseconds !== undefined && dVal.milliseconds !== null) {
          dt = new Date(dVal.milliseconds);
        } else if (typeof dVal.toDate === "function") {
          dt = dVal.toDate();
        }
      } else if (typeof dVal === "number") {
        dt = dVal > 10000000000 ? new Date(dVal) : new Date(dVal * 1000);
      } else if (typeof dVal === "string") {
        const num = Number(dVal);
        if (!isNaN(num) && dVal.trim().length >= 10 && !dVal.includes("-") && !dVal.includes("/")) {
          dt = num > 10000000000 ? new Date(num) : new Date(num * 1000);
        } else {
          dt = new Date(dVal);
        }
      }
      if (dt && !isNaN(dt.getTime())) {
        const dd = String(dt.getDate()).padStart(2, "0");
        const mm = String(dt.getMonth() + 1).padStart(2, "0");
        const yyyy = dt.getFullYear();
        let hh = dt.getHours();
        const min = String(dt.getMinutes()).padStart(2, "0");
        const ampm = hh >= 12 ? "PM" : "AM";
        hh = hh % 12 || 12;
        return `${dd}-${mm}-${yyyy} ${String(hh).padStart(2, "0")}:${min} ${ampm}`;
      }
      return "-";
    };

    const fileName = "dsr_clearance_report_" + Date.now() + ".xlsx";
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="' + fileName + '"');

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("DSR Clearance Report");
    sheet.columns = columns.map((c) => ({ width: c.width }));

    // Header row (row 1)
    const headerRow = sheet.getRow(1);
    columns.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true };
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
    headerRow.commit();

    let slCounter = 1;
    let excelRowNo = 2; // data starts at row 2 (one report can produce several Excel rows)

    for (let r = 0; r < excelDataList.length; r++) {
      const report = excelDataList[r];
      const productRows = [];

      const fiveGallon = (report.FIVE_GALLON_BOTTLE && typeof report.FIVE_GALLON_BOTTLE === "object") ? report.FIVE_GALLON_BOTTLE : {};
      if (Number(fiveGallon.FACILITY || 0) > 0) {
        productRows.push(["Five Gallon Bottle (Facility)", String(fiveGallon.FACILITY)]);
      }
      if (Number(fiveGallon.DEPOSIT || 0) > 0) {
        productRows.push(["Five Gallon Bottle (Deposit)", String(fiveGallon.DEPOSIT)]);
      }

      const focVal = report.APPROVED_FOC_BOTTLES !== undefined ? String(report.APPROVED_FOC_BOTTLES).trim() : (report.foc || "");
      if (focVal && focVal !== "0") {
        productRows.push(["FOC", focVal]);
      }

      const mfocVal = report.APPROVED_MARKETING_FOC_BOTTLES !== undefined ? String(report.APPROVED_MARKETING_FOC_BOTTLES).trim() : (report.mfoc || "");
      if (mfocVal && mfocVal !== "0") {
        productRows.push(["MFOC", mfocVal]);
      }

      const products = (report.PRODUCTS && typeof report.PRODUCTS === "object") ? report.PRODUCTS : {};
      const productEntries = Array.isArray(products) ? products : Object.values(products);
      productEntries.forEach((val) => {
        if (val && typeof val === "object") {
          const pName = String(val.NAME || val.PRODUCT_NAME || val.name || "").trim();
          const pQty = String(val.QUANTITY || val.quantity || 0).trim();
          if (pName) {
            productRows.push([pName, pQty]);
          }
        }
      });

      if (productRows.length === 0) {
        productRows.push(["-", "0"]);
      }

      const serviceDayRaw = report.DELIVERY_DAY || report.SERVICE_DAY || report.serviceDay;
      const serviceDay = Array.isArray(serviceDayRaw) ? serviceDayRaw.join(", ") : String(serviceDayRaw || "-");
      const location = [report.LOCATION, report.STREET_NAME, report.MAIN_ROAD].filter(Boolean).join(", ") || report.LOCATION || "-";
      const rawRequestedDate =
        report.ADDED_DATE ??
        report.ADDED_DATE_MILLIS ??
        report.addedDate ??
        report.REQUEST_ADDED_DATE ??
        report.REQUEST_ADDED_DATE_MILLIS ??
        report.requestAddedDate ??
        report.CREATED_AT ??
        report.CREATED_AT_MILLIS;
      const requestedDateStr = fmtDate(rawRequestedDate);

      const rawClearedDate =
        report.DSR_CLEAREDDATE ??
        report.DSR_CLEAREDDATE_MILLIS ??
        report.DSR_CLEARED_DATE ??
        report.dsrClearedDate;
      const clearedDateStr = fmtDate(rawClearedDate);

      const clearedByStr = String(
        report.DSR_CLEARED_BY_NAME ||
        report.CLEARED_BY_NAME ||
        report.DSR_CLEARED_BY ||
        report.clearedByName ||
        "-"
      );

      for (let i = 0; i < productRows.length; i++) {
        const row = sheet.getRow(excelRowNo++);
        if (i === 0) {
          row.values = [
            slCounter++,
            requestedDateStr,
            String(report.REGION || report.region || "-"),
            String(report.ROUTE_NUMBER || report.route || "-"),
            String(report.SALES_EXECUTIVE_NAME || report.executiveName || "-"),
            String(report.SALES_EXECUTIVE_REMARK || report.executiveRemark || "-"),
            String(report.SALES_MANAGER_NAME || report.managerName || "-"),
            String(report.MANAGER_REMARK || report.managerRemark || "-"),
            String(report.CUSTOMER_CATEGORY || report.CUSTOMER_TYPE || report.customerCategory || "-"),
            String(report.CUSTOMER_NAME || report.customerName || "-"),
            String(report.CUSTOMER_ID || report.CUSTOMER_CODE || report.customerId || "-"),
            String(report.CUSTOMER_PHONE || report.PHONE_NUMBER || report.customerPhone || "-"),
            serviceDay,
            Number(report.DSR_BOTTLES || report.dsrBottle || 0),
            location,
            String(report.BUILDING_NAME || report.buildingName || "-"),
            String(report.BUILDING_NUMBER || report.buildingNumber || "-"),
            String(report.FLOOR || report.floor || "-"),
            String(report.ROOM_NUMBER || report.roomNumber || "-"),
            clearedDateStr,
            clearedByStr,
            productRows[i][0],
            productRows[i][1],
          ];
        } else {
          row.values = [
            "", "", "", "", "", "", "", "", "", "", "", "",
            "", "", "", "", "", "", "", "", "",
            productRows[i][0],
            productRows[i][1],
          ];
        }
        row.commit();
      }

      if (r > 0 && r % 5000 === 0) {
        console.log(`✍️ [DSR EXCEL] written ${r}/${excelDataList.length} reports (excel rows=${excelRowNo - 2}) heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [DSR EXCEL] DONE reports=${excelDataList.length} excelRows=${excelRowNo - 2} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [DSR EXCEL ERROR] DSR clearance BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});


// ==================== ROUTES REPORT (BIGQUERY) ====================
app.get("/api/admin/routes-report-bigquery", async (req, res) => {
  try {
    const { regionQuery, routeQuery, searchQuery, page, limit } = req.query;

    const result = await fetchAdminRoutesBigQuery({
      regionQuery,
      routeQuery,
      searchQuery,
      page,
      limit
    });

    res.status(200).json(result);
  } catch (error) {
    console.error("Error in routes report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});



// ==================== ROUTE DETAILS OVERVIEW (BIGQUERY) ====================
app.post('/api/admin/route-details-overview-bigquery', fetchRouteDetailsOverviewBigQuery);
app.get('/api/admin/route-details-overview-bigquery', fetchRouteDetailsOverviewBigQuery);


// ==================== CUSTOMER CODE GENERATION ====================
app.post("/api/customer-code/generate", handleGenerateCustomerCode);
app.get("/api/customer-code/generate", handleGenerateCustomerCode);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
// restart trigger 1788518200000

// ==================== COMPLAINTS REPORT (BIGQUERY) ====================
app.get("/api/admin/complaint-report-bigquery", async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      complaintType,
      staffType,
      staffName,
      status,
      serviceStatus,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport,
      isIndividual,
      exactMatch,
    } = req.query;

    const result = await fetchComplaintReportBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      complaintType,
      staffType,
      staffName,
      status,
      serviceStatus,
      location,
      buildingName,
      buildingNumber,
      queryText,
      page,
      pageSize,
      isExport: isExport === "true" || isExport === true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in complaints report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/complaint-report-bigquery/excel", async (req, res) => {
  console.log("📥 [CR EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [CR EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const {
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      complaintType,
      staffType,
      staffName,
      status,
      serviceStatus,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isIndividual,
      exactMatch,
      isProductReport,
    } = req.query;
    const isProductReportExport = isProductReport === "true" || isProductReport === true;

    const result = await fetchComplaintReportBigQuery({
      startDate,
      endDate,
      regionQuery,
      routeQuery,
      customerTypeQuery,
      complaintType,
      staffType,
      staffName,
      status,
      serviceStatus,
      location,
      buildingName,
      buildingNumber,
      queryText,
      isExport: true,
      isIndividual: isIndividual === "true" || isIndividual === true,
      exactMatch: exactMatch === "true" || exactMatch === true,
    });

    const exportData = result.data || [];
    console.log(`📊 [CR EXCEL] data rows: ${exportData.length}`);
    const tBuild = Date.now();

    const fmtDate = (dLike) => {
      if (!dLike) return "-";
      if (typeof dLike === "object" && dLike._seconds !== undefined) {
        const d = new Date(dLike._seconds * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        let hh = d.getHours();
        const min = String(d.getMinutes()).padStart(2, "0");
        const ampm = hh >= 12 ? "PM" : "AM";
        hh = hh % 12 || 12;
        return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, "0")}:${min} ${ampm}`;
      }
      if (typeof dLike === "number") {
        const d = new Date(dLike > 1e11 ? dLike : dLike * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        let hh = d.getHours();
        const min = String(d.getMinutes()).padStart(2, "0");
        const ampm = hh >= 12 ? "PM" : "AM";
        hh = hh % 12 || 12;
        return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, "0")}:${min} ${ampm}`;
      }
      const d = dLike && typeof dLike.toDate === "function" ? dLike.toDate() : new Date(dLike);
      if (isNaN(d.getTime())) return String(dLike || "-");
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      let hh = d.getHours();
      const min = String(d.getMinutes()).padStart(2, "0");
      const ampm = hh >= 12 ? "PM" : "AM";
      hh = hh % 12 || 12;
      return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, "0")}:${min} ${ampm}`;
    };

    const headers = [
      "SL",
      "Region",
      "Route",
      "Customer Type",
      "Customer Name",
      "Customer ID",
      "Mobile Number",
      "Ticket Raised Date",
      "Complaint Category",
      "Assigned Staff",
      "Staff Name",
      "Complaint Brief",
      "Status",
    ];

    const rows = exportData.map((c, idx) => {
      const assignedToStaffName = Array.isArray(c.ASSIGNED_STAFF_NAME)
        ? c.ASSIGNED_STAFF_NAME.join(", ")
        : Array.isArray(c.assignedToStaffName)
          ? c.assignedToStaffName.join(", ")
          : (c.STAFF_NAME || c.ADDED_ADMIN_NAME || c.ADDED_BY_NAME || "-");

      return [
        idx + 1,
        c.REGION || c.CUSTOMER_REGION || c.region || "-",
        c.ROUTE_NUMBER || c.ROUTE || c.route || "-",
        c.CUSTOMER_CATEGORY || c.CUSTOMER_TYPE || c.customerType || "-",
        c.CUSTOMER_NAME || c.customerName || "-",
        c.CUSTOMER_ID || c.customerId || "-",
        c.CUSTOMER_PHONE || c.PHONE_NUMBER || c.customerPhone || "-",
        fmtDate(c.CREATED_AT || c.CREATED_AT_MILLIS || c.TIME_MILLIS),
        c.MAIN_ISSUE || c.COMPLAINT_TITLE || c.COMPLAINT_CATEGORY || c.CALL_TYPE || "-",
        c.ADDED_ADMIN_TYPE || c.ASSIGNED_TO || c.ROLE || "-",
        assignedToStaffName,
        c.COMPLAINT_BRIEF || c.REMARK || c.complaintBrief || "-",
        c.STATUS || c.CALL_TYPE_STATUS || c.CALLED_STATUS || "-",
      ];
    });
    console.log(`📝 [CR EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || "").length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 3, 12);
    });
    console.log(`📝 [CR EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const fileName = `complaint_report_${new Date().toISOString().slice(0, 10)}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    // STREAMING WRITER
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Complaints Report");
    sheet.columns = headers.map((_, i) => ({ width: colWidths[i] }));

    // Row 1: title
    const row1 = sheet.getRow(1);
    row1.getCell(1).value = "Complaints Report";
    row1.getCell(1).font = { bold: true, size: 14 };
    row1.commit();

    // Row 2: date range (only if both dates given)
    const row2 = sheet.getRow(2);
    if (startDate && endDate) {
      row2.getCell(1).value = `Date Range: ${startDate} - ${endDate}`;
    }
    row2.commit();

    // Row 3: empty
    sheet.getRow(3).commit();

    // Row 4: header
    const headerRow = sheet.getRow(4);
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center" };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    });
    headerRow.commit();

    // Data rows (start row 5)
    for (let i = 0; i < rows.length; i++) {
      const row = sheet.getRow(5 + i);
      row.values = rows[i];
      row.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [CR EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [CR EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [CR EXCEL ERROR] complaints report BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});

// ==================== RE-ACTIVE REPORT (BIGQUERY) ====================
app.get("/api/admin/re-active-report-bigquery", async (req, res) => {
  try {
    const result = await fetchReActiveReportBigQuery(req.query);
    res.status(200).json({
      success: true,
      data: result.data,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
      pageSize: result.pageSize,
    });
  } catch (error) {
    console.error("Error in re-active report BigQuery:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
});

app.get("/api/admin/re-active-report-bigquery/excel", async (req, res) => {
  console.log("📥 [REACTIVE EXCEL ROUTE HIT]", JSON.stringify(req.query));
  req.setTimeout(0);
  res.setTimeout(0);
  const hb = setInterval(() => {
    console.log(`⏳ [REACTIVE EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
  }, 5000);

  try {
    const params = { ...req.query, isExport: true };
    const result = await fetchReActiveReportBigQuery(params);
    const excelDataList = result.data || [];
    console.log(`📊 [REACTIVE EXCEL] data rows: ${excelDataList.length}`);
    const tBuild = Date.now();

    const headers = [
      "SL",
      "Region",
      "Route",
      "Customer Code / ID",
      "Customer Name",
      "Customer Phone",
      "Location",
      "Building Name",
      "Building Number",
      "Floor",
      "Room Number",
      "Inactive Date",
      "Re-Active Date",
    ];

    const totalCols = headers.length;
    const getColName = (idx) => {
      let name = "";
      let n = idx;
      while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    };
    const lastCol = getColName(totalCols);

    const headerBorder = {
      top: { style: "thin", color: { argb: "FF999999" } },
      left: { style: "thin", color: { argb: "FF999999" } },
      bottom: { style: "medium", color: { argb: "FF666666" } },
      right: { style: "thin", color: { argb: "FF999999" } },
    };

    const thinBorder = {
      top: { style: "thin", color: { argb: "FFD3D3D3" } },
      left: { style: "thin", color: { argb: "FFD3D3D3" } },
      bottom: { style: "thin", color: { argb: "FFD3D3D3" } },
      right: { style: "thin", color: { argb: "FFD3D3D3" } },
    };

    const fmtDateVal = (dateLike) => {
      if (!dateLike) return "-";
      if (Array.isArray(dateLike)) {
        if (dateLike.length === 0) return "-";
        const formatted = dateLike
          .map((item) => fmtDateVal(item))
          .filter((v) => v && v !== "-");
        return formatted.length > 0 ? formatted.join(", ") : "-";
      }
      const val = dateLike && dateLike.value ? dateLike.value : dateLike;
      if (val && typeof val === "object" && val._seconds !== undefined) {
        const d = new Date(val._seconds * 1000);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return dd + "/" + mm + "/" + yyyy;
      }
      const d = typeof val === "object" && typeof val.toDate === "function"
        ? val.toDate()
        : (typeof val === "number" ? new Date(val < 10000000000 ? val * 1000 : val) : new Date(val));
      if (Number.isNaN(d.getTime())) return "-";
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      return dd + "/" + mm + "/" + yyyy;
    };

    const pickStr = (val) => {
      if (val === undefined || val === null || String(val).trim() === "") return "-";
      return String(val).trim();
    };

    const rows = excelDataList.map((c, idx) => {
      const custCode = (c.CUSTOMER_CODE || "").toString().trim();
      const custId = (c.CUSTOMER_ID || c.id || "").toString().trim();
      const codeOrId = custCode.length > 0 ? custCode : custId;

      return [
        String(idx + 1),
        pickStr(c.REGION || c.region),
        pickStr(c.ROUTE_NUMBER || c.route),
        pickStr(codeOrId),
        pickStr(c.CUSTOMER_NAME || c.customerName),
        pickStr(c.CUSTOMER_PHONE || c.customerPhone),
        pickStr(c.LOCATION || c.location),
        pickStr(c.BUILDING_NAME || c.buildingName),
        pickStr(c.BUILDING_NUMBER || c.buildingNumber),
        pickStr(c.FLOOR || c.floor),
        pickStr(c.ROOM_NUMBER || c.roomNumber),
        fmtDateVal(c.INACTIVE_DATE || c.inactiveDate),
        fmtDateVal(c.REACTIVE_DATE || c.reactiveDate || c.ACTIVE_DATE || c.activeDate),
      ];
    });
    console.log(`📝 [REACTIVE EXCEL] rows built: ${rows.length} (+${Date.now() - tBuild}ms)`);

    const colWidths = headers.map((label, colIdx) => {
      let maxLen = String(label || "").length;
      for (const row of rows) {
        const val = row[colIdx];
        const len = val ? String(val).length : 0;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(maxLen + 4, 12);
    });
    console.log(`📝 [REACTIVE EXCEL] widths done (+${Date.now() - tBuild}ms)`);

    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = "reactive_report_" + dateStr + ".xlsx";

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename=" + fileName);

    // STREAMING WRITER: rows go to the response as they are committed
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet("Re-Active Report", {
      views: [{ showGridLines: true }],
    });

    sheet.columns = headers.map((_, i) => ({ width: colWidths[i] }));

    // Title (row 1)
    sheet.mergeCells("A1:" + lastCol + "1");
    const titleRow = sheet.getRow(1);
    const titleCell = titleRow.getCell(1);
    titleCell.value = "Re-Active Customer Report";
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { vertical: "middle" };
    titleRow.commit();

    // Empty row 2
    sheet.getRow(2).commit();

    // Header row (row 3)
    const headerRow = sheet.getRow(3);
    headerRow.height = 24;
    headers.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true, color: { argb: "FF000000" } };
      cell.border = headerBorder;
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
    headerRow.commit();

    // Data rows (start row 4), same border / alignment / height as before
    for (let i = 0; i < rows.length; i++) {
      const rowObj = sheet.getRow(4 + i);
      rowObj.height = 20;
      const rowValues = rows[i];
      for (let c = 1; c <= totalCols; c++) {
        const cell = rowObj.getCell(c);
        cell.value = rowValues[c - 1];
        cell.border = thinBorder;
        cell.alignment = { vertical: "middle", horizontal: c <= 3 || c >= 10 ? "center" : "left" };
      }
      rowObj.commit();

      if (i > 0 && i % 5000 === 0) {
        console.log(`✍️ [REACTIVE EXCEL] written ${i}/${rows.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    sheet.commit();
    await workbook.commit();
    console.log(`✅ [REACTIVE EXCEL] DONE rows=${rows.length} total=${Date.now() - tBuild}ms`);
  } catch (error) {
    console.error("❌ [REACTIVE EXCEL ERROR] re-active report BigQuery Excel export:", error.message, error.stack);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else {
      res.destroy(error);
    }
  } finally {
    clearInterval(hb);
  }
});
