const { bigquery } = require("../bigquery");
const { getStaffCount } = require("./fetchAllSalesCountAndAmountsBigQuery");
const { processCashReceivedRows } = require("./processCashReceivedRecords");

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
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_SERVICE = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;

/**
 * High-Performance Region-Wise Customers By Cash Received Fetch for Branch Manager / Cashier
 * Uses columnar storage projection, partition pruning, clustered region filter, and fast in-memory Node V8 processing.
 *
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersByCashReceivedForBMBigQuery({ startDate, endDate, regionId }) {
    console.log("🚀 Function Started: fetchCustomersByCashReceivedForBMBigQuery (Region-Wise - Optimized)");
    console.log("📍 Region ID:", regionId);
    console.log("📅 Parameters:", { startDate, endDate, regionId });
    const startTime = Date.now();

    const start = toDateObj(startDate);
    const end = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const pad = (n) => String(n).padStart(2, '0');
    const startDateStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const endDateStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;

    const startOfDay = `${startDateStr} 00:00:00`;
    const endOfDay = `${endDateStr} 23:59:59`;
    console.log(`🔍 Query Date Range: [${startOfDay}] to [${endOfDay}] for Region: ${regionId}`);

    const startTimestampSeconds = Math.floor(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime() / 1000
    );
    const endTimestampSeconds = Math.floor(
        new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime() / 1000
    );

    const query = `
    SELECT 
      'BILL' AS doc_type,
      document_id,
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      ROUTE_NUMBER,
      REGION,
      ADDED_BY_DATE,
      AGREEMENT_TYPE,
      FOC_BOTTLES,
      M_FOC_BOTTLES,
      FILLED_FIVE_GALLON_BOTTLE,
      GRAND_TOTAL,
      SAFE_CAST(JSON_VALUE(raw_data, '$.TOTAL_BILL_AMOUNT') AS FLOAT64) as total_bill_amount,
      FIVE_GALLON_BOTTLE,
      PRODUCTS,
      SAFE_CAST(JSON_VALUE(raw_data, '$.CASH') AS FLOAT64) as cash,
      SAFE_CAST(JSON_VALUE(raw_data, '$.CARD') AS FLOAT64) as card,
      SAFE_CAST(JSON_VALUE(raw_data, '$.BANK_AMOUNT') AS FLOAT64) as bank_amount,
      SAFE_CAST(JSON_VALUE(raw_data, '$.CUSTOMER_PRICE') AS FLOAT64) as customer_price,
      JSON_VALUE(raw_data, '$.BILL_TYPE') as bill_type,
      JSON_VALUE(raw_data, '$.CREDIT_CUSTOMER') as credit_customer,
      JSON_QUERY(raw_data, '$.COUPON_DATA') as coupon_data,
      JSON_QUERY(raw_data, '$.COUPON_DETAILS') as coupon_details,
      JSON_EXTRACT_STRING_ARRAY(raw_data, '$.AGREEMENTS') as agreements,
      '' as raw_service_data
    FROM ${T_BILLS}
    WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                        AND PARSE_DATE('%Y-%m-%d', @endDateStr)
      AND (
        (ADDED_BY_DATE != '' AND ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
        OR 
        (JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
         CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
      )
      AND (REGION = @regionId OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionId)
      AND (JSON_VALUE(raw_data, '$.CREDIT_CUSTOMER') IS NULL OR JSON_VALUE(raw_data, '$.CREDIT_CUSTOMER') != 'YES')
      AND (AGREEMENT_TYPE IS NULL OR AGREEMENT_TYPE != 'CANCEL')

    UNION ALL

    SELECT 
      'SERVICE' AS doc_type,
      document_id,
      CUSTOMER_NAME,
      CUSTOMER_PHONE,
      CUSTOMER_CODE,
      CUSTOMER_ID,
      ROUTE_NUMBER,
      REGION,
      ADDED_BY_DATE,
      AGREEMENT_TYPE,
      0 as FOC_BOTTLES,
      0 as M_FOC_BOTTLES,
      0 as FILLED_FIVE_GALLON_BOTTLE,
      GRAND_TOTAL,
      TOTAL_PRICE as total_bill_amount,
      FIVE_GALLON_BOTTLE,
      PRODUCTS,
      0.0 as cash,
      0.0 as card,
      0.0 as bank_amount,
      0.0 as customer_price,
      '' as bill_type,
      CREDIT_CUSTOMER as credit_customer,
      '' as coupon_data,
      '' as coupon_details,
      [] as agreements,
      raw_data as raw_service_data
    FROM ${T_SERVICE}
    WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                         AND PARSE_DATE('%Y-%m-%d', @endDateStr)
      AND (
        (ADDED_BY_DATE != '' AND ADDED_BY_DATE >= @startOfDay AND ADDED_BY_DATE <= @endOfDay)
        OR 
        (JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') IS NOT NULL AND 
         CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) >= @startTimestampSeconds AND 
         CAST(JSON_VALUE(raw_data, '$.ADDED_BY_DATE._seconds') AS INT64) <= @endTimestampSeconds)
      )
      AND (REGION_ID = @regionId OR REGION = @regionId OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionId)
    `;

    try {
        const bqOptions = {
            query,
            params: {
                startDateStr,
                endDateStr,
                startOfDay,
                endOfDay,
                startTimestampSeconds,
                endTimestampSeconds,
                regionId
            }
        };

        console.log(`⏳ Running BigQuery query for Bills & Service Agreements (Region: ${regionId})...`);
        const bqStartTime = Date.now();

        const bqJobPromise = (async () => {
            const [dataJob] = await bigquery.createQueryJob(bqOptions);
            const [rows, , dataResp] = await dataJob.getQueryResults();
            const [metadata] = await dataJob.getMetadata();
            return { rows, dataResp, metadata };
        })();

        const [bqResult, staffCount] = await Promise.all([
            bqJobPromise,
            getStaffCount(),
        ]);

        const bqDuration = Date.now() - bqStartTime;
        const { rows, dataResp, metadata } = bqResult;
        console.log(`✅ BigQuery query completed in ${bqDuration}ms (Returned ${rows.length} total rows)`);

        const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
        const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
        const dataBytesBilled = Number(queryStats.totalBytesBilled || metadata?.statistics?.totalBytesBilled || 0);
        const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);
        const totalBytesBilled_MB = (dataBytesBilled / 1024 / 1024).toFixed(4);
        const slotMs = queryStats.totalSlotMs || metadata?.statistics?.totalSlotMs || "N/A";
        const isCacheHit = Boolean(queryStats.cacheHit || dataResp?.cacheHit || dataBytesProcessed === 0);
        const totalStaffCount = toInt(staffCount);

        const billRows = [];
        const serviceRows = [];
        for (const r of rows) {
            if (r.doc_type === 'SERVICE') {
                serviceRows.push(r);
            } else {
                billRows.push(r);
            }
        }
        console.log(`📦 Partitioned Rows: ${billRows.length} Bills, ${serviceRows.length} Service Agreements`);

        console.log("⚙️ Processing cash received records in Node.js...");
        const processStartTime = Date.now();
        const customersByCashReceivedList = processCashReceivedRows(billRows, serviceRows);
        const processDuration = Date.now() - processStartTime;
        console.log(`✅ Processed ${customersByCashReceivedList.length} customer records in ${processDuration}ms`);

        let totalCash = 0;
        let totalCard = 0;
        let totalOnline = 0;
        let totalCoupon = 0;
        let totalReceived = 0;
        let totalAmount = 0;

        for (let i = 0; i < customersByCashReceivedList.length; i++) {
            const item = customersByCashReceivedList[i];
            const cash = item["by cash"] || 0;
            const card = item["by card"] || 0;
            const online = item["by online"] || 0;
            totalCash += cash;
            totalCard += card;
            totalOnline += online;
            totalCoupon += item["by coupon"] || 0;
            totalReceived += (cash + card + online);
            totalAmount += item.totalAmount || 0;
        }

        console.log("\n=================== REGION CASH RECEIVED SUMMARY ===================");
        console.log(`📍 Region ID            : ${regionId}`);
        console.log(`💵 Total Cash Received  : AED ${totalCash.toFixed(2)}`);
        console.log(`💳 Total Card Received  : AED ${totalCard.toFixed(2)}`);
        console.log(`🌐 Total Online Received: AED ${totalOnline.toFixed(2)}`);
        console.log(`🎟️ Total Coupon Value   : AED ${totalCoupon.toFixed(2)}`);
        console.log(`💰 Total Received Amount : AED ${totalReceived.toFixed(2)}`);
        console.log(`📊 Total Overall Amount  : AED ${totalAmount.toFixed(2)}`);
        console.log(`👥 Total Customer Docs   : ${customersByCashReceivedList.length}`);
        console.log("====================================================================");

        console.log("\n=================== REGION BIGQUERY MB STATS ===================");
        console.log(`📍 REGION ID           : ${regionId}`);
        console.log(`🔥 TOTAL BYTES SCANNED : ${totalBytesProcessed_MB} MB (${dataBytesProcessed} bytes)`);
        console.log(`💳 TOTAL BYTES BILLED  : ${totalBytesBilled_MB} MB (${dataBytesBilled} bytes)`);
        console.log(`⚡ BigQuery Cache Hit   : ${isCacheHit ? "YES ($0.00 cost)" : "NO (Live Scanned from BigQuery Storage)"}`);
        console.log(`⏱️ Total Slot Millis    : ${slotMs}`);
        console.log(`⏱️ BigQuery Query Time  : ${bqDuration}ms`);
        console.log(`⏱️ Node Processing Time : ${processDuration}ms`);
        console.log(`📄 Total Result Docs    : ${customersByCashReceivedList.length}`);
        console.log(`📄 Total Active Staff   : ${totalStaffCount}`);
        console.log(`⏱️ Total Execution Time : ${Date.now() - startTime}ms`);
        console.log("================================================================\n");

        return customersByCashReceivedList;
    } catch (e) {
        console.error("Error in fetchCustomersByCashReceivedForBMBigQuery:", e);
        throw e;
    }
}

module.exports = fetchCustomersByCashReceivedForBMBigQuery;
