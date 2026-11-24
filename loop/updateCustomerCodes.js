const admin = require('firebase-admin');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

// =============================================================================
// CONFIGURATION
// =============================================================================
// Default Excel/CSV file path if not passed as a command-line argument.
// You can change this path or run: node updateCustomerCodes.js "C:/path/to/file.xlsx"
const DEFAULT_EXCEL_PATH = path.resolve(__dirname, 'customer_update.xlsx');

// Set to true to test and preview changes without modifying Firestore.
// Set to false to perform the actual updates.
const DRY_RUN = false;

// Batch size limit for Firestore writes (max limit is 500)
const BATCH_SIZE = 450;

// =============================================================================
// FIREBASE INITIALIZATION
// =============================================================================
if (!admin.apps.length) {
  const serviceAccount = require('../serviceAccountKey.json');
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: 'https://riviere-a1ff4-default-rtdb.firebaseio.com'
  });
}

const db = admin.firestore();

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Normalizes an object's keys by trimming whitespace.
 * Useful because Excel headers frequently contain hidden or trailing spaces (e.g. "ERP CODE ").
 */
function normalizeRow(row) {
  const normalized = {};
  for (const key of Object.keys(row)) {
    const trimmedKey = key.trim();
    normalized[trimmedKey] = row[key];
  }
  return normalized;
}

/**
 * Extracts the Customer ID from a row by checking common column name variations.
 */
function getCustomerIdFromRow(row) {
  const candidates = [
    'Customer Code/ID',
    'Customer Code / ID',
    'CUSTOMER_ID',
    'CUSTOMER ID',
    'Customer ID',
    'CustomerId',
    'customerId'
  ];
  for (const c of candidates) {
    if (row[c] !== undefined && row[c] !== null) {
      const val = String(row[c]).trim();
      if (val && val !== '-' && val.toLowerCase() !== 'null' && val.toLowerCase() !== 'undefined') {
        return val;
      }
    }
  }
  return null;
}

/**
 * Extracts the ERP Code from a row by checking common column name variations.
 */
function getErpCodeFromRow(row) {
  const candidates = [
    'ERP CODE',
    'ERP CODE ',
    'ERP_CODE',
    'ERP Code',
    'Erp Code',
    'ERP',
    'CUSTOMER_CODE',
    'Customer Code'
  ];
  for (const c of candidates) {
    if (row[c] !== undefined && row[c] !== null) {
      const val = String(row[c]).trim();
      if (val && val !== '-' && val.toLowerCase() !== 'null' && val.toLowerCase() !== 'undefined') {
        return val;
      }
    }
  }
  return null;
}

/**
 * Builds the update payload for a customer code.
 * Adds prefix and numeric parts if the ERP code matches standard format (e.g. "M52094").
 */
