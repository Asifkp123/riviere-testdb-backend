const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

async function countStocksAndSubs() {
  console.log("");
  console.log("==================================================");
  console.log("🚀 countStocksAndSubs() STARTED (fast + correct mode)");
  console.log("==================================================");

  try {
    // -----------------------------------------------------------------
    // STEP 1: Get the REAL STOCKS count — this matches Firebase Console's
    // "Count documents" tool exactly.
    //
    // WHY: listDocuments() returns ALL document paths in a collection,
    // including "phantom" parent docs that have NO data and exist only
    // because a subcollection (like PRODUCTS) lives under them.
    // .count().get() is a proper Firestore query — it only counts
    // documents that actually contain data (real documents).
    // -----------------------------------------------------------------
    const stocksCountSnap = await db.collection("STOCKS").count().get();
    const totalStocks = stocksCountSnap.data().count;

    console.log(`🏢 STOCKS (real, matches Firebase console) = ${totalStocks}`);

    // -----------------------------------------------------------------
    // STEP 2: Get doc refs to loop through subcollections.
    // listDocuments() is used here ONLY to walk into each STOCK's
    // subcollections (PRODUCTS / STOCK_TRANSFER). It's fine if this
    // list includes a few phantom parents — those simply have 0
    // products/transfers, so they add 0 to the totals and don't
    // affect correctness.
    // -----------------------------------------------------------------
    const stockRefs = await db.collection("STOCKS").listDocuments();
    console.log(`📦 STOCK doc refs to scan (incl. any phantom parents): ${stockRefs.length}`);

    // -----------------------------------------------------------------
    // STEP 3: Fetch PRODUCTS + STOCK_TRANSFER counts for ALL stocks
    // in PARALLEL (instead of one-by-one sequential loop) for speed.
    // -----------------------------------------------------------------
    const results = await Promise.all(
      stockRefs.map(async (stockRef) => {
        const [productsCount, transferCount] = await Promise.all([
          stockRef.collection("PRODUCTS").count().get(),
          stockRef.collection("STOCK_TRANSFER").count().get(),
        ]);

        return {
          id: stockRef.id,
          products: productsCount.data().count,
          stockTransfer: transferCount.data().count,
        };
      })
    );

    let totalProducts = 0;
    let totalStockTransfer = 0;

    results.forEach((r, i) => {
      console.log("");
      console.log(`📌 STOCK ${i + 1}/${stockRefs.length}`);
      console.log(`🆔 ${r.id}`);
      console.log(`📦 PRODUCTS: ${r.products}`);
      console.log(`🔄 STOCK_TRANSFER: ${r.stockTransfer}`);

      totalProducts += r.products;
      totalStockTransfer += r.stockTransfer;
    });

    console.log("");
    console.log("==================================================");
    console.log("🎯 FINAL RESULT");
    console.log("==================================================");
    console.log(`🏢 STOCKS           = ${totalStocks}`);
    console.log(`📦 PRODUCTS         = ${totalProducts}`);
    console.log(`🔄 STOCK_TRANSFER   = ${totalStockTransfer}`);
    console.log("==================================================");

    return {
      stocks: totalStocks,
      products: totalProducts,
      stockTransfer: totalStockTransfer,
    };
  } catch (error) {
    console.error("❌ ERROR:", error);
    throw error;
  }
}

countStocksAndSubs()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));