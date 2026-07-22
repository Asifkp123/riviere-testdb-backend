const admin = require("./firebase");
const algoliasearch = require('algoliasearch'); // v5 named export (was: const algoliasearch = require('algoliasearch'))
const db = admin.firestore();

const COLLECTION_NAME = "BILLS";
const ALGOLIA_APP_ID = process.env.ALGOLIA_APP_ID;
const ALGOLIA_SEARCH_KEY = process.env.BILLS_FILTER_API_KEY;
const algoliaClient = algoliasearch(ALGOLIA_APP_ID, ALGOLIA_SEARCH_KEY);

// =====================================================================
// STATELESS — no server-side session/cache. Every request re-walks from
// the start of the matching result set up to the requested page. Simpler
// and avoids any cross-user cache corruption, at the cost of re-reading
// earlier pages' worth of docs on every request (higher Firestore reads
// for deep pages). No sessionKey needed anymore.
// =====================================================================

// ---------------- FILTER HELPERS ----------------

function hasAnyCouponCustomerFilter({
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  staffType, customerName, fromDate, toDate, couponNameQuery, queryText,
}) {
  return !!(
    (queryText && queryText.trim() !== "") ||
    (regionQuery && regionQuery !== "Region" && regionQuery !== "") ||
    (routeQuery && routeQuery !== "Route" && routeQuery !== "") ||
    (customerCategoryQuery && customerCategoryQuery !== "Customer Type" && customerCategoryQuery !== "") ||
    (serviceDayQuery && serviceDayQuery !== "Service Day" && serviceDayQuery !== "") ||
    (staffType && staffType !== "Staff Type" && staffType !== "") ||
    (customerName && customerName !== "") ||
    (fromDate && toDate) ||
    (couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery !== "")
  );
}

// ---------------- MODEL HELPERS (adjust to your real BILLS schema) ----------------

function billHasCoupons(data) {
  const count = data.COUPON_COUNT ?? 0;
  return typeof count === "number" ? count > 0 : Number(count) > 0;
}

function billMatchesCouponName(data, couponNameQuery) {
  if (!couponNameQuery || couponNameQuery === "Coupon Name" || couponNameQuery.trim() === "") {
    return true;
  }

  const couponData = data.COUPON_DATA;
  if (!couponData || typeof couponData !== "object") return false;

  const target = couponNameQuery.trim().toLowerCase();

  const keyMatch = Object.keys(couponData).some(
    (k) => k.toString().trim().toLowerCase() === target
  );
  if (keyMatch) return true;

  return Object.values(couponData).some((entry) => {
    if (entry && typeof entry === "object" && entry.NAME != null) {
      return entry.NAME.toString().trim().toLowerCase() === target;
    }
    return false;
  });
}

function expandBillDocToCouponModels(data, couponNameQuery) {
  const couponData = data.COUPON_DATA;
  const results = [];

  if (!couponData || typeof couponData !== "object") return results;

  const target =
    couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery.trim() !== ""
      ? couponNameQuery.trim().toLowerCase()
      : null;

  for (const [key, entry] of Object.entries(couponData)) {
    if (!entry || typeof entry !== "object") continue;

    const name = (entry.NAME ?? key ?? "").toString();
    if (target && name.trim().toLowerCase() !== target) continue;

    results.push({
      customerId: data.CUSTOMER_ID ?? "",
      customerName: data.CUSTOMER_NAME ?? "",
      customerPhone: data.CUSTOMER_PHONE ?? "",
      region: data.REGION ?? "",
      route: data.ROUTE_NUMBER ?? "",
      couponName: name,
      couponId: entry.COUPON_ID ?? "",
      quantity:
        typeof entry.QUANTITY === "number" ? Math.trunc(entry.QUANTITY) : 0,
      addedByDateMillis: data.ADDED_BY_DATE_MILLIS ?? null,
    });
  }

  return results;
}

function finalizeCouponCustomerList(list, page) {
  list.forEach((item, i) => {
    item.serialNo = i + 1;
  });
  return list;
}

// ---------------- QUERIES ----------------

