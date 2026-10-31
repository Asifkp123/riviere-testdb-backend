const { bigquery } = require("../bigquery");
const { processPaymentTypeRows } = require("./processPaymentTypeRecords");

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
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
const T_CUSTOMERS = `\`${BQ_PROJECT}.CUSTOMERS.customers_snapshot\``;

/**
 * High-Performance Region-Wise Customers By Payment Type Fetch for Branch Manager / Cashier
 * Uses columnar storage projection, partition pruning, clustered region filter, and fast in-memory Node V8 processing.
 *
 * @param {Object} params
 * @param {string} params.fromWhere 'CASH' | 'CARD' | 'ONLINE' | 'CREDIT' | 'LOST'
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchCustomersByPaymentTypeForBMBigQuery({ fromWhere, startDate, endDate, regionId, limit, offset }) {
    if (!fromWhere) throw new Error("fromWhere is required");
    console.log(`🚀 Function Started: fetchCustomersByPaymentTypeForBMBigQuery (Region-Wise - Optimized)`);
    console.log("📍 Region ID:", regionId);
    console.log("💳 Payment Type:", fromWhere);
    console.log("📅 Parameters:", { fromWhere, startDate, endDate, regionId, limit, offset });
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

    const startMillis = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
    const endMillis = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

    let billsFilter = "";
    let serviceFilter = "";
    if (fromWhere === "CASH") {
        billsFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(b.PAYMENT_TYPE) p WHERE p = 'CASH') OR SAFE_CAST(JSON_VALUE(b.raw_data, '$.CASH') AS FLOAT64) > 0)";
        serviceFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(s.PAYMENT_TYPE) p WHERE p = 'CASH') OR SAFE_CAST(JSON_VALUE(s.raw_data, '$.CASH') AS FLOAT64) > 0 OR (s.AGREEMENT_TYPE = 'LOST' AND JSON_VALUE(s.raw_data, '$.APPROVED_CREDIT_CUSTOMER') = 'APPROVED'))";
    } else if (fromWhere === "CARD") {
        billsFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(b.PAYMENT_TYPE) p WHERE p = 'CARD') OR SAFE_CAST(JSON_VALUE(b.raw_data, '$.CARD') AS FLOAT64) > 0)";
        serviceFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(s.PAYMENT_TYPE) p WHERE p = 'CARD') OR SAFE_CAST(JSON_VALUE(s.raw_data, '$.CARD') AS FLOAT64) > 0)";
    } else if (fromWhere === "CREDIT") {
        billsFilter = " AND UPPER(b.CUSTOMER_CATEGORY) = 'CORPORATE CUSTOMER'";
        serviceFilter = " AND UPPER(s.CUSTOMER_CATEGORY) = 'CORPORATE CUSTOMER'";
    } else if (fromWhere === "ONLINE") {
        billsFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(b.PAYMENT_TYPE) p WHERE p = 'ONLINE') OR SAFE_CAST(JSON_VALUE(b.raw_data, '$.BANK_AMOUNT') AS FLOAT64) > 0)";
        serviceFilter = " AND (EXISTS(SELECT 1 FROM UNNEST(s.PAYMENT_TYPE) p WHERE p = 'ONLINE') OR SAFE_CAST(JSON_VALUE(s.raw_data, '$.BANK_AMOUNT') AS FLOAT64) > 0)";
    }

    const regionFilterBills = regionId ? " AND (b.REGION = @regionId OR JSON_VALUE(b.raw_data, '$.REGION_ID') = @regionId)" : "";
    const regionFilterService = regionId ? " AND (s.REGION_ID = @regionId OR JSON_VALUE(s.raw_data, '$.REGION_ID') = @regionId)" : "";

    let query = "";

    if (fromWhere === "LOST") {
        query = `
        SELECT 
          'SERVICE_LOST' AS doc_type,
          s.document_id,
          s.CUSTOMER_NAME,
          s.CUSTOMER_PHONE,
          COALESCE(
            NULLIF(s.CUSTOMER_CODE, ''),
            NULLIF(JSON_VALUE(s.raw_data, '$.CUSTOMER_CODE'), ''),
            NULLIF(c.CUSTOMER_CODE, ''),
            '-'
          ) as CUSTOMER_CODE,
          s.CUSTOMER_ID,
          s.ROUTE_NUMBER,
          s.ADDED_BY_DATE,
          s.AGREEMENT_TYPE,
          0 as FOC_BOTTLES,
          0 as M_FOC_BOTTLES,
          0 as FILLED_FIVE_GALLON_BOTTLE,
          s.GRAND_TOTAL,
          s.TOTAL_PRICE as total_bill_amount,
          s.FIVE_GALLON_BOTTLE,
          s.PRODUCTS,
          0.0 as cash,
          0.0 as card,
          0.0 as bank_amount,
          0.0 as customer_price,
          '' as bill_type,
          s.CREDIT_CUSTOMER as credit_customer,
          '' as coupon_data,
          '' as coupon_details,
          JSON_EXTRACT_STRING_ARRAY(s.raw_data, '$.AGREEMENTS') as agreements,
          s.raw_data as raw_service_data,
          '' as bank_type,
          '' as card_type
        FROM ${T_SERVICE} s
        LEFT JOIN ${T_CUSTOMERS} c ON s.CUSTOMER_ID = c.CUSTOMER_ID
        WHERE s.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                               AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
          AND (
            (s.ADDED_BY_DATE_MILLIS > 0 AND s.ADDED_BY_DATE_MILLIS >= @startMillis AND s.ADDED_BY_DATE_MILLIS <= @endMillis)
            OR (s.ADDED_BY_DATE >= @startOfDay AND s.ADDED_BY_DATE <= @endOfDay)
          )
          AND (s.AGREEMENT_TYPE = 'LOST' OR s.AGREEMENT_TYPE = 'CANCEL')
          ${regionFilterService}
        `;
    } else {
        query = `
        SELECT 
          'BILL' AS doc_type,
          b.document_id,
          b.CUSTOMER_NAME,
          b.CUSTOMER_PHONE,
          COALESCE(
            NULLIF(b.CUSTOMER_CODE, ''),
            NULLIF(JSON_VALUE(b.raw_data, '$.CUSTOMER_CODE'), ''),
            NULLIF(c.CUSTOMER_CODE, ''),
            '-'
          ) as CUSTOMER_CODE,
          b.CUSTOMER_ID,
          b.ROUTE_NUMBER,
          b.ADDED_BY_DATE,
          b.AGREEMENT_TYPE,
          b.FOC_BOTTLES,
          b.M_FOC_BOTTLES,
          b.FILLED_FIVE_GALLON_BOTTLE,
          b.GRAND_TOTAL,
          SAFE_CAST(JSON_VALUE(b.raw_data, '$.TOTAL_BILL_AMOUNT') AS FLOAT64) as total_bill_amount,
          b.FIVE_GALLON_BOTTLE,
          b.PRODUCTS,
          SAFE_CAST(JSON_VALUE(b.raw_data, '$.CASH') AS FLOAT64) as cash,
          SAFE_CAST(JSON_VALUE(b.raw_data, '$.CARD') AS FLOAT64) as card,
          SAFE_CAST(JSON_VALUE(b.raw_data, '$.BANK_AMOUNT') AS FLOAT64) as bank_amount,
          SAFE_CAST(JSON_VALUE(b.raw_data, '$.CUSTOMER_PRICE') AS FLOAT64) as customer_price,
          JSON_VALUE(b.raw_data, '$.BILL_TYPE') as bill_type,
          JSON_VALUE(b.raw_data, '$.CREDIT_CUSTOMER') as credit_customer,
          JSON_QUERY(b.raw_data, '$.COUPON_DATA') as coupon_data,
          JSON_QUERY(b.raw_data, '$.COUPON_DETAILS') as coupon_details,
          JSON_EXTRACT_STRING_ARRAY(b.raw_data, '$.AGREEMENTS') as agreements,
          '' as raw_service_data,
          JSON_QUERY(b.raw_data, '$.BANK_TYPE') as bank_type,
          JSON_QUERY(b.raw_data, '$.CARD_TYPE') as card_type
        FROM ${T_BILLS} b
        LEFT JOIN ${T_CUSTOMERS} c ON b.CUSTOMER_ID = c.CUSTOMER_ID
        WHERE b.bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                              AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
          AND (
            (b.ADDED_BY_DATE_MILLIS > 0 AND b.ADDED_BY_DATE_MILLIS >= @startMillis AND b.ADDED_BY_DATE_MILLIS <= @endMillis)
            OR (b.ADDED_BY_DATE >= @startOfDay AND b.ADDED_BY_DATE <= @endOfDay)
          )
          ${billsFilter}
          ${regionFilterBills}

        UNION ALL

        SELECT 
          'SERVICE' AS doc_type,
          s.document_id,
          s.CUSTOMER_NAME,
          s.CUSTOMER_PHONE,
          COALESCE(
            NULLIF(s.CUSTOMER_CODE, ''),
            NULLIF(JSON_VALUE(s.raw_data, '$.CUSTOMER_CODE'), ''),
            NULLIF(c.CUSTOMER_CODE, ''),
            '-'
          ) as CUSTOMER_CODE,
          s.CUSTOMER_ID,
          s.ROUTE_NUMBER,
          s.ADDED_BY_DATE,
          s.AGREEMENT_TYPE,
          0 as FOC_BOTTLES,
          0 as M_FOC_BOTTLES,
          0 as FILLED_FIVE_GALLON_BOTTLE,
          s.GRAND_TOTAL,
          s.TOTAL_PRICE as total_bill_amount,
          s.FIVE_GALLON_BOTTLE,
          s.PRODUCTS,
          SAFE_CAST(JSON_VALUE(s.raw_data, '$.CASH') AS FLOAT64) as cash,
          SAFE_CAST(JSON_VALUE(s.raw_data, '$.CARD') AS FLOAT64) as card,
          SAFE_CAST(JSON_VALUE(s.raw_data, '$.BANK_AMOUNT') AS FLOAT64) as bank_amount,
          0.0 as customer_price,
          '' as bill_type,
          s.CREDIT_CUSTOMER as credit_customer,
          '' as coupon_data,
          '' as coupon_details,
          JSON_EXTRACT_STRING_ARRAY(s.raw_data, '$.AGREEMENTS') as agreements,
          s.raw_data as raw_service_data,
          JSON_QUERY(s.raw_data, '$.BANK_TYPE') as bank_type,
          JSON_QUERY(s.raw_data, '$.CARD_TYPE') as card_type
        FROM ${T_SERVICE} s
        LEFT JOIN ${T_CUSTOMERS} c ON s.CUSTOMER_ID = c.CUSTOMER_ID
        WHERE s.added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY) 
                               AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)
          AND (
            (s.ADDED_BY_DATE_MILLIS > 0 AND s.ADDED_BY_DATE_MILLIS >= @startMillis AND s.ADDED_BY_DATE_MILLIS <= @endMillis)
            OR (s.ADDED_BY_DATE >= @startOfDay AND s.ADDED_BY_DATE <= @endOfDay)
          )
          AND (
            s.AGREEMENT_TYPE = 'CANCEL'
            OR s.AGREEMENT_TYPE = 'LOST'
          )
          ${serviceFilter}
          ${regionFilterService}
        `;
    }

    const parsedLimit = limit !== undefined && limit !== null && limit !== '' ? parseInt(limit, 10) : null;
    const parsedOffset = offset !== undefined && offset !== null && offset !== '' ? parseInt(offset, 10) : 0;
    const isPaginated = parsedLimit && Number.isFinite(parsedLimit) && parsedLimit > 0;

    let finalQuery = query;
    if (fromWhere === "LOST") {
        if (isPaginated) {
            finalQuery = `${query} ORDER BY ADDED_BY_DATE DESC, document_id LIMIT @limit OFFSET @offset`;
        }
    } else {
        if (isPaginated) {
            finalQuery = `
            WITH CombinedRows AS (
                ${query}
            )
            SELECT * FROM CombinedRows
            ORDER BY ADDED_BY_DATE DESC, document_id
            LIMIT @limit OFFSET @offset
            `;
        }
    }

    try {
        const bqOptions = {
            query: finalQuery,
            params: {
                startDateStr,
                endDateStr,
                startOfDay,
                endOfDay,
                startMillis,
                endMillis,
                regionId
            }
        };

        if (isPaginated) {
            bqOptions.params.limit = parsedLimit;
            bqOptions.params.offset = parsedOffset;
        }

        console.log(`⏳ Running BigQuery query for Region (${regionId}) Payment Type (${fromWhere})... [Paginated: ${isPaginated ? `Limit ${parsedLimit}, Offset ${parsedOffset}` : 'ALL'}]`);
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

        const billRows = [];
        const serviceRows = [];
        for (const r of rows) {
            if (r.doc_type === 'BILL') {
                billRows.push(r);
            } else if (r.doc_type === 'SERVICE_LOST') {
                if (r.AGREEMENT_TYPE === 'LOST') {
                    billRows.push(r);
                }
                serviceRows.push(r);
            } else {
                serviceRows.push(r);
            }
        }
        console.log(`📦 Partitioned Rows: ${billRows.length} Bills, ${serviceRows.length} Service Agreements`);

        console.log("⚙️ Processing payment type records in Node.js...");
        const processStartTime = Date.now();
        const customersByPaymentTypeList = processPaymentTypeRows(billRows, serviceRows, fromWhere);
        const processDuration = Date.now() - processStartTime;
        console.log(`✅ Processed ${customersByPaymentTypeList.length} customer records in ${processDuration}ms`);

        let totalAmountSum = 0;
        for (let i = 0; i < customersByPaymentTypeList.length; i++) {
            totalAmountSum += (customersByPaymentTypeList[i].totalAmount || 0);
        }

        console.log("\n=================== REGION PAYMENT TYPE SUMMARY ===================");
        console.log(`📍 Region ID            : ${regionId}`);
        console.log(`💳 Payment Type         : ${fromWhere}`);
        console.log(`💰 Total Payment Amount  : AED ${totalAmountSum.toFixed(2)}`);
        console.log(`👥 Total Customer Docs   : ${customersByPaymentTypeList.length}`);
        console.log("===================================================================");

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

        return customersByPaymentTypeList;
    } catch (e) {
        console.error("Error in fetchCustomersByPaymentTypeForBMBigQuery:", e);
        throw e;
    }
}

module.exports = fetchCustomersByPaymentTypeForBMBigQuery;
