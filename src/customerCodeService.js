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
 * Helper to execute Firestore transaction with exponential backoff and jitter
 * to handle high-concurrency bursts (e.g. 10+ simultaneous requests) gracefully.
 */
async function runTransactionWithBackoff(transactionFn, maxRetries = 4) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await db.runTransaction(transactionFn, { maxAttempts: 15 });
    } catch (error) {
      const isContention =
        error.code === 10 ||
        (error.message && (
          error.message.includes("contention") ||
          error.message.includes("ABORTED") ||
          error.message.includes("retry") ||
          error.message.includes("failed all retries")
        ));

      if (isContention && attempt < maxRetries) {
        // Exponential backoff with random jitter between 100ms and 350ms per attempt
        const jitter = Math.floor(Math.random() * 200) + attempt * 150;
        console.warn(`[CUSTOMER_CODE] Transaction contention on attempt ${attempt}/${maxRetries}. Retrying in ${jitter}ms...`);
        await new Promise((resolve) => setTimeout(resolve, jitter));
        continue;
      }
      throw error;
    }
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

  let effectiveRegionId = regionId ? String(regionId).trim() : null;

  // 1. Pre-check: If customer already exists and has a code, return immediately without locking counter
  if (customerRef) {
    try {
      const existingCustomerSnap = await customerRef.get();
      if (existingCustomerSnap.exists) {
        const data = existingCustomerSnap.data() || {};
        if (!effectiveRegionId) {
          effectiveRegionId = data.REGION_ID || data.regionId || null;
        }
        const existingCode = data.CUSTOMER_CODE || data.customerCode;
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
    } catch (err) {
      console.warn("[CUSTOMER_CODE] Pre-check customer read warning:", err.message);
    }
  }

  // 2. Pre-check: Resolve regionId from enquiry if needed
  if (!effectiveRegionId && enquiryRef) {
    try {
      const existingEnquirySnap = await enquiryRef.get();
      if (existingEnquirySnap.exists) {
        const enqData = existingEnquirySnap.data() || {};
        effectiveRegionId = enqData.REGION_ID || enqData.regionId || null;
      }
    } catch (err) {
      console.warn("[CUSTOMER_CODE] Pre-check enquiry read warning:", err.message);
    }
  }

  // 3. Pre-check: Verify region configuration outside the transaction to eliminate contention window
  if (effectiveRegionId) {
    try {
      const regionRef = db.collection("REGIONS").doc(effectiveRegionId);
      const regionDoc = await regionRef.get();
      if (regionDoc.exists) {
        const regionData = regionDoc.data() || {};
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
    } catch (err) {
      console.warn("[CUSTOMER_CODE] Pre-check region read warning:", err.message);
    }
  }

  // 4. Run atomic allocation with concurrency backoff & retry
  return await runTransactionWithBackoff(async (transaction) => {
    // A. Idempotency Check inside transaction to prevent race conditions on the same customer
    if (customerRef) {
      const customerDoc = await transaction.get(customerRef);
      if (customerDoc.exists) {
        const customerData = customerDoc.data() || {};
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

    // B. Read counter document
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

    // C. Atomically update counter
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

    // D. Atomically update customer if requested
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

    // E. Atomically update enquiry if provided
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

/**
 * Background Real-Time Listener to automatically heal/backfill missing customer codes.
 * When sales are submitted offline or with network interruptions, Firestore offline persistence
 * queues the writes and syncs them to Firestore once reconnected. This listener detects any
 * newly created or updated CUSTOMERS document that has no CUSTOMER_CODE, and immediately
 * generates and stamps a unique code atomically.
 */
function startCustomerCodeListener() {
  console.log("🟢 [CUSTOMER_CODE] Starting real-time Firestore CUSTOMERS customer-code listener...");
  const cutoffTime = new Date(Date.now() - 24 * 60 * 60 * 1000); // Only watch recent/new customers

  db.collection("CUSTOMERS")
    .where("ADDED_DATE", ">=", cutoffTime)
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach(async (change) => {
          if (change.type === "added" || change.type === "modified") {
            const data = change.doc.data() || {};
            const customerId = change.doc.id;
            const existingCode = (data.CUSTOMER_CODE || data.customerCode || "").toString().trim();

            // If customer code is completely missing or empty, generate atomically
            if (!existingCode) {
              const enquiryId = (data.ENQUIRY_ID || data.enquiryId || "").toString().trim();
              const regionId = (data.REGION_ID || data.regionId || "").toString().trim();

              console.log(`⚡ [CUSTOMER_CODE_HEALER] Detected customer without code: ${customerId} (enquiry: ${enquiryId || "none"}, region: ${regionId || "none"}). Generating code...`);
              try {
                const result = await generateUniqueCustomerCode({
                  customerId,
                  enquiryId: enquiryId || null,
                  regionId: regionId || null,
                  updateCustomer: true
                });
                const allocated = (result && result.customerCode) ? result.customerCode : "COMPLETED";
                console.log(`✅ [CUSTOMER_CODE_HEALER] Auto-allocated ${allocated} for customer ${customerId}`);
              } catch (err) {
                console.error(`❌ [CUSTOMER_CODE_HEALER] Failed to auto-allocate customer code for ${customerId}:`, err);
              }
            }
          }
        });
      },
      (error) => {
        console.error("❌ [CUSTOMER_CODE] Error in customer code listener:", error);
      }
    );
}

module.exports = {
  prefixToNumber,
  numberToPrefix,
  getNextPrefix,
  calculateNextCustomerCode,
  generateUniqueCustomerCode,
  handleGenerateCustomerCode,
  startCustomerCodeListener
};