function buildCouponCustomerBaseQuery({
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  staffType, customerName, fromDate, toDate,
}) {
  let ref = db.collection(COLLECTION_NAME);

  ref = ref.where("STATUS", "==", "COMPLETED");
  // COUPON_COUNT > 0 intentionally NOT queried here — filtered client-side
  // via billHasCoupons(), to avoid the Firestore inequality/orderBy conflict.

  if (regionQuery && regionQuery !== "" && regionQuery !== "Region" && regionQuery !== "All") {
    ref = ref.where("REGION", "==", regionQuery);
  }
  if (routeQuery && routeQuery !== "" && routeQuery !== "Route" && routeQuery !== "All") {
    ref = ref.where("ROUTE_NUMBER", "==", routeQuery);
  }
  if (
    customerCategoryQuery &&
    customerCategoryQuery !== "" &&
    customerCategoryQuery !== "Customer Type" &&
    customerCategoryQuery !== "All"
  ) {
    ref = ref.where("CUSTOMER_CATEGORY", "==", customerCategoryQuery);
  }
  if (
    serviceDayQuery &&
    serviceDayQuery !== "" &&
    serviceDayQuery !== "Service Day" &&
    serviceDayQuery !== "All"
  ) {
    ref = ref.where("DELIVERY_DAY", "array-contains", serviceDayQuery);
  }
  if (staffType && staffType !== "" && staffType !== "Staff Type" && staffType !== "All") {
    ref = ref.where("ADDED_ADMIN_TYPE", "==", staffType);
  }
  if (customerName && customerName !== "") {
    ref = ref.where("CUSTOMER_NAME", "==", customerName);
  }
  if (fromDate && toDate) {
    const fromD = new Date(fromDate);
    const toD = new Date(toDate);
    const startOfDay = new Date(fromD.getFullYear(), fromD.getMonth(), fromD.getDate());
    const endOfDay = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59, 999);

    ref = ref
      .where("ADDED_BY_DATE_MILLIS", ">=", startOfDay.getTime())
      .where("ADDED_BY_DATE_MILLIS", "<=", endOfDay.getTime());
  }

  return ref.orderBy("ADDED_BY_DATE_MILLIS", "desc");
}

function buildCouponCustomerCountQuery({
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  staffType, customerName, fromDate, toDate,
}) {
  let ref = db.collection(COLLECTION_NAME);

  ref = ref.where("STATUS", "==", "COMPLETED");
  ref = ref.where("COUPON_COUNT", ">", 0); // no orderBy here — inequality is legal alone

  if (regionQuery && regionQuery !== "" && regionQuery !== "Region" && regionQuery !== "All") {
    ref = ref.where("REGION", "==", regionQuery);
  }
  if (routeQuery && routeQuery !== "" && routeQuery !== "Route" && routeQuery !== "All") {
    ref = ref.where("ROUTE_NUMBER", "==", routeQuery);
  }
  if (
    customerCategoryQuery &&
    customerCategoryQuery !== "" &&
    customerCategoryQuery !== "Customer Type" &&
    customerCategoryQuery !== "All"
  ) {
    ref = ref.where("CUSTOMER_CATEGORY", "==", customerCategoryQuery);
  }
  if (
    serviceDayQuery &&
    serviceDayQuery !== "" &&
    serviceDayQuery !== "Service Day" &&
    serviceDayQuery !== "All"
  ) {
    ref = ref.where("DELIVERY_DAY", "array-contains", serviceDayQuery);
  }
  if (staffType && staffType !== "" && staffType !== "Staff Type" && staffType !== "All") {
    ref = ref.where("ADDED_ADMIN_TYPE", "==", staffType);
  }
  if (customerName && customerName !== "") {
    ref = ref.where("CUSTOMER_NAME", "==", customerName);
  }
  if (fromDate && toDate) {
    const fromD = new Date(fromDate);
    const toD = new Date(toDate);
    const startOfDay = new Date(fromD.getFullYear(), fromD.getMonth(), fromD.getDate());
    const endOfDay = new Date(toD.getFullYear(), toD.getMonth(), toD.getDate(), 23, 59, 59, 999);

    ref = ref
      .where("ADDED_BY_DATE_MILLIS", ">=", startOfDay.getTime())
      .where("ADDED_BY_DATE_MILLIS", "<=", endOfDay.getTime());
  }

  return ref;
}

