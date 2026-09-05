/**
 * Excel-Based Backfill Script: Read Excel File & Update Existing Firestore Docs
 *
 * How it works:
 * 1. Reads the given Excel file (e.g. src/129.xlsx).
 * 2. Matches each row against existing Firestore CUSTOMERS using the unique `CODE` (or Phone / Name).
 * 3. Updates the existing CUSTOMERS document with all new & missing fields (trigrams, lowercase fields, products, etc.).
 * 4. Updates or creates the matching SERVICE_AGREEMENTS document (`Nw${CUSTOMER_ID}`).
 *
 * Features:
 * - In-code configuration (`CONFIG.DRY_RUN`, `CONFIG.EXCEL_PATH`, etc.)
 * - Progress indicator for large files (1000+ rows)
 * - Safe Dry Run mode
 */

const path = require("path");
const XLSX = require("xlsx");
const admin = require("../src/firebase");
const db = admin.firestore();

// =============================================================================
// CONFIGURATION VARIABLES (Edit these directly before running)
// =============================================================================
const CONFIG = {
  // Set to true to simulate without making any changes in Firestore.
  // Set to false to write updates to Firestore.
  DRY_RUN: false,

  // Path to the Excel file
  EXCEL_PATH: path.join(__dirname, "../updated.xlsx"),

  // Limit rows to process (0 = process all rows in Excel)
  LIMIT: 0,
};
// =============================================================================

