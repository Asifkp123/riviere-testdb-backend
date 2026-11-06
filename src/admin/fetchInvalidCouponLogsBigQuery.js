const { bigquery } = require("../bigquery");
const { db } = require("../firebase");

const BQ_PROJECT = "riviere-a1ff4";
const T_CHANGELOG = `\`${BQ_PROJECT}.INVALID_COUPON_LOGS.invalid_coupon_logs_raw_changelog\``;

/**
 * Fetch Invalid Coupon Scan Logs from BigQuery with dynamic filters and pagination.
 * Falls back to Firestore if the BigQuery table has not yet been populated.
 */
async function fetchInvalidCouponLogsBigQuery({
  startDate,
  endDate,
  region,
  route,
  staffRole,
  queryText,
  page = 0,
  pageSize = 20,
}) {
  const startTime = Date.now();
  const p = Math.max(0, parseInt(page, 10) || 0);
  const limit = Math.max(1, parseInt(pageSize, 10) || 20);
  const offset = p * limit;

  try {
    const postDedupFilters = [
      "operation != 'DELETE'",
    ];
    const params = {
      limit,
      offset,
    };

    if (startDate && startDate.trim()) {
      postDedupFilters.push("DATE(timestamp) >= @startDate");
      params.startDate = startDate.trim();
    }
    if (endDate && endDate.trim()) {
      postDedupFilters.push("DATE(timestamp) <= @endDate");
      params.endDate = endDate.trim();
    }

    if (region && region !== "Region" && region !== "All" && region.trim()) {
      postDedupFilters.push("LOWER(JSON_VALUE(data, '$.region')) = LOWER(@region)");
      params.region = region.trim();
    }

    if (route && route !== "Route" && route !== "All" && route.trim()) {
      postDedupFilters.push("LOWER(JSON_VALUE(data, '$.route')) = LOWER(@route)");
      params.route = route.trim();
    }

    if (staffRole && staffRole !== "Staff Role" && staffRole !== "All" && staffRole.trim()) {
      postDedupFilters.push("LOWER(JSON_VALUE(data, '$.staffRole')) = LOWER(@staffRole)");
      params.staffRole = staffRole.trim();
    }

    if (queryText && queryText.trim()) {
      const q = `%${queryText.trim().toLowerCase()}%`;
      postDedupFilters.push(`(
        LOWER(document_id) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.scannedBarcode'), '')) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.reason'), '')) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.staffName'), '')) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.whoScanned'), '')) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.customerName'), '')) LIKE @q
        OR LOWER(COALESCE(JSON_VALUE(data, '$.bookId'), '')) LIKE @q
      )`);
      params.q = q;
    }

    const whereClause = postDedupFilters.length > 0
      ? `WHERE ${postDedupFilters.join(" AND ")}`
      : "";

    const query = `
      WITH deduplicated AS (
        SELECT
          document_id AS id,
          timestamp,
          operation,
          JSON_VALUE(data, '$.scannedBarcode') AS scannedBarcode,
          JSON_VALUE(data, '$.serialNumber') AS serialNumber,
          JSON_VALUE(data, '$.reason') AS reason,
          JSON_VALUE(data, '$.staffName') AS staffName,
          JSON_VALUE(data, '$.staffRole') AS staffRole,
          JSON_VALUE(data, '$.whoScanned') AS whoScanned,
          JSON_VALUE(data, '$.staffId') AS staffId,
          JSON_VALUE(data, '$.route') AS route,
          JSON_VALUE(data, '$.region') AS region,
          JSON_VALUE(data, '$.regionId') AS regionId,
          CAST(JSON_VALUE(data, '$.bookNumber') AS INT64) AS bookNumber,
          JSON_VALUE(data, '$.bookId') AS bookId,
          JSON_VALUE(data, '$.couponId') AS couponId,
          JSON_VALUE(data, '$.couponName') AS couponName,
          JSON_VALUE(data, '$.series') AS series,
          JSON_VALUE(data, '$.customerId') AS customerId,
          JSON_VALUE(data, '$.customerName') AS customerName,
          JSON_VALUE(data, '$.fromWhere') AS fromWhere,
          JSON_VALUE(data, '$.dateFormatted') AS dateFormatted,
          JSON_VALUE(data, '$.date') AS date,
          CAST(JSON_VALUE(data, '$.dateMillis') AS INT64) AS dateMillis
        FROM ${T_CHANGELOG}
        QUALIFY ROW_NUMBER() OVER(PARTITION BY document_id ORDER BY timestamp DESC) = 1
      )
      SELECT
        *,
        COUNT(1) OVER() AS totalCount
      FROM deduplicated
      ${whereClause}
      ORDER BY timestamp DESC
      LIMIT @limit OFFSET @offset
    `;

    const [rows] = await bigquery.query({
      query,
      params,
      location: "us",
    });

    const totalCount = rows.length > 0 ? parseInt(rows[0].totalCount || "0", 10) : 0;
    const totalPages = Math.ceil(totalCount / limit) || 1;

    console.log(`⏱️ [fetchInvalidCouponLogsBigQuery] Fetched ${rows.length} rows (total: ${totalCount}) from BigQuery in ${Date.now() - startTime}ms`);

    return {
      success: true,
      data: rows,
      totalCount,
      totalPages,
      currentPage: p,
      pageSize: limit,
      source: "bigquery",
    };
  } catch (bqError) {
    console.warn(`⚠️ [fetchInvalidCouponLogsBigQuery] BigQuery query failed (${bqError.message}). Falling back to Firestore...`);
    return await fetchFromFirestoreFallback({
      startDate,
      endDate,
      region,
      route,
      staffRole,
      queryText,
      page: p,
      pageSize: limit,
    });
  }
}

