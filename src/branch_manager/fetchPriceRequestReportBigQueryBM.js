const { fetchPriceRequestReportBigQuery, clearPriceRequestCache } = require("../admin/fetchPriceRequestReportBigQuery");

/**
 * BM Price Request Report using the optimized BigQuery architecture.
 */
async function fetchPriceRequestReportBigQueryBM(params = {}) {
    return await fetchPriceRequestReportBigQuery(params);
}

module.exports = { fetchPriceRequestReportBigQueryBM, clearPriceRequestCache };
module.exports.fetchPriceRequestReportBigQueryBM = fetchPriceRequestReportBigQueryBM;
module.exports.default = fetchPriceRequestReportBigQueryBM;
