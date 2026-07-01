// src/models/CustomerReportModel.js
// ─────────────────────────────────────────────────────────────────────────────
// Plain JS class that mirrors the Dart CustomerReportModel.
// Add or remove fields to match your Firestore document schema.
// ─────────────────────────────────────────────────────────────────────────────

class CustomerReportModel {
  /**
   * @param {Object} map - Raw Firestore document data
   */
  constructor(map = {}) {
    this.customerId       = map['CUSTOMER_ID']       ?? '';
    this.customerName     = map['CUSTOMER_NAME']     ?? '';
    this.customerPhone    = map['CUSTOMER_PHONE']    ?? '';
    this.customerStatus   = map['CUSTOMER_STATUS']   ?? '';
    this.customerCategory = map['CUSTOMER_CATEGORY'] ?? '';
    this.region           = map['REGION']            ?? '';
    this.route            = map['ROUTE_NUMBER']      ?? '';
    this.buildingName     = map['BUILDING_NAME']     ?? '';
    this.buildingNumber   = map['BUILDING_NUMBER']   ?? '';
    this.floor            = map['FLOOR']             ?? '';
    this.roomNumber       = map['ROOM_NUMBER']       ?? '';
    this.customerPrice    = map['CUSTOMER_PRICE']    ?? '';
    this.foc              = map['EXTRA_APPROVED_FOC_COUNT']        ?? '';
    this.mFoc             = map['NUMBER_OF_MARKETING_FOC_BOTTLES'] ?? '';
    this.addedDate        = map['ADDED_DATE']        ?? null;
    this.addedByName      = map['ADDED_BY_NAME']     ?? '';
    this.deliveryDay      = map['DELIVERY_DAY']      ?? '';
    this.location         = map['LOCATION']          ?? '';
    this.inHandProducts   = map['IN_HAND_PRODUCTS']  ?? null; // map or null
    this.productNames     = map['PRODUCT_NAMES']     ?? [];
  }

  /**
   * Factory from Firestore document data map.
   * @param {Object} map
   * @returns {CustomerReportModel}
   */
  static fromMap(map) {
    return new CustomerReportModel(map);
  }
}

module.exports = { CustomerReportModel };
