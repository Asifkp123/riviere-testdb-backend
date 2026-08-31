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
    return n.toString().padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string} params.type
 * @param {string} params.regionId
 * @param {string|Date} [params.startDate]
 * @param {string|Date} [params.endDate]
 */
async function fetchShortageOrExcessForBMBigQuery({ type, regionId, startDate, endDate }) {
    if (!type) throw new Error("type is required");
    if (!regionId) throw new Error("regionId is required");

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

    const startTimestampSeconds = Math.floor(start.getTime() / 1000);
    const endTimestampSeconds = Math.floor(end.getTime() / 1000);

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    const query = `
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_SHORTAGE}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND (
          (JSON_VALUE(data, '$.ADDED_DATE') IS NOT NULL AND JSON_VALUE(data, '$.ADDED_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_DATE') <= @endOfDay)
          OR 
          (JSON_VALUE(data, '$.ADDED_DATE._seconds') IS NOT NULL AND 
           CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
           CAST(JSON_VALUE(data, '$.ADDED_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        )
        AND JSON_VALUE(data, '$.TYPE') = @type
        AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        AND JSON_VALUE(data, '$.APPROVAL_STATUS') IN ('PENDING', 'REJECT')
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    `;

    const bqOptions = {
        query: query,
        params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, type, regionId }
    };

    const [rows] = await bigquery.query(bqOptions);
    console.log(`Total docs fetched: ${rows.length}`);

    const resultList = [];

    for (const row of rows) {
        if (!row.data) continue;
        let data;
        try {
            data = JSON.parse(row.data);
        } catch (e) {
            continue;
        }

        console.log(`Processing docId: ${row.document_id}, data:`, data);

        const otherProducts = data.OTHER_PRODUCTS || [];
        
        let routeNumbers = "";
        if (Array.isArray(data.ROUTE_NUMBER)) {
            routeNumbers = data.ROUTE_NUMBER.join(", ");
        } else if (data.ROUTE_NUMBER !== undefined && data.ROUTE_NUMBER !== null) {
            routeNumbers = data.ROUTE_NUMBER.toString();
        }

        console.log(`Route numbers: ${routeNumbers}, otherProducts count: ${otherProducts.length}`);

        for (const product of otherProducts) {
            if (!product) continue;
            const quantity = toInt(product.quantity || 0);
            const price = toDouble(product.PRICE || 0.0);

            console.log(`  ➝ Product: ${product.productName}, Qty: ${quantity}, Price: ${price}`);

            resultList.push({
                route: routeNumbers,
                product_name: product.productName || "",
                quantity: quantity,
                price: price,
            });
        }
    }

    console.log(`Final result list length: ${resultList.length}`);
    return resultList;
}

module.exports = fetchShortageOrExcessForBMBigQuery;
