const { fetchPriceRequestReportBigQuery, clearPriceRequestCache } = require("../admin/fetchPriceRequestReportBigQuery");

/**
 * GM Price Request Report using the optimized BigQuery architecture.
 */
async function fetchPriceRequestReportBigQueryGM(params = {}) {
    return await fetchPriceRequestReportBigQuery(params);
}

module.exports = { fetchPriceRequestReportBigQueryGM, clearPriceRequestCache };
module.exports.fetchPriceRequestReportBigQueryGM = fetchPriceRequestReportBigQueryGM;
module.exports.default = fetchPriceRequestReportBigQueryGM;
