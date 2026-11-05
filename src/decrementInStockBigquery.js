const admin = require("./firebase");
const db = admin.firestore();

const { BigQuery } = require("@google-cloud/bigquery");
const bigquery = new BigQuery();

const BQ_PROJECT = "riviere-a1ff4";
const T = (dataset, table) => `\`${BQ_PROJECT}.${dataset}.${table}\``;

// true  = only read + calculate + log. NO write to STOCKS_PRODUCTS / Firestore.
// false = same writes as original code.
const DRY_RUN = false;

// !! Staff coupon-stock collection (Firestore -> BigQuery extension table: coupon_stocks_raw_changelog).
// !! CHECK the dataset name in BigQuery Explorer: riviere-a1ff4.COUPON_STOCKS.coupon_stocks_raw_changelog
const COUPON_DATASET = "COUPON_STOCKS";

// REAL tables. STOCK_TRANSFER / BILLS / MARK_DAMAGE are partitioned by DATE(timestamp).
const TBL_NAME = {
  STOCKS: "STOCKS_raw_changelog",
  ST: "STOCK_TRANSFER_raw_changelog",
  BILLS: "BILLS_raw_changelog",
  MD: "MARK_DAMAGE_raw_changelog",
  CPN: "coupon_stocks_raw_changelog",
};
const TBL = {
  STOCKS: T("STOCKS", TBL_NAME.STOCKS),
  ST: T("STOCK_TRANSFER", TBL_NAME.ST),
  BILLS: T("BILLS", TBL_NAME.BILLS),
  MD: T("MARK_DAMAGE", TBL_NAME.MD),
  CPN: T(COUPON_DATASET, TBL_NAME.CPN),
};

const MB = 1024 * 1024;

