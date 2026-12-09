const admin = require("../firebase");
const db = admin.firestore();
const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function safeInt(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? Math.trunc(val) : 0;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const asInt = parseInt(trimmed, 10);
    if (!isNaN(asInt) && String(asInt) === trimmed) return asInt;
    const asFloat = parseFloat(trimmed);
    return Number.isFinite(asFloat) ? Math.trunc(asFloat) : 0;
  }
  return 0;
}

function safeDouble(val) {
  if (val === null || val === undefined) return 0.0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0.0;
  const n = parseFloat(String(val));
  return Number.isFinite(n) ? n : 0.0;
}

function toAddedByDateMs(field, clientOffsetMs = 0) {
  if (!field) return Date.UTC(2000, 0, 1) + clientOffsetMs;
  if (typeof field === "object") {
    if (field._seconds !== undefined && field._seconds !== null) {
      return Number(field._seconds) * 1000 + Math.floor(Number(field._nanoseconds || 0) / 1000000);
    }
    if (field.seconds !== undefined && field.seconds !== null) {
      return Number(field.seconds) * 1000 + Math.floor(Number(field.nanoseconds || 0) / 1000000);
    }
  }
  if (typeof field === "string" && field.trim()) {
    const m = field.trim().match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
    if (m) {
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) + clientOffsetMs;
    }
    const parsed = Date.parse(field.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.UTC(2000, 0, 1) + clientOffsetMs;
}

/**
 * BigQuery-backed replacement for SalesManagerMainProvider.fetchProductSalesReportForSm
 */
async function fetchProductSalesReportBigQuery({
  regionId,
  regionName,
  startDate,
  endDate,
  routeNumber = "",
  executiveId = "",
  startMillis,
  endMillis,
  startDateStr,
  endDateStr,
  startString,
  endString,
}) {
  if (!regionId || !startDate || !endDate) {
    throw new Error("regionId, startDate and endDate are required");
  }

  const sDate = new Date(startDate);
  const eDate = new Date(endDate);

  const effStartDateStr =
    startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(startDateStr).trim())
      ? String(startDateStr).trim()
      : `${sDate.getFullYear()}-${pad2(sDate.getMonth() + 1)}-${pad2(sDate.getDate())}`;

  const effEndDateStr =
    endDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(endDateStr).trim())
      ? String(endDateStr).trim()
      : `${eDate.getFullYear()}-${pad2(eDate.getMonth() + 1)}-${pad2(eDate.getDate())}`;

  const effStartString = startString || `${effStartDateStr} 00:00:00`;
  const effEndString = endString || `${effEndDateStr} 23:59:59`;

  const parsedStartMs = Number(startMillis);
  const parsedEndMs = Number(endMillis);
  const effStartMs =
    Number.isFinite(parsedStartMs) && parsedStartMs > 0
      ? parsedStartMs
      : new Date(sDate.getFullYear(), sDate.getMonth(), sDate.getDate(), 0, 0, 0).getTime();
  const effEndMs =
    Number.isFinite(parsedEndMs) && parsedEndMs > 0
      ? parsedEndMs
      : new Date(eDate.getFullYear(), eDate.getMonth(), eDate.getDate(), 23, 59, 59).getTime();

  const effRoute = String(routeNumber || "").trim();
  const effExecId = String(executiveId || "").trim();
  const effRegionName = String(regionName || regionId);

  const conditions = [
    `bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                   AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`,
    `JSON_VALUE(raw_data, '$.REGION_ID') = @regionId`,
  ];

  const bqParams = {
    regionId: String(regionId),
    startDateStr: effStartDateStr,
    endDateStr: effEndDateStr,
    startString: effStartString,
    endString: effEndString,
    startMillis: effStartMs,
    endMillis: effEndMs,
  };

  if (effRoute.length > 0) {
    conditions.push(`ROUTE_NUMBER = @routeNumber`);
    conditions.push(`JSON_VALUE(raw_data, '$.ADDED_BY_DESIGNATION') IN ('SALESMAN', 'DRIVER')`);
    bqParams.routeNumber = effRoute;
  } else if (effExecId.length > 0) {
    conditions.push(`ADDED_BY_ID = @executiveId`);
    bqParams.executiveId = effExecId;
  }

  // Match both Timestamp-stored and String-stored ADDED_BY_DATE (exact Firestore dual-query parity)
  const secExpr = `SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64)`;
  const nanoExpr = `COALESCE(SAFE_CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._nanoseconds') AS INT64), 0)`;
  const tsMillisExpr = `(${secExpr} * 1000 + DIV(${nanoExpr}, 1000000))`;

  conditions.push(`(
    (
      JSON_VALUE(raw_data, '$.ADDED_BY_DATE') IS NOT NULL
      AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') >= @startString
      AND JSON_VALUE(raw_data, '$.ADDED_BY_DATE') <= @endString
    )
    OR
    (
      ${secExpr} IS NOT NULL
      AND ${tsMillisExpr} >= @startMillis
      AND ${tsMillisExpr} <= @endMillis
    )
  )`);

  const billsSql = `
    SELECT document_id, raw_data
    FROM ${T_BILLS}
    WHERE ${conditions.join("\n      AND ")}
  `;

  // Run reference lookups (PRODUCTS, COUPONS) in parallel with BigQuery BILLS query
  const [productSnapshot, fiveGallonSnapshot, couponSnapshot, bqRes] = await Promise.all([
    db
      .collection("PRODUCTS")
      .where("PRODUCT_CATEGORY_NAME", "in", ["Pet Bottles", "Accessories", "Others"])
      .get(),
    db
      .collection("PRODUCTS")
      .where("PRODUCT_CATEGORY_NAME", "==", "Five Gallon Bottle")
      .get(),
    db
      .collection("COUPONS")
      .where("REGION_ID", "==", String(regionId))
      .get(),
    (async () => {
      const [job] = await bigquery.createQueryJob({ query: billsSql, params: bqParams });
      const [rows] = await job.getQueryResults();
      return rows;
    })(),
  ]);

  // Parse and sort bills descending by ADDED_BY_DATE (matching Dart mergedBills.sort)
  const seenIds = new Set();
  const mergedBills = [];
  for (const row of bqRes) {
    if (!row || seenIds.has(row.document_id)) continue;
    seenIds.add(row.document_id);
    try {
      const parsed = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data || {};
      mergedBills.push(parsed);
    } catch (_) {}
  }

  const utcMidnightMs = Date.parse(`${effStartDateStr}T00:00:00Z`);
  const clientOffsetMs = Number.isFinite(utcMidnightMs) ? effStartMs - utcMidnightMs : 0;

  mergedBills.sort((a, b) => toAddedByDateMs(b.ADDED_BY_DATE, clientOffsetMs) - toAddedByDateMs(a.ADDED_BY_DATE, clientOffsetMs));

  // Build product maps preserving Firestore order
  const petBottlesMap = new Map();
  const accessoriesMap = new Map();
  const othersMap = new Map();

  for (const doc of productSnapshot.docs) {
    const data = doc.data() || {};
    const category = typeof data.PRODUCT_CATEGORY_NAME === "string" ? data.PRODUCT_CATEGORY_NAME : "";
    const id = typeof data.PRODUCT_ID === "string" ? data.PRODUCT_ID : "";
    const name = typeof data.PRODUCT_NAME === "string" ? data.PRODUCT_NAME : "";
    const image = typeof data.PRODUCT_IMAGE === "string" ? data.PRODUCT_IMAGE : "";

    const detail = {
      productId: id,
      productName: name,
      imageUrl: image,
      count: 0,
      productTotal: 0.0,
    };

    if (category === "Pet Bottles") {
      petBottlesMap.set(id, detail);
    } else if (category === "Accessories") {
      accessoriesMap.set(id, detail);
    } else if (category === "Others") {
      othersMap.set(id, detail);
    }
  }

  // Five gallon price lookup
  let fiveGallonPriceForSm = 0.0;
  if (!fiveGallonSnapshot.empty) {
    const firstData = fiveGallonSnapshot.docs[0].data() || {};
    const priceMap = firstData.PRODUCT_PRICE && typeof firstData.PRODUCT_PRICE === "object" ? firstData.PRODUCT_PRICE : null;
    const regionData = priceMap && priceMap[effRegionName] && typeof priceMap[effRegionName] === "object" ? priceMap[effRegionName] : null;
    fiveGallonPriceForSm = safeDouble(regionData ? regionData.PRICE : 0.0);
  }

  // Build coupon map and coolerCouponIds set
  const couponDataMap = new Map();
  const coolerCouponIds = new Set();

  for (const doc of couponSnapshot.docs) {
    const data = doc.data() || {};
    const id = data.COUPON_ID !== undefined && data.COUPON_ID !== null ? String(data.COUPON_ID) : "";
    const couponProductsMap = data.COUPON_PRODUCTS;
    if (couponProductsMap && typeof couponProductsMap === "object" && Object.keys(couponProductsMap).length > 0 && id.length > 0) {
      coolerCouponIds.add(id);
    }
    if (!id) continue;
    couponDataMap.set(id, {
      productId: id,
      productName: data.NAME !== undefined && data.NAME !== null ? String(data.NAME) : "",
      imageUrl: data.COUPON_IMAGE !== undefined && data.COUPON_IMAGE !== null ? String(data.COUPON_IMAGE) : "",
      count: 0,
      productTotal: 0.0,
    });
  }

  // Aggregate bill data identically to Dart fetchProductSalesReportForSm
  let tempFiveGallon = 0;
  let tempFoc = 0;
  let tempMFoc = 0;
  let tempTotal = 0.0;

  const coolerProductId = "1747819277742";

  for (const data of mergedBills) {
    const focCount = safeInt(data.FOC_BOTTLES);
    const mFocCount = safeInt(data.M_FOC_BOTTLES);
    const bottleCount = safeInt(data.FILLED_FIVE_GALLON_BOTTLE);

    tempFoc += focCount;
    tempMFoc += mFocCount;
    tempFiveGallon += bottleCount + focCount + mFocCount;
    tempTotal += safeDouble(data.FIVE_GALLON_BOTTLE_VAT_AMOUNT_TOTAL) + safeDouble(data.COUPON_LEAF_ALL_SOLD_TOTAL);

    // Products
    const productData = data.PRODUCTS;
    if (productData && typeof productData === "object" && !Array.isArray(productData)) {
      for (const info of Object.values(productData)) {
        if (!info || typeof info !== "object" || Array.isArray(info)) continue;
        if (info.AGREEMENT_TYPE !== undefined && info.AGREEMENT_TYPE !== null && String(info.AGREEMENT_TYPE) === "LOST") {
          continue;
        }

        const quantity = safeInt(info.QUANTITY);
        const focQuantity = safeInt(info.FOC_QUANTITY);
        const totalQty = quantity + focQuantity;
        if (totalQty <= 0) continue;

        const category = info.CATEGORY !== undefined && info.CATEGORY !== null ? String(info.CATEGORY) : "";
        const productId = info.PRODUCT_ID !== undefined && info.PRODUCT_ID !== null ? String(info.PRODUCT_ID) : "";
        const plan = info.PLAN !== undefined && info.PLAN !== null ? String(info.PLAN) : "";

        let amount = 0.0;
        if (info.PRODUCT_VAT_AMOUNT_TOTAL !== undefined && info.PRODUCT_VAT_AMOUNT_TOTAL !== null) {
          amount = safeDouble(info.PRODUCT_VAT_AMOUNT_TOTAL);
          if (category === "Accessories" && plan === "Facility") amount = 0.0;
        } else {
          amount = safeDouble(info.PRICE) * quantity;
        }

        if (category === "Pet Bottles" && petBottlesMap.has(productId)) {
          const e = petBottlesMap.get(productId);
          e.count += totalQty;
          e.productTotal += amount;
        } else if (category === "Accessories" && accessoriesMap.has(productId)) {
          let finalQty = totalQty;
          if (productId === coolerProductId) {
            const couponDataFromBill = data.COUPON_DATA;
            if (couponDataFromBill && typeof couponDataFromBill === "object" && !Array.isArray(couponDataFromBill)) {
              for (const coupon of Object.values(couponDataFromBill)) {
                if (!coupon || typeof coupon !== "object" || Array.isArray(coupon)) continue;
                const couponName = coupon.NAME !== undefined && coupon.NAME !== null ? String(coupon.NAME) : "";
                const couponId = coupon.COUPON_ID !== undefined && coupon.COUPON_ID !== null ? String(coupon.COUPON_ID) : "";
                if (coolerCouponIds.has(couponId) || couponName.toLowerCase().includes("cooler")) {
                  finalQty += safeInt(coupon.QUANTITY);
                }
              }
            }
          }
          const e = accessoriesMap.get(productId);
          e.count += finalQty;
          e.productTotal += amount;
        } else if (category === "Others" && othersMap.has(productId)) {
          const e = othersMap.get(productId);
          e.count += totalQty;
          e.productTotal += amount;
        }
      }
    }

    // Coupons
    const couponData = data.COUPON_DATA;
    if (couponData && typeof couponData === "object" && !Array.isArray(couponData)) {
      for (const info of Object.values(couponData)) {
        if (!info || typeof info !== "object" || Array.isArray(info)) continue;
        const quantity = safeInt(info.QUANTITY);
        if (quantity <= 0) continue;

        const couponId = info.COUPON_ID !== undefined && info.COUPON_ID !== null ? String(info.COUPON_ID) : "";
        const vatTotal = safeDouble(info.COUPON_VAT_AMOUNT_TOTAL);

        if (couponDataMap.has(couponId)) {
          const e = couponDataMap.get(couponId);
          e.count += quantity;
          e.productTotal += vatTotal;
        } else {
          couponDataMap.set(couponId, {
            productId: couponId,
            productName: info.NAME !== undefined && info.NAME !== null ? String(info.NAME) : "",
            imageUrl: info.IMAGE_URL !== undefined && info.IMAGE_URL !== null ? String(info.IMAGE_URL) : "",
            count: quantity,
            productTotal: vatTotal,
          });
        }
      }
    }
  }

  return {
    fiveGallonPriceForSm,
    focBottlesCountForSm: tempFoc,
    mFocBottlesCountForSm: tempMFoc,
    fiveGallonBottleCountForSm: tempFiveGallon,
    totalPriceAmount: tempTotal,
    productReportPetBottlesForSm: Array.from(petBottlesMap.values()),
    productReportAccessoriesForSm: Array.from(accessoriesMap.values()),
    others: Array.from(othersMap.values()),
    productReportCoupons: Array.from(couponDataMap.values()),
  };
}

module.exports = { fetchProductSalesReportBigQuery };
