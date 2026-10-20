const { fetchFocRequestReportBigQuery } = require("../admin/fetchFocRequestReportBigQuery");

/**
 * Optimized Branch Manager FOC Request Report BigQuery Fetch
 * Delegates to the unified optimized query controller with in-memory caching and live search view.
 */
async function fetchFocRequestReportBigQueryBM(params = {}) {
  return fetchFocRequestReportBigQuery(params);
}

module.exports = { fetchFocRequestReportBigQueryBM };
module.exports.fetchFocRequestReportBigQueryBM = fetchFocRequestReportBigQueryBM;
module.exports.default = fetchFocRequestReportBigQueryBM;