function formatDateToString(date) {
  if (!date) return "";
  const d = new Date(date);
  const pad = (num) => String(num).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function generateTrigrams(name, phone, buildingName, mainRoad, whatsappNumber, streetName, region, locationName, email, customerCode = "") {
  const keywords = [];
  const addSubstrings = (val) => {
    const s = (val || "").toString().toLowerCase().trim();
    for (let i = 1; i <= s.length; i++) {
      keywords.push(s.substring(0, i));
    }
  };

  addSubstrings(name);
  addSubstrings(email);
  addSubstrings(customerCode);
  addSubstrings(phone);
  addSubstrings(whatsappNumber);
  addSubstrings(buildingName);
  addSubstrings(mainRoad);
  addSubstrings(streetName);
  addSubstrings(region);
  addSubstrings(locationName);

  return Array.from(new Set(keywords.filter(Boolean)));
}

async function runExcelBackfill() {
  console.log("=".repeat(70));
  console.log(`🚀 STARTING EXCEL-BASED BACKFILL SCRIPT`);
  console.log(` Mode       : ${CONFIG.DRY_RUN ? "🧪 DRY RUN (No writes to Firestore)" : "🔥 LIVE (Firestore updates enabled)"}`);
  console.log(` Excel File : ${CONFIG.EXCEL_PATH}`);
  if (CONFIG.LIMIT > 0) console.log(` Limit Rows : ${CONFIG.LIMIT}`);
  console.log("=".repeat(70));

  // 1. Read Excel
  console.log("📖 Reading Excel file...");
  const workbook = XLSX.readFile(CONFIG.EXCEL_PATH);
  const sheetName = workbook.SheetNames[0];
  let rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
  console.log(`📊 Loaded ${rows.length} total rows from sheet "${sheetName}".`);

  if (CONFIG.LIMIT > 0) {
    rows = rows.slice(0, CONFIG.LIMIT);
    console.log(`🎯 Limiting to first ${rows.length} rows.`);
  }

  let batch = db.batch();
  let batchOpsCount = 0;
  let matchedCount = 0;
  let notFoundCount = 0;
  let agreementsCreated = 0;
  let agreementsUpdated = 0;

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const customerCode = String(row["CODE"] || row["code"] || "").trim();
    const customerPhone = String(row["MOBILE 1"] || row["mobile 1"] || row["MOBILE"] || "").trim();
    const customerName = String(row["CUST.NAME"] || row["cust.name"] || row["NAME"] || "").trim();

    if (!customerCode && !customerPhone) {
      continue;
    }

    // Find existing doc in Firestore
    let custSnap = null;
    if (customerCode) {
      custSnap = await db.collection("CUSTOMERS").where("CUSTOMER_CODE", "==", customerCode).limit(1).get();
      if (custSnap.empty) {
        custSnap = await db.collection("CUSTOMERS").where("customerCode", "==", customerCode).limit(1).get();
      }
    }

    if ((!custSnap || custSnap.empty) && customerPhone) {
      custSnap = await db.collection("CUSTOMERS").where("CUSTOMER_PHONE", "==", customerPhone).limit(1).get();
    }

    if (!custSnap || custSnap.empty) {
      notFoundCount++;
      if (idx < 10) {
        console.log(`⚠️ [Row ${idx + 1}] Customer not found in Firestore for CODE: "${customerCode}", Phone: "${customerPhone}"`);
      }
      continue;
    }

    matchedCount++;
    const custDoc = custSnap.docs[0];
    const custId = custDoc.id;
    const cData = custDoc.data() || {};

    const routeNumber = String(row["ROUTE"] || cData.ROUTE_NUMBER || "").replace(/ROUTE\s*/i, "").trim();
    const locationVal = String(row["LOCAT."] || row["LOCATION"] || cData.LOCATION || "").trim();
    const buildingNameVal = String(row["BUILDING"] || cData.BUILDING_NAME || "").trim();
    const buildingNumVal = String(row["BLD.NO"] || cData.BUILDING_NUMBER || "").trim();
    const emailVal = String(row["EMAIL"] || cData.EMAIL || (customerCode ? `${customerCode}@riviere.com` : `${custId}@riviere.com`)).trim();
    const currentCategory = String(row["CUST- CATEGORY"] || cData.CUSTOMER_CATEGORY || "RESIDENTIAL").toUpperCase().trim();
    const agreementId = cData.AGREEMENT_ID || `Nw${custId}`;

    // Delivery days
    let deliveryDay = cData.DELIVERY_DAY || [];
    if (!Array.isArray(deliveryDay)) {
      deliveryDay = deliveryDay ? [deliveryDay] : [];
    }
    if (deliveryDay.length === 0 && row["DAY"]) {
      deliveryDay = [String(row["DAY"]).trim().toUpperCase()];
    }

    // 5 Gallon values
    const bt = Number(row["BT"] || 0);
    const bd = Number(row["BD"] || 0);
    const bn = Number(row["BN"] || 0);
    const totalCount = bt > 0 ? bt : Number(cData.DSR_BOTTLES || cData.REQUIRED_BOTTLES || 0);
    const depositBottle = bd > 0 ? bd : Number(cData.FIVE_GALLON_BOTTLE?.DEPOSIT || 0);
    const facilityBottle = bn > 0 ? bn : (totalCount - depositBottle > 0 ? totalCount - depositBottle : 0);
    const customerPrice = Number(row["CUST _ PRICE"] || row["PRICE"] || cData.CUSTOMER_PRICE || 0);
    const btlDepositPrice = Number(row["BTL DST PRICE"] || 20);

    const focVal = Number(row["FOC"] || row["Foc"] || cData.APPROVED_FOC_BOTTLES || 0);
    const mFocVal = Number(row["M-FOC"] || row["M_FOC"] || row["M FOC"] || row["MFOC"] || cData.APPROVED_MARKETING_FOC_BOTTLES || 0);
    const isCredit = currentCategory.includes("Corporate") || String(row["TERM"] || "").toLowerCase().includes("credit") ? "YES" : "NO";
    const creditStatus = isCredit === "YES" ? "APPROVED" : "NO";

    const vatExclude = String(row["VAT Exclude"] || row["VAT_EXCLUDE"] || "").trim();
    const taxCat = vatExclude ? "EXCLUDING" : (cData.TAX_CATEGORY || cData.CUSTOMER_TAX_CATEGORY || "INCLUDING");

    const custUpdates = {
      AGREEMENT_ID: agreementId,
      EMAIL: emailVal,
      CUSTOMER_NAME_LOWERCASE: (cData.CUSTOMER_NAME || customerName).toLowerCase(),
      NAME_SEARCH: (cData.CUSTOMER_NAME || customerName).toLowerCase(),
      LOCATION_LOWERCASE: locationVal.toLowerCase(),
      LOCATION_ID: cData.LOCATION_ID || "",
      BUILDING_NAME_LOWERCASE: buildingNameVal.toLowerCase(),
      REGION_LOWERCASE: (cData.REGION || "").toLowerCase(),
      CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
      CUSTOMER_TAX_CATEGORY: taxCat,
      TAX_CATEGORY: taxCat,
      DELIVERY_DAY_LOWERCASE: deliveryDay.map((d) => String(d).toLowerCase()),
      PET_BOTTLE_PRODUCTS: cData.PET_BOTTLE_PRODUCTS || {},
      PRODUCTS: cData.PRODUCTS || {},
      EXISTING_CUSTOMER: "YES",
      LOOP_TYPE: "Portal",
      LOOP_NUMBER: 86,
      LOOP_NUMBER_NEW: 1,
      CREDIT_CUSTOMER: isCredit,
      APPROVED_CREDIT_CUSTOMER: isCredit,
      CREDIT_CUSTOMER_STATUS: creditStatus,
      CUSTOMER_PHONE_NUMBERS: (cData.CUSTOMER_PHONE_NUMBERS && cData.CUSTOMER_PHONE_NUMBERS.length > 0)
        ? cData.CUSTOMER_PHONE_NUMBERS
        : (customerPhone ? [customerPhone] : []),
      TOTAL_FIVE_GALLON_PRICE: facilityBottle * customerPrice,
      SEARCHABLE_FIELD: generateTrigrams(
        cData.CUSTOMER_NAME || customerName,
        cData.CUSTOMER_PHONE || customerPhone,
        buildingNameVal,
        "",
        customerPhone,
        cData.STREET_NAME || "",
        cData.REGION || "",
        locationVal,
        emailVal,
        customerCode
      ),
    };

    if (focVal > 0) {
      custUpdates.APPROVED_FOC_BOTTLES = focVal;
      custUpdates.NUMBER_OF_FOC_BOTTLES = focVal;
      custUpdates.FOC_STATUS = "APPROVED";
    }
    if (mFocVal > 0) {
      custUpdates.APPROVED_MARKETING_FOC_BOTTLES = mFocVal;
      custUpdates.NUMBER_OF_MARKETING_FOC_BOTTLES = mFocVal;
      custUpdates.MARKETING_FOC_STATUS = "APPROVED";
    }

    // Prepare agreement update
    const agRef = db.collection("SERVICE_AGREEMENTS").doc(agreementId);
    let agSnap = null;
    try {
      agSnap = await agRef.get();
    } catch (e) {}

    let agUpdates = {};
    let isNewAgreement = false;

    if (!agSnap || !agSnap.exists) {
      isNewAgreement = true;
      const now = new Date();
      agUpdates = {
        CUSTOMER_ID: custId,
        AGREEMENT_ID: agreementId,
        BILL_ID: `${routeNumber}_${custId}`,
        CUSTOMER_CODE: customerCode,
        CUSTOMER_NAME: cData.CUSTOMER_NAME || customerName,
        CUSTOMER_PHONE: cData.CUSTOMER_PHONE || customerPhone,
        CUSTOMER_CATEGORY: currentCategory,
        CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
        CUSTOMER_TAX_CATEGORY: taxCat,
        FILLED_FIVE_GALLON_BOTTLE: totalCount,
        FIVE_GALLON_BOTTLE: {
          DEPOSIT: depositBottle,
          FACILITY: facilityBottle,
          TOTAL_PRICE: facilityBottle * customerPrice,
          TOTAL_COUNT: totalCount,
          DEPOSIT_PRICE: btlDepositPrice,
          FACILITY_PRICE: customerPrice,
        },
        PRODUCTS: cData.PRODUCTS || {},
        PET_BOTTLE_PRODUCTS: cData.PET_BOTTLE_PRODUCTS || {},
        COUPON_DATA: {},
        CASH: 0.0,
        CREDIT: 0.0,
        CARD: 0.0,
        COUPON: 0.0,
        DSR_BOTTLES: totalCount,
        LAST_SERVICE_QUANTITY: totalCount,
        LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),
        RETURN_BOTTLES: 0,
        NUMBER_OF_COUPONS: 0,
        TOTAL_FIVE_GALLON_BOTTLE_PRICE: facilityBottle * customerPrice,
        LOCATION: locationVal,
        LOCATION_LOWERCASE: locationVal.toLowerCase(),
        LOCATION_ID: cData.LOCATION_ID || "",
        FLOOR: cData.FLOOR || String(row["FLR"] || ""),
        ROOM_NUMBER: cData.ROOM_NUMBER || String(row["ROOM"] || ""),
        SORT_NUMBER: cData.SORT_NUMBER || Number(row["SORT ORDER"] || 0),
        CUSTOMER_PRICE: customerPrice,
        ROUTE_NUMBER: routeNumber,
        ROUTE_ID: cData.ROUTE_ID || "",
        DELIVERY_DAY: deliveryDay,
        DELIVERY_DAY_LOWERCASE: deliveryDay.map((d) => String(d).toLowerCase()),
        REGION: cData.REGION || "",
        REGION_LOWERCASE: (cData.REGION || "").toLowerCase(),
        REGION_ID: cData.REGION_ID || "",
        BUILDING_ID: cData.BUILDING_ID || "",
        BUILDING_NUMBER: buildingNumVal,
        BUILDING_NAME: buildingNameVal,
        BUILDING_NAME_LOWERCASE: buildingNameVal.toLowerCase(),
        STREET_NAME: cData.STREET_NAME || "",
        STREET: cData.STREET || "",
        SECTION: cData.SECTION || "",
        ADDED_BY_ID: cData.ADDED_BY_ID || "",
        ADDED_DATE: cData.ADDED_DATE || admin.firestore.FieldValue.serverTimestamp(),
        ADDED_BY_DATE: formatDateToString(now),
        ADDED_DATE_MILLIS: cData.ADDED_DATE_MILLIS || now.valueOf(),
        ADDED_BY_DATE_MILLIS: cData.ADDED_BY_DATE_MILLIS || now.valueOf(),
        GRAND_TOTAL: 0,
        TOTAL_PRICE: 0,
        AGREEMENT_TYPE: "NEW",
        STATUS: "COMPLETED",
        BILL_TYPE: "SALE",
        INACTIVE_DATE: cData.INACTIVE_DATE || null,
        CREDIT_CUSTOMER: isCredit,
        APPROVED_CREDIT_CUSTOMER: isCredit,
        CREDIT_CUSTOMER_STATUS: creditStatus,
      };

      if (focVal > 0) {
        agUpdates.APPROVED_FOC_BOTTLES = focVal;
        agUpdates.NUMBER_OF_FOC_BOTTLES = focVal;
        agUpdates.FOC_STATUS = "APPROVED";
      }
      if (mFocVal > 0) {
        agUpdates.APPROVED_MARKETING_FOC_BOTTLES = mFocVal;
        agUpdates.NUMBER_OF_MARKETING_FOC_BOTTLES = mFocVal;
        agUpdates.MARKETING_FOC_STATUS = "APPROVED";
      }
    } else {
      const aData = agSnap.data() || {};
      agUpdates = {
        BILL_ID: aData.BILL_ID || `${routeNumber}_${custId}`,
        AGREEMENT_ID: agreementId,
        ROUTE_ID: aData.ROUTE_ID || cData.ROUTE_ID || "",
        DELIVERY_DAY: deliveryDay,
        DELIVERY_DAY_LOWERCASE: deliveryDay.map((d) => String(d).toLowerCase()),
        LOCATION_LOWERCASE: locationVal.toLowerCase(),
        LOCATION_ID: cData.LOCATION_ID || "",
        BUILDING_NAME_LOWERCASE: buildingNameVal.toLowerCase(),
        REGION_LOWERCASE: (cData.REGION || "").toLowerCase(),
        PET_BOTTLE_PRODUCTS: aData.PET_BOTTLE_PRODUCTS || cData.PET_BOTTLE_PRODUCTS || {},
        ADDED_BY_DATE: aData.ADDED_BY_DATE || formatDateToString(new Date()),
      };
      if (focVal > 0 && !aData.APPROVED_FOC_BOTTLES) {
        agUpdates.APPROVED_FOC_BOTTLES = focVal;
        agUpdates.NUMBER_OF_FOC_BOTTLES = focVal;
        agUpdates.FOC_STATUS = "APPROVED";
      }
      if (mFocVal > 0 && !aData.APPROVED_MARKETING_FOC_BOTTLES) {
        agUpdates.APPROVED_MARKETING_FOC_BOTTLES = mFocVal;
        agUpdates.NUMBER_OF_MARKETING_FOC_BOTTLES = mFocVal;
        agUpdates.MARKETING_FOC_STATUS = "APPROVED";
      }
    }

    if (idx < 5) {
      console.log(`[${idx + 1}/${rows.length}] Matched CustID: ${custId} (Code: ${customerCode})`);
      console.log(`   📝 Updating CUSTOMER doc`);
      console.log(`   📝 ${isNewAgreement ? "CREATING" : "UPDATING"} SERVICE_AGREEMENT: ${agreementId}`);
    }

    if (!CONFIG.DRY_RUN) {
      batch.set(custDoc.ref, custUpdates, { merge: true });
      batch.set(agRef, agUpdates, { merge: true });
      batchOpsCount += 2;

      if (isNewAgreement) agreementsCreated++;
      else agreementsUpdated++;

      if (batchOpsCount >= 400) {
        console.log(`📦 Committing batch (${batchOpsCount} ops) at row ${idx + 1}...`);
        await batch.commit();
        batch = db.batch();
        batchOpsCount = 0;
      }
    } else {
      if (isNewAgreement) agreementsCreated++;
      else agreementsUpdated++;
    }

    if ((idx + 1) % 200 === 0) {
      console.log(`⏳ Progress: ${idx + 1}/${rows.length} rows scanned (${matchedCount} matched in Firestore)...`);
    }
  }

  if (!CONFIG.DRY_RUN && batchOpsCount > 0) {
    console.log(`📦 Committing final batch (${batchOpsCount} ops)...`);
    await batch.commit();
  }

  console.log("\n" + "=".repeat(70));
  console.log(`🏁 FINISHED ${CONFIG.DRY_RUN ? "DRY RUN" : "LIVE BACKFILL"}`);
  console.log(`   📊 Total Excel Rows             : ${rows.length}`);
  console.log(`   ✅ Matched Customers in Firestore: ${matchedCount}`);
  console.log(`   ⚠️ Customers Not Found in DB   : ${notFoundCount}`);
  console.log(`   📄 Agreements to update          : ${agreementsUpdated}`);
  console.log(`   ✨ Agreements to create          : ${agreementsCreated}`);
  console.log("=".repeat(70));
}

runExcelBackfill()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error:", err);
    process.exit(1);
  });
