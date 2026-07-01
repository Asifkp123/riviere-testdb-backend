// src/services/agreementService.js
// ─────────────────────────────────────────────────────────────────────────────
// Port of the Dart fetchAllUpdateAgreementExcel() function.
// Queries the UPDATE_AGREEMENTS Firestore collection with optional filters.
// ─────────────────────────────────────────────────────────────────────────────

const { db } = require('../firebase');
const { CustomerReportModel } = require('./CustomerReportModel');

/**
 * Fetch all UPDATE_AGREEMENTS matching the provided filter params.
 *
 * @param {Object} params
 * @param {string} [params.queryText]         - Prefix search on CUSTOMER_NAME
 * @param {string} [params.regionQuery]
 * @param {string} [params.customerTypeQuery]
 * @param {string} [params.routeNumber]
 * @returns {Promise<CustomerReportModel[]>}
 */
async function fetchAllUpdateAgreementExcel(params = {}) {
  const { queryText, regionQuery, customerTypeQuery, routeNumber } = params;

  try {
    let query = db.collection('UPDATE_AGREEMENTS');

    // ── Region ───────────────────────────────────────────────────────────────
    if (regionQuery && regionQuery !== 'All' && regionQuery !== 'Region') {
      query = query.where('REGION', '==', regionQuery);
    }

    // ── Route Number ─────────────────────────────────────────────────────────
    if (routeNumber && routeNumber !== 'Route') {
      query = query.where('ROUTE_NUMBER', '==', routeNumber);
    }

    // ── Customer Type ────────────────────────────────────────────────────────
    if (customerTypeQuery && customerTypeQuery !== 'Customer Type') {
      query = query.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
    }

    // ── Naive prefix search on CUSTOMER_NAME ─────────────────────────────────
    // NOTE: Firestore range queries require a composite index on CUSTOMER_NAME
    // and ADDED_DATE if you also order by ADDED_DATE.
    if (queryText && queryText.trim()) {
      const text = queryText.trim();
      query = query
        .where('CUSTOMER_NAME', '>=', text)
        .where('CUSTOMER_NAME', '<', text + '\uf8ff'); // '\uf8ff' ≈ Dart's 'z' suffix
    }

    // ── Order by date descending ─────────────────────────────────────────────
    query = query.orderBy('ADDED_DATE', 'desc');

    const snapshot = await query.get();

    return snapshot.docs.map(doc =>
      CustomerReportModel.fromMap(doc.data())
    );

  } catch (e) {
    console.error('fetchAllUpdateAgreementExcel error:', e);
    return [];
  }
}

module.exports = { fetchAllUpdateAgreementExcel };
