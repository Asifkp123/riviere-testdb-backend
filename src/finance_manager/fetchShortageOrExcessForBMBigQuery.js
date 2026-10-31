const { bigquery } = require("../bigquery");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
    return String(n).padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}/.test(input)) {
        const [year, month, day] = input.split("T")[0].split("-").map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

/**
 * Optimized Region-Wise Shortage or Excess Fetch via BigQuery for Branch Manager
 *
 * @param {Object} params
 * @param {string} params.type 'Shortage' | 'Excess'
 * @param {string} params.regionId
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 */
async function fetchShortageOrExcessForBMBigQuery({ type, regionId, startDate, endDate }) {
    if (!type) throw new Error("type is required");
    if (!regionId) throw new Error("regionId is required");

    const startTime = Date.now();
    console.log("========== fetchShortageOrExcessForBMBigQuery (Region-Wise) ==========");
    console.log({ type, regionId, startDate, endDate });

    let start = toDateObj(startDate);
    let end = toDateObj(endDate);

    if (!start || !end) {
        const today = new Date();
        start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
        end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime() / 1000);
    const endTimestampSeconds = Math.floor(new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime() / 1000);

    const limitDateObj = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 2, 0, 0, 0, 0);
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    console.log(`📅 Filter Range: [${startOfDay}] to [${endOfDay}] | Timestamp seconds: [${startTimestampSeconds}] to [${endTimestampSeconds}] | Region: [${regionId}]`);

    const query = `
      WITH LatestDocs AS (
        SELECT 
          document_name,
          ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
        FROM ${T_SHORTAGE}
        WHERE timestamp >= TIMESTAMP('${timestampLimit}')
          AND (
            (JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL AND JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay)
            OR 
            (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
             SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
             SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
          )
          AND JSON_VALUE(data, '$.TYPE') = @type
          AND JSON_VALUE(data, '$.REGION_ID') = @regionId
          AND JSON_VALUE(data, '$.APPROVAL_STATUS') IN ('PENDING', 'REJECT')
        GROUP BY document_name
        HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
      )
      SELECT 
        COALESCE(
          ARRAY_TO_STRING(JSON_VALUE_ARRAY(data, '$.ROUTE_NUMBER'), ', '),
          JSON_VALUE(data, '$.ROUTE_NUMBER'),
          ''
        ) AS route,
        COALESCE(JSON_VALUE(product, '$.productName'), '') AS product_name,
        COALESCE(SAFE_CAST(JSON_VALUE(product, '$.quantity') AS INT64), 0) AS quantity,
        COALESCE(SAFE_CAST(JSON_VALUE(product, '$.PRICE') AS FLOAT64), 0.0) AS price
      FROM LatestDocs,
      UNNEST(JSON_EXTRACT_ARRAY(data, '$.OTHER_PRODUCTS')) AS product
      WHERE product IS NOT NULL
    `;

    const bqOptions = {
        query,
        params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, type, regionId }
    };

    const [job] = await bigquery.createQueryJob(bqOptions);
    const [rows] = await job.getQueryResults();
    const [metadata] = await job.getMetadata();

    const dataBytesProcessed = metadata?.statistics?.query?.totalBytesProcessed || 0;
    const dataBytesBilled = metadata?.statistics?.query?.totalBytesBilled || 0;
    const totalBytesProcessed_MB = (Number(dataBytesProcessed) / (1024 * 1024)).toFixed(2);
    const totalBytesBilled_MB = (Number(dataBytesBilled) / (1024 * 1024)).toFixed(2);
    const isCacheHit = metadata?.statistics?.query?.cacheHit || false;
    const slotMs = metadata?.statistics?.query?.totalSlotMs || 0;

    const resultList = rows.map((r) => ({
        route: r.route || "",
        product_name: r.product_name || "",
        quantity: toInt(r.quantity),
        price: toDouble(r.price),
    }));

    const totalQty = resultList.reduce((sum, item) => sum + item.quantity, 0);
    const totalAmt = resultList.reduce((sum, item) => sum + (item.quantity * item.price), 0);

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📍 REGION ID           : ${regionId}`);
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log(`📄 Total Result Docs    : ${resultList.length}`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");
    console.log(`🔴 Total Shortage/Excess records: ${resultList.length}, Total Quantity: ${totalQty}, Total Amount: ${totalAmt.toFixed(2)} AED`);

    return resultList;
}

module.exports = fetchShortageOrExcessForBMBigQuery;
