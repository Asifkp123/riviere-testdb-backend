// src/utils/chunkList.js
// ─────────────────────────────────────────────────────────────────────────────
// Splits an array into chunks of `size`.
// Used to stay within Firestore's 10-item `whereIn` limit.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {Array} array   - The array to chunk
 * @param {number} size   - Max items per chunk
 * @returns {Array[]}
 */
function chunkList(array, size) {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

module.exports = { chunkList };