async function countCouponCustomersWithNameFilter({
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  staffType, customerName, fromDate, toDate, couponNameQuery,
}) {
  const scanBatchSize = 200;
  let matchCount = 0;
  let lastDoc = null;

  while (true) {
    let batchQuery = buildCouponCustomerBaseQuery({
      regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
      staffType, customerName, fromDate, toDate,
    }).limit(scanBatchSize);

    if (lastDoc) {
      batchQuery = batchQuery.startAfter(lastDoc);
    }

    const snapshot = await batchQuery.get();
    if (snapshot.empty) break;

    for (const doc of snapshot.docs) {
      const data = doc.data();
      if (billHasCoupons(data) && billMatchesCouponName(data, couponNameQuery)) {
        matchCount++;
      }
    }

    lastDoc = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.docs.length < scanBatchSize) break;
  }

  return matchCount;
}

// ---------------- STATELESS FIRESTORE PAGINATED SEARCH ----------------
// Re-walks from the start of the matching result set every call, up to
// and including the requested page. No cursors or caches are stored
// between requests.

async function searchCouponCustomersFirestoreCursorPaginated({
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  fromDate, toDate, staffType, customerName, couponNameQuery,
  page, pageSize,
}) {
  const hasFilters = hasAnyCouponCustomerFilter({
    regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
    staffType, customerName, fromDate, toDate, couponNameQuery,
  });

  if (!hasFilters) {
    console.log("⚠️ No filters and no queryText — skipping CouponCustomer Firestore request.");
    return { list: [], docCount: 0, totalPages: 0 };
  }

  const batchFetchSize = 40;
  const batchWarnThreshold = 25;
  const finalHitsPerPage = pageSize;

  try {
    console.log(`🔍 Firestore BILLS (coupon customers) — stateless walk to page ${page}...`);

    let targetPageModels = [];
    let ranOutOfData = false;

    const hasCouponNameFilter =
      couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery !== "";

    let carryOver = [];
    let lastRawDoc = null; // carries across page boundaries within this single request

    for (let p = 0; p <= page; p++) {
      let modelAccumulator = [...carryOver];
      carryOver = [];

      let exhausted = false;
      let batchesTried = 0;

      while (modelAccumulator.length < finalHitsPerPage) {
        batchesTried++;
        if (batchesTried === batchWarnThreshold) {
          console.log(
            `⚠️ CouponCustomer page ${p} needed ${batchesTried}+ raw batches to fill ` +
            `— coupon name/count filter may be matching a small fraction of bills.`
          );
        }

        let batchQuery = buildCouponCustomerBaseQuery({
          regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
          staffType, customerName, fromDate, toDate,
        }).limit(batchFetchSize);

        if (lastRawDoc) {
          batchQuery = batchQuery.startAfter(lastRawDoc);
        }

        const snapshot = await batchQuery.get();

        if (snapshot.empty) {
          exhausted = true;
          break;
        }

        for (const doc of snapshot.docs) {
          lastRawDoc = doc;
          const data = doc.data();

          const passesCouponCount = billHasCoupons(data);
          const passesCouponName =
            !hasCouponNameFilter || billMatchesCouponName(data, couponNameQuery);

          if (passesCouponCount && passesCouponName) {
            const expanded = expandBillDocToCouponModels(data, couponNameQuery);
            modelAccumulator.push(...expanded);
            if (modelAccumulator.length >= finalHitsPerPage) break;
          }
        }
      }

      if (modelAccumulator.length > finalHitsPerPage) {
        carryOver = modelAccumulator.slice(finalHitsPerPage);
        modelAccumulator = modelAccumulator.slice(0, finalHitsPerPage);
      }

      if (p === page) {
        targetPageModels = modelAccumulator;
        if (targetPageModels.length === 0 && exhausted && carryOver.length === 0) {
          ranOutOfData = true;
        }
      } else if (modelAccumulator.length === 0 && carryOver.length === 0 && exhausted) {
        ranOutOfData = true;
        break;
      }
    }

    if (ranOutOfData && targetPageModels.length === 0) {
      console.log(`🔍 Requested Coupon Customer page ${page} is beyond available data.`);
      return { list: [], docCount: 0, totalPages: 1 };
    }

    let exactCount;
    if (hasCouponNameFilter) {
      exactCount = await countCouponCustomersWithNameFilter({
        regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
        staffType, customerName, fromDate, toDate, couponNameQuery,
      });
    } else {
      const countSnapshot = await buildCouponCustomerCountQuery({
        regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
        staffType, customerName, fromDate, toDate,
      }).count().get();
      exactCount = countSnapshot.data().count ?? 0;
    }

    const totalPages = Math.max(1, Math.ceil(exactCount / finalHitsPerPage));

    return {
      list: finalizeCouponCustomerList(targetPageModels, page),
      docCount: exactCount,
      totalPages,
    };
  } catch (err) {
    console.error("❌ Firestore pagination error (CouponCustomers):", err);
    return { list: [], docCount: 0, totalPages: 1 };
  }
}

