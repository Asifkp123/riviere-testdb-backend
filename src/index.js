const express = require("express");
const cors = require("cors");
const compression = require("compression");
const todayDeliveryOverview = require("./today_delivery_overview");
const updateFiveGallonStock = require("./stock-update");
const decrementInStocks = require("./decrementInStock");
const { fetchSalesClearance, deleteSaleBackend } = require("./sales-clearance");
const decrementInStockTest = require("./decrementInStockTest"); 
const updateFiveGallonStockTest = require("./updateFivegallonStockTest");
const app = express();
app.use(compression({
  level: 6,
  threshold: 0
}));
app.use(cors());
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
app.post("/api/decrement-in-stocks", (req, res) =>  decrementInStocks(req, res));
app.post("/api/fetch-sales-clearance", (req, res) => fetchSalesClearance(req, res));
app.post("/api/delete-sale", (req, res) => deleteSaleBackend(req, res));
app.post("/api/decrement-in-stocks-test", (req, res) => decrementInStockTest(req, res));
app.get("/api/health", (req, res) => res.status(200).json({ status: "ok" }));
const PORT = process.env.PORT || 8080;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});