// src/models/CustomerReportModel.js
// ─────────────────────────────────────────────────────────────────────────────
// Plain JS class that mirrors the Dart CustomerReportModel.
// Updated to expose the fields needed by the Customer Report Excel export.
// ─────────────────────────────────────────────────────────────────────────────

class CustomerReportModel {
  /**
   * @param {Object} map - Raw Firestore document data
   */
  constructor(map = {}) {
    this.customerId        = map['CUSTOMER_ID']        ?? '';
    this.customerCode      = map['CUSTOMER_CODE']      ?? '';
    this.customerName      = map['CUSTOMER_NAME']      ?? '';
    this.customerPhone     = map['CUSTOMER_PHONE']     ?? '';
    this.customerPhoneNumbers = Array.isArray(map['CUSTOMER_PHONE_NUMBERS'])
      ? map['CUSTOMER_PHONE_NUMBERS']
      : (map['CUSTOMER_PHONE_NUMBERS'] != null ? [map['CUSTOMER_PHONE_NUMBERS']] : []);
    this.customerStatus    = map['CUSTOMER_STATUS']    ?? '';
    this.customerCategory  = map['CUSTOMER_CATEGORY']  ?? '';
    this.customerTaxCategory = map['CUSTOMER_TAX_CATEGORY'] ?? '';
    this.region            = map['REGION']             ?? '';
    this.route             = map['ROUTE_NUMBER']      ?? '';
    this.buildingName      = map['BUILDING_NAME']      ?? '';
    this.buildingNumber    = map['BUILDING_NUMBER']    ?? '';
    this.floor             = map['FLOOR']              ?? '';
    this.roomNumber        = map['ROOM_NUMBER']        ?? '';
    this.location          = map['LOCATION']           ?? '';
    this.email             = map['EMAIL_ID']           ?? (map['EMAIL'] ?? '');
    this.addedByName       = map['ADDED_BY_NAME']      ?? '';
    this.customerJoinedDate = map['CUSTOMER_JOINED_DATE'] ?? null;
    this.lastServiceDate   = map['LAST_SERVICE_DATE']  ?? null;
    const rawDeliveryDay   = map['DELIVERY_DAY'] ?? map['deliveryDay'] ?? map['serviceDay'] ?? map['DELIVERY_DAYS'];
    this.deliveryDay       = Array.isArray(rawDeliveryDay)
      ? rawDeliveryDay.map((d) => String(d).trim()).filter(Boolean)
      : (rawDeliveryDay != null && String(rawDeliveryDay).trim() !== ''
          ? [String(rawDeliveryDay).trim()]
          : []);
    this.serviceDay        = this.deliveryDay;
    this.approvedFocBottles = map['APPROVED_FOC_BOTTLES'] ?? 0;
    this.approvedMarketingFocBottles = map['APPROVED_MARKETING_FOC_BOTTLES'] ?? 0;
    this.fiveGallonBottle  = map['FIVE_GALLON_BOTTLE'] ?? null;
    this.inactiveDate      = map['INACTIVE_DATE']      ?? null;
    this.vacationStatus    = map['VACATION_STATUS']    ?? '';
    this.addedDate         = map['ADDED_DATE']         ?? null;
    this.inHandProducts    = map['PRODUCTS']           ?? null;
    this.productNames      = map['PRODUCT_NAMES']      ?? [];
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