// Runners built per request so scanLog is not shared between parallel requests.
function makeRunners(scanLog) {
  async function runQuery(label, tableName, sql, params, types) {
    try {
      console.log(`READ START | ${label} | ${tableName}`);
      const [job] = await bigquery.createQueryJob({ query: sql, params, types, useLegacySql: false, useQueryCache: false });
      const [rows] = await job.getQueryResults();
      const [meta] = await job.getMetadata();

      const scannedBytes = Number(meta?.statistics?.totalBytesProcessed ?? 0);
      const fetchedBytes = Buffer.byteLength(JSON.stringify(rows));
      const cacheHit = meta?.statistics?.query?.cacheHit === true;

      scanLog.push({ label, tableName, scannedBytes, fetchedBytes, rows: rows.length, cacheHit });

      console.log(
        `READ SUCCESS | ${label} | ${tableName} | scanned=${(scannedBytes / MB).toFixed(3)} MB | fetched=${(fetchedBytes / MB).toFixed(3)} MB | rows=${rows.length}${cacheHit ? " | CACHE HIT" : ""}`
      );
      return rows;
    } catch (err) {
      console.error(`READ ERROR | ${label} | ${tableName} | Error: ${err.message}`);
      throw err;
    }
  }

  async function runAggregate(label, tableName, sql, params, types) {
    const rows = await runQuery(label, tableName, sql, params, types);
    return rows[0] ?? {};
  }

  async function runQueryParsed(label, tableName, sql, params, types) {
    const rows = await runQuery(label, tableName, sql, params, types);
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

  return { runQuery, runAggregate, runQueryParsed };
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

module.exports = async function decrementInStockBigquery(req, res) {
  console.log("🔥 API HIT decrementInStockBigquery v6 (STOCK_TRANSFER merged into ONE query, same logic)");
  try {
    const { routeId, regionId, routeNumber, billId, userId, customerData, billDate } = req.body;

    console.log("================== REQUEST IDENTIFIERS ==================");
    console.log("routeId : " + routeId);
    console.log("regionId : " + regionId);
    console.log("routeNumber : " + routeNumber);
    console.log("billId : " + billId);
    console.log("userId : " + userId);
    console.log("billDate(raw): " + billDate);
    console.log("DRY_RUN : " + DRY_RUN);
    console.log("=========================================================");

    const pad = (n) => String(n).padStart(2, "0");
    const uaeNow = billDate ? new Date(billDate) : new Date(new Date().getTime() + 4 * 60 * 60 * 1000);
    const dayStr = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())}`;
    const startDate = `${dayStr} 00:00:00`;
    const endDate = `${dayStr} 23:59:59`;
    // partFrom = (day - 1) at 00:00 UTC. Real tables are partitioned by DATE(timestamp) (UTC).
    // UAE is UTC+4, so a bill made just after UAE midnight lands in the previous UTC day.
    const prevDay = new Date(Date.UTC(uaeNow.getUTCFullYear(), uaeNow.getUTCMonth(), uaeNow.getUTCDate()) - 24 * 60 * 60 * 1000);
    const partFrom = `${prevDay.getUTCFullYear()}-${pad(prevDay.getUTCMonth() + 1)}-${pad(prevDay.getUTCDate())}`;

    console.log("====== TIME DEBUG ======");
    console.log("billDate received : " + billDate);
    console.log("startDate : " + startDate);
    console.log("endDate : " + endDate);
    console.log("partFrom (partition filter timestamp >=) : " + partFrom);
    console.log("========================");

    if (!routeId || !regionId || !routeNumber || !billId || !userId) {
      console.log("❌ VALIDATION FAILED | Missing one or more required fields");
      return res.status(400).json({ error: "Missing required fields" });
    }

    console.log(`--- DEBUG: decrementInStockBigquery | Route: ${routeNumber} | User: ${userId} ---`);

    const scanLog = [];
    const { runQuery, runAggregate, runQueryParsed } = makeRunners(scanLog);

    const [
      stockRows,              // Q0
      stRows,                 // Q1 MERGED  (old Q1,Q2,Q3,Q4,Q5,Q6,Q9,Q10,Q14 -> ONE scan of STOCK_TRANSFER)
      damageFilledAgg,        // Q7
      damageEmptyAgg,         // Q8
      couponDocRows,          // Q11
      serviceReturnRows,      // Q13
    ] = await Promise.all([
      // Q0: read the ONE STOCKS document straight from Firestore (no BigQuery scan, always latest).
      (async () => {
        console.log("READ START | Q0 STOCKS | FIRESTORE STOCKS/" + routeId);
        const snap = await db.collection("STOCKS").doc(routeId).get();
        const docData = snap.exists ? snap.data() : null;
        const fetchedBytes = Buffer.byteLength(JSON.stringify(docData ?? {}));
        scanLog.push({ label: "Q0 STOCKS", tableName: "FIRESTORE STOCKS/doc", scannedBytes: 0, fetchedBytes, rows: snap.exists ? 1 : 0, cacheHit: false });
        console.log(`READ SUCCESS | Q0 STOCKS | FIRESTORE STOCKS/${routeId} | scanned=0.000 MB | fetched=${(fetchedBytes / MB).toFixed(3)} MB | rows=${snap.exists ? 1 : 0}`);
        return snap.exists ? [{ data: docData }] : [];
      })(),

      // Q1 MERGED: ONE read of STOCK_TRANSFER (replaces old Q1, Q2, Q3, Q4, Q5, Q6, Q9, Q10, Q14).
      // It returns every row that ANY of the old 9 queries could have returned (union of their filters).
      // The exact per-query filters are re-applied in JS below, so results are identical.
      //   - REGION_ID filter : present in all 9 old queries
      //   - route filter     : TRANSFER_TO_ROUTE_NUMBER (Q1,Q2) OR ROUTE_NUMBER (Q4,Q5,Q6,Q9,Q10,Q14) OR ROUTE_ID array (Q3)
      runQueryParsed(
        "Q1 STOCK_TRANSFER MERGED (old Q1-Q6,Q9,Q10,Q14)",
        TBL_NAME.ST,
        `SELECT data FROM ${TBL.ST}
         WHERE timestamp >= TIMESTAMP(@partFrom)
         AND operation != 'DELETE'
         AND JSON_VALUE(data, '$.REGION_ID') = @regionId
         AND (
           JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
           OR JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
           OR EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_ID')) AS rid WHERE rid = @routeId)
         )`,
        { partFrom, regionId, routeNumber, routeId }
      ),

      // Q7: MARK_DAMAGE filled (latest version per doc; partition filter pushed INSIDE subquery so no full scan)
      runAggregate(
        "Q7 SUM MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE",
        TBL_NAME.MD,
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
         FROM (
           SELECT data, document_id, operation,
           ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
           FROM ${TBL.MD}
           WHERE timestamp >= TIMESTAMP(@partFrom)
         )
         WHERE rn = 1 AND operation != 'DELETE'
         AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
         AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
         AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
        { partFrom, regionId, routeNumber, startDate, endDate }
      ),

      // Q8: MARK_DAMAGE empty
      runAggregate(
        "Q8 SUM MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE",
        TBL_NAME.MD,
        `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
         FROM (
           SELECT data, document_id, operation,
           ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
           FROM ${TBL.MD}
           WHERE timestamp >= TIMESTAMP(@partFrom)
         )
         WHERE rn = 1 AND operation != 'DELETE'
         AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
         AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
         AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
        { partFrom, regionId, routeNumber, startDate, endDate }
      ),

      // Q11: staff coupon-stock document (replaces old Q11 / Q12 / Q15).
      //   step 1 -> latest doc of this staff for TODAY (STOCK_DATE = today) from today's partition only
      //   step 2 -> only if none today: latest doc of this staff (cluster on TRANSFER_TO_STAFF_ID)
      // NULL-safe: newest rows are not filled by the extension (column NULL) so they must still be read.
      (async () => {
        const todayRows = await runQueryParsed(
          "Q11a COUPON_STOCKS staff doc TODAY",
          TBL_NAME.CPN,
          `SELECT data FROM ${TBL.CPN}
           WHERE timestamp >= TIMESTAMP(@partFrom)
           AND (TRANSFER_TO_STAFF_ID = @userId OR TRANSFER_TO_STAFF_ID IS NULL)
           AND operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
           AND JSON_VALUE(data, '$.STOCK_DATE') = @dayStr
           ORDER BY timestamp DESC
           LIMIT 1`,
          { partFrom, userId, dayStr }
        );
        if (todayRows.length > 0) return todayRows;

        console.log("Q11 | no coupon-stock doc for today -> taking latest doc of this staff");
        return await runQueryParsed(
          "Q11b COUPON_STOCKS staff latest doc",
          TBL_NAME.CPN,
          `SELECT data FROM ${TBL.CPN}
           WHERE (TRANSFER_TO_STAFF_ID = @userId OR TRANSFER_TO_STAFF_ID IS NULL)
           AND operation != 'DELETE'
           AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
           ORDER BY timestamp DESC
           LIMIT 1`,
          { userId }
        );
      })(),

      // Q13: BILLS SERVICE_RETURN
      runQueryParsed(
        "Q13 BILLS SERVICE_RETURN",
        TBL_NAME.BILLS,
        `SELECT data FROM ${TBL.BILLS}
         WHERE timestamp >= TIMESTAMP(@partFrom)
         AND (ROUTE_NUMBER = @routeNumber OR ROUTE_NUMBER IS NULL)
         AND operation != 'DELETE'
         AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
         AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'SERVICE_RETURN'
         AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
        { partFrom, regionId, routeNumber, startDate, endDate }
      ),
    ]);

    // ===== FINAL SCAN SUMMARY (all queries, MB + count + collection name) =====
    const qNum = (l) => Number((l.match(/^Q(\d+)/) || [])[1] ?? 0);
    scanLog.sort((a, b) => qNum(a.label) - qNum(b.label));
    let totScanned = 0, totFetched = 0, totRows = 0;
    console.log("================== QUERY SCAN SUMMARY ==================");
    for (const s of scanLog) {
      totScanned += s.scannedBytes;
      totFetched += s.fetchedBytes;
      totRows += s.rows;
      console.log(
        `${s.label} | ${s.tableName} | scanned=${(s.scannedBytes / MB).toFixed(3)} MB | fetched=${(s.fetchedBytes / MB).toFixed(3)} MB | rows=${s.rows}`
      );
    }
    const perTable = {};
    for (const s of scanLog) {
      perTable[s.tableName] = perTable[s.tableName] || { scanned: 0, fetched: 0, rows: 0, queries: 0 };
      perTable[s.tableName].scanned += s.scannedBytes;
      perTable[s.tableName].fetched += s.fetchedBytes;
      perTable[s.tableName].rows += s.rows;
      perTable[s.tableName].queries += 1;
    }
    console.log("---------- PER COLLECTION TOTAL ----------");
    for (const [name, v] of Object.entries(perTable)) {
      console.log(
        `${name} | queries=${v.queries} | scanned=${(v.scanned / MB).toFixed(3)} MB | fetched=${(v.fetched / MB).toFixed(3)} MB | rows=${v.rows}`
      );
    }
    console.log("------------------------------------------");
    console.log(
      `TOTAL | queries=${scanLog.length} | scanned=${(totScanned / MB).toFixed(3)} MB | fetched=${(totFetched / MB).toFixed(3)} MB | rows=${totRows}`
    );
    console.log("====================================================================");

    // =====================================================================
    // Split the ONE STOCK_TRANSFER result into the same 9 result sets the old
    // queries returned. Each filter below is a 1:1 copy of the old SQL WHERE.
    // BigQuery JSON_VALUE returns a STRING for scalars (NULL for object/array/null),
    // so jv() does the same, and all comparisons are string comparisons like before.
    // =====================================================================
    const rnStr = String(routeNumber);
    const ridStr = String(routeId);
    const regStr = String(regionId);

    const jv = (v) => (v === null || v === undefined || typeof v === "object" ? null : String(v));
    const inDate = (v) => {
      const s = jv(v);
      return s !== null && s >= startDate && s < endDate;
    };
    // SUM(SAFE_CAST(JSON_VALUE(..) AS FLOAT64)) : NULL / non-numeric values are skipped
    const sumField = (rows, key) => {
      let total = 0;
      for (const d of rows) {
        const s = jv(d[key]);
        if (s === null) continue;
        const n = Number(s);
        if (s.trim() !== "" && Number.isFinite(n)) total += n;
      }
      return total;
    };

    // every merged row already has REGION_ID = regionId in SQL; keep the check for safety
    const stAll = stRows.filter((d) => jv(d["REGION_ID"]) === regStr);

    // Old Q1: Loaded transfers
    const transferQueryRows = stAll.filter(
      (d) =>
        jv(d["TRANSFER_TO_ROUTE_NUMBER"]) === rnStr &&
        jv(d["TRANSFER_STATUS"]) === "Approved" &&
        jv(d["TRANSFER_TYPE"]) === "LOADED" &&
        inDate(d["ADDED_DATE"])
    );

    // Old Q2: Unloaded transfers
    const unloadedTransferQueryRows = stAll.filter(
      (d) =>
        jv(d["TRANSFER_TO_ROUTE_NUMBER"]) === rnStr &&
        jv(d["TRANSFER_STATUS"]) === "Approved" &&
        jv(d["TRANSFER_TYPE"]) === "UNLOADED" &&
        inDate(d["ADDED_DATE"])
    );

    // Old Q3: Sent transfers (ROUTE_ID array contains routeId)
    const sentTransferQueryRows = stAll.filter(
      (d) =>
        Array.isArray(d["ROUTE_ID"]) &&
        d["ROUTE_ID"].some((x) => jv(x) === ridStr) &&
        jv(d["TRANSFER_STATUS"]) === "Approved" &&
        jv(d["ADDED_BY_TYPE"]) === "Driver" &&
        jv(d["TRANSFER_TYPE"]) === "LOADED" &&
        inDate(d["ADDED_DATE"])
    );

    // Old Q4: Bills for today
    const DESIGNATIONS_1 = ["SALESMAN", "DRIVER", "CUSTOMER CARE", "SERVICE TECHNICIAN"];
    const billsSnapshotRows = stAll.filter(
      (d) =>
        jv(d["ROUTE_NUMBER"]) === rnStr &&
        DESIGNATIONS_1.includes(jv(d["ADDED_BY_DESIGNATION"])) &&
        inDate(d["ADDED_BY_DATE"])
    );

    // Old Q5, Q6, Q9, Q10 share the same row filter (designations2)
    const DESIGNATIONS_2 = ["SALESMAN", "DRIVER", "CUSTOMER CARE"];
    const aggBaseRows = stAll.filter(
      (d) =>
        jv(d["ROUTE_NUMBER"]) === rnStr &&
        DESIGNATIONS_2.includes(jv(d["ADDED_BY_DESIGNATION"])) &&
        inDate(d["ADDED_BY_DATE"])
    );

    // Old Q5
    const filledBottleAgg = { filledSum: sumField(aggBaseRows, "FILLED_FIVE_GALLON_BOTTLE") };
    // Old Q6
    const returnAgg = { returnSum: sumField(aggBaseRows, "RETURN_BOTTLES") };
    // Old Q9
    const focBottleAgg = { focSum: sumField(aggBaseRows, "FOC_BOTTLES") };
    // Old Q10
    const mfocBottleAgg = { mfocSum: sumField(aggBaseRows, "M_FOC_BOTTLES") };

    // Old Q14: EXTRA_APPROVED_FOC_COUNT (no designation filter, same as before)
    const totalFocDeductionAgg = {
      extraFocSum: sumField(
        stAll.filter(
          (d) =>
            jv(d["ROUTE_NUMBER"]) === rnStr &&
            jv(d["IS_EXTRA_APPROVED_FOC_BILL"]) === "YES" &&
            inDate(d["ADDED_BY_DATE"])
        ),
        "EXTRA_APPROVED_FOC_COUNT"
      ),
    };

    console.log("================== STOCK_TRANSFER MERGED SPLIT ==================");
    console.log("merged rows read from BigQuery : " + stRows.length);
    console.log("Loaded rows (old Q1)           : " + transferQueryRows.length);
    console.log("Unloaded rows (old Q2)         : " + unloadedTransferQueryRows.length);
    console.log("Sent rows (old Q3)             : " + sentTransferQueryRows.length);
    console.log("Bills today rows (old Q4)      : " + billsSnapshotRows.length);
    console.log("Agg base rows (old Q5/6/9/10)  : " + aggBaseRows.length);
    console.log("=================================================================");

    console.log("==================DEBUG COUPON STOCK DOC==================");
    console.log("userId: " + userId + " | today: " + dayStr);
    console.log("Coupon stock doc found : " + (couponDocRows.length > 0 ? "YES" : "NO"));
    console.log("==========================================================");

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
    console.log("EMPTY_FIVE_GALLON_BOTTLE_ID (from STOCKS doc) : " + emptyFiveGallonId);
    console.log("Current FILLED_FIVE_GALLON_BOTTLE_STOCK (STOCKS doc, before update) : " + (stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));
    console.log("Current EMPTY_FIVE_GALLON_BOTTLE_STOCK (STOCKS doc, before update) : " + (stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));

    if (filledFiveGallonId === "" || emptyFiveGallonId === "") {
      console.log("Filled ID: " + filledFiveGallonId + ", Empty ID: " + emptyFiveGallonId);
      return res.status(200).json({ message: "Filled or Empty ID missing" });
    }

    // ---------- Loaded transfers ----------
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

    // ---------- Unloaded transfers ----------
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

    // ---------- Sent transfers ----------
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

    // ---------- Coupon stock: read PENDING_COUPONS map of the staff coupon-stock doc ----------
    const couponDoc = couponDocRows.length > 0 ? couponDocRows[0] : null;
    const couponStockMap = {};
    if (couponDoc) {
      const pendingCoupons = safeParse(couponDoc["PENDING_COUPONS"]);
      if (pendingCoupons && typeof pendingCoupons === "object") {
        for (const [key, c] of Object.entries(pendingCoupons)) {
          const couponId = (c && c["couponId"]) ?? key;
          const stockNum = Number(c?.["stock"]);
          if (couponId !== "" && couponId !== undefined && !Number.isNaN(stockNum)) {
            couponStockMap[couponId] = stockNum;
          } else {
            console.log(`COUPON SKIPPED | key=${key} | stock=${c?.["stock"]}`);
          }
        }
      }
    }

    console.log("================== COUPON SECTION DEBUG ==================");
    console.log("userId used for coupon doc : " + userId);
    console.log("STOCK_DATE of doc used : " + (couponDoc ? (couponDoc["STOCK_DATE"] ?? "N/A") : "NO DOC"));
    console.log("TRANSFER_TO_STAFF_ID of doc : " + (couponDoc ? (couponDoc["TRANSFER_TO_STAFF_ID"] ?? "N/A") : "NO DOC"));
    console.log("couponStockMap (PENDING_COUPONS stock) : " + JSON.stringify(couponStockMap));
    console.log("==========================================================");

    const actualFilledGallonStock = totalFilledGallonStock - totalUnloadedFilledGallonStock - totalSentFilledGallonStock;
    const actualEmptyGallonStock = totalEmptyGallonStock - totalUnloadedEmptyGallonStock - totalSentEmptyGallonStock;

    console.log("filled.................." + totalFilledGallonStock);
    console.log("empty.................." + totalEmptyGallonStock);
    console.log("unloaded filled.................." + totalUnloadedFilledGallonStock);
    console.log("unloaded empty.................." + totalUnloadedEmptyGallonStock);
    console.log("ACTUAL Filled: " + actualFilledGallonStock + ", ACTUAL Empty: " + actualEmptyGallonStock);

    // ---------- Aggregated values ----------
    const filledSoldCount = Math.trunc(filledBottleAgg.filledSum ?? 0);
    const returnBottleCount = Math.trunc(returnAgg.returnSum ?? 0);
    const focBottleCount = Math.trunc(focBottleAgg.focSum ?? 0);
    const mfocBottleCount = Math.trunc(mfocBottleAgg.mfocSum ?? 0);
    const filledDamage = Math.trunc(damageFilledAgg.filledSum ?? 0);
    const emptyDamage = Math.trunc(damageEmptyAgg.emptySum ?? 0);
    const totalFocDeduction = Math.trunc(totalFocDeductionAgg.extraFocSum ?? 0);

    console.log("============ FILLED STOCK CALCULATION ============");
    console.log("Loaded Filled (from STOCK_TRANSFER LOADED) : " + totalFilledGallonStock);
    console.log("Unloaded Filled (UNLOADED transfers deducted) : " + totalUnloadedFilledGallonStock);
    console.log("Sent Filled (Driver LOADED deducted) : " + totalSentFilledGallonStock);
    console.log("Actual Filled in Truck : " + actualFilledGallonStock + " [= " + totalFilledGallonStock + " - " + totalUnloadedFilledGallonStock + " - " + totalSentFilledGallonStock + "]");
    console.log("Filled Sold today : " + filledSoldCount);
    console.log("Filled Damaged today (MARK_DAMAGE filled) : " + filledDamage);
    console.log("FOC Bottles today : " + focBottleCount);
    console.log("MFOC Bottles today : " + mfocBottleCount);
    console.log("Total Deductions from Filled : " + (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount));
    console.log("==================================================");

    const updatedFilledStock = actualFilledGallonStock - (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount);

    console.log("updatedFilledStock: " + updatedFilledStock);
    console.log("MFOC FOC " + (customerData?.extraRequestedMFOCCount ?? 0) + " " + totalFocDeduction + " actualEmptyGallonStock " + actualEmptyGallonStock + " returnBottleCount " + returnBottleCount + " emptyDamage " + emptyDamage + " mFOC " + mfocBottleCount);

    console.log("============ EMPTY STOCK CALCULATION ============");
    console.log("Loaded Empty : " + totalEmptyGallonStock);
    console.log("Unloaded Empty : " + totalUnloadedEmptyGallonStock);
    console.log("Sent Empty : " + totalSentEmptyGallonStock);
    console.log("Actual Empty in Truck : " + actualEmptyGallonStock);
    console.log("Return Bottles collected today : " + returnBottleCount);
    console.log("Empty Damaged today (MARK_DAMAGE empty) : " + emptyDamage);
    console.log("Return after damage deduction : " + (returnBottleCount - emptyDamage));
    console.log("Total FOC Deduction (EXTRA_APPROVED_FOC_COUNT) : " + totalFocDeduction);
    console.log("FINAL updatedEmptyStock : " + (actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction));
    console.log("==================================================");

    const updatedEmptyStock = actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction;

    console.log("================== FILLED / EMPTY STOCK SUMMARY ==================");
    console.log(`FILLED_FIVE_GALLON_BOTTLE_ID=${filledFiveGallonId} | BEFORE=${stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedFilledStock)=${updatedFilledStock}`);
    console.log(`EMPTY_FIVE_GALLON_BOTTLE_ID =${emptyFiveGallonId} | BEFORE=${stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedEmptyStock)=${updatedEmptyStock}`);
    console.log("====================================================================");

    // ---------- Bill products processing (IDENTICAL LOGIC) ----------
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

    // ---------- Service Return ----------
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

    console.log("================== PRODUCTS TO UPDATE ==================");
    console.log("Total distinct PRODUCT_IDs (excluding filled/empty gallon) : " + allProductIds.size);
    console.log("PRODUCT_IDs list : " + JSON.stringify(Array.from(allProductIds)));
    console.log("========================================================");

    const routeProductsRows = [];
    routeProductsRows.push({ productId: filledFiveGallonId, stock: updatedFilledStock });
    routeProductsRows.push({ productId: emptyFiveGallonId, stock: updatedEmptyStock });

    console.log("PRODUCT_ID | LOADED | UNLOADED | SENT | SERVICE_RETURN | ACTUAL_TRANSFER | SOLD | FINAL_STOCK");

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
    }

    // ---------- Coupon final: stock = PENDING_COUPONS[couponId].stock ----------
    const couponRows = [];
    console.log("================== COUPON FINAL (from PENDING_COUPONS) ==================");
    for (const [couponId, stock] of Object.entries(couponStockMap)) {
      couponRows.push({ productId: couponId, stock });
      console.log(`COUPON_ID=${couponId} | STOCK(PENDING_COUPONS)=${stock}`);
    }
    console.log("=========================================================================");

    console.log("================== WRITE SUMMARY (BEFORE COMMIT) ==================");
    console.log("routeProductsRows count : " + routeProductsRows.length);
    console.log("couponRows count : " + couponRows.length);
    console.log("routeProductsRows full payload : " + JSON.stringify(routeProductsRows));
    console.log("couponRows full payload : " + JSON.stringify(couponRows));
    console.log("======================================================================");

    // ---------- DRY RUN: stop before any write ----------
    if (DRY_RUN) {
      console.log("DRY_RUN=true | NO WRITE done to STOCKS_PRODUCTS / Firestore");
      return res.status(200).json({
        success: true,
        dryRun: true,
        message: "Calculated only, nothing written",
        data: { updatedFilledStock, updatedEmptyStock },
        routeProductsRows,
        couponRows,
        scanSummary: {
          totalScannedMB: Number((totScanned / MB).toFixed(3)),
          totalFetchedMB: Number((totFetched / MB).toFixed(3)),
          totalRows: totRows,
          queries: scanLog.map((s) => ({
            label: s.label,
            collection: s.tableName,
            scannedMB: Number((s.scannedBytes / MB).toFixed(3)),
            fetchedMB: Number((s.fetchedBytes / MB).toFixed(3)),
            rows: s.rows,
          })),
        },
      });
    }

    // ---------- WRITE (same as original) ----------
    const writeScript = `
      BEGIN TRANSACTION;

      MERGE ${T("STOCKS", "STOCKS_PRODUCTS")} T
      USING (SELECT * FROM UNNEST(@routeProductsRows)) S
      ON T.DOC_ID = @routeId AND T.PRODUCT_ID = S.productId
      WHEN MATCHED THEN UPDATE SET STOCK = S.stock
      WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@routeId, S.productId, S.stock);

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
          console.log(`WRITE SUCCESS | decrementInStockBigquery | attempt=${attempt} | STOCKS_PRODUCTS write committed`);
        } catch (err) {
          lastError = err;
          const isConcurrencyError = err.message && err.message.includes("concurrent update");
          console.error(`WRITE ATTEMPT FAILED | attempt=${attempt}/${maxRetries} | isConcurrencyError=${isConcurrencyError} | Error: ${err.message}`);

          if (!isConcurrencyError) throw err;
          if (attempt < maxRetries) {
            const delayMs = 300 * attempt + Math.floor(Math.random() * 200);
            console.log(`RETRYING BQ WRITE | waiting ${delayMs}ms before attempt ${attempt + 1}`);
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
      }

      if (!bqWriteSuccess) throw lastError;

      try {
        await db.collection("STOCKS").doc(routeId).set(
          {
            FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedFilledStock,
            EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock,
          },
          { merge: true }
        );
        console.log(`FIRESTORE WRITE SUCCESS | STOCKS/${routeId} | FILLED=${updatedFilledStock} | EMPTY=${updatedEmptyStock}`);

        const fsBatch = db.batch();
        const stockRef = db.collection("STOCKS").doc(routeId);

        for (const row of routeProductsRows) {
          fsBatch.set(stockRef.collection("PRODUCTS").doc(row.productId), { STOCK: row.stock }, { merge: true });
        }
        for (const row of couponRows) {
          fsBatch.set(db.collection("STOCKS").doc(userId).collection("PRODUCTS").doc(row.productId), { STOCK: row.stock }, { merge: true });
        }

        await fsBatch.commit();

        console.log(`FIRESTORE PRODUCTS WRITE SUCCESS | STOCKS/${routeId}/PRODUCTS | ${routeProductsRows.length} docs`);
        if (couponRows.length > 0) {
          console.log(`FIRESTORE PRODUCTS WRITE SUCCESS | STOCKS/${userId}/PRODUCTS | ${couponRows.length} coupon docs`);
        }
      } catch (fsError) {
        console.error(`FIRESTORE MIRROR WRITE ERROR | STOCKS/${routeId} | Error: ${fsError.message}`);
        // Not throwing - BigQuery write already succeeded (same as original).
      }

      console.log("================== WRITE CONFIRMATION (AFTER COMMIT) ==================");
      console.log(`DOC_ID (route) : ${routeId} | Rows written : ${routeProductsRows.length}`);
      console.log(`DOC_ID (userId) : ${userId} | Coupon rows written : ${couponRows.length}`);
      console.log("=========================================================================");
    } catch (writeError) {
      console.error(`WRITE ERROR | decrementInStockBigquery | write transaction failed | Error: ${writeError.message}`);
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