async function fetchFromFirestoreFallback({
  startDate,
  endDate,
  region,
  route,
  staffRole,
  queryText,
  page,
  pageSize,
}) {
  let query = db.collection("INVALID_COUPON_LOGS");

  if (region && region !== "Region" && region !== "All") {
    query = query.where("region", "==", region);
  }
  if (route && route !== "Route" && route !== "All") {
    query = query.where("route", "==", route);
  }
  if (staffRole && staffRole !== "Staff Role" && staffRole !== "All") {
    query = query.where("staffRole", "==", staffRole);
  }

  query = query.orderBy("dateMillis", "desc");

  const snap = await query.get();
  let list = snap.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));

  // Date filtering in memory
  if (startDate) {
    const startMs = new Date(`${startDate}T00:00:00`).getTime();
    list = list.filter((item) => (item.dateMillis || 0) >= startMs);
  }
  if (endDate) {
    const endMs = new Date(`${endDate}T23:59:59`).getTime();
    list = list.filter((item) => (item.dateMillis || 0) <= endMs);
  }

  // Text search in memory
  if (queryText && queryText.trim()) {
    const q = queryText.trim().toLowerCase();
    list = list.filter((item) => {
      return (
        (item.scannedBarcode || "").toLowerCase().includes(q) ||
        (item.reason || "").toLowerCase().includes(q) ||
        (item.staffName || "").toLowerCase().includes(q) ||
        (item.whoScanned || "").toLowerCase().includes(q) ||
        (item.customerName || "").toLowerCase().includes(q) ||
        (item.bookId || "").toLowerCase().includes(q)
      );
    });
  }

  const totalCount = list.length;
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const pagedData = list.slice(page * pageSize, (page + 1) * pageSize);

  console.log(`⏱️ [fetchInvalidCouponLogsBigQuery] Fetched ${pagedData.length} rows (total: ${totalCount}) from Firestore fallback`);

  return {
    success: true,
    data: pagedData,
    totalCount,
    totalPages,
    currentPage: page,
    pageSize,
    source: "firestore_fallback",
  };
}

module.exports = fetchInvalidCouponLogsBigQuery;