// ---------------- ALGOLIA SEARCH (with Firestore fallback) ----------------

async function searchCouponCustomersWithAlgolia({
  queryText,
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  fromDate, toDate, staffType, customerName, couponNameQuery,
  page, pageSize,
}) {
  try {
    const filtersList = [];

    if (regionQuery && regionQuery !== "" && regionQuery !== "Region" && regionQuery !== "All") {
      filtersList.push(`REGION:"${regionQuery}"`);
    }
    if (routeQuery && routeQuery !== "" && routeQuery !== "Route" && routeQuery !== "All") {
      filtersList.push(`ROUTE_NUMBER:"${routeQuery}"`);
    }
    if (
      customerCategoryQuery &&
      customerCategoryQuery !== "" &&
      customerCategoryQuery !== "Customer Type" &&
      customerCategoryQuery !== "All"
    ) {
      filtersList.push(`CUSTOMER_CATEGORY:"${customerCategoryQuery}"`);
    }
    if (
      serviceDayQuery &&
      serviceDayQuery !== "" &&
      serviceDayQuery !== "Service Day" &&
      serviceDayQuery !== "All"
    ) {
      filtersList.push(`DELIVERY_DAY:"${serviceDayQuery}"`);
    }
    if (staffType && staffType !== "" && staffType !== "Staff Type" && staffType !== "All") {
      filtersList.push(`ADDED_ADMIN_TYPE:"${staffType}"`);
    }
    if (customerName && customerName !== "") {
      filtersList.push(`CUSTOMER_NAME:"${customerName}"`);
    }
    if (fromDate && toDate) {
      const fromMs = new Date(fromDate).getTime();
      const toMs = new Date(toDate).getTime();
      filtersList.push(`ADDED_BY_DATE_MILLIS >= ${fromMs} AND ADDED_BY_DATE_MILLIS <= ${toMs}`);
    }
    if (couponNameQuery && couponNameQuery !== "Coupon Name" && couponNameQuery !== "") {
      filtersList.push(`COUPON_NAMES:"${couponNameQuery}"`);
    }
    filtersList.push(`STATUS:"COMPLETED"`);
    filtersList.push(`COUPON_COUNT > 0`);

    const filters = filtersList.join(" AND ");
    console.log(`📌 Algolia Filters: ${filters}, Page: ${page}`);

    const response = await algoliaClient.search({
      requests: [
        {
          indexName: "bills filter",
          query: (queryText || "").trim(),
          hitsPerPage: pageSize,
          page,
          filters,
        },
      ],
    });

    const result = response.results[0];
    const hits = result.hits || [];

    // Visibility into *why* Algolia returned nothing, instead of silently
    // falling through to Firestore and masking config/index issues.
    console.log(`📊 Algolia response — nbHits: ${result.nbHits}, hits.length: ${hits.length}, nbPages: ${result.nbPages}`);

    if (hits.length > 0) {
      const docCount = result.nbHits ?? hits.length;
      const totalPages = result.nbPages ?? 1;

      let rawList = [];
      for (const hit of hits) {
        rawList.push(...expandBillDocToCouponModels(hit, couponNameQuery));
      }

      return {
        list: finalizeCouponCustomerList(rawList, page),
        docCount,
        totalPages,
        currentPage: result.page ?? page,
      };
    }

    console.log("🔍 Algolia returned 0 hits for these filters. Falling back to structured-filter Firestore search (queryText ignored)...");
  } catch (err) {
    // Log the FULL error object — Algolia errors often carry a `.message`
    // that says exactly which attribute isn't filterable/facetable, or
    // whether the app ID / API key / index name is wrong. Previously this
    // was swallowed and silently fell back to Firestore, hiding config bugs.
    console.error("❌ Algolia coupon customers search error:", err);
    if (err?.message) console.error("   → err.message:", err.message);
    if (err?.status) console.error("   → err.status:", err.status);
    console.log("🔍 Algolia call threw. Falling back to structured-filter Firestore search (queryText ignored)...");
  }

  return searchCouponCustomersFirestoreCursorPaginated({
    regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
    fromDate, toDate, staffType, customerName, couponNameQuery,
    page, pageSize,
  });
}

