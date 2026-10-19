const { fetchFocRequestReportBigQuery } = require("../admin/fetchFocRequestReportBigQuery");

/**
 * Optimized General Manager FOC Request Report BigQuery Fetch
 * Delegates to the unified optimized query controller with in-memory caching and live search view.
 */
async function fetchFocRequestReportBigQueryGM(params = {}) {
  return fetchFocRequestReportBigQuery(params);
}

module.exports = { fetchFocRequestReportBigQueryGM };
module.exports.fetchFocRequestReportBigQueryGM = fetchFocRequestReportBigQueryGM;
module.exports.default = fetchFocRequestReportBigQueryGM;
