const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_STOCK_TRANSFER = `\`${BQ_PROJECT}.STOCK_TRANSFER.STOCK_TRANSFER_raw_changelog\``;
const T_MARK_DAMAGE = `\`${BQ_PROJECT}.MARK_DAMAGE.MARK_DAMAGE_raw_changelog\``;

/**
 * Controller to fetch aggregated Route and Sales Executive stats for Store Operator Daily Closing table.
 * Aggregates STOCK_TRANSFER (LOADED, UNLOADED) and MARK_DAMAGE via BigQuery.
 *
 * Query Params / Body:
 * - regionId: string (required)
 * - startDate: string (e.g., 'YYYY-MM-DD 00:00:00' or 'YYYY-MM-DD')
 * - endDate: string (e.g., 'YYYY-MM-DD 23:59:59' or 'YYYY-MM-DD')
 */
async function fetchRouteTableStats(req, res) {
  try {
    const regionId = req.body?.regionId || req.query?.regionId || "";
    let startDate = req.body?.startDate || req.query?.startDate || "";
    let endDate = req.body?.endDate || req.query?.endDate || "";

    if (!regionId) {
      return res.status(400).json({
        success: false,
        message: "regionId is required",
      });
    }

    // Default to today if date not passed
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    if (!startDate) {
      startDate = `${todayStr} 00:00:00`;
    } else if (startDate.length === 10) {
      startDate = `${startDate} 00:00:00`;
    }

    if (!endDate) {
      endDate = `${todayStr} 23:59:59`;
    } else if (endDate.length === 10) {
      endDate = `${endDate} 23:59:59`;
    }

    // Calculate partition dates (UTC partition boundaries)
    // UAE is UTC+4, so subtract 2 days from start date to be safe against timezone boundary shifts
    const startObj = new Date(startDate.includes("T") ? startDate : startDate.replace(" ", "T"));
    const partFromDate = new Date(
      (isNaN(startObj.getTime()) ? now.getTime() : startObj.getTime()) - 2 * 24 * 60 * 60 * 1000
    );
    const partFrom = `${partFromDate.getUTCFullYear()}-${pad(partFromDate.getUTCMonth() + 1)}-${pad(
      partFromDate.getUTCDate()
    )}`;

    // If endDate is older than 30 days ago, set an upper partition bound; otherwise leave open
    const endObj = new Date(endDate.includes("T") ? endDate : endDate.replace(" ", "T"));
    let partToClause = "";
    const queryParams = {
      partFrom,
      regionId,
      startDate,
      endDate,
    };

    if (!isNaN(endObj.getTime()) && endObj.getTime() < now.getTime() - 30 * 24 * 60 * 60 * 1000) {
      const partToDate = new Date(endObj.getTime() + 30 * 24 * 60 * 60 * 1000);
      queryParams.partTo = `${partToDate.getUTCFullYear()}-${pad(partToDate.getUTCMonth() + 1)}-${pad(
        partToDate.getUTCDate()
      )}`;
      partToClause = "AND timestamp <= TIMESTAMP(@partTo)";
    }

    // ----------------------------------------------------
    // Query 1: STOCK_TRANSFER (Routes & Sales Executives)
    // ----------------------------------------------------
    const sqlStockTransfer = `
      SELECT
        JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') AS routeNumber,
        JSON_VALUE(data, '$.TRANSFER_TO_EXECUTIVE_ID') AS executiveId,
        JSON_VALUE(data, '$.TRANSFER_TYPE') AS transferType,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
      FROM (
        SELECT data, document_id, operation,
               ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
        FROM ${T_STOCK_TRANSFER}
        WHERE timestamp >= TIMESTAMP(@partFrom)
          ${partToClause}
      )
      WHERE rn = 1 AND operation != 'DELETE'
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
        AND JSON_VALUE(data, '$.TRANSFER_TYPE') IN ('LOADED', 'UNLOADED')
        AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
        AND JSON_VALUE(data, '$.ADDED_DATE') <= @endDate
      GROUP BY 1, 2, 3
    `;

    // ----------------------------------------------------
    // Query 2: MARK_DAMAGE for Routes
    // (ADDED_BY_TYPE != 'Sales Executive' and ROUTE_NUMBER array-contains route)
    // ----------------------------------------------------
    const sqlMarkDamageRoutes = `
      SELECT
        routeNumber,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS damageFilled,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptyDamaged
      FROM (
        SELECT data, document_id, operation,
               ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
        FROM ${T_MARK_DAMAGE}
        WHERE timestamp >= TIMESTAMP(@partFrom)
          ${partToClause}
      )
      CROSS JOIN UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS routeNumber
      WHERE rn = 1 AND operation != 'DELETE'
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND (JSON_VALUE(data, '$.ADDED_BY_TYPE') != 'Sales Executive' OR JSON_VALUE(data, '$.ADDED_BY_TYPE') IS NULL)
        AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
        AND JSON_VALUE(data, '$.ADDED_DATE') <= @endDate
      GROUP BY routeNumber
    `;

    // ----------------------------------------------------
    // Query 3: MARK_DAMAGE for Sales Executives
    // (ADDED_BY_TYPE == 'Sales Executive' and ADDED_BY == executiveId)
    // ----------------------------------------------------
    const sqlMarkDamageExec = `
      SELECT
        JSON_VALUE(data, '$.ADDED_BY') AS executiveId,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS damageFilled,
        SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptyDamaged
      FROM (
        SELECT data, document_id, operation,
               ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
        FROM ${T_MARK_DAMAGE}
        WHERE timestamp >= TIMESTAMP(@partFrom)
          ${partToClause}
      )
      WHERE rn = 1 AND operation != 'DELETE'
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Sales Executive'
        AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate
        AND JSON_VALUE(data, '$.ADDED_DATE') <= @endDate
      GROUP BY 1
    `;

    // Run BigQuery aggregations in parallel
    const [[stRows], [mdRouteRows], [mdExecRows]] = await Promise.all([
      bigquery.query({ query: sqlStockTransfer, params: queryParams }),
      bigquery.query({ query: sqlMarkDamageRoutes, params: queryParams }),
      bigquery.query({ query: sqlMarkDamageExec, params: queryParams }),
    ]);

    const routeStats = {};
    const executiveStats = {};

    function getRouteEntry(routeNo) {
      if (!routeNo) return null;
      const key = String(routeNo).trim();
      if (!key) return null;
      if (!routeStats[key]) {
        routeStats[key] = {
          totalLoaded: 0,
          totalReturned: 0,
          damage: 0,
          emptyBottles: 0,
        };
      }
      return routeStats[key];
    }

    function getExecutiveEntry(execId) {
      if (!execId) return null;
      const key = String(execId).trim();
      if (!key) return null;
      if (!executiveStats[key]) {
        executiveStats[key] = {
          totalLoaded: 0,
          totalReturned: 0,
          damage: 0,
          emptyBottles: 0,
        };
      }
      return executiveStats[key];
    }

    // Process STOCK_TRANSFER results
    for (const row of stRows) {
      const type = String(row.transferType || "").toUpperCase();
      const filled = Math.round(Number(row.filledSum) || 0);
      const empty = Math.round(Number(row.emptySum) || 0);

      if (row.routeNumber) {
        const entry = getRouteEntry(row.routeNumber);
        if (entry) {
          if (type === "LOADED") {
            entry.totalLoaded += filled;
          } else if (type === "UNLOADED") {
            entry.totalReturned += filled;
            entry.emptyBottles += empty;
          }
        }
      }

      if (row.executiveId) {
        const entry = getExecutiveEntry(row.executiveId);
        if (entry) {
          if (type === "LOADED") {
            entry.totalLoaded += filled;
          } else if (type === "UNLOADED") {
            entry.totalReturned += filled;
            entry.emptyBottles += empty;
          }
        }
      }
    }

    // Process MARK_DAMAGE results for routes
    for (const row of mdRouteRows) {
      const entry = getRouteEntry(row.routeNumber);
      if (entry) {
        const filledDamaged = Math.round(Number(row.damageFilled) || 0);
        const emptyDamaged = Math.round(Number(row.emptyDamaged) || 0);
        entry.damage += filledDamaged + emptyDamaged;
      }
    }

    // Process MARK_DAMAGE results for sales executives
    for (const row of mdExecRows) {
      const entry = getExecutiveEntry(row.executiveId);
      if (entry) {
        const filledDamaged = Math.round(Number(row.damageFilled) || 0);
        const emptyDamaged = Math.round(Number(row.emptyDamaged) || 0);
        entry.damage += filledDamaged + emptyDamaged;
      }
    }

    return res.status(200).json({
      success: true,
      regionId,
      startDate,
      endDate,
      routeStats,
      executiveStats,
    });
  } catch (error) {
    console.error("Error in fetchRouteTableStats BigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch route table stats",
    });
  }
}

module.exports = {
  fetchRouteTableStats,
};