// ---------------- TOP-LEVEL DISPATCH ----------------

async function searchCouponCustomers({
  page,
  pageSize = 20,
  queryText,
  regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
  fromDate, toDate, staffType, customerName, couponNameQuery,
}) {
  const hasQueryText = queryText && queryText.trim() !== "";
  console.log("Pageee", page);

  if (hasQueryText) {
    return searchCouponCustomersWithAlgolia({
      queryText,
      regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
      fromDate, toDate, staffType, customerName, couponNameQuery,
      page, pageSize,
    });
  }

  return searchCouponCustomersFirestoreCursorPaginated({
    regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
    fromDate, toDate, staffType, customerName, couponNameQuery,
    page, pageSize,
  });
}

// ---------------- EXPRESS ENDPOINTS ----------------

async function fetchInitialCouponCustomers(req, res) {
  try {
    const {
      queryText, regionQuery, routeQuery, customerCategoryQuery,
      serviceDayQuery, fromDate, toDate, staffType, customerName, couponNameQuery,
      pageSize,
    } = req.body;

    const hasFilters = hasAnyCouponCustomerFilter({
      regionQuery, routeQuery, customerCategoryQuery, serviceDayQuery,
      staffType, customerName, fromDate, toDate, couponNameQuery, queryText,
    });

    if (!hasFilters) {
      return res.status(200).json({
        success: true,
        isUsingAlgolia: false,
        list: [],
        currentPage: 0,
        totalPages: 0,
        docCount: 0,
      });
    }

    const result = await searchCouponCustomers({
      page: 0,
      pageSize: pageSize || 20,
      queryText, regionQuery, routeQuery, customerCategoryQuery,
      serviceDayQuery, fromDate, toDate, staffType, customerName, couponNameQuery,
    });

    return res.status(200).json({
      success: true,
      isUsingAlgolia: true,
      list: result.list,
      currentPage: 0,
      totalPages: result.totalPages,
      docCount: result.docCount,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

async function fetchCouponCustomerAtPage(req, res) {
  try {
    const {
      pageIndex, queryText, regionQuery, routeQuery,
      customerCategoryQuery, serviceDayQuery, fromDate, toDate,
      staffType, customerName, couponNameQuery, pageSize,
    } = req.body;

    if (pageIndex == null || pageIndex < 0) {
      return res.status(400).json({ success: false, error: "Invalid pageIndex" });
    }

    const result = await searchCouponCustomers({
      page: pageIndex,
      pageSize: pageSize || 20,
      queryText, regionQuery, routeQuery, customerCategoryQuery,
      serviceDayQuery, fromDate, toDate, staffType, customerName, couponNameQuery,
    });

    return res.status(200).json({
      success: true,
      list: result.list,
      currentPage: pageIndex,
      totalPages: result.totalPages,
      docCount: result.docCount,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  fetchInitialCouponCustomers,
  fetchCouponCustomerAtPage,
};