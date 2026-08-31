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
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.SERVICE_AGREEMENTS_raw_changelog\``;

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchDepositReturnsForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("========== fetchDepositReturnsForBMBigQuery (Region-Wise) ==========");
    console.log({ startDate, endDate, regionId });

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const startTimestampSeconds = Math.floor(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const limitDateObj = new Date(start.getTime() - (2 * 24 * 60 * 60 * 1000));
    const timestampLimit = `${limitDateObj.getFullYear()}-${pad2(limitDateObj.getMonth() + 1)}-${pad2(limitDateObj.getDate())} 00:00:00 UTC`;

    const extraFilter = ` AND JSON_VALUE(data, '$.AGREEMENT_TYPE') IN ('RETURN', 'CANCEL') AND JSON_VALUE(data, '$.REGION_ID') = @regionId`;

    const query = `
      SELECT 
        SPLIT(document_name, '/')[OFFSET(ARRAY_LENGTH(SPLIT(document_name, '/')) - 1)] AS document_id,
        ARRAY_AGG(data ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] AS data
      FROM ${T_SERVICE}
      WHERE timestamp >= TIMESTAMP('${timestampLimit}')
        AND (
          (JSON_VALUE(data, '$.ADDED_BY_DATE') IS NOT NULL AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startOfDay AND JSON_VALUE(data, '$.ADDED_BY_DATE') <= @endOfDay)
          OR 
          (JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
           CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
           CAST(JSON_VALUE(data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
        )${extraFilter}
      GROUP BY document_name
      HAVING ARRAY_AGG(operation ORDER BY timestamp DESC LIMIT 1)[OFFSET(0)] != 'DELETE'
    `;

    const bqOptions = {
        query: query,
        params: { startOfDay, endOfDay, startTimestampSeconds, endTimestampSeconds, regionId }
    };

    const [rows] = await bigquery.query(bqOptions);

    console.log(`Total docs fetched from BQ: ${rows.length}`);

    const depositReturnList = [];
    let totalDepositReturnCount = 0;

    for (const row of rows) {
        if (!row.data) continue;
        let data;
        try {
            data = JSON.parse(row.data);
        } catch (e) {
            continue;
        }

        let depositCount = 0;
        if (data["FIVE_GALLON_BOTTLE"] != null &&
            typeof data["FIVE_GALLON_BOTTLE"] === "object") {
            let depositValue = data["FIVE_GALLON_BOTTLE"]["DEPOSIT"];
            depositCount = Number.isInteger(depositValue)
                ? depositValue
                : (typeof depositValue === 'number'
                    ? Math.trunc(depositValue)
                    : parseInt(String(depositValue), 10) || 0);
        }

        if (depositCount <= 0) continue;
        totalDepositReturnCount += 1;
        const amount = -(toDouble(data["TOTAL_PRICE"] ?? 0));
        
        let bottleCount = 0;
        if (data["FIVE_GALLON_BOTTLE"] != null &&
            typeof data["FIVE_GALLON_BOTTLE"] === "object") {
            bottleCount = toInt(data["FIVE_GALLON_BOTTLE"]["DEPOSIT"] ?? 0);
        } else {
            bottleCount = toInt(data["DSR_BOTTLES"] ?? 0);
        }

        depositReturnList.push({
            'customer name': data["CUSTOMER_NAME"] ?? "",
            'route': data["ROUTE_NUMBER"] ?? "",
            'customer phone': data["CUSTOMER_PHONE"] ?? "",
            'customer id': data["CUSTOMER_ID"] ?? "",
            'totalAmount': amount,
            'time': data["ADDED_BY_DATE"] ?? '',
            'payment_type': data["PAYMENT_TYPE"] ?? [],
            'product_count': bottleCount,
        });
    }

    console.log(`Deposit returns list length: ${depositReturnList.length}, count: ${totalDepositReturnCount}`);

    return {
        depositReturnList,
        totalDepositReturnCount,
    };
}

module.exports = fetchDepositReturnsForBMBigQuery;
