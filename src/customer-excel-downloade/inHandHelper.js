// src/utils/inHandHelper.js
// ─────────────────────────────────────────────────────────────────────────────
// Helpers for computing "in-hand" product quantities from SERVICE_AGREEMENTS
// documents and for extracting a flat product list from an inHand map.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Given an array of Firestore QueryDocumentSnapshot objects for one customer's
 * SERVICE_AGREEMENTS, compute a map of { productName: quantity }.
 *
 * Adjust field names (PRODUCT_NAME, QUANTITY, etc.) to match your Firestore schema.
 *
 * @param {FirebaseFirestore.QueryDocumentSnapshot[]} docs
 * @returns {{ [productName: string]: number }}
 */
function computeInHandFromAgreements(docs) {
  const inHand = {};
  for (const doc of docs) {
    const data = doc.data();
    // Example schema fields – update to match yours:
    const productName = data['PRODUCT_NAME'] ?? data['PRODUCT'] ?? '';
    const qty = Number(data['IN_HAND_QTY'] ?? data['QUANTITY'] ?? 0);
    if (productName) {
      inHand[productName] = (inHand[productName] ?? 0) + qty;
    }
  }
  return inHand;
}

/**
 * Converts the inHand map { productName: qty } into an array of
 * { name, quantity } objects suitable for Excel row generation.
 *
 * @param {{ [productName: string]: number }} inHandMap
 * @returns {{ name: string, quantity: number }[]}
 */
function extractCustomerProducts(inHandMap) {
  if (!inHandMap || Object.keys(inHandMap).length === 0) return [];
  return Object.entries(inHandMap).map(([name, quantity]) => ({ name, quantity }));
}

module.exports = { computeInHandFromAgreements, extractCustomerProducts };
