const admin = require("./firebase");
const db = admin.firestore();

const { BigQuery } = require("@google-cloud/bigquery");
const bigquery = new BigQuery();

const BQ_PROJECT = "riviere-a1ff4";
const T = (dataset, table) => `\`${BQ_PROJECT}.${dataset}.${table}\``;


async function runQuery(label, sql, params, types) {
  try {
    console.log(`READ START | ${label}`);
    const [rows] = await bigquery.query({ query: sql, params, types, useLegacySql: false });
    console.log(`READ SUCCESS | ${label} | rows=${rows.length}`);
    return rows;
  } catch (err) {
    console.error(`READ ERROR | ${label} | Error: ${err.message}`);
    throw err;
  }
}


async function runAggregate(label, sql, params, types) {
  const rows = await runQuery(label, sql, params, types);
  return rows[0] ?? {};
}

// small helper — run a query that returns raw "data" JSON column rows,
// and parse each row's `data` string into a normal JS object.
// This replaces the old "SELECT *" approach because every Firestore
// field lives inside the `data` JSON column, not as its own column.
async function runQueryParsed(label, sql, params, types) {
  const rows = await runQuery(label, sql, params, types);
  return rows
    .map((r) => {
      try {
        return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      } catch (e) {
        console.error(`PROCESS ERROR | ${label} | JSON parse of data column failed | Error: ${e.message}`);
        return null;
      }
    })
    .filter((d) => d !== null);
}

function safeParse(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch (e) {
      console.error(`PROCESS ERROR | safeParse failed | Error: ${e.message}`);
      return null;
    }
  }
  return value;
}

// ============================================================================
// WHY THIS CHANGED FROM THE ORIGINAL VERSION:
//
// The original code queried `<TABLE>_raw_latest` for everything. That name
// is a VIEW (not a real table) which, under the hood, runs FIRST_VALUE()
// window functions PARTITIONED BY document_name OVER THE ENTIRE CHANGELOG
// HISTORY of every document, for every route, every day — before any of our
// WHERE filters (route, region, date) are even applied. That is why it was
// slow: a huge amount of unrelated historical data was being scanned and
// ranked before BigQuery got to "today, this route".
//
// Per confirmation: STOCK_TRANSFER / BILLS / MARK_DAMAGE documents are
// written EXACTLY ONCE per sale/transfer (a new doc is created per event;
// existing docs are never edited, and fields like TRANSFER_STATUS are set
// at creation time, not updated later). That means there is only ever ONE
// changelog row per document in those tables — so the "find the latest
// version of this document" logic the view does is unnecessary work for
// these three tables. We can query the raw changelog table directly.
//
// The ONE exception is STOCKS (the route's live stock doc, Q0) — that
// document IS updated repeatedly (this very function updates it), so it
// legitimately needs "give me the latest version". But since Q0 only ever
// asks for a single document_id, we get that with a cheap
// `ORDER BY timestamp DESC LIMIT 1` instead of the heavyweight
// whole-table window function the view uses.
//
// NOT CHANGED, ANYWHERE: field names, WHERE conditions, JOIN/EXISTS logic,
// aggregation formulas, JS post-processing, stock calculation math, or the
// write/commit logic at the bottom. Only the FROM source (view -> base
// changelog table) and, where the view previously excluded deleted docs
// via `WHERE NOT is_deleted`, an equivalent `operation != 'DELETE'` filter
// was added so deleted docs are still excluded exactly as before.
// ============================================================================

