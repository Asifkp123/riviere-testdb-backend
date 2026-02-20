const express = require("express");
const cors = require("cors");
const todayDeliveryOverview = require("./today_delivery_overview");
const updateFiveGallonStock = require("./stock-update");

const app = express();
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

const PORT = process.env.PORT || 8080;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});