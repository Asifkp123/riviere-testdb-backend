// src/utils/productHelper.js
// ─────────────────────────────────────────────────────────────────────────────
// Resolves a raw productQuery string into the canonical product name stored
// in Firestore's PRODUCT_NAMES array field.
//
// Extend the map below with your actual product catalogue.
// ─────────────────────────────────────────────────────────────────────────────

const PRODUCT_ALIAS_MAP = {
  // 'pet bottle': 'PET BOTTLE 500ML',
  // '1.5l':       'WATER 1.5L',
};

/**
 * @param {string|null|undefined} productQuery
 * @returns {string|null}
 */
function productNameForCustomerReportFilter(productQuery) {
  if (!productQuery || !productQuery.trim()) return null;
  const key = productQuery.trim().toLowerCase();
  return PRODUCT_ALIAS_MAP[key] ?? productQuery.trim();
}

module.exports = { productNameForCustomerReportFilter };