module.exports = async function decrementInStock(req, res) {
  console.log("🔥 AppppppppppppppppppppppppppppppppppppppppF ");
  try {
    const {
      routeId,
      regionId,
      routeNumber,
      billId,
      userId,
      customerData,
      billDate,
    } = req.body;


    console.log("================== REQUEST IDENTIFIERS ==================");
    console.log("routeId      : " + routeId);
    console.log("regionId     : " + regionId);
    console.log("routeNumber  : " + routeNumber);
    console.log("billId       : " + billId);
    console.log("userId       : " + userId);
    console.log("billDate(raw): " + billDate);
    console.log("===========================================================");

    const pad = (n) => String(n).padStart(2, "0");
    const uaeNow = billDate ? new Date(billDate) : new Date(new Date().getTime() + 4 * 60 * 60 * 1000);
    const startDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 00:00:00`;
    const endDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 23:59:59`;
    console.log("startedddddddddddddddddddddddddddddddddddddd");
    console.log("====== TIME DEBUG ======");
    console.log("billDate received : " + billDate);
    console.log("startDate         : " + startDate);
    console.log("endDate           : " + endDate);
    console.log("========================");

    if (!routeId || !regionId || !routeNumber || !billId || !userId) {
      console.log("❌ VALIDATION FAILED | Missing one or more required fields");
      return res.status(400).json({ error: "Missing required fields" });
    }

    console.log(`--- DEBUG: decrementInStocks | Route: ${routeNumber} | User: ${userId} ---`);

    const futures = await Promise.all([

      // Q0: STOCKS doc IS updated repeatedly, so we still need "latest version"
      // logic here — but scoped to ONE document_id, so ORDER BY + LIMIT 1 on
      // the raw changelog is cheap (no whole-table window function needed).
      runQuery(
        "Q0 STOCKS",
        `SELECT data FROM ${T("STOCKS", "STOCKS_raw_changelog")}
         WHERE document_id = @routeId AND operation != 'DELETE'
         ORDER BY timestamp DESC
         LIMIT 1`,
        { routeId }
      ),

      // Query 1: Loaded transfers
      runQueryParsed(
        "Q1 STOCK_TRANSFER Loaded",
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
           AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
        { routeNumber, regionId, startDate, endDate }
      ),

      // Query 2: Unloaded transfers
      runQueryParsed(
        "Q2 STOCK_TRANSFER Unloaded",
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'UNLOADED'
           AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
        { routeNumber, regionId, startDate, endDate }
      ),

      // Query 3: Sent transfers (ROUTE_ID array-contains routeId)
      runQueryParsed(
        "Q3 STOCK_TRANSFER Sent", 
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_ID')) AS rid WHERE rid = @routeId)
           AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
           AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
           AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
        { routeId, regionId, startDate, endDate }
      ),

      // Query 4: Bills for today
      runQueryParsed(
        "Q4 STOCK_TRANSFER BillsToday",
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId
           AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations1)
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, designations1: ["SALESMAN", "DRIVER", "CUSTOMER CARE","SERVICE TECHNICIAN"], startDate, endDate },
        { designations1: ["STRING"] }
      ),

      // Query 5: Aggregate filled bottle sales
      runAggregate(
        "Q5 SUM FILLED_FIVE_GALLON_BOTTLE (sold)",
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
         FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, designations2: ["SALESMAN", "DRIVER", "CUSTOMER CARE"], startDate, endDate },
        { designations2: ["STRING"] }
      ),

      // Query 6: Aggregate return bottles
      runAggregate(
        "Q6 SUM RETURN_BOTTLES",
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.RETURN_BOTTLES') AS FLOAT64)) AS returnSum
         FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, designations2: ["SALESMAN", "DRIVER", "CUSTOMER CARE"], startDate, endDate },
        { designations2: ["STRING"] }
      ),

      // Query 7: Aggregate MARK_DAMAGE filled
      // runAggregate(
      //   "Q7 SUM MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE",
      //   `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
      //    FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
      //    WHERE operation != 'DELETE'
      //      AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
      //      AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn WHERE rn = @routeNumber)
      //      AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
      //   { regionId, routeNumber, startDate, endDate }
      // ),
