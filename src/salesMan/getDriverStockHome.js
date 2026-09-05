const admin = require("../firebase");
const db = admin.firestore();

async function getDriverStockHome(req, res) {
  try {
    const { routeId } = req.body;
    // console.log("getDriverStockHome: request received, routeId =", routeId);

    if (!routeId) {
      // console.log("getDriverStockHome: routeId missing, returning 400");
      return res.status(400).json({ error: "routeId required" });
    }

    const stockSnapshot = await db.collection("STOCKS").doc(routeId).get();
    // console.log("getDriverStockHome: stockSnapshot exists =", stockSnapshot.exists);

    if (!stockSnapshot.exists) {
      // console.log("getDriverStockHome: no stock doc found for routeId =", routeId);
      return res.status(200).json(null);
    }

    const driverData = stockSnapshot.data();
    // console.log("getDriverStockHome: driverData =", driverData);

    const driverId = driverData["TYPE_ID"] || "";
    const driverName = driverData["TYPE_NAME"] || "";
    const regionId = driverData["REGION_ID"] || "";
    const regionName = driverData["REGION_NAME"] || "";

    const routes = Array.isArray(driverData["ROUTE"])
      ? driverData["ROUTE"].map((e) => String(e))
      : [];

    const routeIds = Array.isArray(driverData["ROUTE_ID"])
      ? driverData["ROUTE_ID"].map((e) => String(e))
      : [];

    // console.log("getDriverStockHome: routes =", routes, "routeIds =", routeIds);

    const filledStock = driverData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] || 0;
    const emptyStock = driverData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] || 0;
    // console.log("getDriverStockHome: filledStock =", filledStock, "emptyStock =", emptyStock);

    const lastUpdatedRaw = driverData["LAST_UPDATED"];
    const lastUpdated =
      lastUpdatedRaw && typeof lastUpdatedRaw.toDate === "function"
        ? lastUpdatedRaw.toDate()
        : new Date();
    // console.log("getDriverStockHome: lastUpdated =", lastUpdated);

    const productsSnapshot = await db
      .collection("STOCKS")
      .doc(routeId)
      .collection("PRODUCTS")
      .get();

    console.log("getDriverStockHome: productsSnapshot size =", productsSnapshot.size);

    const petBottles = [];
    const accessories = [];
    const others = [];
    const coupons = [];
    const serviceCoolers = [];

 productsSnapshot.docs.forEach((productDoc) => {
      try {
        const productData = productDoc.data();
        const item = { ...productData };
        // console.log("getDriverStockHome: product doc =", productDoc.id, "categoryName =", item.PRODUCT_CATEGORY_NAME, "data =", item);

        switch (item.PRODUCT_CATEGORY_NAME) {
          case "Pet Bottles":
            petBottles.push(item);
            break;
          case "Accessories":
            accessories.push(item);
            break;
          case "Others":
            others.push(item);
            break;
          case "Service":
            serviceCoolers.push(item);
            break;
          default:
            // console.log("getDriverStockHome: uncategorized product, categoryName =", item.PRODUCT_CATEGORY_NAME, "docId =", productDoc.id);
            break;
        }
      } catch (e) {
        console.error("Error parsing for driver current stock:", e);
      }
    });

    // console.log("getDriverStockHome: final counts -> petBottles:", petBottles.length,
    //   "accessories:", accessories.length,
    //   "others:", others.length,
    //   "serviceCoolers:", serviceCoolers.length);

    return res.status(200).json({
      driverId,
      driverName,
      regionId,
      regionName,
      routes,
      routeIds,
      filledFiveGallonStock: filledStock,
      emptyFiveGallonStock: emptyStock,
      petBottles,
      accessories,
      others,
      coupons,
      serviceCoolers,
      lastUpdated: lastUpdated.toISOString(),
    });
  } catch (err) {
    console.error("Error fetching driver stock:", err);
    return res.status(500).json({ error: err.message || "internal error" });
  }
}

module.exports = getDriverStockHome;