// src/utils/staffHelper.js
// ─────────────────────────────────────────────────────────────────────────────
// Resolves a staffId or a raw staff name string into a canonical ADDED_BY_NAME
// value that matches Firestore documents.
//
// Replace the lookup table below with your actual staff data (from your DB,
// a JSON file, or an in-memory cache populated at startup).
// ─────────────────────────────────────────────────────────────────────────────

// Example lookup: { 'STAFF001': 'Ahmed Al Farsi', ... }
const STAFF_ID_TO_NAME = {
  // 'STAFF001': 'Ahmed Al Farsi',
  // 'STAFF002': 'Mohammed Raza',
};

/**
 * Given a staffId OR a display name, returns the canonical ADDED_BY_NAME
 * stored in Firestore, or the original value if no mapping is found.
 *
 * @param {string} idOrName
 * @returns {string}
 */
function staffNameForCustomerReportFilter(idOrName) {
  if (!idOrName) return '';
  const trimmed = idOrName.trim();
  // Try direct ID lookup first
  if (STAFF_ID_TO_NAME[trimmed]) {
    return STAFF_ID_TO_NAME[trimmed];
  }
  // Fall back: treat the value itself as the name
  return trimmed;
}

module.exports = { staffNameForCustomerReportFilter };