runAggregate(
  "Q7 SUM MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE",
  `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
   FROM (
     SELECT data, document_id, operation,
       ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
     FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
   )
   WHERE rn = 1 AND operation != 'DELETE'
   AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
   AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
   AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
  { regionId, routeNumber, startDate, endDate }
),
      // Query 8: Aggregate MARK_DAMAGE empty
      // runAggregate(
      //   "Q8 SUM MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE",
      //   `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
      //    FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
      //    WHERE operation != 'DELETE'
      //      AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
      //      AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn WHERE rn = @routeNumber)
      //      AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
      //   { regionId, routeNumber, startDate, endDate }
      // ),
runAggregate(
  "Q8 SUM MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE",
  `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
   FROM (
     SELECT data, document_id, operation,
       ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
     FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
   )
   WHERE rn = 1 AND operation != 'DELETE'
   AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
   AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
   AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
  { regionId, routeNumber, startDate, endDate }
),
      // Query 9: Aggregate FOC_BOTTLES
      runAggregate(
        "Q9 SUM FOC_BOTTLES",
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FOC_BOTTLES') AS FLOAT64)) AS focSum
         FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, designations2: ["SALESMAN", "DRIVER", "CUSTOMER CARE"], startDate, endDate },
        { designations2: ["STRING"] }
      ),

      // Query 10: Aggregate M_FOC_BOTTLES
      runAggregate(
        "Q10 SUM M_FOC_BOTTLES",
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.M_FOC_BOTTLES') AS FLOAT64)) AS mfocSum
         FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, designations2: ["SALESMAN", "DRIVER", "CUSTOMER CARE"], startDate, endDate },
        { designations2: ["STRING"] }
      ),

      // Query 11: Coupon transfers LOADING
      runQueryParsed(
        "Q11 STOCK_TRANSFER Coupon LOADING",
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'COUPON_TRANSFER'
           AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
           AND JSON_VALUE(data, '$.TYPE') = 'LOADING'`,
        { userId }
      ),

      // Query 12: BILLS coupon book
      runQueryParsed(
        "Q12 BILLS Coupon Book",
        `SELECT data FROM ${T("BILLS", "BILLS_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.ADDED_BY_ID') = @userId AND JSON_VALUE(data, '$.COUPON_BOOK') = 'YES'`,
        { userId }
      ),

      // Query 13: BILLS SERVICE_RETURN
      runQueryParsed(
        "Q13 BILLS SERVICE_RETURN",
        `SELECT data FROM ${T("BILLS", "BILLS_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'SERVICE_RETURN'
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, startDate, endDate }
      ),

      // Query 14: Aggregate EXTRA_APPROVED_FOC_COUNT
      runAggregate(
        "Q14 SUM EXTRA_APPROVED_FOC_COUNT",
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS FLOAT64)) AS extraFocSum
         FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           AND JSON_VALUE(data, '$.IS_EXTRA_APPROVED_FOC_BILL') = 'YES'
           AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { regionId, routeNumber, startDate, endDate }
      ),

      // Query 15: Coupon transfers UNLOADING
      runQueryParsed(
        "Q15 STOCK_TRANSFER Coupon UNLOADING",
        `SELECT data FROM ${T("STOCK_TRANSFER", "STOCK_TRANSFER_raw_changelog")}
         WHERE operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
           AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'COUPON_TRANSFER'
           AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
           AND JSON_VALUE(data, '$.TYPE') = 'UNLOADING'`,
        { userId }
      ),
    ]);

    // stockDoc handled specially (rows array, not aggregate row) — futures[0] is rows[]
    const stockRows = futures[0];
    const transferQueryRows = futures[1];
    const unloadedTransferQueryRows = futures[2];
    const sentTransferQueryRows = futures[3];
    const billsSnapshotRows = futures[4];
    const filledBottleAgg = futures[5];
    const returnAgg = futures[6];
    const damageFilledAgg = futures[7];
    const damageEmptyAgg = futures[8];
    const focBottleAgg = futures[9];
    const mfocBottleAgg = futures[10];
    const couponTransferRows = futures[11];
    const couponBillRows = futures[12];
    const serviceReturnRows = futures[13];
    const totalFocDeductionAgg = futures[14];
    const couponUnloadingRows = futures[15];

    console.log("==================DEBUG COUPON QUERIES==================");
    console.log("userId: " + userId);
    console.log("Coupon Transfer Docs Count: " + couponTransferRows.length);
    console.log("Coupon Bill Docs Count: " + couponBillRows.length);
    console.log("========================================================");

    if (!stockRows || stockRows.length === 0) {
      console.log("Stock document not found for route: " + routeId);
      return res.status(200).json({ message: "Stock document not found for route: " + routeId });
    }


    const stockData = safeParse(stockRows[0]["data"]) ?? {};

    console.log("================== Q0 STOCKS | FULL DOC DATA (routeId=" + routeId + ") ==================");
    console.log(JSON.stringify(stockData, null, 2));
    console.log("=============================================================================");

    const filledFiveGallonId = stockData["FILLED_FIVE_GALLON_BOTTLE_ID"] ?? "";
    const emptyFiveGallonId = stockData["EMPTY_FIVE_GALLON_BOTTLE_ID"] ?? "";


    console.log("FILLED_FIVE_GALLON_BOTTLE_ID (from STOCKS doc) : " + filledFiveGallonId);
    console.log("EMPTY_FIVE_GALLON_BOTTLE_ID  (from STOCKS doc) : " + emptyFiveGallonId);
    console.log("Current FILLED_FIVE_GALLON_BOTTLE_STOCK (STOCKS doc, before update) : " + (stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));
    console.log("Current EMPTY_FIVE_GALLON_BOTTLE_STOCK  (STOCKS doc, before update) : " + (stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));

    if (filledFiveGallonId === "" || emptyFiveGallonId === "") {
      console.log("Filled ID: " + filledFiveGallonId + ", Empty ID: " + emptyFiveGallonId);
      return res.status(200).json({ message: "Filled or Empty ID missing" });
    }

    let productStockMap = {};
    let totalFilledGallonStock = 0;
    let totalEmptyGallonStock = 0;

    for (const data of transferQueryRows) {
      totalFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
      totalEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

      const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
      if (Array.isArray(otherProducts)) {
        for (const productData of otherProducts) {
          const productId = productData["productId"] ?? "";
          const quantity = productData["quantity"] ?? 0;
          if (productId !== "") {
            productStockMap[productId] = (productStockMap[productId] ?? 0) + quantity;
          }
        }
      }
    }

    // Process unloaded transfers
    let unloadedProductStockMap = {};
    let totalUnloadedFilledGallonStock = 0;
    let totalUnloadedEmptyGallonStock = 0;

    for (const data of unloadedTransferQueryRows) {
      totalUnloadedFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
      totalUnloadedEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

      const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
      if (Array.isArray(otherProducts)) {
        for (const productData of otherProducts) {
          const productId = productData["productId"] ?? "";
          const quantity = productData["quantity"] ?? 0;
          if (productId !== "") {
            unloadedProductStockMap[productId] = (unloadedProductStockMap[productId] ?? 0) + quantity;
          }
        }
      }
    }

    let sentProductStockMap = {};
    let totalSentFilledGallonStock = 0;
    let totalSentEmptyGallonStock = 0;

    for (const data of sentTransferQueryRows) {
      totalSentFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
      totalSentEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

      const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
      if (Array.isArray(otherProducts)) {
        for (const productData of otherProducts) {
          const productId = productData["productId"] ?? "";
          const quantity = productData["quantity"] ?? 0;
          if (productId !== "") {
            sentProductStockMap[productId] = (sentProductStockMap[productId] ?? 0) + quantity;
          }
        }
      }
    }

    // Coupon Approved
    let couponApprovedMap = {};
    for (const data of couponTransferRows) {
      const coupons = safeParse(data["COUPONS"]);
      if (Array.isArray(coupons)) {
        for (const coupon of coupons) {
          const couponId = coupon["couponId"] ?? "";
          const quantity = coupon["quantity"] ?? 0;
          if (couponId !== "") {
            couponApprovedMap[couponId] = (couponApprovedMap[couponId] ?? 0) + quantity;
          }
        }
      }
    }

    // Coupon Unloading
    let couponUnloadingMap = {};
    for (const data of couponUnloadingRows) {
      const coupons = safeParse(data["COUPONS"]);
      if (Array.isArray(coupons)) {
        for (const coupon of coupons) {
          const couponId = coupon["couponId"] ?? "";
          const quantity = coupon["quantity"] ?? 0;
          if (couponId !== "") {
            couponUnloadingMap[couponId] = (couponUnloadingMap[couponId] ?? 0) + quantity;
          }
        }
      }
    }

    // Coupon Sold
    let couponSoldMap = {};
    for (const data of couponBillRows) {
      const couponsMap = safeParse(data["COUPON_DATA"]);
      if (couponsMap) {
        for (const couponData of Object.values(couponsMap)) {
          const couponId = couponData["COUPON_ID"] ?? "";
          let quantity = 0;
          if (typeof couponData["QUANTITY"] === "number") quantity = Math.trunc(couponData["QUANTITY"]);
          if (couponId !== "" && quantity > 0) {
            couponSoldMap[couponId] = (couponSoldMap[couponId] ?? 0) + quantity;
          }
        }
      }
    }
// ===== COUPON DEBUG START =====
console.log("================== COUPON SECTION DEBUG ==================");
console.log("userId used for coupon queries : " + userId);

console.log("--- Q11 LOADING (couponTransferRows) ---");
console.log("Loading docs count : " + couponTransferRows.length);
couponTransferRows.forEach((d, i) => {
  console.log(`  LOAD Doc ${i+1} | DocID-ish: ${d.DOCUMENT_ID || d.id || "N/A"} | COUPONS: ${JSON.stringify(d.COUPONS)}`);
});

console.log("--- Q15 UNLOADING (couponUnloadingRows) ---");
console.log("Unloading docs count : " + couponUnloadingRows.length);
couponUnloadingRows.forEach((d, i) => {
  console.log(`  UNLOAD Doc ${i+1} | DocID-ish: ${d.DOCUMENT_ID || d.id || "N/A"} | COUPONS: ${JSON.stringify(d.COUPONS)}`);
});

console.log("--- Q12 SOLD (couponBillRows) ---");
console.log("Sold bills count : " + couponBillRows.length);
couponBillRows.forEach((d, i) => {
  console.log(`  SOLD Bill ${i+1} | DocID-ish: ${d.DOCUMENT_ID || d.id || "N/A"} | COUPON_DATA: ${JSON.stringify(d.COUPON_DATA)}`);
});

console.log("--- MAP TOTALS ---");
console.log("couponApprovedMap  : " + JSON.stringify(couponApprovedMap));
console.log("couponUnloadingMap : " + JSON.stringify(couponUnloadingMap));
console.log("couponSoldMap      : " + JSON.stringify(couponSoldMap));
console.log("==========================================================");
    const actualFilledGallonStock = totalFilledGallonStock - totalUnloadedFilledGallonStock - totalSentFilledGallonStock;
    const actualEmptyGallonStock = totalEmptyGallonStock - totalUnloadedEmptyGallonStock - totalSentEmptyGallonStock;

    console.log("filled.................." + totalFilledGallonStock);
    console.log("empty.................." + totalEmptyGallonStock);
    console.log("unloaded filled.................." + totalUnloadedFilledGallonStock);
    console.log("unloaded empty.................." + totalUnloadedEmptyGallonStock);
    console.log("ACTUAL Filled: " + actualFilledGallonStock + ", ACTUAL Empty: " + actualEmptyGallonStock);

    // Aggregated values
    const filledSoldCount = Math.trunc(filledBottleAgg.filledSum ?? 0);
    const returnBottleCount = Math.trunc(returnAgg.returnSum ?? 0);
    const focBottleCount = Math.trunc(focBottleAgg.focSum ?? 0);
    const mfocBottleCount = Math.trunc(mfocBottleAgg.mfocSum ?? 0);
    const filledDamage = Math.trunc(damageFilledAgg.filledSum ?? 0);
    const emptyDamage = Math.trunc(damageEmptyAgg.emptySum ?? 0);
    const totalFocDeduction = Math.trunc(totalFocDeductionAgg.extraFocSum ?? 0);

    console.log("actualFilledGallonStock: " + actualFilledGallonStock);
    console.log("filledSoldCount: " + filledSoldCount);
    console.log("filledDamage: " + filledDamage);
    console.log("focBottleCount: " + focBottleCount);
    console.log("mfocBottleCount: " + mfocBottleCount);

    console.log("============ FILLED STOCK CALCULATION ============");
    console.log("Loaded Filled (from STOCK_TRANSFER LOADED) : " + totalFilledGallonStock);
    console.log("Unloaded Filled (UNLOADED transfers deducted) : " + totalUnloadedFilledGallonStock);
    console.log("Sent Filled (Driver LOADED deducted) : " + totalSentFilledGallonStock);
    console.log("Actual Filled in Truck : " + actualFilledGallonStock + " [= " + totalFilledGallonStock + " - " + totalUnloadedFilledGallonStock + " - " + totalSentFilledGallonStock + "]");
    console.log("--------------------------------------------------");
    console.log("Filled Sold today (FILLED_FIVE_GALLON_BOTTLE) : " + filledSoldCount);
    console.log("Filled Damaged today (MARK_DAMAGE filled) : " + filledDamage);
    console.log("FOC Bottles today : " + focBottleCount);
    console.log("MFOC Bottles today : " + mfocBottleCount);
    console.log("Total Deductions from Filled : " + (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount));
    console.log("FINAL updatedFilledStock : " + actualFilledGallonStock + " - " + (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount));
    console.log("==================================================");

    const updatedFilledStock = actualFilledGallonStock - (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount);

    console.log("updatedFilledStock: " + updatedFilledStock);
    console.log("mfocBottleCount - FOC " + focBottleCount + " " + (customerData?.extraRequestedCount ?? 0) + " KRKNF " + updatedFilledStock);

    console.log("MFOC FOC " + (customerData?.extraRequestedMFOCCount ?? 0) + " " + totalFocDeduction + " actualEmptyGallonStock " + actualEmptyGallonStock + " returnBottleCount " + returnBottleCount + " emptyDamage " + emptyDamage + " mFOC " + mfocBottleCount);

    console.log("============ EMPTY STOCK CALCULATION ============");
    console.log("Loaded Empty (from STOCK_TRANSFER LOADED) : " + totalEmptyGallonStock);
    console.log("Unloaded Empty (UNLOADED transfers deducted) : " + totalUnloadedEmptyGallonStock);
    console.log("Sent Empty (Driver LOADED deducted) : " + totalSentEmptyGallonStock);
    console.log("Actual Empty in Truck : " + actualEmptyGallonStock);
    console.log("Return Bottles collected today : " + returnBottleCount);
    console.log("Empty Damaged today (MARK_DAMAGE empty) : " + emptyDamage);
    console.log("Return after damage deduction : " + (returnBottleCount - emptyDamage));
    console.log("Total FOC Deduction (EXTRA_APPROVED_FOC_COUNT) : " + totalFocDeduction);
    console.log("FINAL updatedEmptyStock : " + (actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction));
    console.log("==================================================");

    const updatedEmptyStock = actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction;

    // ⭐ LOG — clear before/after summary for the two main bottle types
    console.log("================== FILLED / EMPTY STOCK SUMMARY ==================");
    console.log(`FILLED_FIVE_GALLON_BOTTLE_ID=${filledFiveGallonId} | BEFORE=${stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedFilledStock)=${updatedFilledStock}`);
    console.log(`EMPTY_FIVE_GALLON_BOTTLE_ID =${emptyFiveGallonId} | BEFORE=${stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedEmptyStock)=${updatedEmptyStock}`);
    console.log("====================================================================");

    // Bill products processing (IDENTICAL LOGIC)
    let allBillProducts = {};
    let productSalesMap = {};
    let couponPlusCoolerQuantity = 0;

    for (const data of billsSnapshotRows) {
      const productsMap = safeParse(data["PRODUCTS"]);
      if (productsMap) {
        for (const [key, productData] of Object.entries(productsMap)) {
          const productId = productData["PRODUCT_ID"] ?? "";
          const returnProductId = productData["RETURN_PRODUCT_ID"] ?? "";
          const agreementType = productData["AGREEMENT_TYPE"] ?? "";
          let quantity = 0;
          if (typeof productData["QUANTITY"] === "number") quantity += Math.trunc(productData["QUANTITY"]);
          if (typeof productData["FOC"] === "number") quantity += Math.trunc(productData["FOC"]);

          if (productId !== "" && agreementType !== "") {
            let targetProductId = productId;
            if ((agreementType === "RETURN" || agreementType === "CANCEL" || agreementType === "WITH_TECHNICIAN") && returnProductId !== "") {
              targetProductId = returnProductId;
            }
            allBillProducts[targetProductId] = agreementType;

            const currentSales = productSalesMap[targetProductId] ?? 0;
            if (agreementType === "RETURN" || agreementType === "CANCEL") {
              productSalesMap[targetProductId] = currentSales - quantity;
            } else if (agreementType === "WITH_TECHNICIAN") {
              productSalesMap[targetProductId] = currentSales + quantity;
            } else {
              productSalesMap[targetProductId] = currentSales + quantity;
            }
          }
        }
      }

      const couponsMap = safeParse(data["COUPON_DATA"]);
      if (couponsMap) {
        for (const couponData of Object.values(couponsMap)) {
          const name = couponData["NAME"] ?? "";
          let quantity = 0;
          if (typeof couponData["QUANTITY"] === "number") quantity = Math.trunc(couponData["QUANTITY"]);
          if (name.includes("J Coupon- 28+Cooler") || name.includes("U Coupon Cooler - 11")) {
            couponPlusCoolerQuantity += quantity;
          }
        }
      }
    }

    // Service Return
    let serviceReturnProductMap = {};
    for (const data of serviceReturnRows) {
      const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
      if (Array.isArray(otherProducts)) {
        for (const productData of otherProducts) {
          const productId = productData["productId"] ?? "";
          const quantity = productData["quantity"] ?? 0;
          if (productId !== "") {
            allBillProducts[productId] = "SERVICE_RETURN";
            serviceReturnProductMap[productId] = (serviceReturnProductMap[productId] ?? 0) + quantity;
          }
        }
      }
    }

    const allProductIds = new Set([
      ...Object.keys(productStockMap),
      ...Object.keys(allBillProducts),
      ...Object.keys(serviceReturnProductMap),
    ]);


    console.log("================== PRODUCTS TO UPDATE (SUB-COLLECTION EQUIVALENT) ==================");
    console.log("Total distinct PRODUCT_IDs (excluding filled/empty gallon) : " + allProductIds.size);
    console.log("PRODUCT_IDs list : " + JSON.stringify(Array.from(allProductIds)));
    console.log("=======================================================================================");

    console.log("WRITE START | decrementInStock | Preparing BigQuery writes...");

    const routeProductsRows = [];
    routeProductsRows.push({ productId: filledFiveGallonId, stock: updatedFilledStock });
    routeProductsRows.push({ productId: emptyFiveGallonId, stock: updatedEmptyStock });

    console.log("---------------------------------------------------------------------------------------------");
    console.log("PRODUCT_ID           | LOADED | UNLOADED | SENT | SERVICE_RETURN | ACTUAL_TRANSFER | SOLD | FINAL_STOCK");
    console.log("---------------------------------------------------------------------------------------------");

    for (const productId of allProductIds) {
      const totalLoadedQuantity = productStockMap[productId] ?? 0;
      const totalUnloadedQuantity = unloadedProductStockMap[productId] ?? 0;
      const totalSentQuantity = sentProductStockMap[productId] ?? 0;
      const serviceReturnQuantity = serviceReturnProductMap[productId] ?? 0;

      const actualTransferQuantity = totalLoadedQuantity - totalUnloadedQuantity - totalSentQuantity + serviceReturnQuantity;
      const totalSoldQuantity = productSalesMap[productId] ?? 0;
      const remainingStock = actualTransferQuantity - totalSoldQuantity;

      routeProductsRows.push({ productId, stock: remainingStock });


      console.log(
        `${productId} | LOADED=${totalLoadedQuantity} | UNLOADED=${totalUnloadedQuantity} | SENT=${totalSentQuantity} | SERVICE_RETURN=${serviceReturnQuantity} | ACTUAL_TRANSFER=${actualTransferQuantity} | SOLD=${totalSoldQuantity} | FINAL_STOCK=${remainingStock}`
      );

      console.log(`WRITE QUEUED | STOCKS_PRODUCTS DOC_ID=${routeId} PRODUCT_ID=${productId} | STOCK=${remainingStock}`);
    }
    console.log("---------------------------------------------------------------------------------------------");

    const couponRows = [];
    const allCouponIds = new Set([
  ...Object.keys(couponApprovedMap),
  ...Object.keys(couponUnloadingMap),
  ...Object.keys(couponSoldMap),
]);
console.log("================== COUPON FINAL CALCULATION ==================");
console.log("All couponIds found : " + JSON.stringify([...allCouponIds]));
  for (const couponId of allCouponIds) {
  const approvedQty = couponApprovedMap[couponId] ?? 0;
  const unloadingQty = couponUnloadingMap[couponId] ?? 0;
  const soldQty = couponSoldMap[couponId] ?? 0;
  const finalCouponStock = approvedQty - unloadingQty - soldQty;
  couponRows.push({ productId: couponId, stock: finalCouponStock });
 console.log(
    `COUPON_ID=${couponId} | LOADED(Approved)=${approvedQty} | UNLOADED=${unloadingQty} | SOLD=${soldQty} | FINAL_STOCK=${finalCouponStock}`
  );

  console.log(`🎫 COUPON WRITE | DOC_ID(userId)=${userId} | PRODUCT_ID=${couponId} | Loaded=${approvedQty} | Unloaded=${unloadingQty} | Sold=${soldQty} | FINAL=${finalCouponStock}`);
}

console.log("couponRows to write : " + JSON.stringify(couponRows));
console.log("==============================================================");

    console.log("================== WRITE SUMMARY (BEFORE COMMIT) ==================");
    console.log("routeProductsRows count (route/filled/empty/products) : " + routeProductsRows.length);
    console.log("couponRows count (coupon stock, keyed by userId)       : " + couponRows.length);
    console.log("routeProductsRows full payload : " + JSON.stringify(routeProductsRows));
    console.log("couponRows full payload        : " + JSON.stringify(couponRows));
    console.log("======================================================================");

    const writeScript = `
      BEGIN TRANSACTION;

      MERGE ${T("STOCKS", "STOCKS_PRODUCTS")} T
      USING (SELECT * FROM UNNEST(@routeProductsRows)) S
      ON T.DOC_ID = @routeId AND T.PRODUCT_ID = S.productId
      WHEN MATCHED THEN UPDATE SET STOCK = S.stock
      WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@routeId, S.productId, S.stock);

      -- NOTE: We are NOT running "UPDATE STOCKS_raw_latest SET ..." here.
      -- STOCKS_raw_changelog is auto-generated/synced FROM Firestore (its only
      -- columns are document_name, document_id, timestamp, event_id,
      -- operation, data, old_data — there is no FILLED_FIVE_GALLON_BOTTLE_STOCK
      -- column to update, and writing into a sync-managed table would not
      -- flow back into Firestore anyway). The updated filled/empty stock
      -- values are already written above as rows in STOCKS_PRODUCTS
      -- (productId = filledFiveGallonId / emptyFiveGallonId), same as before.
      -- If the FILLED_FIVE_GALLON_BOTTLE_STOCK / EMPTY_FIVE_GALLON_BOTTLE_STOCK
      -- fields on the STOCKS document itself must also be updated, that write
      -- should still go to Firestore directly (db.collection("STOCKS").doc(routeId).set(...)),
      -- exactly like your original Firestore code did.

      ${
        couponRows.length > 0
          ? `MERGE ${T("STOCKS", "STOCKS_PRODUCTS")} T
      USING (SELECT * FROM UNNEST(@couponRows)) S
      ON T.DOC_ID = @userId AND T.PRODUCT_ID = S.productId
      WHEN MATCHED THEN UPDATE SET STOCK = S.stock
      WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@userId, S.productId, S.stock);`
          : "-- no coupon rows to write"
      }

      COMMIT TRANSACTION;
    `;

      try {
      let bqWriteSuccess = false;
      let lastError = null;
      const maxRetries = 5;

      for (let attempt = 1; attempt <= maxRetries && !bqWriteSuccess; attempt++) {
        try {
          await bigquery.query({
            query: writeScript,
            params: {
              routeProductsRows,
              couponRows: couponRows.length > 0 ? couponRows : [{ productId: "", stock: 0 }],
              routeId,
              userId,
              updatedFilledStock,
              updatedEmptyStock,
            },
            types: {
              routeProductsRows: [{ productId: "STRING", stock: "NUMERIC" }],
              couponRows: [{ productId: "STRING", stock: "NUMERIC" }],
            },
            useLegacySql: false,
          });
          bqWriteSuccess = true;
          console.log(`WRITE SUCCESS | decrementInStock | attempt=${attempt} | STOCKS_PRODUCTS + STOCKS write committed`);
        } catch (err) {
          lastError = err;
          const isConcurrencyError = err.message && err.message.includes("concurrent update");
          console.error(`WRITE ATTEMPT FAILED | attempt=${attempt}/${maxRetries} | isConcurrencyError=${isConcurrencyError} | Error: ${err.message}`);

          if (!isConcurrencyError) {
            throw err;
          }
          if (attempt < maxRetries) {
            const delayMs = 300 * attempt + Math.floor(Math.random() * 200);
            console.log(`RETRYING BQ WRITE | waiting ${delayMs}ms before attempt ${attempt + 1}`);
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
      }

      if (!bqWriteSuccess) {
        throw lastError;
      }

      console.log("WRITE SUCCESS | decrementInStock | STOCKS_PRODUCTS + STOCKS write committed");

      try {
  // Section 1 — STOCKS doc direct fields
  await db.collection("STOCKS").doc(routeId).set(
    {
      FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedFilledStock,
      EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock,
    },
    { merge: true }
  );
  console.log(`FIRESTORE WRITE SUCCESS | STOCKS/${routeId} | FILLED_FIVE_GALLON_BOTTLE_STOCK=${updatedFilledStock} | EMPTY_FIVE_GALLON_BOTTLE_STOCK=${updatedEmptyStock}`);

  // Section 2 — PRODUCTS subcollection mirror
  const fsBatch = db.batch();
  const stockRef = db.collection("STOCKS").doc(routeId);

  for (const row of routeProductsRows) {
    fsBatch.set(
      stockRef.collection("PRODUCTS").doc(row.productId),
      { STOCK: row.stock },
      { merge: true }
    );
  }

  for (const row of couponRows) {
    fsBatch.set(
      db.collection("STOCKS").doc(userId).collection("PRODUCTS").doc(row.productId),
      { STOCK: row.stock },
      { merge: true }
    );
  }

  await fsBatch.commit();

  console.log(`FIRESTORE PRODUCTS SUBCOLLECTION WRITE SUCCESS | STOCKS/${routeId}/PRODUCTS | ${routeProductsRows.length} docs updated`);
  if (couponRows.length > 0) {
    console.log(`FIRESTORE PRODUCTS SUBCOLLECTION WRITE SUCCESS | STOCKS/${userId}/PRODUCTS | ${couponRows.length} coupon docs updated`);
  }
} catch (fsError) {
  console.error(`FIRESTORE MIRROR WRITE ERROR | STOCKS/${routeId} | Error: ${fsError.message}`);
  // Not throwing here — BigQuery write already succeeded.
}

      // ⭐ LOG — final confirmation summary after successful commit
      console.log("================== WRITE CONFIRMATION (AFTER COMMIT) ==================");
      console.log(`DOC_ID (route)   : ${routeId} | Rows written for this DOC_ID : ${routeProductsRows.length}`);
      if (couponRows.length > 0) {
        console.log(`DOC_ID (userId)  : ${userId} | Coupon rows written for this DOC_ID : ${couponRows.length}`);
      } else {
        console.log(`DOC_ID (userId)  : ${userId} | No coupon rows to write`);
      }
      console.log("=========================================================================");
    } catch (writeError) {
      console.error(`WRITE ERROR | decrementInStock | write transaction failed | Error: ${writeError.message}`);
      throw writeError;
    }

    console.log("--- Stock Decrement Successfully Completed ---");

    return res.status(200).json({
      success: true,
      message: "Stock decremented successfully",
      data: { updatedFilledStock, updatedEmptyStock },
    });
  } catch (e) {
    console.error("Error while decrementing stock: " + e);
    return res.status(500).json({ error: e.message });
  }
};