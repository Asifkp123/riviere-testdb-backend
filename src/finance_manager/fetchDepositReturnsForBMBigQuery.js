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
    if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input)) {
        const [year, month, day] = input.split('T')[0].split('-').map(Number);
        return new Date(year, month - 1, day);
    }
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

const BQ_PROJECT = "riviere-a1ff4";
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.customers_snapshot\``;

// In-memory LRU cache for BM Deposit Returns (TTL: 60 seconds)
const depositBMCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getDepositBMCache(key) {
    const entry = depositBMCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        depositBMCache.delete(key);
        return null;
    }
    return entry.data;
}

function setDepositBMCache(key, data) {
    if (depositBMCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = depositBMCache.keys().next().value;
        depositBMCache.delete(oldestKey);
    }
    depositBMCache.set(key, { data, timestamp: Date.now() });
}

/**
 * High-Performance Region-Wise Deposit Returns Fetch for Business Manager (BM)
 * Uses partitioned & clustered live view, partition pruning, LEFT JOIN for customer codes,
 * and fast in-memory Node V8 processing.
 *
 * @param {Object} params
 * @param {string} [params.fromWhere]
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchDepositReturnsForBMBigQuery({ fromWhere = "DEPOSIT_RETURNS", startDate, endDate, regionId }) {
    console.log("========== fetchDepositReturnsForBMBigQuery (Region-Wise) ==========");
    console.log({ fromWhere, startDate, endDate, regionId });
    const startTime = Date.now();

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startDateStr = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`;

    // Fast In-Memory Cache Check (0ms / 0 MB)
    const cacheKey = `REGION_${regionId}_${startDateStr}_${endDateStr}_${fromWhere || ''}`;
    const cached = getDepositBMCache(cacheKey);
    if (cached) {
        console.log(`⚡ [fetchDepositReturnsForBMBigQuery] Served from In-Memory Cache for ${cacheKey} (0ms / 0 MB) [CACHE HIT]`);
        return cached;
    }

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    const regionIdStr = String(regionId);

    const query = `
      SELECT 
        s.document_id,
        s.CUSTOMER_NAME,
        s.ROUTE_NUMBER,
        s.CUSTOMER_PHONE,
        s.CUSTOMER_ID,
        COALESCE(
          NULLIF(s.CUSTOMER_CODE, ''),
          NULLIF(JSON_VALUE(s.raw_data, '$.CUSTOMER_CODE'), ''),
          NULLIF(c.CUSTOMER_CODE, ''),
          '-'
        ) AS CUSTOMER_CODE,
        s.TOTAL_PRICE,
        s.RETURN_AMOUNT,
        s.ADDED_BY_DATE,
        s.PAYMENT_TYPE,
        s.FIVE_GALLON_BOTTLE,
        s.DSR_BOTTLES,
        s.raw_data
      FROM ${T_SERVICE} s
      LEFT JOIN ${T_CUSTOMERS} c ON s.CUSTOMER_ID = c.CUSTOMER_ID
      WHERE s.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                             AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
        AND (
          (s.ADDED_BY_DATE_MILLIS > 0 AND s.ADDED_BY_DATE_MILLIS >= @startMillis AND s.ADDED_BY_DATE_MILLIS <= @endMillis)
          OR (s.ADDED_BY_DATE >= @startOfDay AND s.ADDED_BY_DATE <= @endOfDay)
        )
        AND s.AGREEMENT_TYPE IN ('RETURN', 'CANCEL')
        AND (
          s.REGION_ID = @regionIdStr
          OR JSON_VALUE(s.raw_data, '$.REGION_ID') = @regionIdStr
        )
    `;

    const bqOptions = {
        query,
        params: { startDateStr, endDateStr, startOfDay, endOfDay, startMillis, endMillis, regionIdStr }
    };

    console.log(`⏳ Running BigQuery query for BM Deposit Returns (regionId=${regionId})...`);
    const bqStartTime = Date.now();

    const [dataJob] = await bigquery.createQueryJob(bqOptions);
    const [rows, , dataResp] = await dataJob.getQueryResults();
    const [metadata] = await dataJob.getMetadata();

    const bqDuration = Date.now() - bqStartTime;
    console.log(`✅ BigQuery query completed in ${bqDuration}ms (Returned ${rows.length} total rows)`);

    const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
    const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
    const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
    const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
    const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
    const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
    const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);

    const processStartTime = Date.now();
    const depositReturnList = [];
    let totalDepositReturnCount = 0;

    for (const row of rows) {
        let fiveGallon = null;
        if (row.FIVE_GALLON_BOTTLE) {
            if (typeof row.FIVE_GALLON_BOTTLE === 'object') {
                fiveGallon = row.FIVE_GALLON_BOTTLE;
            } else if (typeof row.FIVE_GALLON_BOTTLE === 'string') {
                try { fiveGallon = JSON.parse(row.FIVE_GALLON_BOTTLE); } catch (e) {}
            }
        }
        if (!fiveGallon && row.raw_data) {
            try {
                const parsed = JSON.parse(row.raw_data);
                if (parsed.FIVE_GALLON_BOTTLE && typeof parsed.FIVE_GALLON_BOTTLE === 'object') {
                    fiveGallon = parsed.FIVE_GALLON_BOTTLE;
                }
            } catch (e) {}
        }

        let depositCount = 0;
        if (fiveGallon != null && typeof fiveGallon === "object") {
            let depositValue = fiveGallon["DEPOSIT"];
            depositCount = Number.isInteger(depositValue)
                ? depositValue
                : (typeof depositValue === 'number'
                    ? Math.trunc(depositValue)
                    : parseInt(String(depositValue), 10) || 0);
        }

        if (depositCount <= 0) continue;
        totalDepositReturnCount += 1;
        const amount = -(toDouble(row.TOTAL_PRICE ?? 0));

        let bottleCount = 0;
        if (fiveGallon != null && typeof fiveGallon === "object") {
            bottleCount = toInt(fiveGallon["DEPOSIT"] ?? 0);
        } else {
            bottleCount = toInt(row.DSR_BOTTLES ?? 0);
        }

        depositReturnList.push({
            'customer name': row.CUSTOMER_NAME ?? "",
            'route': row.ROUTE_NUMBER ?? "",
            'customer phone': row.CUSTOMER_PHONE ?? "",
            'customer id': row.CUSTOMER_ID ?? "",
            'customer code': row.CUSTOMER_CODE ?? "",
            'totalAmount': amount,
            'time': row.ADDED_BY_DATE ?? '',
            'payment_type': row.PAYMENT_TYPE ?? [],
            'product_count': bottleCount,
        });
    }

    const processDuration = Date.now() - processStartTime;

    let totalAmountSum = 0;
    for (let i = 0; i < depositReturnList.length; i++) {
        totalAmountSum += (depositReturnList[i].totalAmount || 0);
    }

    const customersByPaymentTypeList = depositReturnList;

    console.log("\n=================== PAYMENT TYPE SUMMARY ===================");
    console.log(`💳 Payment Type         : ${fromWhere}`);
    console.log(`💰 Total Payment Amount  : AED ${totalAmountSum.toFixed(2)}`);
    console.log(`👥 Total Customer Docs   : ${customersByPaymentTypeList.length}`);
    console.log("============================================================");

    console.log("\n=================== BIGQUERY MB STATS ===================");
    console.log(`📍 REGION ID           : ${regionId}`);
    console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
    console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
    console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
    console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
    console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
    console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
    console.log(`📄 Total Result Docs    : ${customersByPaymentTypeList.length}`);
    console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
    console.log("=========================================================\n");

    console.log("🔴 totalPaymentAmount: " + totalAmountSum);

    const result = {
        depositReturnList,
        totalDepositReturnCount,
        totalDepositReturnAmount: totalAmountSum,
    };

    setDepositBMCache(cacheKey, result);

    return result;
}

module.exports = fetchDepositReturnsForBMBigQuery;
