const admin = require("firebase-admin");
const { db } = require("./firebase");
const FieldValue = admin.firestore.FieldValue;

/**
 * Converts an alphabetic prefix (e.g., "A", "Z", "AA", "AZ", "ZZ", "AAA")
 * to its 1-based numerical index (Base-26 bijective numeration).
 */
function prefixToNumber(prefix) {
  if (!prefix || typeof prefix !== "string") {
    throw new Error("Invalid prefix: " + prefix);
  }
  const cleanPrefix = prefix.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(cleanPrefix)) {
    throw new Error("Prefix must contain only uppercase A-Z characters: " + prefix);
  }
  let result = 0;
  for (let i = 0; i < cleanPrefix.length; i++) {
    const charCode = cleanPrefix.charCodeAt(i) - 64;
    result = result * 26 + charCode;
  }
  return result;
}

/**
 * Converts a 1-based numerical index to its Excel-style alphabetic column prefix.
 */
function numberToPrefix(num) {
  if (typeof num !== "number" || !Number.isInteger(num) || num <= 0) {
    throw new Error("Invalid number for prefix conversion: " + num);
  }
  let result = "";
  let current = num;
  while (current > 0) {
    let remainder = current % 26;
    if (remainder === 0) {
      result = "Z" + result;
      current = Math.floor(current / 26) - 1;
    } else {
      result = String.fromCharCode(64 + remainder) + result;
      current = Math.floor(current / 26);
    }
  }
  return result;
}

/**
 * Computes the next alphabetic prefix following Excel-style column sequencing.
 */
function getNextPrefix(currentPrefix) {
  const currentNum = prefixToNumber(currentPrefix);
  return numberToPrefix(currentNum + 1);
}

/**
 * Calculates the next Customer Code given current prefix and number.
 * Sequence Rules: Strictly 101 to 99999 for each prefix. On 99999, prefix increments and resets to 101.
 */
function calculateNextCustomerCode(currentPrefix, currentNumber) {
  if (currentPrefix === null || currentPrefix === undefined || currentNumber === null || currentNumber === undefined) {
    return {
      nextPrefix: "N",
      nextNumber: 101,
      customerCode: "N101"
    };
  }
  const prefix = String(currentPrefix).trim().toUpperCase();
  const num = parseInt(currentNumber, 10);
  if (isNaN(num) || num < 101 || num > 99999) {
    throw new Error("Invalid current number: " + currentNumber + ". Valid range is 101 to 99999.");
  }
  if (num === 99999) {
    const nextPrefix = getNextPrefix(prefix);
    const nextNumber = 101;
    return {
      nextPrefix,
      nextNumber,
      customerCode: nextPrefix + nextNumber
    };
  } else {
    const nextNumber = num + 1;
    return {
      nextPrefix: prefix,
      nextNumber,
      customerCode: prefix + nextNumber
    };
  }
}

/**
 * Generates a unique, atomic Customer Code inside Firestore transaction.
 * Supports Region-based restriction (Option 1: IS_CUSTOMER_CODE_ENABLED in REGIONS collection).
 */