function buildCodeUpdatePayload(erpCode) {
  const payload = {
    CUSTOMER_CODE: erpCode,
    customerCode: erpCode,
    LAST_UPDATED_AT: admin.firestore.FieldValue.serverTimestamp()
  };

  const prefixMatch = erpCode.match(/^([A-Za-z]+)(\d+)$/);
  if (prefixMatch) {
    payload.CUSTOMER_CODE_PREFIX = prefixMatch[1].toUpperCase();
    payload.CUSTOMER_CODE_NUMBER = parseInt(prefixMatch[2], 10);
  }

  return payload;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

async function updateCustomerCodesFromExcel(filePath = DEFAULT_EXCEL_PATH, isDryRun = DRY_RUN) {
  console.log('='.repeat(70));
  console.log('🚀 STARTING CUSTOMER CODE UPDATE LOOP');
  console.log(`📁 Target File : ${filePath}`);
  console.log(`🔒 Mode        : ${isDryRun ? 'DRY RUN (No changes will be written)' : 'LIVE EXECUTION (Writing to Firestore)'}`);
  console.log('='.repeat(70));

  if (!fs.existsSync(filePath)) {
    throw new Error(`Excel file not found at: ${filePath}`);
  }

  // 1. Read Excel / CSV file
  const workbook = XLSX.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  const rawSheetData = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });

  console.log(`📊 Found ${rawSheetData.length} total rows in sheet "${sheetName}".`);

  // 2. Parse and deduplicate Customer ID -> ERP Code mappings
  const customerMap = new Map();
  let invalidRows = 0;

  for (let idx = 0; idx < rawSheetData.length; idx++) {
    const rawRow = rawSheetData[idx];
    const row = normalizeRow(rawRow);

    const customerId = getCustomerIdFromRow(row);
    const erpCode = getErpCodeFromRow(row);

    if (!customerId || !erpCode) {
      invalidRows++;
      continue;
    }

    customerMap.set(customerId, erpCode);
  }

  console.log(`✅ Extracted ${customerMap.size} unique valid customer mappings (Skipped ${invalidRows} empty/invalid rows).\n`);

  if (customerMap.size === 0) {
    console.log('⚠️ No valid customer ID & ERP code pairs found. Exiting.');
    return;
  }

  // 3. Setup batch processor
  let batch = db.batch();
  let operationCount = 0;

  let totalCustomersUpdated = 0;
  let totalAgreementsUpdated = 0;
  let totalBillsUpdated = 0;
  const notFoundCustomerIds = [];

  let index = 0;
  const totalCount = customerMap.size;

  for (const [customerId, erpCode] of customerMap.entries()) {
    index++;
    const updatePayload = buildCodeUpdatePayload(erpCode);

    try {
      // -----------------------------------------------------------------------
      // A. Update CUSTOMERS collection
      // -----------------------------------------------------------------------
      const customerDocRef = db.collection('CUSTOMERS').doc(customerId);
      const customerDoc = await customerDocRef.get();

      let customerMatched = false;

      if (customerDoc.exists) {
        customerMatched = true;
        if (!isDryRun) {
          batch.set(customerDocRef, updatePayload, { merge: true });
          operationCount++;
        }
        totalCustomersUpdated++;
      } else {
        // Fallback: Query by field CUSTOMER_ID if doc ID is different
        const querySnap = await db.collection('CUSTOMERS')
          .where('CUSTOMER_ID', '==', customerId)
          .limit(1)
          .get();

        if (!querySnap.empty) {
          customerMatched = true;
          const docRef = querySnap.docs[0].ref;
          if (!isDryRun) {
            batch.set(docRef, updatePayload, { merge: true });
            operationCount++;
          }
          totalCustomersUpdated++;
        } else {
          notFoundCustomerIds.push(customerId);
        }
      }

      // -----------------------------------------------------------------------
      // B. Update SERVICE_AGREEMENTS collection
      // -----------------------------------------------------------------------
      const agreementsSnap = await db.collection('SERVICE_AGREEMENTS')
        .where('CUSTOMER_ID', '==', customerId)
        .get();

      if (!agreementsSnap.empty) {
        agreementsSnap.docs.forEach((agrDoc) => {
          if (!isDryRun) {
            batch.set(agrDoc.ref, updatePayload, { merge: true });
            operationCount++;
          }
          totalAgreementsUpdated++;
        });
      }

      // -----------------------------------------------------------------------
      // C. Update BILLS collection
      // -----------------------------------------------------------------------
      const billsSnap = await db.collection('BILLS')
        .where('CUSTOMER_ID', '==', customerId)
        .get();

      if (!billsSnap.empty) {
        billsSnap.docs.forEach((billDoc) => {
          if (!isDryRun) {
            batch.set(billDoc.ref, updatePayload, { merge: true });
            operationCount++;
          }
          totalBillsUpdated++;
        });
      }

      // -----------------------------------------------------------------------
      // Commit batch if operation count exceeds BATCH_SIZE
      // -----------------------------------------------------------------------
      if (!isDryRun && operationCount >= BATCH_SIZE) {
        await batch.commit();
        console.log(`📦 Batch committed: ${operationCount} operations written. (Progress: ${index}/${totalCount})`);
        batch = db.batch();
        operationCount = 0;
      }

      if (index % 50 === 0 || index === totalCount) {
        console.log(`🔄 Progress: [${index}/${totalCount}] Customer: ${customerId} -> ERP Code: ${erpCode} ` +
          `(Cust: ${customerMatched ? 'OK' : 'NOT FOUND'}, Agr: ${agreementsSnap.size}, Bills: ${billsSnap.size})`);
      }

    } catch (err) {
      console.error(`❌ Error processing customer ${customerId}:`, err.message);
    }
  }

  // Commit any remaining writes
  if (!isDryRun && operationCount > 0) {
    await batch.commit();
    console.log(`📦 Final batch committed: ${operationCount} operations written.`);
  }

  // =============================================================================
  // FINAL SUMMARY REPORT
  // =============================================================================
  console.log('\n' + '='.repeat(70));
  console.log('📋 UPDATE SUMMARY REPORT');
  console.log('='.repeat(70));
  console.log(`Mode                             : ${isDryRun ? 'DRY RUN (No database writes made)' : 'LIVE (All changes committed)'}`);
  console.log(`Total Rows in Excel              : ${rawSheetData.length}`);
  console.log(`Valid Unique Customers Processed : ${customerMap.size}`);
  console.log(`CUSTOMERS Documents Updated      : ${totalCustomersUpdated}`);
  console.log(`SERVICE_AGREEMENTS Docs Updated  : ${totalAgreementsUpdated}`);
  console.log(`BILLS Documents Updated          : ${totalBillsUpdated}`);
  console.log(`CUSTOMERS Not Found In DB        : ${notFoundCustomerIds.length}`);

  if (notFoundCustomerIds.length > 0) {
    console.log(`\n⚠️ The following Customer IDs were not found in CUSTOMERS collection:`);
    console.log(notFoundCustomerIds.slice(0, 30).join(', '));
    if (notFoundCustomerIds.length > 30) {
      console.log(`... and ${notFoundCustomerIds.length - 30} more.`);
    }
  }
  console.log('='.repeat(70));
  console.log('🎉 Update process completed successfully!\n');
}

// =============================================================================
// CLI ENTRY POINT
// =============================================================================
if (require.main === module) {
  // Allow passing file path and dry-run flag from command line:
  // node updateCustomerCodes.js "path/to/file.xlsx" --dry-run
  // node updateCustomerCodes.js "path/to/file.xlsx"
  const args = process.argv.slice(2);
  let targetFile = DEFAULT_EXCEL_PATH;
  let dryRunFlag = DRY_RUN;

  for (const arg of args) {
    if (arg === '--dry-run') {
      dryRunFlag = true;
    } else if (arg === '--live' || arg === '--commit') {
      dryRunFlag = false;
    } else if (!arg.startsWith('--')) {
      targetFile = path.resolve(arg);
    }
  }

  updateCustomerCodesFromExcel(targetFile, dryRunFlag)
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('💥 Fatal error:', err);
      process.exit(1);
    });
}

module.exports = {
  updateCustomerCodesFromExcel
};

