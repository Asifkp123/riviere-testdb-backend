const { bigquery } = require("../bigquery");

const BQ_PROJECT = "riviere-a1ff4";
const T_STOCK_TRANSFER = `\`${BQ_PROJECT}.STOCK_TRANSFER.STOCK_TRANSFER_raw_changelog\``;

/**
 * Fetch Coupon Issue Report from BigQuery using Day-partitioning on timestamp
 * and clustering on TRANSFER_TYPE ('COUPON_TRANSFER').
 */
async function fetchCouponIssueReportBigQuery({
    startDate,
    endDate,
    region,
    staffType,
    staff,
    couponName,
    search,
    page = 0,
    pageSize = 50,
    isExport = false,
}) {
    const startTime = Date.now();
    const p = Math.max(0, parseInt(page, 10) || 0);
    const limit = Math.max(1, parseInt(pageSize, 10) || 50);
    const offset = p * limit;

    // Date range for partition pruning
    let startTimestamp = "2026-01-01 00:00:00";
    let endTimestamp = "2026-12-31 23:59:59";

    if (startDate) {
        startTimestamp = `${startDate} 00:00:00`;
    }
    if (endDate) {
        endTimestamp = `${endDate} 23:59:59`;
    }

    const whereConditions = [
        "timestamp >= TIMESTAMP(@startTimestamp)",
        "timestamp <= TIMESTAMP(@endTimestamp)",
        "TRANSFER_TYPE = 'COUPON_TRANSFER'", // Clustered column filter!
        "operation != 'DELETE'",
    ];

    const params = {
        startTimestamp,
        endTimestamp,
    };

    const postDedupFilters = [
        "JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'",
    ];

    if (region && region !== "Region" && region !== "All") {
        postDedupFilters.push("LOWER(JSON_VALUE(data, '$.REGION_NAME')) = LOWER(@region)");
        params.region = region.trim();
    }

    if (staffType && staffType !== "Staff Type" && staffType !== "All") {
        postDedupFilters.push(`(
            LOWER(COALESCE(JSON_VALUE(data, '$.TRANSFER_TO_STAFF_TYPE'), 'Cashier')) = LOWER(@staffType)
            OR LOWER(JSON_VALUE(data, '$.ADDED_BY_TYPE')) = LOWER(@staffType)
        )`);
        params.staffType = staffType.trim();
    }

    if (staff && staff !== "Staff" && staff !== "All") {
        postDedupFilters.push(`(
            LOWER(JSON_VALUE(data, '$.TRANSFER_TO_STAFF_NAME')) = LOWER(@staff)
            OR LOWER(JSON_VALUE(data, '$.TRANSFER_TO_CASHIER_NAME')) = LOWER(@staff)
            OR LOWER(JSON_VALUE(data, '$.ADDED_BY_NAME')) = LOWER(@staff)
        )`);
        params.staff = staff.trim();
    }

    if (search && search.trim().length > 0) {
        const s = `%${search.trim().toLowerCase()}%`;
        postDedupFilters.push(`(
            LOWER(document_id) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.TRANSFER_TO_STAFF_NAME'), '')) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.TRANSFER_TO_CASHIER_NAME'), '')) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.ADDED_BY_NAME'), '')) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.REGION_NAME'), '')) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ROUTE'), '')) LIKE @search
            OR LOWER(COALESCE(JSON_VALUE(data, '$.ROUTE_NUMBER'), '')) LIKE @search
        )`);
        params.search = s;
    }

    let query = `
      WITH latest_records AS (
        SELECT
          document_id,
          timestamp,
          data,
          ROW_NUMBER() OVER (
            PARTITION BY document_id 
            ORDER BY timestamp DESC
          ) AS row_num
        FROM ${T_STOCK_TRANSFER}
        WHERE ${whereConditions.join(" AND ")}
      ),
      filtered_records AS (
        SELECT
          document_id AS ID,
          timestamp AS ADDED_DATE,
          JSON_VALUE(data, '$.REGION_NAME') AS REGION_NAME,
          COALESCE(
            JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ROUTE'), 
            JSON_VALUE(data, '$.ROUTE_NUMBER'), 
            ''
          ) AS TRANSFER_TO_STAFF_ROUTE,
          COALESCE(
            JSON_VALUE(data, '$.TRANSFER_TO_STAFF_NAME'), 
            JSON_VALUE(data, '$.TRANSFER_TO_CASHIER_NAME'), 
            ''
          ) AS TRANSFER_TO_STAFF_NAME,
          COALESCE(
            JSON_VALUE(data, '$.TRANSFER_TO_STAFF_TYPE'), 
            'Cashier'
          ) AS TRANSFER_TO_STAFF_TYPE,
          JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') AS TRANSFER_TO_STAFF_ID,
          JSON_VALUE(data, '$.ADDED_BY_NAME') AS ADDED_BY_NAME,
          JSON_VALUE(data, '$.ADDED_BY_TYPE') AS ADDED_BY_TYPE,
          JSON_EXTRACT_ARRAY(data, '$.COUPONS') AS COUPONS_RAW
        FROM latest_records
        WHERE row_num = 1
          AND ${postDedupFilters.join(" AND ")}
      )
      SELECT
        ID,
        ADDED_DATE,
        REGION_NAME,
        TRANSFER_TO_STAFF_ROUTE,
        TRANSFER_TO_STAFF_NAME,
        TRANSFER_TO_STAFF_TYPE,
        TRANSFER_TO_STAFF_ID,
        ADDED_BY_NAME,
        ADDED_BY_TYPE,
        COUPONS_RAW,
        COUNT(*) OVER() AS totalCount
      FROM filtered_records
      ORDER BY ADDED_DATE DESC
    `;

    if (!isExport) {
        query += " LIMIT @limit OFFSET @offset";
        params.limit = limit;
        params.offset = offset;
    }

    const [rows] = await bigquery.query({
        query,
        params,
        location: "us",
    });

    const totalCount = rows.length > 0 ? parseInt(rows[0].totalCount || "0", 10) : 0;
    const totalPages = Math.ceil(totalCount / limit) || 1;

    let resultList = [];
    for (const r of rows) {
        let coupons = [];
        if (r.COUPONS_RAW) {
            try {
                const rawArr = Array.isArray(r.COUPONS_RAW)
                    ? r.COUPONS_RAW
                    : (typeof r.COUPONS_RAW === "string" ? JSON.parse(r.COUPONS_RAW) : []);
                coupons = rawArr.map((c) => (typeof c === "string" ? JSON.parse(c) : c));
            } catch (_) {
                coupons = [];
            }
        }

        if (couponName && couponName !== "Coupon Name" && couponName !== "All") {
            const hasMatchingCoupon = coupons.some(
                (c) => (c.couponName || c.NAME || "").toLowerCase().trim() === couponName.toLowerCase().trim()
            );
            if (!hasMatchingCoupon) continue;
        }

        resultList.push({
            ID: r.ID,
            ADDED_DATE: r.ADDED_DATE?.value || r.ADDED_DATE,
            REGION_NAME: r.REGION_NAME || "",
            TRANSFER_TO_STAFF_ROUTE: r.TRANSFER_TO_STAFF_ROUTE || "",
            TRANSFER_TO_STAFF_NAME: r.TRANSFER_TO_STAFF_NAME || "",
            TRANSFER_TO_STAFF_TYPE: r.TRANSFER_TO_STAFF_TYPE || "",
            TRANSFER_TO_STAFF_ID: r.TRANSFER_TO_STAFF_ID || "",
            ADDED_BY_NAME: r.ADDED_BY_NAME || "",
            ADDED_BY_TYPE: r.ADDED_BY_TYPE || "",
            COUPONS: coupons,
        });
    }

    const duration = Date.now() - startTime;
    console.log(`⏱️ [fetchCouponIssueReportBigQuery] Fetched ${resultList.length} rows (total: ${totalCount}) in ${duration}ms`);

    return {
        data: resultList,
        totalCount,
        totalPages,
        currentPage: p,
        pageSize: limit,
    };
}

module.exports = fetchCouponIssueReportBigQuery;
