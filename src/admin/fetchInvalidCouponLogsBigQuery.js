const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_CHANGELOG = `\`${BQ_PROJECT}.INVALID_COUPON_LOGS.invalid_coupon_logs_raw_changelog\``;

/**
 * Fetch Invalid Coupon Scan Logs exclusively from BigQuery with dynamic filters and pagination.
 * All filters (Date, Region, Route, Role, Search Query) execute natively in BigQuery.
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
      postDedupFilters.push("LOWER(region) = LOWER(@region)");
      params.region = region.trim();
    }

    if (route && route !== "Route" && route !== "All" && route.trim()) {
      postDedupFilters.push("LOWER(route) = LOWER(@route)");
      params.route = route.trim();
    }

    if (staffRole && staffRole !== "Staff Role" && staffRole !== "All" && staffRole.trim()) {
      const normalizedRole = staffRole.trim().toLowerCase();
      if (normalizedRole === "salesman" || normalizedRole === "sales") {
        postDedupFilters.push("LOWER(staffRole) IN ('salesman', 'sales')");
      } else {
        postDedupFilters.push("LOWER(staffRole) = LOWER(@staffRole)");
        params.staffRole = staffRole.trim();
      }
    }

    if (queryText && queryText.trim()) {
      const q = `%${queryText.trim().toLowerCase()}%`;
      postDedupFilters.push(`(
        LOWER(id) LIKE @q
        OR LOWER(COALESCE(scannedBarcode, '')) LIKE @q
        OR LOWER(COALESCE(reason, '')) LIKE @q
        OR LOWER(COALESCE(staffName, '')) LIKE @q
        OR LOWER(COALESCE(whoScanned, '')) LIKE @q
        OR LOWER(COALESCE(customerName, '')) LIKE @q
        OR LOWER(COALESCE(bookId, '')) LIKE @q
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
    console.error(`❌ [fetchInvalidCouponLogsBigQuery] BigQuery query failed: ${bqError.message}`);
    throw bqError;
  }
}

module.exports = fetchInvalidCouponLogsBigQuery;
