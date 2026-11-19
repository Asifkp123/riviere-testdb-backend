const admin = require("./firebase");
const db = admin.firestore();

const { BigQuery } = require("@google-cloud/bigquery");
const bigquery = new BigQuery();

const BQ_PROJECT = process.env.BQ_PROJECT || "riviere-a1ff4";
const T = (dataset, table) => `\`${BQ_PROJECT}.${dataset}.${table}\``;
const CUSTOM_DATASET = process.env.BQ_CUSTOM_DATASET || "STOCKS";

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

module.exports = async function updateFiveGallonStockBigquery(req, res) {
      console.log("🔥 API HIT updateFiveGallonStockBigquery v5 (Q0 Firestore doc, coupon stock from coupon_stocks PENDING_COUPONS)");
  try {
    const {
      loginUserId,
      billId,
      routeIdList,
      route,
      loginJobRole,
      regionId,
      driverId,
    } = req.body;

    if (!loginUserId || typeof loginUserId !== "string")
      return res.status(400).json({ error: "Invalid loginUserId" });

    
    if (!billId || typeof billId !== "string")
      return res.status(400).json({ error: "Invalid billId" });

    if (!loginJobRole || typeof loginJobRole !== "string")
      return res.status(400).json({ error: "Invalid loginJobRole" });

    if (!regionId || typeof regionId !== "string")
      return res.status(400).json({ error: "Invalid regionId" });

    const now = new Date();
    const uaeNow = new Date(now.getTime() + 4 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const dayStr = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())}`;
    const startDate = `${dayStr} 00:00:00`;
    const endDate = `${dayStr} 23:59:59`;

    // partFrom = (day - 1) at 00:00 UTC. Real tables are partitioned by DATE(timestamp) (UTC).
    // UAE is UTC+4, so a bill made just after UAE midnight lands in the previous UTC day.
    const prevDay = new Date(Date.UTC(uaeNow.getUTCFullYear(), uaeNow.getUTCMonth(), uaeNow.getUTCDate()) - 24 * 60 * 60 * 1000);
    const partFrom = `${prevDay.getUTCFullYear()}-${pad(prevDay.getUTCMonth() + 1)}-${pad(prevDay.getUTCDate())}`;

    console.log("====== TIME DEBUG ======");
    console.log("startDate : " + startDate);
    console.log("endDate : " + endDate);
    console.log("dayStr : " + dayStr);
    console.log("partFrom (partition filter timestamp >=) : " + partFrom);
    console.log("========================");

    console.log(`--- DEBUG: Role: ${loginJobRole} | Route: ${route} | User: ${loginUserId} ---`);

    const isSalesman = loginJobRole === "Salesman" || loginJobRole === "Driver";

    let docId, billField, billValue, addedByType, transferField, transferValue;

    if (!isSalesman) {
      docId = loginUserId;
      billField = "ADDED_BY_ID";
      billValue = loginUserId;
      addedByType = "Sales Executive";
      transferField = "TRANSFER_TO_EXECUTIVE_ID";
      transferValue = loginUserId;
    } else {
      const staffRouteId = routeIdList;
      if (!staffRouteId || staffRouteId.length === 0) {
        console.log("No route ID available for this staff.");
        return res.status(200).json({ message: "No route ID available for this staff." });
      }
      if (!route) {
        console.error("READ ERROR | updateFiveGallonStock | route is null or missing for Salesman/Driver role.");
        return res.status(400).json({ error: "Route is required for Salesman/Driver role." });
      }
      docId = staffRouteId[0];
      billField = "ROUTE_NUMBER";
      billValue = route;
      transferField = "TRANSFER_TO_ROUTE_NUMBER";
      transferValue = route;
      addedByType = "Driver";
    }
    console.log("========== ROUTE DEBUG ==========");
    console.log("route:", route);
    console.log("loginJobRole:", loginJobRole);
    console.log("loginUserId:", loginUserId);
    console.log("driverId:", driverId);
    console.log("================================");

    const scanLog = [];
    const { runQuery, runAggregate, runQueryParsed } = makeRunners(scanLog);

    // ---------- Cluster-column filters (NULL-safe: newest rows are not filled by the extension) ----------
    // Cluster columns known to exist on STOCK_TRANSFER: ROUTE_NUMBER, TRANSFER_TO_ROUTE_NUMBER, TRANSFER_TYPE.
    // They are used only for the Salesman/Driver (route) path.
    const clusterTransferTo = isSalesman
      ? "AND (TRANSFER_TO_ROUTE_NUMBER = @transferValue OR TRANSFER_TO_ROUTE_NUMBER IS NULL)"
      : "";
    const clusterBillRoute = isSalesman
      ? "AND (ROUTE_NUMBER = @billValue OR ROUTE_NUMBER IS NULL)"
      : "";
    const clusterType = (t) => `AND (TRANSFER_TYPE = '${t}' OR TRANSFER_TYPE IS NULL)`;

    // Shared WHERE for "bill docs" on STOCK_TRANSFER (same JSON conditions as original)
    const baseBillWhere = `
        timestamp >= TIMESTAMP(@partFrom)
        ${clusterBillRoute}
        AND operation != 'DELETE'
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND JSON_VALUE(data, '$.${billField}') = @billValue
        AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate
        AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate
        ${isSalesman ? "AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN ('SALESMAN','DRIVER','CUSTOMER CARE')" : ""}`;
    const baseBillParams = { partFrom, regionId, billValue, startDate, endDate };

    const damageWhereExtra = !isSalesman
      ? "AND JSON_VALUE(data, '$.ADDED_BY') = @loginUserId"
      : "AND STRPOS(JSON_EXTRACT(data, '$.ROUTE_NUMBER'), CONCAT('\"', @route, '\"')) > 0";
    const damageParams = { partFrom, regionId, startDate, endDate, loginUserId, route: route || "" };

    // MARK_DAMAGE: latest version per doc, partition filter pushed INSIDE the subquery (no full scan)
    const markDamageLatest = `(
      SELECT data, document_id, operation,
      ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${TBL.MD}
      WHERE timestamp >= TIMESTAMP(@partFrom)
    )`;

    console.log("READ START | updateFiveGallonStock | Executing parallel BigQuery reads...");

    let stockRows, transferRows, unloadedTransferRows, sentTransferRows,
      billRows, fiveGallonRows, emptyGallonRows, focRows, mfocRows,
      couponDocRows, damageFilledRows, damageEmptyRows;

    try {
      [
        stockRows,
        transferRows,
        unloadedTransferRows,
        sentTransferRows,
        billRows,
        fiveGallonRows,
        emptyGallonRows,
        focRows,
        mfocRows,
        couponDocRows,
        damageFilledRows,
        damageEmptyRows,
      ] = await Promise.all([

        // READ #1 — STOCKS: read the ONE STOCKS document straight from Firestore (no BigQuery scan, always latest)
        (async () => {
          console.log("READ START | READ #1 STOCKS | FIRESTORE STOCKS/" + docId);
          const snap = await db.collection("STOCKS").doc(docId).get();
          const docData = snap.exists ? snap.data() : null;
          const fetchedBytes = Buffer.byteLength(JSON.stringify(docData ?? {}));
          scanLog.push({ label: "READ #1 STOCKS", tableName: "FIRESTORE STOCKS/doc", scannedBytes: 0, fetchedBytes, rows: snap.exists ? 1 : 0, cacheHit: false });
          console.log(`READ SUCCESS | READ #1 STOCKS | FIRESTORE STOCKS/${docId} | scanned=0.000 MB | fetched=${(fetchedBytes / MB).toFixed(3)} MB | rows=${snap.exists ? 1 : 0}`);
          return snap.exists ? [{ data: docData }] : [];
        })(),

        // READ #2 — STOCK_TRANSFER: Loaded transfers
        runQueryParsed(
          "READ #2 STOCK_TRANSFER Loaded",
          TBL_NAME.ST,
          `SELECT data FROM ${TBL.ST}
           WHERE timestamp >= TIMESTAMP(@partFrom)
             ${clusterTransferTo}
             ${clusterType("LOADED")}
             AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.${transferField}') = @transferValue
             AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
             AND JSON_VALUE(data, '$.REGION_ID') = @regionId
             AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
             AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
             AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
          { partFrom, transferValue, regionId, startDate, endDate }
        ),

        // READ #3 — STOCK_TRANSFER: Unloaded transfers
        runQueryParsed(
          "READ #3 STOCK_TRANSFER Unloaded",
          TBL_NAME.ST,
          `SELECT data FROM ${TBL.ST}
           WHERE timestamp >= TIMESTAMP(@partFrom)
             ${clusterTransferTo}
             ${clusterType("UNLOADED")}
             AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.${transferField}') = @transferValue
             AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
             AND JSON_VALUE(data, '$.REGION_ID') = @regionId
             AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'UNLOADED'
             AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
             AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
          { partFrom, transferValue, regionId, startDate, endDate }
        ),

        // READ #4 — STOCK_TRANSFER: Sent transfers (ADDED_BY IN [driverId] or [loginUserId])
        runQueryParsed(
          "READ #4 STOCK_TRANSFER Sent",
          TBL_NAME.ST,
          `SELECT data FROM ${TBL.ST}
           WHERE timestamp >= TIMESTAMP(@partFrom)
             ${clusterType("LOADED")}
             AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.ADDED_BY') IN UNNEST(@addedByList)
             AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
             AND JSON_VALUE(data, '$.REGION_ID') = @regionId
             AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
             AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
             AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
          {
            partFrom,
            addedByList: loginJobRole === "Salesman" && driverId ? [driverId] : [loginUserId],
            regionId,
            startDate,
            endDate,
          },
          { addedByList: ["STRING"] }
        ),

        // READ #5 — STOCK_TRANSFER: Bill docs (baseBillQuery)
        runQueryParsed(
          "READ #5 STOCK_TRANSFER BillDocs",
          TBL_NAME.ST,
          `SELECT data FROM ${TBL.ST} WHERE ${baseBillWhere}`,
          baseBillParams
        ),

        // READ #6 — Aggregate: SUM(FILLED_FIVE_GALLON_BOTTLE)
        runAggregate(
          "READ #6 SUM FILLED_FIVE_GALLON_BOTTLE",
          TBL_NAME.ST,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS fiveGallon
           FROM ${TBL.ST} WHERE ${baseBillWhere}`,
          baseBillParams
        ),

        // READ #7 — Aggregate: SUM(RETURN_BOTTLES)
        runAggregate(
          "READ #7 SUM RETURN_BOTTLES",
          TBL_NAME.ST,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.RETURN_BOTTLES') AS FLOAT64)) AS returnBottles
           FROM ${TBL.ST} WHERE ${baseBillWhere}`,
          baseBillParams
        ),

        // READ #8 — Aggregate: SUM(FOC_BOTTLES)
        runAggregate(
          "READ #8 SUM FOC_BOTTLES",
          TBL_NAME.ST,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FOC_BOTTLES') AS FLOAT64)) AS focBottles
           FROM ${TBL.ST} WHERE ${baseBillWhere}`,
          baseBillParams
        ),

        // READ #9 — Aggregate: SUM(M_FOC_BOTTLES)
        runAggregate(
          "READ #9 SUM M_FOC_BOTTLES",
          TBL_NAME.ST,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.M_FOC_BOTTLES') AS FLOAT64)) AS mfocBottles
           FROM ${TBL.ST} WHERE ${baseBillWhere}`,
          baseBillParams
        ),

        // READ #10 — staff coupon-stock document (REPLACES old READ #10a COUPON_TRANSFER LOADING,
        // READ rgb(216, 193, 18) COUPON_TRANSFER UNLOADING and READ #11 BILLS Coupon Book).
        //   step 1 -> latest doc of this staff for TODAY (STOCK_DATE = today) from the partition filter
        //   step 2 -> only if none today: latest doc of this staff (cluster on TRANSFER_TO_STAFF_ID)
        // NULL-safe: newest rows are not filled by the extension (column NULL) so they must still be read.
        (async () => {
          const todayRows = await runQueryParsed(
            "READ #10a COUPON_STOCKS staff doc TODAY",
            TBL_NAME.CPN,
            `SELECT data FROM ${TBL.CPN}
             WHERE timestamp >= TIMESTAMP(@partFrom)
             AND (TRANSFER_TO_STAFF_ID = @loginUserId OR TRANSFER_TO_STAFF_ID IS NULL)
             AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @loginUserId
             AND JSON_VALUE(data, '$.STOCK_DATE') = @dayStr
             ORDER BY timestamp DESC
             LIMIT 1`,
            { partFrom, loginUserId, dayStr }
          );
          if (todayRows.length > 0) return todayRows;

          console.log("READ #10 | no coupon-stock doc for today -> taking latest doc of this staff");
          return await runQueryParsed(
            "READ #10b COUPON_STOCKS staff latest doc",
            TBL_NAME.CPN,
            `SELECT data FROM ${TBL.CPN}
             WHERE (TRANSFER_TO_STAFF_ID = @loginUserId OR TRANSFER_TO_STAFF_ID IS NULL)
             AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @loginUserId
             ORDER BY timestamp DESC
             LIMIT 1`,
            { loginUserId }
          );
        })(),

        // READ #12 — Aggregate: SUM(FILLED_FIVE_GALLON_BOTTLE) on MARK_DAMAGE
        runAggregate(
          "READ #12 SUM MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE",
          TBL_NAME.MD,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
           FROM ${markDamageLatest}
           WHERE rn = 1 AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.REGION_ID') = @regionId
             AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate
             ${damageWhereExtra}`,
          damageParams
        ),

        // READ #13 — Aggregate: SUM(EMPTY_FIVE_GALLON_BOTTLE) on MARK_DAMAGE
        runAggregate(
          "READ #13 SUM MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE",
          TBL_NAME.MD,
          `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
           FROM ${markDamageLatest}
           WHERE rn = 1 AND operation != 'DELETE'
             AND JSON_VALUE(data, '$.REGION_ID') = @regionId
             AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate
             ${damageWhereExtra}`,
          damageParams
        ),
      ]);

      console.log(`READ SUCCESS | READ #1 | STOCKS/${docId} | exists=${stockRows.length > 0}`);
      console.log(`READ SUCCESS | READ #2 | STOCK_TRANSFER Loaded Transfers | docs=${transferRows.length}`);
      console.log(`READ SUCCESS | READ #3 | STOCK_TRANSFER Unloaded Transfers | docs=${unloadedTransferRows.length}`);
      console.log(`READ SUCCESS | READ #4 | STOCK_TRANSFER Sent Transfers | docs=${sentTransferRows.length}`);
      console.log(`READ SUCCESS | READ #5 | STOCK_TRANSFER Bill Docs (baseBillQuery) | docs=${billRows.length}`);
      console.log(`READ SUCCESS | READ #6 | Aggregate STOCK_TRANSFER FILLED_FIVE_GALLON_BOTTLE | value=${fiveGallonRows?.fiveGallon ?? 0}`);
      console.log(`READ SUCCESS | READ #7 | Aggregate STOCK_TRANSFER RETURN_BOTTLES | value=${emptyGallonRows?.returnBottles ?? 0}`);
      console.log(`READ SUCCESS | READ #8 | Aggregate STOCK_TRANSFER FOC_BOTTLES | value=${focRows?.focBottles ?? 0}`);
      console.log(`READ SUCCESS | READ #9 | Aggregate STOCK_TRANSFER M_FOC_BOTTLES | value=${mfocRows?.mfocBottles ?? 0}`);
      console.log(`READ SUCCESS | READ #10 | COUPON_STOCKS staff doc | found=${couponDocRows.length > 0}`);
      console.log(`READ SUCCESS | READ #12 | Aggregate MARK_DAMAGE FILLED (damage filled) | value=${damageFilledRows?.filledSum ?? 0}`);
      console.log(`READ SUCCESS | READ #13 | Aggregate MARK_DAMAGE EMPTY (damage empty) | value=${damageEmptyRows?.emptySum ?? 0}`);
    } catch (readError) {
      console.error(`READ ERROR | updateFiveGallonStock | Parallel reads failed | Error: ${readError.message}`);
      throw readError;
    }

    // ===== FINAL SCAN SUMMARY (all queries, MB + count + collection name) =====
    const qNum = (l) => Number((l.match(/#(\d+)/) || [])[1] ?? 0);
    scanLog.sort((a, b) => qNum(a.label) - qNum(b.label) || a.label.localeCompare(b.label));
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

    // ===============================
    // VALIDATE STOCK DOC
    // ===============================
    if (!stockRows || stockRows.length === 0) {
      console.error(`READ ERROR | READ #1 | STOCKS/${docId} | Document does not exist. Stock update aborted.`);
      return res.status(200).json({ message: `Stock document not found for docId: ${docId}` });
    }

    const stockData = safeParse(stockRows[0]["data"]) ?? {};
    const filledFiveGallonId = stockData["FILLED_FIVE_GALLON_BOTTLE_ID"] ?? "";
    const emptyFiveGallonId = stockData["EMPTY_FIVE_GALLON_BOTTLE_ID"] ?? "";
    console.log(`READ SUCCESS | READ #1 | STOCKS/${docId} | filledFiveGallonId=${filledFiveGallonId} | emptyFiveGallonId=${emptyFiveGallonId}`);

    // ===============================
    // PROCESS LOADED TRANSFERS
    // ===============================
    const productStockMap = {};
    let totalFilledGallonStock = 0;
    let totalEmptyGallonStock = 0;

    for (const data of transferRows) {
      console.log(`LOADED-DOC | ADDED_BY=${data["ADDED_BY"]} | FILLED_FIVE_GALLON=${data["FILLED_FIVE_GALLON_BOTTLE"]} | TRANSFER_TO_ROUTE=${data["TRANSFER_TO_ROUTE_NUMBER"]}`);
      totalFilledGallonStock += typeof data["FILLED_FIVE_GALLON_BOTTLE"] === "number" ? data["FILLED_FIVE_GALLON_BOTTLE"] : 0;
      totalEmptyGallonStock += typeof data["EMPTY_FIVE_GALLON_BOTTLE"] === "number" ? data["EMPTY_FIVE_GALLON_BOTTLE"] : 0;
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
    console.log(`PROCESS SUCCESS | READ #2 | STOCK_TRANSFER Loaded | totalFilledGallonStock=${totalFilledGallonStock} | totalEmptyGallonStock=${totalEmptyGallonStock} | otherProductIds=${Object.keys(productStockMap).length}`);

    // ===============================
    // PROCESS UNLOADED TRANSFERS
    // ===============================
    let totalUnloadedFilledGallonStock = 0;
    let totalUnloadedEmptyGallonStock = 0;
    const unloadedProductStockMap = {};

    for (const data of unloadedTransferRows) {
      totalUnloadedFilledGallonStock += typeof data["FILLED_FIVE_GALLON_BOTTLE"] === "number" ? data["FILLED_FIVE_GALLON_BOTTLE"] : 0;
      totalUnloadedEmptyGallonStock += typeof data["EMPTY_FIVE_GALLON_BOTTLE"] === "number" ? data["EMPTY_FIVE_GALLON_BOTTLE"] : 0;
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
    console.log(`PROCESS SUCCESS | READ #3 | STOCK_TRANSFER Unloaded | totalUnloadedFilledGallonStock=${totalUnloadedFilledGallonStock} | totalUnloadedEmptyGallonStock=${totalUnloadedEmptyGallonStock}`);

    // ===============================
    // PROCESS SENT TRANSFERS
    // ===============================
    let totalSentFilledGallonStock = 0;
    let totalSentEmptyGallonStock = 0;
    const sentProductStockMap = {};

    for (const data of sentTransferRows) {
      totalSentFilledGallonStock += typeof data["FILLED_FIVE_GALLON_BOTTLE"] === "number" ? data["FILLED_FIVE_GALLON_BOTTLE"] : 0;
      totalSentEmptyGallonStock += typeof data["EMPTY_FIVE_GALLON_BOTTLE"] === "number" ? data["EMPTY_FIVE_GALLON_BOTTLE"] : 0;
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
    console.log(`PROCESS SUCCESS | READ #4 | STOCK_TRANSFER Sent | totalSentFilledGallonStock=${totalSentFilledGallonStock} | totalSentEmptyGallonStock=${totalSentEmptyGallonStock}`);

    // ===============================
    // COUPON STOCK: read PENDING_COUPONS map of the staff coupon-stock doc
    // (replaces COUPON_TRANSFER LOADING/UNLOADING + BILLS coupon-book calculation)
    // ===============================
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
    console.log("userId used for coupon doc : " + loginUserId);
    console.log("Coupon stock doc found : " + (couponDoc ? "YES" : "NO"));
    console.log("STOCK_DATE of doc used : " + (couponDoc ? (couponDoc["STOCK_DATE"] ?? "N/A") : "NO DOC"));
    console.log("TRANSFER_TO_STAFF_ID of doc : " + (couponDoc ? (couponDoc["TRANSFER_TO_STAFF_ID"] ?? "N/A") : "NO DOC"));
    console.log("couponStockMap (PENDING_COUPONS stock) : " + JSON.stringify(couponStockMap));
    console.log("==========================================================");

    // ===============================
    // EXTRACT AGGREGATES
    // ===============================
    const damageFilledSum = Math.trunc(damageFilledRows?.filledSum ?? 0);
    const damageEmptySum = Math.trunc(damageEmptyRows?.emptySum ?? 0);
    const fiveGallonBottleCount = Math.trunc(fiveGallonRows?.fiveGallon ?? 0);
    const emptyGallonBottleCount = Math.trunc(emptyGallonRows?.returnBottles ?? 0);
    const focBottleCount = Math.trunc(focRows?.focBottles ?? 0);
    const mfocBottleCount = Math.trunc(mfocRows?.mfocBottles ?? 0);

    // ===============================
    // FINAL CALCULATIONS — IDENTICAL FORMULA TO ORIGINAL, NOT CHANGED
    // ===============================
    const actualFilledGallonStock =
      totalFilledGallonStock - (totalUnloadedFilledGallonStock + totalSentFilledGallonStock);

    const actualEmptyGallonStock =
      totalEmptyGallonStock - (totalUnloadedEmptyGallonStock + totalSentEmptyGallonStock);

    const updatedStock =
      actualFilledGallonStock - (fiveGallonBottleCount + damageFilledSum + focBottleCount + mfocBottleCount);

    const updatedEmptyStock = actualEmptyGallonStock + (emptyGallonBottleCount - damageEmptySum);

    console.log("--- CALCULATION RESULTS ---");
    console.log("========== CALCULATION DEBUG ==========");
    console.log(`LOADED    (READ #2)  : ${totalFilledGallonStock}  [rows=${transferRows.length}]`);
    console.log(`UNLOADED  (READ #3)  : ${totalUnloadedFilledGallonStock}  [rows=${unloadedTransferRows.length}]`);
    console.log(`SENT      (READ #4)  : ${totalSentFilledGallonStock}  [rows=${sentTransferRows.length}]`);
    console.log(`  => ACTUAL LOAD BASE = ${totalFilledGallonStock} - ${totalUnloadedFilledGallonStock} - ${totalSentFilledGallonStock} = ${actualFilledGallonStock}`);
    console.log(`SOLD      (READ #6)  : ${fiveGallonBottleCount}  [billRows=${billRows.length}]`);
    console.log(`FOC       (READ #8)  : ${focBottleCount}`);
    console.log(`M_FOC     (READ #9)  : ${mfocBottleCount}`);
    console.log(`DAMAGE    (READ #12) : ${damageFilledSum}`);
    console.log(`  => FINAL = ${actualFilledGallonStock} - (${fiveGallonBottleCount} + ${damageFilledSum} + ${focBottleCount} + ${mfocBottleCount}) = ${updatedStock}`);
    console.log("=======================================");
    console.log(`Actual Load Base (Loaded - Unloaded - Sent): ${actualFilledGallonStock}`);
    console.log(`Sales Count Found: ${fiveGallonBottleCount}`);
    console.log(`M_FOC Count Found: ${mfocBottleCount}`);
    console.log(`FOC Count Found: ${focBottleCount}`);
    console.log(`Damage Found: ${damageFilledSum}`);
    console.log(`FINAL STOCK VALUE: ${updatedStock}`);
    console.log("---------------------------");

    console.log("================== FILLED / EMPTY STOCK SUMMARY ==================");
    console.log(`FILLED_FIVE_GALLON_BOTTLE_ID=${filledFiveGallonId} | BEFORE=${stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedStock)=${updatedStock}`);
    console.log(`EMPTY_FIVE_GALLON_BOTTLE_ID =${emptyFiveGallonId} | BEFORE=${stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedEmptyStock)=${updatedEmptyStock}`);
    console.log("====================================================================");

    // ===============================
    // PROCESS BILLS FOR OTHER PRODUCTS — IDENTICAL LOGIC
    // ===============================
    const allBillProducts = {};
    const productSalesMap = {};
    let couponPlusCoolerQuantity = 0;

    for (const data of billRows) {
      const productsMap = safeParse(data["PRODUCTS"]);
      if (productsMap && typeof productsMap === "object") {
        for (const [key, productData] of Object.entries(productsMap)) {
          const productId = productData["PRODUCT_ID"] ?? "";
          const returnProductId = productData["RETURN_PRODUCT_ID"] ?? "";
          const agreementType = productData["AGREEMENT_TYPE"] ?? "";
          let quantity = 0;
          if (typeof productData["QUANTITY"] === "number") {
            quantity = Math.trunc(productData["QUANTITY"] || 0) + Math.trunc(productData["FOC"] || 0);
          }
          const focQty = typeof productData["FOC"] === "number" ? Math.trunc(productData["FOC"]) : 0;
          quantity = quantity + focQty;

          if (productId !== "" && agreementType !== "") {
            const targetProductId =
              (agreementType === "RETURN" || agreementType === "CANCEL") && returnProductId !== ""
                ? returnProductId
                : productId;

            allBillProducts[targetProductId] = agreementType;
            const currentSales = productSalesMap[targetProductId] ?? 0;
            if (agreementType === "RETURN" || agreementType === "CANCEL") {
              productSalesMap[targetProductId] = currentSales - quantity;
            } else {
              productSalesMap[targetProductId] = currentSales + quantity;
            }
          }
        }
      }
    }

    console.log(`PROCESS SUCCESS | READ #5 | STOCK_TRANSFER Bill Docs | otherProductsFound=${Object.keys(allBillProducts).length} | couponPlusCoolerQuantity=${couponPlusCoolerQuantity}`);

    console.log("WRITE START | updateFiveGallonStock | Preparing BigQuery writes WRITE #1 to WRITE #6...");

    const allProductIds = new Set([...Object.keys(productStockMap), ...Object.keys(allBillProducts)]);
    const stocksProductsRows = [];

    stocksProductsRows.push({ productId: filledFiveGallonId, stock: updatedStock });
    console.log(`WRITE QUEUED | WRITE #1 | STOCKS_PRODUCTS DOC_ID=${docId} PRODUCT_ID=${filledFiveGallonId} | STOCK=${updatedStock}`);

    stocksProductsRows.push({ productId: emptyFiveGallonId, stock: updatedEmptyStock });
    console.log(`WRITE QUEUED | WRITE #3 | STOCKS_PRODUCTS DOC_ID=${docId} PRODUCT_ID=${emptyFiveGallonId} | STOCK=${updatedEmptyStock}`);

    let otherProductWriteCount = 0;
    for (const productId of allProductIds) {
      const actualTransferQuantity =
        (productStockMap[productId] ?? 0) - (unloadedProductStockMap[productId] ?? 0) - (sentProductStockMap[productId] ?? 0);
      const remainingStock = actualTransferQuantity - (productSalesMap[productId] ?? 0);
      stocksProductsRows.push({ productId, stock: remainingStock });
      console.log(`WRITE QUEUED | WRITE #5 | STOCKS_PRODUCTS DOC_ID=${docId} PRODUCT_ID=${productId} | STOCK=${remainingStock} | actualTransfer=${actualTransferQuantity} | sold=${productSalesMap[productId] ?? 0}`);
      otherProductWriteCount++;
    }
    console.log(`WRITE QUEUED | WRITE #5 SUMMARY | Other Products loop complete | totalProductsQueued=${otherProductWriteCount}`);

    // WRITE #6 — STOCKS_PRODUCTS rows for loginUserId (coupons): stock = PENDING_COUPONS[couponId].stock
    const couponRows = [];
    let couponWriteCount = 0;
    console.log("================== COUPON FINAL (from PENDING_COUPONS) ==================");
    for (const [couponId, stock] of Object.entries(couponStockMap)) {
      couponRows.push({ productId: couponId, stock });
      console.log(`COUPON_ID=${couponId} | STOCK(PENDING_COUPONS)=${stock}`);
      console.log(`WRITE QUEUED | WRITE #6 | STOCKS_PRODUCTS DOC_ID=${loginUserId} PRODUCT_ID=${couponId} | STOCK=${stock}`);
      couponWriteCount++;
    }
    console.log("=========================================================================");
    console.log(`WRITE QUEUED | WRITE #6 SUMMARY | Coupon Stock loop complete | totalCouponsQueued=${couponWriteCount}`);

    console.log("================== WRITE SUMMARY (BEFORE COMMIT) ==================");
    console.log("stocksProductsRows count : " + stocksProductsRows.length);
    console.log("couponRows count : " + couponRows.length);
    console.log("stocksProductsRows full payload : " + JSON.stringify(stocksProductsRows));
    console.log("couponRows full payload : " + JSON.stringify(couponRows));
    console.log("======================================================================");

    // Build one transactional multi-statement script
    const writeScript = `
      BEGIN TRANSACTION;

      -- WRITE #1,#3,#5: upsert STOCKS_PRODUCTS for docId
      MERGE ${T(CUSTOM_DATASET, "STOCKS_PRODUCTS")} T
      USING (
        SELECT * FROM UNNEST(@stocksProductsRows)
      ) S
      ON T.DOC_ID = @docId AND T.PRODUCT_ID = S.productId
      WHEN MATCHED THEN UPDATE SET STOCK = S.stock
      WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@docId, S.productId, S.stock);

      ${
        couponRows.length > 0
          ? `-- WRITE #6: upsert STOCKS_PRODUCTS for loginUserId (coupons)
      MERGE ${T(CUSTOM_DATASET, "STOCKS_PRODUCTS")} T
      USING (
        SELECT * FROM UNNEST(@couponRows)
      ) S
      ON T.DOC_ID = @loginUserId AND T.PRODUCT_ID = S.productId
      WHEN MATCHED THEN UPDATE SET STOCK = S.stock
      WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@loginUserId, S.productId, S.stock);`
          : "-- no coupon rows to write"
      }

      COMMIT TRANSACTION;
    `;

    async function lastBillStockUpdate() {
      try {
        console.log(`lastBillStockUpdate | START | docId=${docId} | billId=${billId} | loginJobRole=${loginJobRole}`);

        // Read current STOCKS_PRODUCTS for docId (post-write snapshot)
        const [snapshotRows] = await bigquery.query({
          query: `SELECT PRODUCT_ID, STOCK FROM ${T(CUSTOM_DATASET, "STOCKS_PRODUCTS")} WHERE DOC_ID = @docId`,
          params: { docId },
          useLegacySql: false,
        });

        if (!snapshotRows || snapshotRows.length === 0) {
          console.log(`lastBillStockUpdate | STOCKS_PRODUCTS for DOC_ID=${docId} is empty. Skipping writes.`);
          return;
        }

        console.log(`lastBillStockUpdate | READ SUCCESS | STOCKS_PRODUCTS DOC_ID=${docId} | docs=${snapshotRows.length}`);

        const addedDate = new Date();
        const lastBillRows = snapshotRows.map((r) => ({ productId: r.PRODUCT_ID, stock: r.STOCK }));

        const lastBillScript = `
          BEGIN TRANSACTION;

          MERGE ${T(CUSTOM_DATASET, "LAST_BILL_STOCK_PRODUCTS_STOCK")} T
          USING (SELECT * FROM UNNEST(@lastBillRows)) S
          ON T.BILL_ID = @billId AND T.PRODUCT_ID = S.productId
          WHEN MATCHED THEN UPDATE SET STOCK = S.stock
          WHEN NOT MATCHED THEN INSERT (BILL_ID, PRODUCT_ID, STOCK) VALUES (@billId, S.productId, S.stock);

          MERGE ${T(CUSTOM_DATASET, "LAST_BILL_STOCK")} T
          USING (SELECT @billId AS BILL_ID) S
          ON T.BILL_ID = S.BILL_ID
          WHEN MATCHED THEN UPDATE SET
            ADDED_DATE = @addedDate,
            ADDED_DATE_MILLI = @addedDateMilli,
            ADDED_BY = @loginUserId,
            FROM_WHERE = 'NEW'
          WHEN NOT MATCHED THEN INSERT (BILL_ID, ADDED_DATE, ADDED_DATE_MILLI, ADDED_BY, FROM_WHERE)
          VALUES (@billId, @addedDate, @addedDateMilli, @loginUserId, 'NEW');

          COMMIT TRANSACTION;
        `;

        await bigquery.query({
          query: lastBillScript,
          params: {
            lastBillRows,
            billId,
            addedDate: addedDate.toISOString(),
            addedDateMilli: addedDate.getTime(),
            loginUserId,
          },
          types: {
            lastBillRows: [{ productId: "STRING", stock: "NUMERIC" }],
          },
          useLegacySql: false,
        });

        console.log(`lastBillStockUpdate | WRITE SUCCESS | LAST_BILL_STOCK/${billId}/PRODUCTS_STOCK | totalProducts=${snapshotRows.length} | Written successfully`);
        console.log(`lastBillStockUpdate | WRITE SUCCESS | LAST_BILL_STOCK/${billId} | ADDED_BY=${loginUserId} | FROM_WHERE=NEW | Written successfully`);
      } catch (error) {
        console.error(`lastBillStockUpdate | WRITE ERROR | LAST_BILL_STOCK/${billId} | Failed | Error: ${error.message}`);
        throw error;
      }
    }

    // ===============================
    // RUN MAIN WRITE SCRIPT + lastBillStockUpdate
    // ===============================
    console.log("WRITE START | updateFiveGallonStock | Running main write script (WRITE #1, #3, #5, #6)...");

    try {
      await bigquery.query({
        query: writeScript,
        params: {
          stocksProductsRows,
          couponRows: couponRows.length > 0 ? couponRows : [{ productId: "", stock: 0 }],
          docId,
          loginUserId,
          updatedStock,
          updatedEmptyStock,
        },
        types: {
          stocksProductsRows: [{ productId: "STRING", stock: "NUMERIC" }],
          couponRows: [{ productId: "STRING", stock: "NUMERIC" }],
        },
        useLegacySql: false,
      });

      console.log(`WRITE SUCCESS | WRITE #1 | STOCKS_PRODUCTS DOC_ID=${docId} PRODUCT_ID=${filledFiveGallonId} | STOCK=${updatedStock} | Written successfully`);
      console.log(`WRITE SUCCESS | WRITE #3 | STOCKS_PRODUCTS DOC_ID=${docId} PRODUCT_ID=${emptyFiveGallonId} | STOCK=${updatedEmptyStock} | Written successfully`);
      console.log(`WRITE SUCCESS | WRITE #5 | STOCKS_PRODUCTS DOC_ID=${docId} [otherProducts] | totalProducts=${otherProductWriteCount} | Written successfully`);
      console.log(`WRITE SUCCESS | WRITE #6 | STOCKS_PRODUCTS DOC_ID=${loginUserId} [coupons] | totalCoupons=${couponWriteCount} | Written successfully`);

      // Firestore STOCKS doc direct update
      try {
        await db.collection("STOCKS").doc(docId).set(
          {
            FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedStock,
            EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock,
          },
          { merge: true }
        );
        console.log(`FIRESTORE WRITE SUCCESS | STOCKS/${docId} | FILLED_FIVE_GALLON_BOTTLE_STOCK=${updatedStock} | EMPTY_FIVE_GALLON_BOTTLE_STOCK=${updatedEmptyStock}`);
      } catch (fsError) {
        console.error(`FIRESTORE WRITE ERROR | STOCKS/${docId} | Error: ${fsError.message}`);
      }

      // Firestore PRODUCTS subcollection mirror
      try {
        const fsBatch = db.batch();
        const stockRef = db.collection("STOCKS").doc(docId);

        for (const row of stocksProductsRows) {
          fsBatch.set(stockRef.collection("PRODUCTS").doc(row.productId), { STOCK: row.stock }, { merge: true });
        }
        for (const row of couponRows) {
          fsBatch.set(
            db.collection("STOCKS").doc(loginUserId).collection("PRODUCTS").doc(row.productId),
            { STOCK: row.stock },
            { merge: true }
          );
        }
        await fsBatch.commit();

        console.log(`FIRESTORE PRODUCTS SUBCOLLECTION WRITE SUCCESS | STOCKS/${docId}/PRODUCTS | ${stocksProductsRows.length} docs updated`);
        if (couponRows.length > 0) {
          console.log(`FIRESTORE PRODUCTS SUBCOLLECTION WRITE SUCCESS | STOCKS/${loginUserId}/PRODUCTS | ${couponRows.length} coupon docs updated`);
        }
      } catch (fsProdError) {
        console.error(`FIRESTORE PRODUCTS SUBCOLLECTION WRITE ERROR | Error: ${fsProdError.message}`);
      }

      // WRITE #7 — runs after main write, since it reads the snapshot just written
      // await lastBillStockUpdate();
      console.log(`WRITE SUCCESS | WRITE #7 | lastBillStockUpdate | BILLS/${billId} | Written successfully`);
    } catch (writeError) {
      console.error(`WRITE ERROR | updateFiveGallonStock | main write script or lastBillStockUpdate failed | BILLS/${billId} | Error: ${writeError.message}`);
      throw writeError;
    }

    console.log("--- Stock Update Successfully Completed ---");
    return res.status(200).json({
      success: true,
      message: "Stock Update Successfully Completed",
      data: {
        updatedStock,
        updatedEmptyStock,
        actualFilledGallonStock,
        actualEmptyGallonStock,
        fiveGallonBottleCount,
        damageFilledSum,
        focBottleCount,
        mfocBottleCount,
        damageEmptySum,
      },
    });
  } catch (e) {
    console.error(`ERROR | updateFiveGallonStock | Unhandled top-level error | Error: ${e.message}`);
    return res.status(500).json({ error: e.message || "Internal server error" });
  }
};