async function generateUniqueCustomerCode({ customerId, enquiryId, regionId, updateCustomer = true } = {}) {
  const counterRef = db.collection("SYSTEM").doc("CUSTOMER_CODE_COUNTER");
  const customerRef = customerId ? db.collection("CUSTOMERS").doc(customerId) : null;
  const enquiryRef = enquiryId ? db.collection("ENQUIRIES").doc(enquiryId) : null;

  return await db.runTransaction(async (transaction) => {
    let effectiveRegionId = regionId ? String(regionId).trim() : null;

    // 1. Idempotency Check on Customer document
    if (customerRef) {
      const customerDoc = await transaction.get(customerRef);
      if (customerDoc.exists) {
        const customerData = customerDoc.data() || {};
        if (!effectiveRegionId) {
          effectiveRegionId = customerData.REGION_ID || customerData.regionId || null;
        }
        const existingCode = customerData.CUSTOMER_CODE || customerData.customerCode;
        if (existingCode && typeof existingCode === "string" && existingCode.trim().length > 0) {
          return {
            customerCode: existingCode.trim(),
            prefix: existingCode.replace(/[0-9]/g, ""),
            number: parseInt(existingCode.replace(/[^0-9]/g, ""), 10) || null,
            customerId,
            isNewAllocation: false,
            message: "Customer already has an allocated Customer Code."
          };
        }
      }
    }

    // 2. Check Enquiry document if regionId is still not determined
    if (!effectiveRegionId && enquiryRef) {
      const enquiryDoc = await transaction.get(enquiryRef);
      if (enquiryDoc.exists) {
        const enquiryData = enquiryDoc.data() || {};
        effectiveRegionId = enquiryData.REGION_ID || enquiryData.regionId || null;
      }
    }

    // 3. Check Region Configuration: IS_CUSTOMER_CODE_ENABLED
    if (effectiveRegionId) {
      const regionRef = db.collection("REGIONS").doc(effectiveRegionId);
      const regionDoc = await transaction.get(regionRef);
      if (regionDoc.exists) {
        const regionData = regionDoc.data() || {};
        // If explicitly set to false, skip customer code generation for this region
        if (regionData.IS_CUSTOMER_CODE_ENABLED === false) {
          return {
            customerCode: "",
            prefix: null,
            number: null,
            customerId: customerId || null,
            enquiryId: enquiryId || null,
            regionId: effectiveRegionId,
            isNewAllocation: false,
            isRestricted: true,
            message: "Customer code generation is disabled for this region (IS_CUSTOMER_CODE_ENABLED = false)."
          };
        }
      }
    }

    // 4. Read counter document
    const counterDoc = await transaction.get(counterRef);
    let nextPrefix = "N";
    let nextNumber = 101;
    let nextCode = "N101";

    if (counterDoc.exists) {
      const counterData = counterDoc.data() || {};
      const currentPrefix = counterData.prefix;
      const currentNumber = counterData.number;
      if (currentPrefix !== undefined && currentPrefix !== null && currentNumber !== undefined && currentNumber !== null) {
        const nextAllocation = calculateNextCustomerCode(currentPrefix, currentNumber);
        nextPrefix = nextAllocation.nextPrefix;
        nextNumber = nextAllocation.nextNumber;
        nextCode = nextAllocation.customerCode;
      }
    }

    // 5. Atomically update counter
    transaction.set(
      counterRef,
      {
        prefix: nextPrefix,
        number: nextNumber,
        lastCustomerCode: nextCode,
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    // 6. Atomically update customer if requested
    if (customerRef && updateCustomer) {
      transaction.set(
        customerRef,
        {
          CUSTOMER_CODE: nextCode,
          customerCode: nextCode,
          CUSTOMER_CODE_PREFIX: nextPrefix,
          CUSTOMER_CODE_NUMBER: nextNumber,
          CUSTOMER_CODE_GENERATED_AT: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }

    // 7. Atomically update enquiry if provided
    if (enquiryRef) {
      transaction.set(
        enquiryRef,
        {
          CUSTOMER_CODE: nextCode,
          customerCode: nextCode,
          UPDATED_AT: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }

    return {
      customerCode: nextCode,
      prefix: nextPrefix,
      number: nextNumber,
      customerId: customerId || null,
      enquiryId: enquiryId || null,
      regionId: effectiveRegionId || null,
      isNewAllocation: true
    };
  });
}

/**
 * Express Route Handler for generating Customer Code.
 */
async function handleGenerateCustomerCode(req, res) {
  try {
    const { customerId, enquiryId, regionId, updateCustomer = true } = req.body || {};
    const result = await generateUniqueCustomerCode({
      customerId: customerId ? String(customerId).trim() : null,
      enquiryId: enquiryId ? String(enquiryId).trim() : null,
      regionId: regionId ? String(regionId).trim() : null,
      updateCustomer: updateCustomer !== false
    });
    return res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    console.error("Error generating unique customer code:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to generate customer code"
    });
  }
}

module.exports = {
  prefixToNumber,
  numberToPrefix,
  getNextPrefix,
  calculateNextCustomerCode,
  generateUniqueCustomerCode,
  handleGenerateCustomerCode
};