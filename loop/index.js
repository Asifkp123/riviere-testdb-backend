const admin = require('firebase-admin');
const XLSX = require('xlsx');
const path = require('path');

// Initialize Firebase Admin SDK
const serviceAccount = require('/Users/ktmohammedsaliq/Desktop/Spine/rivierabackend/serviceAccountKey.json'); // 🔑 replace with your actual path

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: 'https://riviere-a1ff4-default-rtdb.firebaseio.com' // Realtime Database URL
});

const db = admin.firestore();
const realtimeDb = admin.database(); // Realtime Database reference

// async function importCustomerData() {

//     // const excelFilePath = path.resolve('C:/Users/Spine/Downloads/riveireExportCustomer.xlsx');
//        const excelFilePath = path.resolve('D:/riveireExportCustomer.xlsx');

//   try {
//     const workbook = XLSX.readFile(excelFilePath);
//     const sheetName = workbook.SheetNames[0];
//     const sheetData = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]);

//     let buildingNameToIdMap = {};
//     let i = 1;
//     const categories = ["Residence Customer", "Watchman", "Corporate Customer", "Shop"];
//     const taxCategory = i % 2 === 0 ? "INCLUDING" : "EXCLUDING";
//     const isApproved = i % 2 === 0; // even = YES, odd = NO
// const creditStatus = {
//   APPROVED_CREDIT_CUSTOMER: isApproved ? "YES" : "NO",
//   CREDIT_CUSTOMER_STATUS: isApproved ? "APPROVED" : "REJECTED",
//   CREDIT_CUSTOMER: isApproved ? "YES" : "NO",
// };


//     const salesmanToSectionMap = {};
//     let sectionToggle = true;

//     // Process in batches of 500 for maximum speed
//     const BATCH_SIZE = 500;
//     let batch = db.batch();
//     let operationCount = 0;

//     for (let data of sheetData) {
//     ///ASIF CREATED
//     // for (let data of sheetData.slice(0, 10)) {

//         console.log("customer daata");
//       i++;
//       if (typeof data !== 'object') {
//         console.log("Invalid data format, skipping");
//         continue;
//       }
//       const timestamp = Date.now() + i;
//       // const now = new Date();
//       const route = (data['ROUTE'] || '').toString();
//       const code = (data['CODE'] || '').toString();
//       const customerName = (data['CUST.NAME'] || '').toString();
//       const customerPhone = (data['MOBILE #'] || '').toString().replace(/[\s-]/g, '');
//       const buildingNumber = (data['BLD.NO'] || '').toString();
//       const buildingName = (data['BUILDING'] || '').toString();
//       const floor = (data['FLR'] || '').toString();
//       const room = (data['ROOM#'] || '').toString();

//      const sortNumber = parseInt(data['SORT NO']) || 0;
//       // const depositBottle = parseInt(data['BD']) || 0;
//       const depositBottle =6;
//       const facilityBottle = parseInt(data['BN']) || 0;
//       const dsrBottle = depositBottle+facilityBottle;
//   //  const dsrBottle = parseInt(data['BT']) || 0;
//       const minidispensorDeposit = parseInt(data['DD']) || 0;
//       const minidispensorFacility = parseInt(data['DN']) || 0;
//       const coolerDeposit = parseInt(data['CD']) || 0;
//       const coolerFacility = parseInt(data['CN']) || 0;
//       const pumbDeposit = parseInt(data['PD']) || 0;
//       const pumbFacility = parseInt(data['PN']) || 0;

//       let productsList = [];

//       function addProduct(id, name, price, quantity, plan,image,returnProductId) {
//         if (quantity > 0) {
//           productsList.push({
//             productId: id,
//             productName: name,
//             price: price,
//             quantity: quantity,
//             plan: plan,
//             category: 'Accessories',
//             region: 'Abu Dhabi',
//           image:image,
//           returnProductId:returnProductId
//           });
//         }
//       }

//       addProduct("1747819536664", 'Fresh Mini Water Dispenser', 350, minidispensorDeposit, 'Sale','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5','1747819518679');
//       addProduct("1747819536664", 'Fresh Mini Water Dispenser', 350, minidispensorFacility, 'Facility','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5','1747819518679');
//       addProduct("1747819277742", 'Fresh Hot & Cool Dispenser', 30, coolerDeposit, 'Sale','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd','1747819381960');
//       addProduct("1747819277742", 'Fresh Hot & Cool Dispenser', 30, coolerFacility, 'Facility','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd','1747819381960');
//       addProduct("1747819407171", 'Fresh Manual Pump', 15, pumbDeposit, 'Sale','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c','1747819381960');
//       addProduct("1747819407171", 'Fresh Manual Pump', 15, pumbFacility, 'Facility','https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c','1747819381960');

//       let productsMap = {};
//       for (let item of productsList) {
//         productsMap[item.productName] = {
//           PRODUCT_ID: item.productId,
//           NAME: item.productName,
//           PRICE: item.price,
//           IMAGE_URL:item.image,
//           QUANTITY: item.quantity,
//           PLAN: item.plan,
//           CATEGORY: item.category,
//           RETURN_PRODUCT_ID:item.returnProductId
//         };
//       }

//       let buildingId = '';
//       let section = '';

//       if (!buildingName) {
//         console.log("⚠️ Cannot proceed: building name is empty.");
//         continue;
//       } else {
//         if (buildingNameToIdMap[buildingName]) {
//           buildingId = buildingNameToIdMap[buildingName];
//         } else {
//           buildingId = 'BID' + (Object.keys(buildingNameToIdMap).length + 1);
//           buildingNameToIdMap[buildingName] = buildingId;
//         }
//       }

//       const salesman = (data['SUPR'] || '').trim();

//       if (!salesman) {
//         console.log("⚠️ Skipping: salesman name is empty.");
//         continue;
//       }

//       if (salesmanToSectionMap[salesman]) {
//         section = salesmanToSectionMap[salesman];
//       } else {
//         section = sectionToggle ? "Section A" : "Section B";
//         salesmanToSectionMap[salesman] = section;
//         sectionToggle = !sectionToggle;
//       }
//             const location = data['LOCAT.'] || '';

//       const deliveryDayCode = data['DAY'] || '';
//       const dayNameMap = {
//         'SUN': 'Sunday',
//         'MON': 'Monday',
//         'TUE': 'Tuesday',
//         'WED': 'Wednesday',
//         'THU': 'Thursday',
//         'SAT': 'Saturday'
//       };
//       const fullDayName = dayNameMap[deliveryDayCode] || deliveryDayCode;

//       const totalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;
//       const searchableField = generateTrigrams(
//   customerName,
//   customerPhone,
//   buildingName,
//   'Abu Dhabi',
//   location,
//   '',
//   '',
//   '',
//   ''
// );

// const agreementTotalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;
// const totalCount = depositBottle + facilityBottle;
//       const excelData = {
//         CUSTOMER_ID: "CT" + timestamp,
//         CUSTOMER_NAME: customerName,

//         CUSTOMER_NAME_LOWERCASE: customerName.toLowerCase(),
//         CUSTOMER_PHONE: customerPhone,
//         WHATSAPP_NUMBER: customerPhone,
//         CUSTOMER_CATEGORY:categories[i % 4],
//        CUSTOMER_CATEGORY_LOWERCASE:categories[i % 4].toLowerCase(),
//         CUSTOMER_PHONE_NUMBERS: [customerPhone],
//          FIVE_GALLON_BOTTLE: {
//         DEPOSIT: depositBottle,
//         FACILITY: facilityBottle,
//        TOTAL_PRICE: agreementTotalFiveGallonPrice,
//        TOTAL_COUNT: totalCount,
//        DEPOSIT_PRICE: 20,
//        FACILITY_PRICE: 6.5,
//         },
//         EMAIL: `user${i}@example.com`,
//         BACHELOR: i % 2 === 0 ? "YES" : "NO",
//         SECTION: section,
//           //  SECTION: 'Section A',
//         SEARCHABLE_FIELD:searchableField,
//         EXISTING_CUSTOMER: "NO",
//         SAME_AS_MOBILE: i % 2 === 0 ? "YES" : "NO",
//         DND_STATUS: i % 2 === 0 ? "YES" : "NO",
//           CUSTOMER_TAX_CATEGORY: taxCategory,

//         DSR_BOTTLES: dsrBottle,



//         ///ASIF CREATED
//         //  BUILDING_NAME: buildingName,
//         //  BUILDING_NAME_LOWERCASE:buildingName.toLowerCase(),
//         // //  BUILDING_NAME: 'ABCD',
//         // //  BUILDING_NAME_LOWERCASE:'abcd',
//         // BUILDING_ID: buildingId,
//         // BUILDING_NUMBER: buildingNumber,
//           ASIF_LOOP_NUMBER:"5",
//          ROUTE_NUMBER:"8086",
//            REGION: 'Test Region',
//          REGION_LOWERCASE:'test region',
//         REGION_ID: '1756891204994000',
// ///ASIF CREATED



//         LOCATION: location,
//         LOCATION_LOWERCASE: location.toLowerCase(),
//         REQUIRED_BOTTLES: dsrBottle,
//         FLOOR: floor,
//         ROOM_NUMBER: room,
//         SORT_NUMBER:sortNumber,

// //          ROUTE_NUMBER:"9048",
// //       REGION: 'Al Barsha',
// //  REGION_LOWERCASE:'al barsha',
// //      REGION_ID: '1757318619480000',

// //         ROUTE_NUMBER:"8086",
// //       REGION: 'Test Region',
// //  REGION_LOWERCASE:'test region',
// //      REGION_ID: '1756891204994000',

//         //    ROUTE_NUMBER:"3311",
//         //    REGION: 'Abu Dhabi',
//         //  REGION_LOWERCASE:'abu dhabi',
//         // REGION_ID: '1739871723728000',

//         //   ROUTE_NUMBER:"1122",
//         //    REGION: 'Ajman',
//         //  REGION_LOWERCASE:'ajman',
//         // REGION_ID: '1743741803209000',

//         //   ROUTE_NUMBER:"4411",
//         //    REGION: 'Sharjah',
//         //  REGION_LOWERCASE:'sharjah',
//         // REGION_ID: '1739871741817000',

//         //   ROUTE_NUMBER:"5555",
//         //    REGION: 'Al Ain',
//         //  REGION_LOWERCASE:'al ain',
//         // REGION_ID: '1739871736669000',

//         // ROUTE_NUMBER:"2211",
//         //    REGION: 'Dubai',
//         //  REGION_LOWERCASE:'dubai',
//         // REGION_ID: '1739871714485000',
// ///ASIF CREATED
//           CUSTOMER_TAX_CATEGORY: taxCategory,

//                 ASIF_LOOP_NUMBER:"5",


//          ROUTE_NUMBER:"8086",
//            REGION: 'Test Region',
//          REGION_LOWERCASE:'test region',
//         REGION_ID: '1756891204994000',
// ///ASIF CREATED


//         FOLLOWUP_STATUS: 'NOT_VIEWED',
//         RECENTLY_ADDED: 'YES',
//         VACATION_STATUS: 'NO',
//         CUSTOMER_STATUS: 'ACTIVE',
//         CUSTOMER_PRICE: 6.5,
//         REMARKS: i % 3 === 0 ? "Existing customer" : "New customer",
//                CUSTOMER_TAX_CATEGORY: taxCategory,


//         // DELIVERY_DAY: 'Sunday',
//         //   DELIVERY_DAY_LOWERCASE: 'sunday',


//         DELIVERY_DAY: fullDayName,
//          DELIVERY_DAY_LOWERCASE: fullDayName.toLowerCase(),

//         PRODUCTS: productsMap,
//         LOOP_TYPE:'EXCEL',
//         LOOP_NUMBER:23,
//         TOTAL_FIVE_GALLON_PRICE: totalFiveGallonPrice
//       };

//       const customerNewId="CT" + timestamp;
//   // const agreementTotalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;
//   // const totalCount = depositBottle + facilityBottle;

//   const couponMap = {};
//   let  salesMap = {
//     FILLED_FIVE_GALLON_BOTTLE: totalCount,
//     FIVE_GALLON_BOTTLE: {
//       DEPOSIT: depositBottle,
//       FACILITY: facilityBottle,
//       TOTAL_PRICE: agreementTotalFiveGallonPrice,
//       TOTAL_COUNT: totalCount,
//       DEPOSIT_PRICE: 20,
//       FACILITY_PRICE: 6.5,
//     },
//     PRODUCTS: productsMap,
//     COUPON_DATA: couponMap,
//     CASH: 0.0,
//     CREDIT: 0.0,
//     CARD: 0.0,
//     COUPON: 0.0,
//   };

//   salesMap = {
//     ...salesMap,
//     BILL_ID: `${route}_${customerNewId}`,
//     DSR_BOTTLES: totalCount,
//     LAST_SERVICE_QUANTITY: totalCount,
//     LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),
//     RETURN_BOTTLES: 0,
//     NUMBER_OF_COUPONS: 0,
//     TOTAL_FIVE_GALLON_BOTTLE_PRICE:6.5 * totalCount,
//     CUSTOMER_ID:customerNewId,
//     CUSTOMER_PHONE:customerPhone,
//     CUSTOMER_NAME: customerName,
//     CUSTOMER_CATEGORY:categories[i % 4],
//     CUSTOMER_CATEGORY_LOWERCASE:categories[i % 4].toLowerCase(),
//     CREDIT_CUSTOMER:'NO',
//     APPROVED_CREDIT_CUSTOMER:"NO",
//     ///asif commented edited
//     // BUILDING_NAME: buildingName,
//     // BUILDING_NAME_LOWERCASE:buildingName.toLowerCase(),
//     // BUILDING_NUMBER: buildingNumber,
//     // BUILDING_ID:buildingId,


//      BUILDING_NAME: "PRINCESS TOWER",
//     BUILDING_NAME_LOWERCASE:"princess tower",
//     BUILDING_NUMBER: "020202",
//     BUILDING_ID:"1763350710158",



//     ///asif commented edited

//     LOCATION: location,
//     LOCATION_LOWERCASE: location.toLowerCase(),
//     FLOOR: floor,
//     ROOM_NUMBER: room,
//     SORT_NUMBER:sortNumber,
//     CUSTOMER_PRICE: 6.5,

//     // ROUTE_NUMBER:"9048",
//     // REGION: 'Al Barsha',
//     // REGION_LOWERCASE:'al barsha',
//     //  REGION_ID: '1757318619480000',

// // ROUTE_NUMBER:'8086',
// //   REGION: 'Test Region',
// //  REGION_LOWERCASE:'test region',
// //      REGION_ID: '1756891204994000',

// // ROUTE_NUMBER:'3311',
// //      REGION: 'Abu dhabi',
// //     REGION_LOWERCASE:'abu dhabi',
// //     REGION_ID: '1739871723728000',

//         //     ROUTE_NUMBER:"1122",
//         //    REGION: 'Ajman',
//         //  REGION_LOWERCASE:'ajman',
//         // REGION_ID: '1743741803209000',

//   // ROUTE_NUMBER:"4411",
//   //          REGION: 'Sharjah',
//   //        REGION_LOWERCASE:'sharjah',
//   //       REGION_ID: '1739871741817000',
// ///ASIF CREATED

//         //  ROUTE_NUMBER:"7234",
//         //    REGION: 'Ajman',
//         //  REGION_LOWERCASE:'ajman',
//         // REGION_ID: '1743741803209000',
//               ROUTE_NUMBER:"8086",
//            REGION: 'Test Region',
//          REGION_LOWERCASE:'test region',
//         REGION_ID: '1756891204994000',


// ///ASIF CREATED


//         //   ROUTE_NUMBER:"5555",
//         //    REGION: 'Al Ain',
//         //  REGION_LOWERCASE:'al ain',
//         // REGION_ID: '1739871736669000',


//     ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),
//     ADDED_BY_DATE: admin.firestore.FieldValue.serverTimestamp(),
//      ADDED_DATE_MILLIS: new Date().valueOf(),
//      ADDED_BY_DATE_MILLIS: new Date().valueOf(),
//     GRAND_TOTAL: 0,
//     TOTAL_PRICE: 0,
//     AGREEMENT_TYPE: "NEW",
//     AGREEMENT_ID: `Nw${customerNewId}`,

//     STATUS: "COMPLETED",
//     BILL_TYPE: "SALE"
//   };

//   const serviceAgreementMap = { ...salesMap };
//   delete serviceAgreementMap.STATUS;


//       // ✅ Add to batch instead of individual writes
//       ///ASIF CREATED
//       const customerRef = db.collection('CUSTOMERS').doc(excelData.CUSTOMER_ID);
//             // const customerRef = db.collection('TEST_CUSTOMERS').doc(excelData.CUSTOMER_ID);

//       ///ASIF CREATED

//       const agreementRef = db.collection("SERVICE_AGREEMENTS").doc(`Nw${customerNewId}`);

//       batch.set(customerRef, excelData);
//       batch.set(agreementRef, serviceAgreementMap);
//       operationCount += 2;

//       // Commit batch every 500 operations (250 customers)
//       if (operationCount >= BATCH_SIZE) {
//         await batch.commit(); 
//         console.log(`🚀 Batch committed: ${operationCount/2} customers processed`);
//         batch = db.batch();
//         operationCount = 0;
//       }

//       console.log(`✅ Prepared customer #${i}: ${customerName}`);
//     }

//     // Commit any remaining operations
//     if (operationCount > 0) {
//       await batch.commit();
//       console.log(`🚀 Final batch committed: ${operationCount/2} customers`);
//     }

//     console.log("🎉 All data imported successfully.");

//   } catch (error) {
//     console.error("❌ Error during import:", error.message);
//   }
// }
// async function importCustomerData() {

//   const excelFilePath = path.resolve('D:/riveireExportCustomer.xlsx');

//   try {
//     const workbook = XLSX.readFile(excelFilePath);
//     const sheetName = workbook.SheetNames[0];
//     const sheetData = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]);

//     let buildingNameToIdMap = {};
//     let i = 1;

//     const categories = ["Residence Customer", "Watchman", "Corporate Customer", "Shop"];
//     const salesmanToSectionMap = {};
//     let sectionToggle = true;

//     const BATCH_SIZE = 500;
//     let batch = db.batch();
//     let operationCount = 0;

//     for (let data of sheetData) {

//       console.log("customer data");
//       i++;

//       // -------------------------------------------------------------------------
//       // ⭐⭐ 4-STEP ALTERNATING PATTERN ⭐⭐
//       // Customer 1 → EXCLUDING + REJECTED
//       // Customer 2 → INCLUDING + APPROVED
//       // Customer 3 → EXCLUDING + APPROVED
//       // Customer 4 → INCLUDING + REJECTED
//       // -------------------------------------------------------------------------

//       const patternIndex = (i - 1) % 4;

//       let taxCategory = "";
//       let approved = "";

//       switch (patternIndex) {
//         case 0:
//           taxCategory = "EXCLUDING";
//           approved = "NO";
//           break;
//         case 1:
//           taxCategory = "INCLUDING";
//           approved = "YES";
//           break;
//         case 2:
//           taxCategory = "EXCLUDING";
//           approved = "YES";
//           break;
//         case 3:
//           taxCategory = "INCLUDING";
//           approved = "NO";
//           break;
//       }

//       const creditStatus = {
//         APPROVED_CREDIT_CUSTOMER: approved,
//         CREDIT_CUSTOMER_STATUS: approved === "YES" ? "APPROVED" : "REJECTED",
//         CREDIT_CUSTOMER: approved
//       };

//       // -------------------------------------------------------------------------

//       if (typeof data !== "object") continue;

//       const timestamp = Date.now() + i;

//       const route = (data['ROUTE'] || '').toString();
//       const customerName = (data['CUST.NAME'] || '').toString();
//       const customerPhone = (data['MOBILE #'] || '').toString().replace(/[\s-]/g, '');
//       const buildingNumber = (data['BLD.NO'] || '').toString();
//       const buildingName = (data['BUILDING'] || '').toString();
//       const floor = (data['FLR'] || '').toString();
//       const room = (data['ROOM#'] || '').toString();

//       const sortNumber = parseInt(data['SORT NO']) || 0;

//       const depositBottle = 6;
//       const facilityBottle = parseInt(data['BN']) || 0;
//       const dsrBottle = depositBottle + facilityBottle;

//       const minidispensorDeposit = parseInt(data['DD']) || 0;
//       const minidispensorFacility = parseInt(data['DN']) || 0;
//       const coolerDeposit = parseInt(data['CD']) || 0;
//       const coolerFacility = parseInt(data['CN']) || 0;
//       const pumpDeposit = parseInt(data['PD']) || 0;
//       const pumpFacility = parseInt(data['PN']) || 0;

//       let productsList = [];

//       function addProduct(id, name, price, quantity, plan, image, returnProductId) {
//         if (quantity > 0) {
//           productsList.push({
//             productId: id,
//             productName: name,
//             price: price,
//             quantity: quantity,
//             plan: plan,
//             category: 'Accessories',
//             region: 'Abu Dhabi',
//             image: image,
//             returnProductId: returnProductId
//           });
//         }
//       }

//       addProduct("1747819536664", "Fresh Mini Water Dispenser", 350, minidispensorDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5",
//         "1747819518679");

//       addProduct("1747819536664", "Fresh Mini Water Dispenser", 350, minidispensorFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5",
//         "1747819518679");

//       addProduct("1747819277742", "Fresh Hot & Cool Dispenser", 30, coolerDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd",
//         "1747819381960");

//       addProduct("1747819277742", "Fresh Hot & Cool Dispenser", 30, coolerFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd",
//         "1747819381960");

//       addProduct("1747819407171", "Fresh Manual Pump", 15, pumpDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c",
//         "1747819381960");

//       addProduct("1747819407171", "Fresh Manual Pump", 15, pumpFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c",
//         "1747819381960");

//       let productsMap = {};
//       for (let item of productsList) {
//         productsMap[item.productName] = {
//           PRODUCT_ID: item.productId,
//           NAME: item.productName,
//           PRICE: item.price,
//           IMAGE_URL: item.image,
//           QUANTITY: item.quantity,
//           PLAN: item.plan,
//           CATEGORY: item.category,
//           RETURN_PRODUCT_ID: item.returnProductId
//         };
//       }

//       let buildingId = "";
//       let section = "";

//       if (!buildingName) continue;

//       if (buildingNameToIdMap[buildingName]) {
//         buildingId = buildingNameToIdMap[buildingName];
//       } else {
//         buildingId = "BID" + (Object.keys(buildingNameToIdMap).length + 1);
//         buildingNameToIdMap[buildingName] = buildingId;
//       }

//       const salesman = (data['SUPR'] || '').trim();
//       if (!salesman) continue;

//       if (salesmanToSectionMap[salesman]) {
//         section = salesmanToSectionMap[salesman];
//       } else {
//         section = sectionToggle ? "Section A" : "Section B";
//         salesmanToSectionMap[salesman] = section;
//         sectionToggle = !sectionToggle;
//       }

//       const location = data['LOCAT.'] || '';

//       const deliveryDayCode = data['DAY'] || '';

//       const dayNameMap = {
//  'SUN': 'Sunday',
//         'MON': 'Monday',
//         'TUE': 'Tuesday',
//         'WED': 'Wednesday',
//         'THU': 'Thursday',
//         'SAT': 'Saturday'
//       };
//       const fullDayName = dayNameMap[deliveryDayCode] || deliveryDayCode;
//       // const fullDayName = "Friday";

//       const agreementTotalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;
//       const totalCount = depositBottle + facilityBottle;
//       const totalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;

//       const searchableField = generateTrigrams(
//         customerName,
//         customerPhone,
//         buildingName,
//         "Abu Dhabi",
//         location,
//         "", "", "", ""
//       );

//       // -------------------------------------------------------------------------
//       // ⭐ FINAL FULL excelData (includes ALL your fields)
//       // -------------------------------------------------------------------------

//       const excelData = {

//         CUSTOMER_ID: "CT" + timestamp,
//         CUSTOMER_NAME: customerName,
//         CUSTOMER_NAME_LOWERCASE: customerName.toLowerCase(),
//         CUSTOMER_PHONE: customerPhone,
//         WHATSAPP_NUMBER: customerPhone,

//         CUSTOMER_CATEGORY: categories[i % 4],
//         CUSTOMER_CATEGORY_LOWERCASE: categories[i % 4].toLowerCase(),
//         CUSTOMER_PHONE_NUMBERS: [customerPhone],

//         FIVE_GALLON_BOTTLE: {
//           DEPOSIT: depositBottle,
//           FACILITY: facilityBottle,
//           TOTAL_PRICE: agreementTotalFiveGallonPrice,
//           TOTAL_COUNT: totalCount,
//           DEPOSIT_PRICE: 20,
//           FACILITY_PRICE: 6.5
//         },

//         EMAIL: `user${i}@example.com`,
//         BACHELOR: i % 2 === 0 ? "YES" : "NO",
//         SECTION: section,
//         SEARCHABLE_FIELD: searchableField,
//         EXISTING_CUSTOMER: "NO",
//         SAME_AS_MOBILE: i % 2 === 0 ? "YES" : "NO",
//         DND_STATUS: i % 2 === 0 ? "YES" : "NO",

//         // ⭐ NEW PATTERN FIELDS
//         CUSTOMER_TAX_CATEGORY: taxCategory,
//         ...creditStatus,

//         DSR_BOTTLES: dsrBottle,
//         LOCATION: location,
//         LOCATION_LOWERCASE: location.toLowerCase(),
//         REQUIRED_BOTTLES: dsrBottle,
//         FLOOR: floor,
//         ROOM_NUMBER: room,
//         SORT_NUMBER: sortNumber,

//         // ⭐ You always use Test Region in this sheet
//         //   ROUTE_NUMBER: "8086",
//         // REGION: "Test Region",
//         // REGION_LOWERCASE: "test region",
//         // REGION_ID: "1756891204994000",
//         // BUILDING_ID: "1763439776300",
//         // BUILDING_NUMBER: "5050",
//         // BUILDING_NAME: "Al badaru",
//         // STREET_NAME: "badaru",
//         // SECTION: "Section A",
//   ROUTE_NUMBER: "9048",
//         REGION: "Al Barsha",
//         REGION_LOWERCASE: "al barsha",
//         REGION_ID: "1757318619480000",
//         BUILDING_ID: "1763789652736",
//         BUILDING_NUMBER: "6060",
//         BUILDING_NAME: "Al marjani",
//         STREET_NAME: "marja",
//         SECTION: "Section A",

//         FOLLOWUP_STATUS: "NOT_VIEWED",
//         RECENTLY_ADDED: "YES",
//         VACATION_STATUS: "NO",
//         CUSTOMER_STATUS: "ACTIVE",

//         CUSTOMER_PRICE: 6.5,
//         REMARKS: i % 3 === 0 ? "Existing customer" : "New customer",

//         DELIVERY_DAY: fullDayName,
//         DELIVERY_DAY_LOWERCASE: fullDayName.toLowerCase(),

//         PRODUCTS: productsMap,
//         LOOP_TYPE: "EXCEL",
//         LOOP_NUMBER: 36,

//         TOTAL_FIVE_GALLON_PRICE: totalFiveGallonPrice
//       };

//       // -------------------------------------------------------------------------
//       // ⭐ salesMap (FINAL)
//       // -------------------------------------------------------------------------

//       const customerNewId = "CT" + timestamp;
//       const couponMap = {};

//       let salesMap = {

//         FILLED_FIVE_GALLON_BOTTLE: totalCount,

//         FIVE_GALLON_BOTTLE: {
//           DEPOSIT: depositBottle,
//           FACILITY: facilityBottle,
//           TOTAL_PRICE: agreementTotalFiveGallonPrice,
//           TOTAL_COUNT: totalCount,
//           DEPOSIT_PRICE: 20,
//           FACILITY_PRICE: 6.5,
//         },

//         PRODUCTS: productsMap,
//         COUPON_DATA: couponMap,

//         CASH: 0.0,
//         CREDIT: 0.0,
//         CARD: 0.0,
//         COUPON: 0.0,

//       };

//       salesMap = {
//         ...salesMap,

//         BILL_ID: `${route}_${customerNewId}`,
//         DSR_BOTTLES: totalCount,
//         LAST_SERVICE_QUANTITY: totalCount,
//         LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),

//         RETURN_BOTTLES: 0,
//         NUMBER_OF_COUPONS: 0,
//         TOTAL_FIVE_GALLON_BOTTLE_PRICE: 6.5 * totalCount,

//         CUSTOMER_ID: customerNewId,
//         CUSTOMER_PHONE: customerPhone,
//         CUSTOMER_NAME: customerName,

//         CUSTOMER_CATEGORY: categories[i % 4],
//         CUSTOMER_CATEGORY_LOWERCASE: categories[i % 4].toLowerCase(),

//         // ⭐ NEW PATTERN FIELDS
//         CUSTOMER_TAX_CATEGORY: taxCategory,
//         ...creditStatus,

//         LOCATION: location,
//         LOCATION_LOWERCASE: location.toLowerCase(),
//         FLOOR: floor,
//         ROOM_NUMBER: room,
//         SORT_NUMBER: sortNumber,

//         CUSTOMER_PRICE: 6.5,

//         // ROUTE_NUMBER: "8086",
//         // REGION: "Test Region",
//         // REGION_LOWERCASE: "test region",
//         // REGION_ID: "1756891204994000",
//         // BUILDING_ID: "1763439776300",
//         // BUILDING_NUMBER: "5050",
//         // BUILDING_NAME: "Al badaru",
//         // STREET_NAME: "badaru",
//         // SECTION: "Section A",

//          ROUTE_NUMBER: "9048",
//         REGION: "Al Barsha",
//         REGION_LOWERCASE: "al barsha",
//         REGION_ID: "1757318619480000",
//         BUILDING_ID: "1763789652736",
//         BUILDING_NUMBER: "6060",
//         BUILDING_NAME: "Al marjani",
//         STREET_NAME: "marja",
//         SECTION: "Section A",

//         ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),
//         ADDED_BY_DATE: admin.firestore.FieldValue.serverTimestamp(),
//         ADDED_DATE_MILLIS: new Date().valueOf(),
//         ADDED_BY_DATE_MILLIS: new Date().valueOf(),

//         GRAND_TOTAL: 0,
//         TOTAL_PRICE: 0,

//         AGREEMENT_TYPE: "NEW",
//         AGREEMENT_ID: `Nw${customerNewId}`,

//         STATUS: "COMPLETED",
//         BILL_TYPE: "SALE"
//       };

//       const serviceAgreementMap = { ...salesMap };
//       delete serviceAgreementMap.STATUS;

//       // -------------------------------------------------------------------------
//       // ⭐ Firestore Writes
//       // -------------------------------------------------------------------------

//       const customerRef = db.collection("CUSTOMERS").doc(excelData.CUSTOMER_ID);
//       const agreementRef = db.collection("SERVICE_AGREEMENTS").doc(`Nw${customerNewId}`);

//       batch.set(customerRef, excelData);
//       batch.set(agreementRef, serviceAgreementMap);

//       operationCount += 2;

//       if (operationCount >= BATCH_SIZE) {
//         await batch.commit();
//         console.log(`Batch committed: ${operationCount / 2} customers`);
//         batch = db.batch();
//         operationCount = 0;
//       }

//       console.log(`Prepared customer #${i}: ${customerName}`);

//     }

//     if (operationCount > 0) {
//       await batch.commit();
//       console.log(`Final batch committed: ${operationCount / 2} customers`);
//     }

//     console.log("All data imported successfully.");

//   } catch (error) {
//     console.error("Error during import:", error.message);
//   }
// }

// async function importCustomerData() {
//   const excelFilePath = path.resolve('D:/riveireExportCustomer.xlsx');

//   try {
//     const workbook = XLSX.readFile(excelFilePath);
//     const sheetName = workbook.SheetNames[0];
//     const sheetData = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]);

//     let buildingNameToIdMap = {};
//     let i = 1;

//     const categories = ["Residence Customer", "Watchman", "Corporate Customer", "Shop"];
//     const salesmanToSectionMap = {};
//     let sectionToggle = true;

//     // --- NEW: Toggle to alternate CREDIT for Corporate customers ---
//     let corporateCreditToggle = true;

//     const BATCH_SIZE = 500;
//     let batch = db.batch();
//     let operationCount = 0;

//     for (let data of sheetData) {

//       console.log("customer data");
//       i++;

//       // -------------------------------------------------------------------------
//       // ⭐⭐ 4-STEP ALTERNATING PATTERN ⭐⭐
//       // Customer 1 → EXCLUDING + REJECTED
//       // Customer 2 → INCLUDING + APPROVED
//       // Customer 3 → EXCLUDING + APPROVED
//       // Customer 4 → INCLUDING + REJECTED
//       // -------------------------------------------------------------------------
//       const patternIndex = (i - 1) % 4;

//       let taxCategory = "";
//       let approved = "";

//       switch (patternIndex) {
//         case 0:
//           taxCategory = "EXCLUDING";
//           approved = "NO";
//           break;
//         case 1:
//           taxCategory = "INCLUDING";
//           approved = "YES";
//           break;
//         case 2:
//           taxCategory = "EXCLUDING";
//           approved = "YES";
//           break;
//         case 3:
//           taxCategory = "INCLUDING";
//           approved = "NO";
//           break;
//       }

//       const creditStatus = {
//         APPROVED_CREDIT_CUSTOMER: approved,
//         CREDIT_CUSTOMER_STATUS: approved === "YES" ? "APPROVED" : "PENDING",
//         CREDIT_CUSTOMER: approved
//       };

//       // -------------------------------------------------------------------------

//       if (typeof data !== "object") continue;

//       const timestamp = Date.now() + i;

//       const route = (data['ROUTE'] || '').toString();
//       const customerName = (data['CUST.NAME'] || '').toString();
//       const customerPhone = (data['MOBILE #'] || '').toString().replace(/[\s-]/g, '');
//       const buildingNumber = (data['BLD.NO'] || '').toString();
//       const buildingName = (data['BUILDING'] || '').toString();
//       const floor = (data['FLR'] || '').toString();
//       const room = (data['ROOM#'] || '').toString();

//       const sortNumber = parseInt(data['SORT NO']) || 0;

//       const depositBottle = 6;
//       const facilityBottle = parseInt(data['BN']) || 0;
//       const dsrBottle = depositBottle + facilityBottle;

//       const minidispensorDeposit = parseInt(data['DD']) || 0;
//       const minidispensorFacility = parseInt(data['DN']) || 0;
//       const coolerDeposit = parseInt(data['CD']) || 0;
//       const coolerFacility = parseInt(data['CN']) || 0;
//       const pumpDeposit = parseInt(data['PD']) || 0;
//       const pumpFacility = parseInt(data['PN']) || 0;

//       let productsList = [];

//       function addProduct(id, name, price, quantity, plan, image, returnProductId) {
//         if (quantity > 0) {
//           productsList.push({
//             productId: id,
//             productName: name,
//             price: price,
//             quantity: quantity,
//             plan: plan,
//             category: 'Accessories',
//             region: 'Abu Dhabi',
//             image: image,
//             returnProductId: returnProductId
//           });
//         }
//       }

//       addProduct("1747819536664", "Fresh Mini Water Dispenser", 350, minidispensorDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5",
//         "1747819518679");

//       addProduct("1747819536664", "Fresh Mini Water Dispenser", 350, minidispensorFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819515311.jpg?alt=media&token=715decf1-d0ec-4038-a6dd-673a149d23f5",
//         "1747819518679");

//       addProduct("1747819277742", "Fresh Hot & Cool Dispenser", 30, coolerDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd",
//         "1747819381960");

//       addProduct("1747819277742", "Fresh Hot & Cool Dispenser", 30, coolerFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819222917.jpg?alt=media&token=ed9f129b-b962-46e8-982f-f54da92995bd",
//         "1747819381960");

//       addProduct("1747819407171", "Fresh Manual Pump", 15, pumpDeposit, "Sale",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c",
//         "1747819381960");

//       addProduct("1747819407171", "Fresh Manual Pump", 15, pumpFacility, "Facility",
//         "https://firebasestorage.googleapis.com/v0/b/riviere-a1ff4.firebasestorage.app/o/products%2F1747819378717.jpg?alt=media&token=78a1ebf7-77dc-4194-b4a3-0bfd7d338e0c",
//         "1747819381960");

//       let productsMap = {};
//       for (let item of productsList) {
//         productsMap[item.productName] = {
//           PRODUCT_ID: item.productId,
//           NAME: item.productName,
//           PRICE: item.price,
//           IMAGE_URL: item.image,
//           QUANTITY: item.quantity,
//           PLAN: item.plan,
//           CATEGORY: item.category,
//           RETURN_PRODUCT_ID: item.returnProductId
//         };
//       }

//       let buildingId = "";
//       let section = "";

//       if (!buildingName) continue;

//       if (buildingNameToIdMap[buildingName]) {
//         buildingId = buildingNameToIdMap[buildingName];
//       } else {
//         buildingId = "BID" + (Object.keys(buildingNameToIdMap).length + 1);
//         buildingNameToIdMap[buildingName] = buildingId;
//       }

//       const salesman = (data['SUPR'] || '').trim();
//       if (!salesman) continue;

//       if (salesmanToSectionMap[salesman]) {
//         section = salesmanToSectionMap[salesman];
//       } else {
//         section = sectionToggle ? "Section A" : "Section B";
//         salesmanToSectionMap[salesman] = section;
//         sectionToggle = !sectionToggle;
//       }

//       const location = data['LOCAT.'] || '';

//       const deliveryDayCode = data['DAY'] || '';

//       const dayNameMap = {
//         'SUN': 'Sunday',
//         'MON': 'Monday',
//         'TUE': 'Tuesday',
//         'WED': 'Wednesday',
//         'THU': 'Thursday',
//         'SAT': 'Saturday'
//       };
//       const fullDayName = dayNameMap[deliveryDayCode] || deliveryDayCode;
//     //  const fullDayName = dayNameMap[deliveryDayCode] || deliveryDayCode;
//       // const fullDayName = "Friday";

//       const agreementTotalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;
//       const totalCount = depositBottle + facilityBottle;
//       const totalFiveGallonPrice = depositBottle * 20 + facilityBottle * 6.5;

//       const searchableField = generateTrigrams(
//         customerName,
//         customerPhone,
//         buildingName,
//         "Abu Dhabi",
//         location,
//         "", "", "", ""
//       );

//       // -------------------------
//       // Determine currentCategory (consistent with your usage)
//       // -------------------------
//       const currentCategory = categories[i % 4];

//       // -------------------------
//       // Determine credit fields for this row:
//       // Corporate: alternate using corporateCreditToggle
//       // Non-corporate: use 'approved' derived from 4-step pattern
//       // -------------------------
//       let creditCustomerForThisRow;
//       let approvedCreditForThisRow;
//       let creditCustomerStatusForThisRow;

//       if (currentCategory === "Corporate Customer") {
//         if (corporateCreditToggle) {
//           creditCustomerForThisRow = "YES";
//           approvedCreditForThisRow = "YES";
//           creditCustomerStatusForThisRow = "APPROVED";
//         } else {
//           creditCustomerForThisRow = "NO";
//           approvedCreditForThisRow = "NO";
//           creditCustomerStatusForThisRow = "PENDING"; // per your corrected rule
//         }
//         corporateCreditToggle = !corporateCreditToggle;
//       } else {
//         // Non-corporate: follow the 4-step pattern 'approved'
//         creditCustomerForThisRow = approved === "YES" ? "YES" : "NO";
//         approvedCreditForThisRow = approved === "YES" ? "YES" : "NO";
//         creditCustomerStatusForThisRow = approved === "YES" ? "APPROVED" : "PENDING";
//       }

//       // -------------------------
//       // Build excelData
//       // -------------------------
//       const excelData = {

//         CUSTOMER_ID: "CT" + timestamp,
//         CUSTOMER_NAME: customerName,
//         CUSTOMER_NAME_LOWERCASE: customerName.toLowerCase(),
//         CUSTOMER_PHONE: customerPhone,
//         WHATSAPP_NUMBER: customerPhone,

//         CUSTOMER_CATEGORY: currentCategory,
//         CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
//         CUSTOMER_PHONE_NUMBERS: [customerPhone],

//         FIVE_GALLON_BOTTLE: {
//           DEPOSIT: depositBottle,
//           FACILITY: facilityBottle,
//           TOTAL_PRICE: agreementTotalFiveGallonPrice,
//           TOTAL_COUNT: totalCount,
//           DEPOSIT_PRICE: 20,
//           FACILITY_PRICE: 6.5
//         },

//         EMAIL: `user${i}@example.com`,
//         BACHELOR: i % 2 === 0 ? "YES" : "NO",
//         SECTION: section,
//         SEARCHABLE_FIELD: searchableField,
//         EXISTING_CUSTOMER: "NO",
//         SAME_AS_MOBILE: i % 2 === 0 ? "YES" : "NO",
//         DND_STATUS: i % 2 === 0 ? "YES" : "NO",

//         // NEW PATTERN FIELDS (taxCategory from 4-step pattern)
//         CUSTOMER_TAX_CATEGORY: taxCategory,

//         DSR_BOTTLES: dsrBottle,
//         LOCATION: location,
//         LOCATION_LOWERCASE: location.toLowerCase(),
//         REQUIRED_BOTTLES: dsrBottle,
//         FLOOR: floor,
//         ROOM_NUMBER: room,
//         SORT_NUMBER: sortNumber,

//         // Static region/building placeholders (as per your original)
//         // ROUTE_NUMBER: "9048",
//         // REGION: "Al Barsha",
//         // REGION_LOWERCASE: "al barsha",
//         // REGION_ID: "1757318619480000",
//         // BUILDING_ID: "1763789652736",
//         // BUILDING_NUMBER: "6060",
//         // BUILDING_NAME: "Al marjani",
//         // STREET_NAME: "marja",
//         // SECTION: "Section A",


//         ROUTE_NUMBER: "987",
//         REGION: "Test Region",
//         REGION_LOWERCASE:"test region",
//         REGION_ID: "1756891204994000",
//         BUILDING_ID: "1764836094820",
//         BUILDING_NUMBER: "987654",
//         BUILDING_NAME: "Kt tower",
//         STREET_NAME: "kottappadi",
//         SECTION: "Section A",

//         FOLLOWUP_STATUS: "NOT_VIEWED",
//         RECENTLY_ADDED: "YES",
//         VACATION_STATUS: "NO",
//         CUSTOMER_STATUS: "ACTIVE",

//         CUSTOMER_PRICE: 6.5,
//         REMARKS: i % 3 === 0 ? "Existing customer" : "New customer",

//         DELIVERY_DAY: fullDayName,
//         DELIVERY_DAY_LOWERCASE: fullDayName.toLowerCase(),

//         PRODUCTS: productsMap,
//         LOOP_TYPE: "EXCEL",
//         LOOP_NUMBER: 51,

//         TOTAL_FIVE_GALLON_PRICE: totalFiveGallonPrice
//       };

//       // --- Add credit fields to excelData ---
//       excelData["CREDIT_CUSTOMER"] = creditCustomerForThisRow;
//       excelData["APPROVED_CREDIT_CUSTOMER"] = approvedCreditForThisRow;
//       excelData["CREDIT_CUSTOMER_STATUS"] = creditCustomerStatusForThisRow;

//       // --- Watchman: always FOC approved ---
//       if (currentCategory === "Watchman") {
//         excelData["APPROVED_FOC_BOTTLES"] = 4;
//         excelData["FOC_STATUS"] = "APPROVED";
//       }

//       // -------------------------------------------------------------------------
//       // salesMap (base)
//       // -------------------------------------------------------------------------
//       const customerNewId = "CT" + timestamp;
//       const couponMap = {};

//       let salesMap = {

//         FILLED_FIVE_GALLON_BOTTLE: totalCount,

//         FIVE_GALLON_BOTTLE: {
//           DEPOSIT: depositBottle,
//           FACILITY: facilityBottle,
//           TOTAL_PRICE: agreementTotalFiveGallonPrice,
//           TOTAL_COUNT: totalCount,
//           DEPOSIT_PRICE: 20,
//           FACILITY_PRICE: 6.5,
//         },

//         PRODUCTS: productsMap,
//         COUPON_DATA: couponMap,

//         CASH: 0.0,
//         CREDIT: 0.0,
//         CARD: 0.0,
//         COUPON: 0.0,

//       };

//       // --- Add same conditional fields to salesMap ---
//       salesMap["CREDIT_CUSTOMER"] = creditCustomerForThisRow;
//       salesMap["APPROVED_CREDIT_CUSTOMER"] = approvedCreditForThisRow;
//       salesMap["CREDIT_CUSTOMER_STATUS"] = creditCustomerStatusForThisRow;

//       if (currentCategory === "Watchman") {
//         salesMap["APPROVED_FOC_BOTTLES"] = 4;
//         salesMap["FOC_STATUS"] = "APPROVED";
//       }

//       // --- Merge/finalize salesMap (keep the rest of your original fields) ---
//       salesMap = {
//         ...salesMap,

//         BILL_ID: `${route}_${customerNewId}`,
//         DSR_BOTTLES: totalCount,
//         LAST_SERVICE_QUANTITY: totalCount,
//         LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),

//         RETURN_BOTTLES: 0,
//         NUMBER_OF_COUPONS: 0,
//         TOTAL_FIVE_GALLON_BOTTLE_PRICE: 6.5 * totalCount,

//         CUSTOMER_ID: customerNewId,
//         CUSTOMER_PHONE: customerPhone,
//         CUSTOMER_NAME: customerName,

//         CUSTOMER_CATEGORY: currentCategory,
//         CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),

//         // NEW PATTERN FIELDS
//         CUSTOMER_TAX_CATEGORY: taxCategory,

//         LOCATION: location,
//         LOCATION_LOWERCASE: location.toLowerCase(),
//         FLOOR: floor,
//         ROOM_NUMBER: room,
//         SORT_NUMBER: sortNumber,

//         CUSTOMER_PRICE: 6.5,

//         ROUTE_NUMBER: "987",
//         REGION: "Test Region",
//         REGION_LOWERCASE:"test region",
//         REGION_ID: "1756891204994000",
//         BUILDING_ID: "1764836094820",
//         BUILDING_NUMBER: "987654",
//         BUILDING_NAME: "Kt tower",
//         STREET_NAME: "kottappadi",
//         SECTION: "Section A",

//         ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),
//         ADDED_BY_DATE: admin.firestore.FieldValue.serverTimestamp(),
//         ADDED_DATE_MILLIS: new Date().valueOf(),
//         ADDED_BY_DATE_MILLIS: new Date().valueOf(),

//         GRAND_TOTAL: 0,
//         TOTAL_PRICE: 0,

//         AGREEMENT_TYPE: "NEW",
//         AGREEMENT_ID: `Nw${customerNewId}`,

//         STATUS: "COMPLETED",
//         BILL_TYPE: "SALE"
//       };

//       // -------------------------------------------------------------------------
//       // Firestore Writes (batch)
//       // -------------------------------------------------------------------------
//       const customerRef = db.collection("CUSTOMERS").doc(excelData.CUSTOMER_ID);
//       const agreementRef = db.collection("SERVICE_AGREEMENTS").doc(`Nw${customerNewId}`);

//       batch.set(customerRef, excelData);
//       batch.set(agreementRef, salesMap);

//       operationCount += 2;

//       if (operationCount >= BATCH_SIZE) {
//         await batch.commit();
//         console.log(`Batch committed: ${operationCount / 2} customers`);
//         batch = db.batch();
//         operationCount = 0;
//       }

//       console.log(`Prepared customer #${i}: ${customerName}`);
//     }

//     if (operationCount > 0) {
//       await batch.commit();
//       console.log(`Final batch committed: ${operationCount / 2} customers`);
//     }

//     console.log("All data imported successfully.");

//   } catch (error) {
//     console.error("Error during import:", error.message);
//   }
// }
// Helper function to format date to string YYYY-MM-DD HH:mm:ss
function formatDateToString(date) {
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Helper function to capitalize first letter
function capitalizeFirstLetter(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

// Helper function to generate search keywords for staff
function generateSearchKeywords(name, phone, employeeId) {
  const keywords = [];
  if (name) {
    const lowerName = name.toLowerCase();
    for (let i = 1; i <= lowerName.length; i++) {
      keywords.push(lowerName.substring(0, i));
    }
  }
  if (phone) {
    for (let i = 1; i <= phone.length; i++) {
      keywords.push(phone.substring(0, i));
    }
  }
  if (employeeId) {
    const lowerId = employeeId.toLowerCase();
    for (let i = 1; i <= lowerId.length; i++) {
      keywords.push(lowerId.substring(0, i));
    }
  }
  return keywords;
}
async function updateCustomersDepositPrice() {
  try {
    const snapshot = await db
      .collection("CUSTOMERS")
      .where("REGION_ID", "==", "1739871736669000")
      .get();

    console.log("Total Docs:", snapshot.size);

    const docs = snapshot.docs;

    const batchSize = 400;

    for (let i = 0; i < docs.length; i += batchSize) {
      const batch = db.batch();

      const chunk = docs.slice(i, i + batchSize);

      chunk.forEach((doc) => {
        batch.update(doc.ref, {
          "FIVE_GALLON_BOTTLE.DEPOSIT_PRICE": 20,
        });
      });

      await batch.commit();

      console.log(
        `Batch committed: ${i} to ${i + chunk.length}`
      );
    }

    console.log("All customers updated successfully");
  } catch (error) {
    console.log("Error updating customers:", error);
  }
}

// async function importCustomerData(regionId, regionName, routeNumber, routeId, section, streetName = '') {
//   // const excelFilePath = path.resolve('D:/Route 101 RIVIERE CUSTOMER DATA (2).xlsx');
//   // const excelFilePath = path.resolve("C:/Users/asifm/Downloads/CUSTOMER DATA 616.xlsx");
//   // const excelFilePath = path.resolve("/Users/asifkp/Downloads/RIVIERA DATA SHEET( ROUTE 101) AUH-1 new fri latest.xlsx");
//   // const excelFilePath = path.resolve("C:/Users/asifm/Downloads/Route 426 CUSTOMER (DXB).xlsx");
//   const excelFilePath = path.resolve("/Users/asifkp/Downloads/DXB instashop new.xlsx");
//   try {
//     const workbook = XLSX.readFile(excelFilePath);
//     const sheetName = workbook.SheetNames[0];
//     const sheet = workbook.Sheets[sheetName];

//     // ⭐ FIX: Read Excel - Headers are in row 1, data starts from row 2
//     // Remove range parameter and let it auto-detect headers from row 1
//     const sheetData = XLSX.utils.sheet_to_json(sheet, {
//       defval: '',  // Default value for empty cells
//       cellDates: true, // Parse dates as JS Date objects
//       // range: 1,        // 🌟 FIX: Skips the top metadata row and uses the 2nd row as headers
//       // No range/header specified - will use first row as headers automatically
//     });

//     // ⭐ DEBUG: Log ALL column names being read
//     if (sheetData.length > 0) {
//       const allColumns = Object.keys(sheetData[0]);
//       console.log("\n========== EXCEL COLUMN DEBUG ==========");
//       console.log(`📋 Total columns found: ${allColumns.length}`);
//       console.log("📋 ALL Column Headers:");
//       allColumns.forEach((col, idx) => {
//         console.log(`   ${idx + 1}. "${col}" = "${sheetData[0][col]}"`);
//       });
//       console.log("=========================================\n");
//     }

//     // ⭐ LIMIT SETTING: Only 50 customers will be processed
//     const MAX_RECORDS = 1000;

//     // Maps to track unique buildings and staff
//     const buildingMap = {}; // key: buildingName + buildingNumber + routeNumber
//     const locationMap = {}; // key: locationName + regionId + routeId
//     const staffMap = {}; // key: staffName + routeId + regionId
//     let salesmanToSectionMap = {}; // Salesman-to-Section mapping (declared at function scope)
//     const buildingOrderData = {}; // key: buildingKey, value: { dayName: sortOrder }

//     // ⭐ STEP 1: First pass - Collect unique buildings and staff from Excel
//     console.log("\n🏢 STEP 1: Collecting unique buildings and staff...");

//     // Check if BUILDING and BLD.NO columns exist in Excel
//     if (sheetData.length > 0) {
//       const firstRow = sheetData[0];
//       const hasBuilding = firstRow.hasOwnProperty('BUILDING') || Object.keys(firstRow).some(k => k.toUpperCase().includes('BUILDING'));
//       const hasBldNo = firstRow.hasOwnProperty('BLD.NO') || Object.keys(firstRow).some(k => k.toUpperCase().includes('BLD') && k.toUpperCase().includes('NO'));
//       console.log(`📋 Column Check: BUILDING column exists: ${hasBuilding}, BLD.NO column exists: ${hasBldNo}`);
//       if (!hasBuilding || !hasBldNo) {
//         console.log(`⚠️  WARNING: Missing columns! Available columns with "BUILD":`, Object.keys(firstRow).filter(k => k.toUpperCase().includes('BUILD')));
//         console.log(`⚠️  WARNING: Available columns with "BLD":`, Object.keys(firstRow).filter(k => k.toUpperCase().includes('BLD')));
//       }
//     }

//     let rowIndex = 0;
//     for (let data of sheetData) {
//       rowIndex++;
//       // Use routeNumber from parameter (not from Excel)
//       const currentRouteNumber = routeNumber; // Clean to ensure only numbers

//       // Extract building info
//       let buildingName = (
//         data['BUILDING'] ||
//         data['Building'] ||
//         data['BLDG NAME'] ||
//         data['Bldg Name'] ||
//         data['Bldg Name'] ||

//         ''
//       ).toString().trim();

//       let buildingNumber = (
//         data['BLD.NO'] ||
//         data[' BLD.NO'] ||
//         data[' BLD.NO '] ||
//         data['BLD.NO '] ||
//         data['BLD NO'] ||
//         data['BLDG NO'] ||
//         data['Bldg No'] ||
//         ''
//       ).toString().trim();
//       console.log(`🔍 buildingName`);
//       console.log(`asif buildingName: "${buildingName}", buildingNumber: "${buildingNumber}"`);


//       // Debug logging only for first 3 rows and only if building data is missing
//       if (rowIndex <= 3 && !buildingName && !buildingNumber) {
//         console.log(`🔍 Row ${rowIndex}: BUILDING="${data['BUILDING'] || ''}", BLD.NO="${data['BLD.NO'] || ''}"`);
//       }

//       // Building name fallback logic
//       // If BUILDING is empty, use BLD.NO as BUILDING_NAME
//       if (!buildingName && buildingNumber) {
//         buildingName = buildingNumber; // Use BLD.NO as BUILDING_NAME
//       }
//       // If BLD.NO is empty, use BUILDING as BUILDING_NUMBER
//       if (!buildingNumber && buildingName) {
//         buildingNumber = buildingName; // Use BUILDING as BUILDING_NUMBER
//       }

//       // Extract location info
//       const currentLocName = (
//         data['LOCAT.'] ||
//         data['LOCAT'] ||
//         data['LOCATION'] ||
//         data['Location'] ||
//         ''
//       ).toString().trim();

//       if (buildingName) {
//         const buildingKey = `${buildingName}_${buildingNumber}_${currentRouteNumber}`;
//         if (!buildingMap[buildingKey]) {
//           buildingMap[buildingKey] = {
//             BUILDING_NAME: capitalizeFirstLetter(buildingName.trim()),
//             BUILDING_NUMBER: buildingNumber,
//             LOCATION: currentLocName,
//             ROUTE_NUMBER: currentRouteNumber
//           };
//           // Only log first 5 buildings to reduce console spam
//           if (Object.keys(buildingMap).length <= 5) {
//             console.log(`✅ Added building to map: "${buildingName}" (${buildingNumber}) - Location: ${currentLocName}`);
//           }
//         }

//         // ⭐ Collect DAY and SORT ORDER for building order numbers
//         const deliveryDayCode = (
//           data['DAY'] ||
//           data['Day'] ||
//           data[' DAY'] ||
//           data['DELIVERY DAY'] ||
//           data['DELIVERY_DAY'] ||
//           data['Delivery Day'] ||
//           ''
//         ).toString().trim().toUpperCase();

//         const dayNameMap = {
//           'SUN': 'Sunday', 'SUNDAY': 'Sunday',
//           'MON': 'Monday', 'MONDAY': 'Monday',
//           'TUE': 'Tuesday', 'TUESDAY': 'Tuesday',
//           'WED': 'Wednesday', 'WEDNESDAY': 'Wednesday',
//           'THU': 'Thursday', 'THURSDAY': 'Thursday',
//           'FRI': 'Friday', 'FRIDAY': 'Friday',
//           'SAT': 'Saturday', 'SATURDAY': 'Saturday'
//         };
//         let deliveryDays = [];
//         if (deliveryDayCode === 'ALL') {
//           deliveryDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
//         } else if (deliveryDayCode) {
//           const tokens = deliveryDayCode.split(/[\s,;/]+/).filter(Boolean);
//           for (const token of tokens) {
//             const mapped = dayNameMap[token];
//             if (mapped) {
//               if (!deliveryDays.includes(mapped)) {
//                 deliveryDays.push(mapped);
//               }
//             } else {
//               const capToken = capitalizeFirstLetter(token.toLowerCase());
//               if (Object.values(dayNameMap).includes(capToken)) {
//                 if (!deliveryDays.includes(capToken)) {
//                   deliveryDays.push(capToken);
//                 }
//               } else if (capToken) {
//                 if (!deliveryDays.includes(capToken)) {
//                   deliveryDays.push(capToken);
//                 }
//               }
//             }
//           }
//         }


//         // Extract SORT ORDER - Excel column heading is "SORT ORDER"
//         // Try exact match first, then variations (but NOT SNO which is row number!)
//         let sortOrderRaw = data['SORT ORDER'] || data['SORT ORDER '] || data[' SORT ORDER'] || data[' SORT ORDER '];
//         if (!sortOrderRaw || sortOrderRaw === '') {
//           sortOrderRaw = (
//             data['SORT_ORDER'] ||  // Underscore variation
//             data['SORT NO'] ||
//             data['SORT NO.'] ||
//             data['SORT_NO'] ||
//             data['SORT ORDER'] ||  // Underscore variation


//             null
//           );
//         }

//         // IMPORTANT: If we got SNO value, it's wrong - that's row number, not SORT ORDER!
//         // SNO is typically 1, 2, 3... so if value matches rowIndex, it's probably wrong
//         if (sortOrderRaw && parseInt(sortOrderRaw) === rowIndex) {
//           console.log(`⚠️ WARNING: SORT ORDER value (${sortOrderRaw}) matches row number (${rowIndex}). This might be wrong column!`);
//           sortOrderRaw = null; // Reset to null to avoid using row number
//         }

//         // Convert to string, trim whitespace, then parse
//         const sortOrderStr = sortOrderRaw ? sortOrderRaw.toString().trim() : '';
//         const sortOrder = sortOrderStr ? parseInt(sortOrderStr, 10) : 0;

//         // Debug logging only for suspiciously large values (reduce console spam)
//         if (buildingName && sortOrder > 100) {
//           console.log(`⚠️ Row ${rowIndex} - Building "${buildingName}": SORT ORDER seems too large (${sortOrder}). Expected 1-100.`);
//         }

//         // Store order data for this building and day
//         deliveryDays.forEach(day => {
//           if (day && sortOrder > 0) {
//             if (!buildingOrderData[buildingKey]) {
//               buildingOrderData[buildingKey] = {};
//             }
//             // Only update if not already set, or use the first occurrence
//             if (!buildingOrderData[buildingKey][day] || buildingOrderData[buildingKey][day] === 0) {
//               buildingOrderData[buildingKey][day] = sortOrder;
//               // Only log first 10 order assignments to reduce console spam
//               if (Object.keys(buildingOrderData).length <= 10) {
//                 console.log(`📋 Building "${buildingName}" - ${day}: Order ${sortOrder}`);
//               }
//             }
//           }
//         });
//       }

//       // Extract staff info
//       // ⭐ FIX: Prioritize SUPR (Salesman) over SAL.EXE to correctly identify Salesmen
//       const supr = (data['SUPR'] || '').toString().trim();
//       const salExe = (data['SAL.EXE'] || '').toString().trim();

//       let staffName = '';
//       let staffJobRole = '';
//       let staffJobRoleId = '';

//       // ⭐ FIX: Check SUPR first (Salesman) to prioritize Salesman role
//       if (supr) {
//         staffName = supr;
//         staffJobRole = 'Salesman';
//         staffJobRoleId = 'JOBROLL1739250375080000';
//       } else if (salExe) {
//         staffName = salExe;
//         staffJobRole = 'Sales Executive';
//         staffJobRoleId = 'JOBROLL1739354017421000';
//       }

//       if (staffName) {
//         // Include job role in key to prevent Salesman and Sales Executive from overwriting each other
//         const staffKey = `${staffName}_${staffJobRole}_${routeId}_${regionId}`;
//         if (!staffMap[staffKey]) {
//           // Generate phone number based on route parameter
//           // Salesman: routeNumber + "200200" (e.g., 999 -> 999200200)
//           // Sales Executive: routeNumber + "500500" (e.g., 999 -> 999500500)
//           let staffPhoneNumber = '';
//           if (staffJobRole === 'Salesman') {
//             staffPhoneNumber = currentRouteNumber + '200200';
//           } else if (staffJobRole === 'Sales Executive') {
//             staffPhoneNumber = currentRouteNumber + '500500';
//           }

//           console.log(`📞 Adding ${staffJobRole} "${staffName}": Route=${currentRouteNumber}, Phone=${staffPhoneNumber}`);

//           staffMap[staffKey] = {
//             STAFF_NAME: staffName.trim(),
//             STAFF_JOB_ROLE: staffJobRole,
//             STAFF_JOB_ROLE_ID: staffJobRoleId,
//             STAFF_PHONE_NUMBER: staffPhoneNumber,
//             ROUTE_NUMBER: currentRouteNumber, // Store route number for reference
//             ROUTE_ID: routeId,
//             REGION_ID: regionId
//           };
//         } else {
//           console.log(`ℹ️ ${staffJobRole} "${staffName}" already in map, skipping duplicate`);
//         }
//       }

//       // Extract unique locations
//       const locName = (
//         data['LOCAT.'] ||
//         data['LOCAT'] ||
//         data['LOCATION'] ||
//         data['Location'] ||
//         ''
//       ).toString().trim();

//       if (locName) {
//         // Unique key: normalized name + region + route (matches your Dart logic)
//         const locationKey = `${locName.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`;
//         if (!locationMap[locationKey]) {
//           locationMap[locationKey] = {
//             LOCATION_NAME: locName,
//             LOCATION_REGION: regionName,
//             LOCATION_REGION_ID: regionId,
//             LOCATION_ROUTE: routeNumber,
//             LOCATION_ROUTE_ID: routeId
//           };
//         }
//       }
//     }

//     // Count buildings with data vs empty
//     let rowsWithBuildingData = 0;
//     let rowsWithEmptyBuilding = 0;
//     for (let data of sheetData.slice(0, Math.min(100, sheetData.length))) { // Check first 100 rows
//       const buildingName = (data['BUILDING'] || '').toString().trim();
//       const buildingNumber = (data['BLD.NO'] || '').toString().trim();
//       if (buildingName || buildingNumber) {
//         rowsWithBuildingData++;
//       } else {
//         rowsWithEmptyBuilding++;
//       }
//     }

//     console.log(`✅ Found ${Object.keys(buildingMap).length} unique buildings`);
//     console.log(`📊 Sample check (first 100 rows): ${rowsWithBuildingData} rows have building data, ${rowsWithEmptyBuilding} rows are empty`);
//     console.log(`✅ Found ${Object.keys(staffMap).length} unique staff members`);

//     // Count by job role
//     let salesmanCount = 0;
//     let salesExecCount = 0;
//     for (const staffData of Object.values(staffMap)) {
//       if (staffData.STAFF_JOB_ROLE === 'Salesman') {
//         salesmanCount++;
//       } else if (staffData.STAFF_JOB_ROLE === 'Sales Executive') {
//         salesExecCount++;
//       }
//     }
//     console.log(`   - Salesman: ${salesmanCount}`);
//     console.log(`   - Sales Executive: ${salesExecCount}`);

//     // ⭐ STEP 1.5: Create Salesman-to-Section mapping for staff
//     // Collect all unique Salesmen and assign sections dynamically
//     console.log("\n📋 STEP 1.5: Creating Salesman-to-Section mapping for staff...");
//     const uniqueSalesmen = new Set();

//     // Collect all unique Salesmen (from SUPR column) from Excel
//     for (let data of sheetData) {
//       const supr = (data['SUPR'] || '').toString().trim();
//       if (supr && !uniqueSalesmen.has(supr)) {
//         uniqueSalesmen.add(supr);
//       }
//     }

//     // Assign sections: First Salesman gets Section A, Second gets Section B, etc.
//     const salesmenArray = Array.from(uniqueSalesmen);
//     salesmenArray.forEach((salesman, index) => {
//       // Alternate between Section A and Section B
//       const assignedSection = index % 2 === 0 ? "Section A" : "Section B";
//       salesmanToSectionMap[salesman] = assignedSection;
//       console.log(`📋 Assigned ${salesman} → ${assignedSection}`);
//     });

//     console.log(`✅ Created section mapping for ${salesmenArray.length} Salesmen`);

//     // ⭐ Add SECTION to staffMap for Salesmen
//     for (const [staffKey, staffData] of Object.entries(staffMap)) {
//       if (staffData.STAFF_JOB_ROLE === 'Salesman' && salesmanToSectionMap[staffData.STAFF_NAME]) {
//         staffData.SECTION = salesmanToSectionMap[staffData.STAFF_NAME];
//         console.log(`✅ Added SECTION "${staffData.SECTION}" to ${staffData.STAFF_NAME} (${staffData.STAFF_JOB_ROLE})`);
//       } else if (staffData.STAFF_JOB_ROLE === 'Sales Executive') {
//         // Sales Executives don't get assigned to sections (or assign to Section A as default)
//         staffData.SECTION = "Section A"; // Or leave empty, depending on requirements
//       }
//     }

//     // ⭐ STEP 2: Add buildings to BUILDINGS collection
//     // Store summary data to print at the end
//     const totalBuildingsCollected = Object.keys(buildingMap).length;
//     let totalBuildingsProcessed = 0;
//     let totalBuildingsCommitted = 0;

//     if (totalBuildingsCollected === 0) {
//       console.log(`⚠️ WARNING: No buildings found in buildingMap! BUILDING or BLD.NO columns are empty for all rows.`);
//     }

//     let buildingBatch = db.batch();
//     let buildingOperationCount = 0;
//     const buildingIdMap = {}; // Map building key to building ID

//     for (const [buildingKey, buildingData] of Object.entries(buildingMap)) {
//       totalBuildingsProcessed++;
//       const buildingId = Date.now().toString() + Math.floor(Math.random() * 1000);
//       buildingIdMap[buildingKey] = buildingId;

//       const buildingDoc = {
//         BUILDING_ID: buildingId,
//         REGION: regionName,
//         REGION_ID: regionId,
//         ROUTE_NUMBER: buildingData.ROUTE_NUMBER,
//         BUILDING_NAME: buildingData.BUILDING_NAME,
//         BUILDING_NUMBER: buildingData.BUILDING_NUMBER,
//         LOCATION: buildingData.LOCATION || '',
//         STREET_NAME: streetName || '',
//         STREET: streetName || '',

//         LATITUDE: 0.0,
//         LONGITUDE: 0.0,
//         ADDED_BY: "Admin",
//         ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),
//         SECTION: section
//       };

//       // ⭐ Add order number fields based on DAY and SORT ORDER from Excel
//       const orderData = buildingOrderData[buildingKey] || {};

//       const orderFieldMap = {
//         'Sunday': 'SUNDAY_ORDER_NUMBER',
//         'Monday': 'MONDAY_ORDER_NUMBER',
//         'Tuesday': 'TUESDAY_ORDER_NUMBER',
//         'Wednesday': 'WEDNESDAY_ORDER_NUMBER',
//         'Thursday': 'THURSDAY_ORDER_NUMBER',
//         'Friday': 'FRIDAY_ORDER_NUMBER',
//         'Saturday': 'SATURDAY_ORDER_NUMBER'
//       };

//       // Add order numbers to buildingDoc
//       for (const [dayName, orderNumber] of Object.entries(orderData)) {
//         const orderField = orderFieldMap[dayName];
//         if (orderField && orderNumber > 0) {
//           buildingDoc[orderField] = orderNumber;
//         }
//       }

//       const buildingRef = db.collection('BUILDINGS').doc(buildingId);
//       buildingBatch.set(buildingRef, buildingDoc);
//       buildingOperationCount++;

//       if (buildingOperationCount >= 500) {
//         await buildingBatch.commit();
//         totalBuildingsCommitted += buildingOperationCount;
//         buildingBatch = db.batch();
//         buildingOperationCount = 0;
//       }
//     }

//     if (buildingOperationCount > 0) {
//       await buildingBatch.commit();
//       totalBuildingsCommitted += buildingOperationCount;
//     }

//     // ⭐ STEP 2.5: Add locations to LOCATIONS collection
//     console.log(`\n📍 STEP 2.5: Adding ${Object.keys(locationMap).length} unique locations to LOCATIONS collection...`);
//     let locationBatch = db.batch();
//     const locationIdMap = {}; // Map location key to location ID
//     let locationOperationCount = 0;

//     for (const [locKey, locData] of Object.entries(locationMap)) {
//       const locId = "L" + Date.now().toString() + Math.floor(Math.random() * 1000);
//       locationIdMap[locKey] = locId;

//       const locDoc = {
//         LOCATION_ID: locId,
//         LOCATION_NAME: locData.LOCATION_NAME,
//         LOCATION_REGION: locData.LOCATION_REGION,
//         LOCATION_REGION_ID: locData.LOCATION_REGION_ID,
//         LOCATION_ROUTE: locData.LOCATION_ROUTE,
//         LOCATION_ROUTE_ID: locData.LOCATION_ROUTE_ID,
//         ADDED_BY: "Admin",
//         ADDED_DATE: admin.firestore.FieldValue.serverTimestamp()
//       };

//       const locRef = db.collection('LOCATIONS').doc(locId);
//       locationBatch.set(locRef, locDoc);
//       locationOperationCount++;

//       if (locationOperationCount >= 500) {
//         await locationBatch.commit();
//         locationBatch = db.batch();
//         locationOperationCount = 0;
//       }
//     }

//     if (locationOperationCount > 0) {
//       await locationBatch.commit();
//     }
//     console.log(`✅ Successfully indexed and created ${Object.keys(locationMap).length} locations`);

//     // ⭐ STEP 4: Now process customers with building IDs and staff IDs
//     console.log("\n👥 STEP 4: Processing customers with building and staff references...");


//     let buildingNameToIdMap = {};
//     let i = 0;

//     // ⭐ STEP 4.5: Section mapping already created in STEP 1.5, reuse it for customers
//     // The salesmanToSectionMap was already created and used for staff, now use it for customers too
//     console.log("\n👥 STEP 4.5: Using existing Salesman-to-Section mapping for customers...");

//     let corporateCreditToggle = true;

//     const BATCH_SIZE = 250;
//     let batch = db.batch();
//     let operationCount = 0;

//     let processedRecords = 0;
//     let skippedRecords = 0;
//     let errorRecords = [];

//     for (let data of sheetData) {
//       i++;


//       try {
//         console.log(`Processing customer data #${i}`);

//         // Skipped Records Check (Only for truly invalid data)
//         if (typeof data !== "object") {
//           console.log(`Skipped record #${i}: Data row is empty or invalid.`);
//           skippedRecords++;
//           continue;
//         }

//         // Data reading and Fallback Logic
//         // ⭐ DEBUG: Log raw data for first few records to diagnose issues
//         if (i <= 3) {
//           console.log(`📋 RAW DATA for Record #${i}:`, JSON.stringify(data, null, 2));
//         }

//         // 1. NAME AND PHONE FALLBACK FIX - Try multiple possible column names
//         let customerName = (
//           data['CUST.NAME'] ||
//           data['CUST. NAME'] ||
//           data['CUSTNAME'] ||
//           data['CUSTOMER NAME'] ||
//           data['Customer Name'] ||
//           ''
//         ).toString().trim();

//         // Extract all phone numbers from MOBILE 1, MOBILE 2, MOBILE 3, MOBILE 4
//         const phoneNumbers = [];

//         // Try MOBILE 1, MOBILE 2, MOBILE 3, MOBILE 4 columns
//         for (let mobileIndex = 1; mobileIndex <= 4; mobileIndex++) {
//           const mobileValue = (
//             data[`MOBILE ${mobileIndex}`] ||
//             data[`Mobile ${mobileIndex}`] ||
//             data[`MOBILE${mobileIndex}`] ||
//             ''
//           ).toString().replace(/[\s-]/g, '').trim();

//           if (mobileValue && mobileValue.length > 0) {
//             phoneNumbers.push(mobileValue);
//           }
//         }

//         // Fallback: If no MOBILE 1-4 found, try old column names
//         if (phoneNumbers.length === 0) {
//           const fallbackPhone = (
//             data['MOBILE #'] ||
//             data['MOBILE#'] ||
//             data['MOBILE'] ||
//             data['PHONE'] ||
//             data['Mobile'] ||
//             ''
//           ).toString().replace(/[\s-]/g, '').trim();

//           if (fallbackPhone) {
//             phoneNumbers.push(fallbackPhone);
//           }
//         }

//         // Primary phone is the first one (or empty string if none)
//         const customerPhone = phoneNumbers.length > 0 ? phoneNumbers[0] : '';

//         let finalCustomerName = customerName;

//         if (!finalCustomerName) {
//           if (customerPhone) {
//             finalCustomerName = customerPhone;
//             console.log(`Warning: Record #${i} using Phone (${customerPhone}) as Customer Name fallback.`);
//           } else {
//             finalCustomerName = `Customer-${i}`;
//             console.log(`Warning: Record #${i} using generic ID as Customer Name fallback.`);
//           }
//         }

//         const route = (data['ROUTE'] || data['Route'] || '').toString();
//         const customerCode = (data['CODE'] || data['Code'] || '').toString().trim();

//         // Building Name Fallback - Try multiple possible column names
//         let buildingName = (
//           data['BUILDING'] ||
//           data['Building'] ||
//           data['BLDG NAME'] ||
//           data['Bldg Name'] ||
//           ''
//         ).toString().trim();

//         let buildingNumber = (
//           data['BLD.NO'] ||
//           data['BLD NO'] ||
//           data['BLDG NO'] ||
//           data['Bldg No'] ||
//           ''
//         ).toString().trim();

//         // Building name fallback logic - MUST match STEP 1 logic!
//         // If BUILDING is empty, use BLD.NO as BUILDING_NAME (same as STEP 1)
//         if (!buildingName && buildingNumber) {
//           buildingName = buildingNumber; // Use BLD.NO directly (not "BLD NO: X")
//           console.log(`✅ Record #${i} (${finalCustomerName}): BUILDING empty, using BLD.NO "${buildingNumber}" as building name`);
//         }
//         // If BLD.NO is empty, use BUILDING as BUILDING_NUMBER (same as STEP 1)
//         if (!buildingNumber && buildingName) {
//           buildingNumber = buildingName;
//           console.log(`✅ Record #${i} (${finalCustomerName}): BLD.NO empty, using BUILDING "${buildingName}" as building number`);
//         }
//         // If both are empty, use fallback
//         if (!buildingName && !buildingNumber) {
//           buildingName = `UNKNOWN BLD ${i}`;
//           buildingNumber = `UNKNOWN BLD ${i}`;
//           console.log(`⚠️ Warning: Record #${i} (${finalCustomerName}) is using generic placeholder for Building Name (both BUILDING and BLD.NO are empty).`);
//         }

//         // Salesman Fallback - Try multiple possible column names
//         let salesman = (
//           data['SUPR'] ||
//           data['SUPERVISOR'] ||
//           data['SAL.EXE'] ||
//           data['SALESMAN'] ||
//           data['SALESMAN '] ||

//           ''
//         ).toString().trim();

//         if (!salesman) {
//           salesman = "UNKNOWN_SUPR";
//           console.log(`Warning: Record #${i} (${finalCustomerName}): Missing SUPR. Assigned fallback: ${salesman}.`);
//         }

//         // -------------------------------------------------------------------------
//         // VAT Include/Exclude Logic - Read from Excel columns
//         // -------------------------------------------------------------------------
//         const vatInclude = (data['VAT Include'] || data['VAT INCLUDE'] || data['VAT_INCLUDE'] || '').toString().trim();
//         const vatExclude = (data['VAT Exclude'] || data['VAT EXCLUDE'] || data['VAT_EXCLUDE'] || '').toString().trim();

//         let taxCategory = "";
//         if (vatInclude && vatInclude.length > 0) {
//           taxCategory = "INCLUDING";
//         } else if (vatExclude && vatExclude.length > 0) {
//           taxCategory = "EXCLUDING";
//         } else {
//           // Fallback: Default to INCLUDING if neither column has value
//           taxCategory = "INCLUDING";
//         }

//         // Keep approved logic (if still needed)
//         let approved = "";
//         const patternIndex = (i - 1) % 4;
//         switch (patternIndex) {
//           case 0: approved = "NO"; break;
//           case 1: approved = "YES"; break;
//           case 2: approved = "YES"; break;
//           case 3: approved = "NO"; break;
//         }

//         // -------------------------------------------------------------------------
//         // ACTIVE/INACTIVE Logic - Read from Excel columns
//         // -------------------------------------------------------------------------
//         const activeStatus = (data['ACTIVE'] || '').toString().trim();
//         const inactiveStatus = (data['INACTIVE'] || '').toString().trim();

//         let customerStatus = "";
//         if (activeStatus && activeStatus.length > 0) {
//           customerStatus = "ACTIVE";
//         } else if (inactiveStatus && inactiveStatus.length > 0) {
//           customerStatus = "INACTIVE";
//         } else {
//           // Fallback: Default to ACTIVE if neither column has value
//           customerStatus = "ACTIVE";
//         }

//         let inactiveDateRaw = (
//           data['IN ACTIVE DATE'] ||
//           data['IN ACTIVE DATE?'] ||
//           data['INACTIVE DATE'] ||
//           data['INACTIVE_DATE'] ||
//           ''
//         );

//         let inactiveDate = '';
//         if (inactiveDateRaw) {
//           const parsedDate = new Date(inactiveDateRaw);
//           if (!isNaN(parsedDate.getTime())) {
//             inactiveDate = admin.firestore.Timestamp.fromDate(parsedDate);
//           } else {
//             inactiveDate = inactiveDateRaw.toString().trim();
//           }
//         }

//         const floor = (
//           data['FLR'] ||
//           data['FLOOR'] ||
//           data['Floor'] ||
//           data['FLR\t'] ||  // <--- Add this if 'FLR' doesn't work
//           ''
//         ).toString();

//         const room = (
//           data['ROOM#'] ||
//           data['ROOM #'] ||
//           data['ROOM'] ||
//           data['Room'] ||
//           ''
//         ).toString();

//         const sortNumber = parseInt(
//           data['SORT NO'] ||
//           data['SNO'] ||
//           data['S.NO'] ||
//           data['S.No'] ||
//           0
//         ) || 0;

//         const rawCustomerCategory = (
//           data['CUST- CATEGORY'] ||
//           data['CUST-CATEGORY'] ||
//           data['CUST CATEGORY'] ||
//           data['CUSTOMER CATEGORY'] ||
//           'Residence Customer'
//         ).toString().trim();

//         const customerPrice = parseFloat(
//           data['CUST _ PRICE'] ||
//           data['CUST_PRICE'] ||
//           data['CUST PRICE'] ||
//           data['PRICE'] ||
//           data['Rate'] ||
//           6.5
//         ) || 6.5;

//         const focBottles = parseInt(
//           data['FOC'] ||
//           data['Foc'] ||
//           0
//         ) || 0;

//         const mFocBottles = parseInt(
//           data['M-FOC'] ||
//           data['M_FOC'] ||
//           data['M FOC'] ||
//           data['MFOC'] ||
//           0
//         ) || 0;

//         // Map Excel customer category values to database values
//         let currentCategory;
//         const categoryUpper = rawCustomerCategory.toUpperCase().trim();

//         if (categoryUpper === "RESIDENCE" || categoryUpper === "RESIDENCE CUSTOMER" || categoryUpper === "residence customer") {
//           currentCategory = "Residence Customer";
//         } else if (categoryUpper === "WATCHMAN" || categoryUpper === "Watchman") {
//           currentCategory = "Watchman";
//         } else if (categoryUpper === "OFFICE" || categoryUpper === "CORPORATE" || categoryUpper === "CORPORATE CUSTOMER") {
//           currentCategory = "Corporate Customer";
//         } else if (categoryUpper === "SHOP") {
//           currentCategory = "Shop";
//         } else {
//           // Default fallback - use as-is if already in correct format
//           currentCategory = rawCustomerCategory;
//         }

//         // Bottle counts - Try multiple column name variations
//         const depositBottleFromExcel = parseInt(data['BD'] || data['DEPOSIT'] || 0) || 0;
//         let depositBottle = depositBottleFromExcel > 0 ? depositBottleFromExcel : 0; // Default to 6 if not found

//         let facilityBottle = parseInt(data['BN'] || data['FACILITY'] || 0) || 0;
//         let dsrBottle = parseInt(data['BT'] || 0) || (depositBottle + facilityBottle);

//         // Fallback for combined BT / BN column (e.g. "100 / 100")
//         const btBnHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '') === 'BT/BN');
//         if (btBnHeader && data[btBnHeader]) {
//           const parts = data[btBnHeader].toString().split('/');
//           if (parts.length >= 2) {
//             const parsedBt = parseInt(parts[0].trim()) || 0;
//             const parsedBn = parseInt(parts[1].trim()) || 0;
//             facilityBottle = parsedBn;
//             depositBottle = Math.max(0, parsedBt - parsedBn);
//             dsrBottle = parsedBt;
//           } else {
//             const parsedBt = parseInt(data[btBnHeader]) || 0;
//             facilityBottle = parsedBt;
//             dsrBottle = parsedBt;
//             depositBottle = 0;
//           }
//         }

//         let minidispensorDeposit = parseInt(data['DD'] || 0) || 0;
//         let minidispensorFacility = parseInt(data['DN'] || 0) || 0;
//         const dispenserTotalFromExcel = parseInt(data['DT'] || 0) || 0;

//         let coolerDeposit = parseInt(data['CD'] || 0) || 0;
//         let coolerFacility = parseInt(data['CN'] || 0) || 0;
//         const coolerTotalFromExcel = parseInt(data['CT'] || 0) || 0;

//         let pumpDeposit = parseInt(data['PD'] || data['PT'] || 0) || 0;
//         let pumpFacility = parseInt(data['PN'] || 0) || 0;

//         // Prices from Excel with hardcoded fallbacks
//         let dispenserPrice = parseFloat(data['DISPENSER PRICE'] || 0) || 0;
//         let coolerPrice = parseFloat(data['COOLER PRICE'] || 0) || 0;
//         let pumpPrice = parseFloat(data['PUMP PRICE'] || 0) || 0;
//         let btlDepositPrice = parseFloat(data['BTL DST PRICE'] || 20) || 20;
//         let rakPrice = parseFloat(data['RAK PRICE'] || 0) || 0;

//         // Fallback for combined Equipment Prices column
//         const equipPricesHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '').toLowerCase() === 'equipmentprices');
//         if (equipPricesHeader && data[equipPricesHeader]) {
//           const equipStr = data[equipPricesHeader].toString();
//           const lines = equipStr.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
//           const parsedEquip = {};

//           if (lines.length > 1) {
//             for (const line of lines) {
//               const parts = line.split(':');
//               if (parts.length >= 2) {
//                 const name = parts[0].trim().toLowerCase();
//                 const price = parseFloat(parts.slice(1).join(':').trim()) || 0;
//                 parsedEquip[name] = price;
//               }
//             }
//           } else {
//             const equipNames = ["bottle deposit", "cooler", "dispenser", "pump", "rak"];
//             const lowerEquipStr = equipStr.toLowerCase().replace(/\s+/g, '');
//             const matches = [];

//             for (const name of equipNames) {
//               const normalizedName = name.replace(/\s+/g, '');
//               let idx = lowerEquipStr.indexOf(normalizedName);
//               while (idx !== -1) {
//                 matches.push({ index: idx, length: normalizedName.length, name });
//                 idx = lowerEquipStr.indexOf(normalizedName, idx + 1);
//               }
//             }

//             matches.sort((a, b) => a.index - b.index);

//             for (let j = 0; j < matches.length; j++) {
//               const curr = matches[j];
//               const start = curr.index + curr.length;
//               const end = (j + 1 < matches.length) ? matches[j + 1].index : lowerEquipStr.length;
//               let priceSub = lowerEquipStr.substring(start, end).replace(/^[^0-9.]+/, '');
//               const priceMatch = priceSub.match(/^([0-9.]+)/);
//               const price = priceMatch ? parseFloat(priceMatch[1]) : 0;
//               parsedEquip[curr.name] = price;
//             }
//           }

//           if (parsedEquip['bottle deposit'] !== undefined) btlDepositPrice = parsedEquip['bottle deposit'];
//           if (parsedEquip['cooler'] !== undefined) {
//             coolerPrice = parsedEquip['cooler'];
//             if (coolerDeposit === 0 && coolerFacility === 0 && coolerPrice > 0) {
//               coolerDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
//             }
//           }
//           if (parsedEquip['dispenser'] !== undefined) {
//             dispenserPrice = parsedEquip['dispenser'];
//             if (minidispensorDeposit === 0 && minidispensorFacility === 0 && dispenserPrice > 0) {
//               minidispensorDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
//             }
//           }
//           if (parsedEquip['pump'] !== undefined) {
//             pumpPrice = parsedEquip['pump'];
//             if (pumpDeposit === 0 && pumpFacility === 0 && pumpPrice > 0) {
//               pumpDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
//             }
//           }
//           if (parsedEquip['rak'] !== undefined) rakPrice = parsedEquip['rak'];
//         }

//         let productsList = [];
//         function addProduct(id, name, price, quantity, plan, image, returnProductId) {
//           if (quantity > 0) {
//             productsList.push({
//               productId: id, productName: name, price: price, quantity: quantity, plan: plan, category: 'Accessories', region: 'Abu Dhabi', image: image, returnProductId: returnProductId
//             });
//           }
//         }
//         addProduct("1747819536664", "Fresh Mini Water Dispenser", dispenserPrice, minidispensorDeposit, "Sale", "...", "1747819518679");
//         addProduct("1747819536664", "Fresh Mini Water Dispenser", dispenserPrice, minidispensorFacility, "Facility", "...", "1747819518679");
//         addProduct("1747819277742", "Fresh Hot & Cool Dispenser", coolerPrice, coolerDeposit, "Sale", "...", "1747819381960");
//         addProduct("1747819277742", "Fresh Hot & Cool Dispenser", coolerPrice, coolerFacility, "Facility", "...", "1747819381960");
//         addProduct("1747819407171", "Fresh Manual Pump", pumpPrice, pumpDeposit, "Sale", "...", "1747819381960");
//         addProduct("1747819407171", "Fresh Manual Pump", pumpPrice, pumpFacility, "Facility", "...", "1747819381960");

//         let productsMap = {};
//         for (let item of productsList) {
//           productsMap[item.productName] = { PRODUCT_ID: item.productId, NAME: item.productName, PRICE: item.price, IMAGE_URL: item.image, QUANTITY: item.quantity, PLAN: item.plan, CATEGORY: item.category, RETURN_PRODUCT_ID: item.returnProductId };
//         }

//         // Parse PET products from combined "Product Prices" column if present
//         const PET_PRODUCT_MAP = {
//           '1500 (6 pcs)': { NAME: '1500ml (6 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364328864' },
//           '500 ( 12 pcs)': { NAME: '500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364450306' },
//           '330 (12 pcs)': { NAME: '330ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364675893' },
//           '1500 (12 pcs)': { NAME: '1500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364394280' },
//           '500(24 pcs)': { NAME: '500ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364522942' },
//           '330(24 pcs)': { NAME: '330ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756365900874' },
//           '200 (30 pcs)': { NAME: '30x200ml', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756366044032' },
//           '4 Gallon Bottle': { NAME: '4 Gallon Bottle', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820112305' },
//           'Tissue (5pcs)': { NAME: 'Tissue (5pcs)', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820280804' }
//         };

//         let petBottleProductsMap = {};
//         const productPricesHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '').toLowerCase() === 'productprices');
//         const productPricesVal = productPricesHeader ? data[productPricesHeader] : null;

//         if (productPricesVal && productPricesVal.toString().trim()) {
//           const valStr = productPricesVal.toString();
//           const normalizedStr = valStr.toLowerCase().replace(/\s+/g, '');
//           const matches = [];

//           for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
//             const normalizedHeader = header.toLowerCase().replace(/\s+/g, '');
//             let index = normalizedStr.indexOf(normalizedHeader);
//             while (index !== -1) {
//               matches.push({
//                 index,
//                 length: normalizedHeader.length,
//                 header,
//                 info
//               });
//               index = normalizedStr.indexOf(normalizedHeader, index + 1);
//             }
//           }

//           matches.sort((a, b) => a.index - b.index);

//           for (let j = 0; j < matches.length; j++) {
//             const current = matches[j];
//             const startIndex = current.index + current.length;
//             const endIndex = (j + 1 < matches.length) ? matches[j + 1].index : normalizedStr.length;

//             let priceSubStr = normalizedStr.substring(startIndex, endIndex);
//             priceSubStr = priceSubStr.replace(/^[^0-9.]+/, '');
//             const priceMatch = priceSubStr.match(/^([0-9.]+)/);
//             const productPrice = priceMatch ? parseFloat(priceMatch[1]) : 0;

//             productsMap[current.info.NAME] = {
//               PRODUCT_ID: current.info.PRODUCT_ID,
//               NAME: current.info.NAME,
//               PRICE: productPrice,
//               IMAGE_URL: "...",
//               QUANTITY: 1,
//               PLAN: current.info.PLAN,
//               CATEGORY: current.info.CATEGORY,
//               RETURN_PRODUCT_ID: ""
//             };

//             if (current.info.CATEGORY === 'Pet Bottles') {
//               petBottleProductsMap[current.info.NAME] = {
//                 FOC_APPROVAL_STATUS: "APPROVED",
//                 FOC_QUANTITY: 0,
//                 NAME: current.info.NAME,
//                 PRODUCT_ID: current.info.PRODUCT_ID
//               };
//             }
//           }
//         } else {
//           // Fallback to individual product columns (similar to importPetBottlesCustomers)
//           for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
//             const actualHeader = Object.keys(data).find(k => k.trim().toLowerCase() === header.toLowerCase());
//             const val = actualHeader ? data[actualHeader] : null;

//             const actualFocHeader = Object.keys(data).find(k => {
//               const kUpper = k.toUpperCase().trim();
//               const hUpper = header.toUpperCase().trim();
//               return kUpper.includes(hUpper) && kUpper.includes('FOC');
//             });
//             const focVal = actualFocHeader ? data[actualFocHeader] : null;

//             if (val || focVal) {
//               const productPrice = parseFloat(val) || 0;

//               let focQty = 0;
//               if (focVal) {
//                 const strVal = String(focVal).trim().toUpperCase();
//                 const parsedNum = parseFloat(strVal);
//                 if (!isNaN(parsedNum)) {
//                   focQty = parsedNum;
//                 } else if (strVal.includes("FOC")) {
//                   focQty = 50;
//                 }
//               }

//               productsMap[info.NAME] = {
//                 APPROVAL_STATUS: "APPROVED",
//                 CATEGORY: info.CATEGORY,
//                 NAME: info.NAME,
//                 PLAN: info.PLAN,
//                 PRICE: productPrice,
//                 ORIGINAL_PRICE: productPrice,
//                 PRODUCT_ID: info.PRODUCT_ID,
//                 QUANTITY: 1,
//                 FOC: focQty,
//                 FOC_QUANTITY: focQty,
//                 FOC_APPROVAL_STATUS: focQty > 0 ? "APPROVED" : "PENDING"
//               };

//               if (info.CATEGORY === 'Pet Bottles') {
//                 petBottleProductsMap[info.NAME] = {
//                   FOC_APPROVAL_STATUS: "APPROVED",
//                   FOC_QUANTITY: focQty,
//                   NAME: info.NAME,
//                   PRODUCT_ID: info.PRODUCT_ID
//                 };
//               }
//             }
//           }
//         }

//         // Get building ID from building map
//         let buildingId = "";
//         let finalBuildingName = buildingName;
//         let finalBuildingNumber = buildingNumber;

//         // Building name fallback logic (same as in first pass)
//         if (!finalBuildingName && finalBuildingNumber) {
//           finalBuildingName = finalBuildingNumber;
//         }
//         if (!finalBuildingNumber && finalBuildingName) {
//           finalBuildingNumber = finalBuildingName;
//         }

//         if (finalBuildingName) {
//           const buildingKey = `${finalBuildingName}_${finalBuildingNumber}_${routeNumber}`;
//           buildingId = buildingIdMap[buildingKey];

//           if (!buildingId) {
//             console.log(`⚠️ Warning: Building not found in map for key: ${buildingKey}. Using fallback.`);
//             // Fallback: create a temporary ID
//             buildingId = "BID" + (Date.now() + i);
//           }
//         } else {
//           buildingId = "BID" + (Date.now() + i);
//           console.log(`⚠️ Warning: No building name/number found. Using fallback ID.`);
//         }

//         // Get staff ID from staff map
//         // ⭐ FIX: Match the staff lookup logic with staff collection logic (prioritize SUPR)
//         let staffId = "";
//         let addedById = "";

//         const supr = (data['SUPR'] || '').toString().trim();
//         const salExe = (data['SAL.EXE'] || '').toString().trim();

//         let staffName = '';
//         let staffJobRole = '';
//         // ⭐ FIX: Prioritize SUPR (Salesman) first, same as in staff collection
//         if (supr) {
//           staffName = supr;
//           staffJobRole = 'Salesman';
//         } else if (salExe) {
//           staffName = salExe;
//           staffJobRole = 'Sales Executive';
//         }

//         // if (staffName) {
//         //   // ⭐ FIX: Use the same key format as staffMap (includes job role)
//         //   const staffKey = `${staffName}_${staffJobRole}_${routeId}_${regionId}`;
//         //   addedById = staffIdMap[staffKey];

//         //   if (!addedById) {
//         //     console.log(`⚠️ Warning: Staff not found in map for key: ${staffKey}.`);
//         //   }
//         // }

//         // ⭐ FIX: Section assignment based on Salesman mapping (not fixed parameter)
//         // Use the pre-created salesmanToSectionMap to assign sections dynamically
//         let assignedSection = salesmanToSectionMap[salesman] || "Section A"; // Default to Section A if not found
//         if (!salesmanToSectionMap[salesman] && salesman) {
//           // If salesman not in map, assign based on existing logic
//           assignedSection = Object.keys(salesmanToSectionMap).length % 2 === 0 ? "Section A" : "Section B";
//           salesmanToSectionMap[salesman] = assignedSection;
//           console.log(`📋 New Salesman "${salesman}" assigned to ${assignedSection}`);
//         }

//         const location = (
//           data['LOCAT.'] ||
//           data['LOCAT'] ||
//           data['LOCATION'] ||
//           data['Location'] ||
//           ''
//         ).toString();

//         // Delivery Day Logic - SMART DETECTION: Find any column containing 'DAY'
//         let deliveryDayCode = '';

//         // First try exact column names
//         deliveryDayCode = (
//           data['DAY'] ||
//           data['Day'] ||
//           data[' DAY'] ||
//           data['DELIVERY DAY'] ||
//           data['DELIVERY_DAY'] ||
//           data['Delivery Day'] ||
//           ''
//         ).toString().trim().toUpperCase();

//         // If still empty, search for any column containing 'DAY' in its name
//         if (!deliveryDayCode) {
//           const allKeys = Object.keys(data);
//           const dayKey = allKeys.find(k => k.toUpperCase().includes('DAY'));
//           if (dayKey) {
//             deliveryDayCode = (data[dayKey] || '').toString().trim().toUpperCase();
//             if (i <= 3) {
//               console.log(`📅 Found DAY column: "${dayKey}" with value: "${deliveryDayCode}"`);
//             }
//           }
//         }

//         // ⭐ DEBUG: Log delivery day for first few records
//         if (i <= 3) {
//           console.log(`📅 Record #${i} - Parsed DAY: "${deliveryDayCode}"`);
//           const dayKeys = Object.keys(data).filter(k => k.toUpperCase().includes('DAY'));
//           console.log(`📅 All columns containing 'DAY': ${JSON.stringify(dayKeys)}`);
//           dayKeys.forEach(k => console.log(`   - ${k}: "${data[k]}"`));
//         }

//         // ⭐ FIX: Added FRI/FRIDAY to the map
//         const dayNameMap = {
//           'SUN': 'Sunday', 'SUNDAY': 'Sunday',
//           'MON': 'Monday', 'MONDAY': 'Monday',
//           'TUE': 'Tuesday', 'TUESDAY': 'Tuesday',
//           'WED': 'Wednesday', 'WEDNESDAY': 'Wednesday',
//           'THU': 'Thursday', 'THURSDAY': 'Thursday',
//           'FRI': 'Friday', 'FRIDAY': 'Friday',
//           'SAT': 'Saturday', 'SATURDAY': 'Saturday'
//         };
//         let deliveryDay = [];
//         if (deliveryDayCode === 'ALL') {
//           deliveryDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
//         } else if (deliveryDayCode) {
//           const tokens = deliveryDayCode.split(/[\s,;/]+/).filter(Boolean);
//           for (const token of tokens) {
//             const mapped = dayNameMap[token];
//             if (mapped) {
//               if (!deliveryDay.includes(mapped)) {
//                 deliveryDay.push(mapped);
//               }
//             } else {
//               const capToken = capitalizeFirstLetter(token.toLowerCase());
//               if (Object.values(dayNameMap).includes(capToken)) {
//                 if (!deliveryDay.includes(capToken)) {
//                   deliveryDay.push(capToken);
//                 }
//               } else if (capToken) {
//                 if (!deliveryDay.includes(capToken)) {
//                   deliveryDay.push(capToken);
//                 }
//               }
//             }
//           }
//         }
//         console.log("deliveryDay:", deliveryDay);


//         // if (deliveryDay.length === 0) {
//         //   deliveryDay = ['Friday'];
//         //   console.log(`⚠️ Warning: Record #${i} has no valid Delivery Day. Raw value was empty or invalid. Defaulting to Friday.`);
//         // }

//         const totalDepositPrice = depositBottle * btlDepositPrice;
//         const totalFacilityPrice = facilityBottle * customerPrice;
//         const agreementTotalFiveGallonPrice = totalDepositPrice + totalFacilityPrice;
//         const totalCount = depositBottle + facilityBottle;
//         const totalFiveGallonPrice = agreementTotalFiveGallonPrice;

//         const searchableField = generateTrigrams(
//           finalCustomerName, customerPhone, buildingName, "Abu Dhabi", location, "", "", "", "", customerCode
//         );

//         let creditCustomerForThisRow; let approvedCreditForThisRow; let creditCustomerStatusForThisRow;
//         if (rawCustomerCategory === "Credit Customer"
//           || rawCustomerCategory === "CREDIT"
//         ) {
//           // Only Credit Customer category gets credit customer fields
//           creditCustomerForThisRow = "YES";
//           approvedCreditForThisRow = "YES";
//           creditCustomerStatusForThisRow = "APPROVED";
//         } else {
//           // All other categories (including Office/Corporate Customer): NO credit customer
//           creditCustomerForThisRow = "NO";
//           approvedCreditForThisRow = "NO";
//           creditCustomerStatusForThisRow = "PENDING";
//         }

//         // Clean route number (same as in first pass)
//         const cleanedRouteNumber = routeNumber;

//         // Get building data from map
//         let currentBuilding = null;
//         if (finalBuildingName) {
//           const buildingKey = `${finalBuildingName}_${finalBuildingNumber}_${cleanedRouteNumber}`;
//           const buildingData = buildingMap[buildingKey];
//           if (buildingData) {
//             currentBuilding = {
//               ROUTE_NUMBER: cleanedRouteNumber,
//               REGION: regionName,
//               REGION_LOWERCASE: regionName.toLowerCase(),
//               REGION_ID: regionId,
//               BUILDING_ID: buildingId,
//               BUILDING_NUMBER: finalBuildingNumber,
//               BUILDING_NAME: finalBuildingName,
//               BUILDING_NAME_LOWERCASE: finalBuildingName.toLowerCase(),
//               STREET_NAME: streetName || '',
//               STREET: streetName || '',

//               SECTION: assignedSection
//             };
//           }
//         }

//         // Fallback if building not found
//         if (!currentBuilding) {
//           currentBuilding = {
//             ROUTE_NUMBER: cleanedRouteNumber,
//             REGION: regionName,
//             REGION_LOWERCASE: regionName.toLowerCase(),
//             REGION_ID: regionId,
//             BUILDING_ID: buildingId,
//             BUILDING_NUMBER: finalBuildingNumber || '',
//             BUILDING_NAME: finalBuildingName || 'UNKNOWN',
//             BUILDING_NAME_LOWERCASE: (finalBuildingName || 'UNKNOWN').toLowerCase(),
//             STREET_NAME: streetName || '',
//             STREET: streetName || '',

//             SECTION: assignedSection
//           };
//         }

//         // -------------------------
//         // Build excelData
//         // -------------------------
//         const excelData = {


//           // ✅ ADD THIS
//           ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),

//           ADDED_DATE_MILLIS: Date.now(),
//           LOOP_NUMBER_NEW: 1,




//           CUSTOMER_ID: "CT" + (Date.now() + i),
//           CUSTOMER_NAME: finalCustomerName,
//           CUSTOMER_NAME_LOWERCASE: finalCustomerName.toLowerCase(),
//           CUSTOMER_PHONE: customerPhone,
//           WHATSAPP_NUMBER: customerPhone,
//           CUSTOMER_CATEGORY: currentCategory,
//           CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
//           CUSTOMER_PHONE_NUMBERS: phoneNumbers,
//           FIVE_GALLON_BOTTLE: { DEPOSIT: depositBottle, FACILITY: facilityBottle, TOTAL_PRICE: agreementTotalFiveGallonPrice, TOTAL_COUNT: totalCount, DEPOSIT_PRICE: btlDepositPrice, FACILITY_PRICE: customerPrice },
//           EMAIL: `user${i}@example.com`,
//           BACHELOR: i % 2 === 0 ? "YES" : "NO",
//           SECTION: assignedSection,
//           SEARCHABLE_FIELD: searchableField,
//           CUSTOMER_CODE: customerCode,
//           EXISTING_CUSTOMER: "NO",
//           SAME_AS_MOBILE: i % 2 === 0 ? "YES" : "NO",
//           DND_STATUS: i % 2 === 0 ? "YES" : "NO",
//           CUSTOMER_TAX_CATEGORY: taxCategory,

//           DSR_BOTTLES: dsrBottle,
//           LOCATION: location,
//           LOCATION_LOWERCASE: location.toLowerCase(),
//           LOCATION_ID: locationIdMap[`${location.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`] || "",
//           REQUIRED_BOTTLES: dsrBottle,
//           FLOOR: floor,
//           NAME_SEARCH: finalCustomerName.toLowerCase(),

//           ROOM_NUMBER: room,
//           SORT_NUMBER: sortNumber,
//           EXISTING_CUSTOMER: "YES",

//           // ⭐ Building data from map
//           ROUTE_NUMBER: currentBuilding.ROUTE_NUMBER,
//           ROUTE_ID: routeId,
//           REGION: currentBuilding.REGION,
//           REGION_LOWERCASE: currentBuilding.REGION_LOWERCASE,
//           REGION_ID: currentBuilding.REGION_ID,
//           BUILDING_ID: currentBuilding.BUILDING_ID,
//           BUILDING_NUMBER: currentBuilding.BUILDING_NUMBER,
//           BUILDING_NAME: currentBuilding.BUILDING_NAME,
//           BUILDING_NAME_LOWERCASE: currentBuilding.BUILDING_NAME_LOWERCASE,
//           STREET_NAME: currentBuilding.STREET_NAME,
//           STREET: currentBuilding.STREET_NAME,

//           SECTION: currentBuilding.SECTION,

//           // ⭐ Staff reference
//           ADDED_BY_ID: addedById || '',

//           FOLLOWUP_STATUS: "NOT_VIEWED",
//           // RECENTLY_ADDED: "YES", 
//           VACATION_STATUS: "NO",
//           CUSTOMER_STATUS: customerStatus,
//           CUSTOMER_PRICE: customerPrice,
//           REMARKS: i % 3 === 0 ? "Existing customer" : "New customer",
//           ///for day
//           DELIVERY_DAY: deliveryDay,
//           DELIVERY_DAY_LOWERCASE: deliveryDay.map(d => d.toLowerCase()),



//           INACTIVE_DATE: inactiveDate,
//           PRODUCTS: productsMap,
//           PET_BOTTLE_PRODUCTS: petBottleProductsMap, // Use parsed PET products
//           LOOP_TYPE: "EXCEL",
//           LOOP_NUMBER: 86,
//           TOTAL_FIVE_GALLON_PRICE: totalFacilityPrice,
//           CREDIT_CUSTOMER: creditCustomerForThisRow,
//           APPROVED_CREDIT_CUSTOMER: approvedCreditForThisRow,
//           CREDIT_CUSTOMER_STATUS: creditCustomerStatusForThisRow
//         };

//         if (focBottles > 0) { excelData["APPROVED_FOC_BOTTLES"] = focBottles; excelData["NUMBER_OF_FOC_BOTTLES"] = focBottles; excelData["FOC_STATUS"] = "APPROVED"; }
//         if (mFocBottles > 0) { excelData["APPROVED_MARKETING_FOC_BOTTLES"] = mFocBottles; excelData["NUMBER_OF_MARKETING_FOC_BOTTLES"] = mFocBottles; excelData["MARKETING_FOC_STATUS"] = "APPROVED"; }

//         // -------------------------------------------------------------------------
//         // salesMap (base)
//         // -------------------------------------------------------------------------
//         const customerNewId = "CT" + (Date.now() + i);
//         const couponMap = {};
//         let salesMap = {
//           FILLED_FIVE_GALLON_BOTTLE: totalCount,
//           FIVE_GALLON_BOTTLE: { DEPOSIT: depositBottle, FACILITY: facilityBottle, TOTAL_PRICE: agreementTotalFiveGallonPrice, TOTAL_COUNT: totalCount, DEPOSIT_PRICE: btlDepositPrice, FACILITY_PRICE: customerPrice, },
//           PRODUCTS: productsMap,
//           PET_BOTTLE_PRODUCTS: petBottleProductsMap, // Use parsed PET products
//           COUPON_DATA: couponMap, CASH: 0.0, CREDIT: 0.0, CARD: 0.0, COUPON: 0.0,
//           CREDIT_CUSTOMER: creditCustomerForThisRow, APPROVED_CREDIT_CUSTOMER: approvedCreditForThisRow, CREDIT_CUSTOMER_STATUS: creditCustomerStatusForThisRow
//         };

//         if (focBottles > 0) {
//           salesMap["APPROVED_FOC_BOTTLES"] = focBottles;
//           salesMap["NUMBER_OF_FOC_BOTTLES"] = focBottles;
//           salesMap["FOC_STATUS"] = "APPROVED";
//         }
//         if (mFocBottles > 0) {
//           salesMap["APPROVED_MARKETING_FOC_BOTTLES"] = mFocBottles;
//           salesMap["NUMBER_OF_MARKETING_FOC_BOTTLES"] = mFocBottles;
//           salesMap["MARKETING_FOC_STATUS"] = "APPROVED";
//         }


//         salesMap = {
//           ...salesMap,
//           BILL_ID: `${route}_${customerNewId}`,
//           DSR_BOTTLES: totalCount,
//           LAST_SERVICE_QUANTITY: totalCount,
//           LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),
//           RETURN_BOTTLES: 0,
//           NUMBER_OF_COUPONS: 0,
//           TOTAL_FIVE_GALLON_BOTTLE_PRICE: totalFacilityPrice,
//           CUSTOMER_ID: customerNewId,
//           CUSTOMER_PHONE: customerPhone,
//           CUSTOMER_NAME: finalCustomerName,
//           CUSTOMER_CODE: customerCode,
//           CUSTOMER_CATEGORY: currentCategory,
//           CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
//           CUSTOMER_TAX_CATEGORY: taxCategory,
//           LOCATION: location,
//           LOCATION_LOWERCASE: location.toLowerCase(),
//           LOCATION_ID: locationIdMap[`${location.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`] || "",
//           FLOOR: floor,
//           ROOM_NUMBER: room,
//           SORT_NUMBER: sortNumber,
//           CUSTOMER_PRICE: customerPrice,
//           // ⭐ Building data from map
//           ROUTE_NUMBER: currentBuilding.ROUTE_NUMBER,
//           REGION: currentBuilding.REGION,
//           REGION_LOWERCASE: currentBuilding.REGION_LOWERCASE,
//           REGION_ID: currentBuilding.REGION_ID,
//           BUILDING_ID: currentBuilding.BUILDING_ID,
//           BUILDING_NUMBER: currentBuilding.BUILDING_NUMBER,
//           BUILDING_NAME: currentBuilding.BUILDING_NAME,
//           BUILDING_NAME_LOWERCASE: currentBuilding.BUILDING_NAME_LOWERCASE,
//           STREET_NAME: currentBuilding.STREET_NAME,
//           STREET: currentBuilding.STREET_NAME,
//           SECTION: currentBuilding.SECTION,
//           // ⭐ Staff reference
//           ADDED_BY_ID: addedById || '',
//           ADDED_DATE: admin.firestore.FieldValue.serverTimestamp(),
//           ADDED_BY_DATE: formatDateToString(new Date()),
//           ADDED_DATE_MILLIS: new Date().valueOf(),
//           ADDED_BY_DATE_MILLIS: new Date().valueOf(),
//           GRAND_TOTAL: 0,
//           TOTAL_PRICE: 0,
//           AGREEMENT_TYPE: "NEW",
//           AGREEMENT_ID: `Nw${customerNewId}`,
//           STATUS: "COMPLETED",
//           BILL_TYPE: "SALE",
//           INACTIVE_DATE: inactiveDate
//         };

//         // -------------------------------------------------------------------------
//         // Firestore Writes (batch)
//         // -------------------------------------------------------------------------
//         const customerRef = db.collection("CUSTOMERS").doc(excelData.CUSTOMER_ID);
//         const agreementRef = db.collection("SERVICE_AGREEMENTS").doc(`Nw${customerNewId}`);

//         batch.set(customerRef, excelData);
//         batch.set(agreementRef, salesMap);

//         operationCount += 2;
//         processedRecords++;

//         if (operationCount >= BATCH_SIZE) {
//           await batch.commit();
//           console.log(`Batch committed: ${operationCount / 2} customers. Total Processed so far: ${processedRecords}`);
//           batch = db.batch();
//           operationCount = 0;
//         }

//         console.log(`Prepared customer #${i}: ${finalCustomerName}`);

//       } catch (error) {
//         const customerNameForError = typeof finalCustomerName !== 'undefined' ? finalCustomerName : 'Unknown';
//         console.error(`CRITICAL ERROR PROCESSING RECORD #${i} (${customerNameForError}):`, error.message);
//         console.error(`Error stack:`, error.stack);
//         errorRecords.push(i);
//       }
//     }

//     // Commit any remaining records (0-10)
//     if (operationCount > 0) {
//       await batch.commit();
//       console.log(`Final batch committed: ${operationCount / 2} customers.`);
//     }

//     // ⭐ BUILDING SUMMARY (printed at the end)
//     console.log("\n" + "=".repeat(60));
//     console.log("🏢 BUILDING IMPORT SUMMARY");
//     console.log("=".repeat(60));
//     console.log(`📊 Total buildings collected from Excel: ${totalBuildingsCollected}`);
//     console.log(`📊 Total buildings processed: ${totalBuildingsProcessed}`);
//     console.log(`📊 Total buildings committed to Firestore: ${totalBuildingsCommitted}`);

//     if (totalBuildingsCollected === 0) {
//       console.log(`\n⚠️  WARNING: No buildings were found!`);
//       console.log(`\n🔍 DIAGNOSTIC INFO:`);

//       // Check first row for column existence
//       if (sheetData.length > 0) {
//         const firstRow = sheetData[0];
//         const allColumns = Object.keys(firstRow);
//         const buildingCols = allColumns.filter(k => k.toUpperCase().includes('BUILD'));
//         const bldCols = allColumns.filter(k => k.toUpperCase().includes('BLD'));

//         console.log(`   📋 Total columns in Excel: ${allColumns.length}`);
//         console.log(`   📋 Columns containing "BUILD": ${buildingCols.length > 0 ? buildingCols.join(', ') : 'NONE FOUND'}`);
//         console.log(`   📋 Columns containing "BLD": ${bldCols.length > 0 ? bldCols.join(', ') : 'NONE FOUND'}`);
//         console.log(`   📋 Looking for exact columns: "BUILDING" and "BLD.NO"`);
//         console.log(`   📋 BUILDING column exists: ${firstRow.hasOwnProperty('BUILDING') ? 'YES ✅' : 'NO ❌'}`);
//         console.log(`   📋 BLD.NO column exists: ${firstRow.hasOwnProperty('BLD.NO') ? 'YES ✅' : 'NO ❌'}`);

//         console.log("📋 ALL Column Headers:");
//         allColumns.forEach((col, idx) => {
//           console.log(`   ${idx + 1}. "${col}" = "${sheetData[0][col]}"`);
//         });
//         // Check first 10 rows for data
//         let rowsWithData = 0;
//         let rowsEmpty = 0;
//         for (let i = 0; i < Math.min(10, sheetData.length); i++) {
//           const row = sheetData[i];
//           const bName = (row['BUILDING'] || '').toString().trim();
//           const bNo = (row['BLD.NO'] || '').toString().trim();
//           if (bName || bNo) {
//             rowsWithData++;
//             if (rowsWithData <= 3) {
//               console.log(`   📝 Row ${i + 1} has data: BUILDING="${bName}", BLD.NO="${bNo}"`);
//             }
//           } else {
//             rowsEmpty++;
//           }
//         }
//         console.log(`   📊 Sample (first 10 rows): ${rowsWithData} with data, ${rowsEmpty} empty`);
//       }

//       console.log(`\n💡 SOLUTIONS:`);
//       console.log(`   1. Verify Excel has columns named exactly "BUILDING" and "BLD.NO"`);
//       console.log(`   2. Check if these columns have data (not empty)`);
//       console.log(`   3. If BUILDING is empty, BLD.NO will be used as building name`);
//       console.log(`   4. If both are empty, no building will be added for that row`);
//     } else if (totalBuildingsCollected !== totalBuildingsCommitted) {
//       console.log(`⚠️  WARNING: Mismatch! Collected: ${totalBuildingsCollected}, Committed: ${totalBuildingsCommitted}`);
//     } else {
//       console.log(`✅ All ${totalBuildingsCollected} buildings successfully added to BUILDINGS collection`);
//     }
//     console.log("=".repeat(60));

//     console.log("\n--- IMPORT SUMMARY ---");
//     console.log(`Total rows read from Excel: ${sheetData.length}. Maximum set to: ${MAX_RECORDS}`);
//     console.log(`Total records SUCCESSFULLY prepared for DB: ${processedRecords}`);
//     console.log(`Total records SKIPPED (only for truly invalid data): ${skippedRecords}`);
//     console.log(`Total records FAILED due to a script error: ${errorRecords.length}`);
//     console.log("------------------------");
//     console.log("All data import process finished.");
//     console.log(routeNumber, regionName, routeId);


//   } catch (error) {
//     console.error("FATAL Error during import process (Outside loop):", error.message);
//     console.error(error.stack);
//   }
// }
async function importCustomerData(regionId, regionName, routeNumber, routeId, section, streetName = '') {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayTs = admin.firestore.Timestamp.fromDate(yesterday);
  const yesterdayMillis = yesterday.getTime();
  // const excelFilePath = path.resolve('D:/Route 101 RIVIERE CUSTOMER DATA (2).xlsx');
  // const excelFilePath = path.resolve("C:/Users/asifm/Downloads/CUSTOMER DATA 616.xlsx");
  // const excelFilePath = path.resolve("/Users/asifkp/Downloads/RIVIERA DATA SHEET( ROUTE 101) AUH-1 new fri latest.xlsx");
  // const excelFilePath = path.resolve("C:/Users/asifm/Downloads/Route 426 CUSTOMER (DXB).xlsx");
  const excelFilePath = path.resolve("/Users/asifkp/Downloads/125.xlsx");
  try {
    const workbook = XLSX.readFile(excelFilePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];

    // ⭐ FIX: Read Excel - Headers are in row 1, data starts from row 2
    // Remove range parameter and let it auto-detect headers from row 1
    const sheetData = XLSX.utils.sheet_to_json(sheet, {
      defval: '',  // Default value for empty cells
      cellDates: true, // Parse dates as JS Date objects
      // range: 1,        // 🌟 FIX: Skips the top metadata row and uses the 2nd row as headers
      // No range/header specified - will use first row as headers automatically
    });

    // ⭐ DEBUG: Log ALL column names being read
    if (sheetData.length > 0) {
      const allColumns = Object.keys(sheetData[0]);
      console.log("\n========== EXCEL COLUMN DEBUG ==========");
      console.log(`📋 Total columns found: ${allColumns.length}`);
      console.log("📋 ALL Column Headers:");
      allColumns.forEach((col, idx) => {
        console.log(`   ${idx + 1}. "${col}" = "${sheetData[0][col]}"`);
      });
      console.log("=========================================\n");
    }

    // ⭐ LIMIT SETTING: Only 50 customers will be processed
    const MAX_RECORDS = 1000;

    // Maps to track unique buildings and staff
    const buildingMap = {}; // key: buildingName + buildingNumber + routeNumber
    const locationMap = {}; // key: locationName + regionId + routeId
    const staffMap = {}; // key: staffName + routeId + regionId
    let salesmanToSectionMap = {}; // Salesman-to-Section mapping (declared at function scope)
    const buildingOrderData = {}; // key: buildingKey, value: { dayName: sortOrder }

    // ⭐ STEP 1: First pass - Collect unique buildings and staff from Excel
    console.log("\n🏢 STEP 1: Collecting unique buildings and staff...");

    // Check if BUILDING and BLD.NO columns exist in Excel
    if (sheetData.length > 0) {
      const firstRow = sheetData[0];
      const hasBuilding = firstRow.hasOwnProperty('BUILDING') || Object.keys(firstRow).some(k => k.toUpperCase().includes('BUILDING'));
      const hasBldNo = firstRow.hasOwnProperty('BLD.NO') || Object.keys(firstRow).some(k => k.toUpperCase().includes('BLD') && k.toUpperCase().includes('NO'));
      console.log(`📋 Column Check: BUILDING column exists: ${hasBuilding}, BLD.NO column exists: ${hasBldNo}`);
      if (!hasBuilding || !hasBldNo) {
        console.log(`⚠️  WARNING: Missing columns! Available columns with "BUILD":`, Object.keys(firstRow).filter(k => k.toUpperCase().includes('BUILD')));
        console.log(`⚠️  WARNING: Available columns with "BLD":`, Object.keys(firstRow).filter(k => k.toUpperCase().includes('BLD')));
      }
    }

    let rowIndex = 0;
    for (let data of sheetData) {
      rowIndex++;
      // Use routeNumber from parameter (not from Excel)
      const currentRouteNumber = routeNumber; // Clean to ensure only numbers

      // Extract building info
      let buildingName = (
        data['BUILDING'] ||
        data['Building'] ||
        data['BLDG NAME'] ||
        data['Bldg Name'] ||
        data['Bldg Name'] ||

        ''
      ).toString().trim();

      let buildingNumber = (
        data['BLD.NO'] ||
        data[' BLD.NO'] ||
        data[' BLD.NO '] ||
        data['BLD.NO '] ||
        data['BLD NO'] ||
        data['BLDG NO'] ||
        data['Bldg No'] ||
        ''
      ).toString().trim();
      console.log(`🔍 buildingName`);
      console.log(`asif buildingName: "${buildingName}", buildingNumber: "${buildingNumber}"`);


      // Debug logging only for first 3 rows and only if building data is missing
      if (rowIndex <= 3 && !buildingName && !buildingNumber) {
        console.log(`🔍 Row ${rowIndex}: BUILDING="${data['BUILDING'] || ''}", BLD.NO="${data['BLD.NO'] || ''}"`);
      }

      // Building name fallback logic
      // If BUILDING is empty, use BLD.NO as BUILDING_NAME
      if (!buildingName && buildingNumber) {
        buildingName = buildingNumber; // Use BLD.NO as BUILDING_NAME
      }
      // If BLD.NO is empty, use BUILDING as BUILDING_NUMBER
      if (!buildingNumber && buildingName) {
        buildingNumber = buildingName; // Use BUILDING as BUILDING_NUMBER
      }

      // Extract location info
      const currentLocName = (
        data['LOCAT.'] ||
        data['LOCAT'] ||
        data['LOCATION'] ||
        data['Location'] ||
        ''
      ).toString().trim();

      if (buildingName) {
        const normalizedLocation = currentLocName.toLowerCase().replace(/\s+/g, '');
        const buildingKey = `${buildingName}_${buildingNumber}_${currentRouteNumber}_${normalizedLocation}`;
        if (!buildingMap[buildingKey]) {
          buildingMap[buildingKey] = {
            BUILDING_NAME: capitalizeFirstLetter(buildingName.trim()),
            BUILDING_NUMBER: buildingNumber,
            LOCATION: currentLocName,
            ROUTE_NUMBER: currentRouteNumber
          };
          // Only log first 5 buildings to reduce console spam
          if (Object.keys(buildingMap).length <= 5) {
            console.log(`✅ Added building to map: "${buildingName}" (${buildingNumber}) - Location: ${currentLocName}`);
          }
        }

        // ⭐ Collect DAY and SORT ORDER for building order numbers
        const deliveryDayCode = (
          data['DAY'] ||
          data['Day'] ||
          data[' DAY'] ||
          data['DELIVERY DAY'] ||
          data['DELIVERY_DAY'] ||
          data['Delivery Day'] ||
          ''
        ).toString().trim().toUpperCase();

        const dayNameMap = {
          'SUN': 'Sunday', 'SUNDAY': 'Sunday',
          'MON': 'Monday', 'MONDAY': 'Monday',
          'TUE': 'Tuesday', 'TUESDAY': 'Tuesday',
          'WED': 'Wednesday', 'WEDNESDAY': 'Wednesday',
          'THU': 'Thursday', 'THURSDAY': 'Thursday',
          'FRI': 'Friday', 'FRIDAY': 'Friday',
          'SAT': 'Saturday', 'SATURDAY': 'Saturday'
        };
        let deliveryDays = [];
        if (deliveryDayCode === 'ALL') {
          deliveryDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        } else if (deliveryDayCode) {
          const tokens = deliveryDayCode.split(/[\s,;/]+/).filter(Boolean);
          for (const token of tokens) {
            const mapped = dayNameMap[token];
            if (mapped) {
              if (!deliveryDays.includes(mapped)) {
                deliveryDays.push(mapped);
              }
            } else {
              const capToken = capitalizeFirstLetter(token.toLowerCase());
              if (Object.values(dayNameMap).includes(capToken)) {
                if (!deliveryDays.includes(capToken)) {
                  deliveryDays.push(capToken);
                }
              } else if (capToken) {
                if (!deliveryDays.includes(capToken)) {
                  deliveryDays.push(capToken);
                }
              }
            }
          }
        }


        // Extract SORT ORDER - Excel column heading is "SORT ORDER"
        // Try exact match first, then variations (but NOT SNO which is row number!)
        let sortOrderRaw = data['SORT ORDER'] || data['SORT ORDER '] || data[' SORT ORDER'] || data[' SORT ORDER '];
        if (!sortOrderRaw || sortOrderRaw === '') {
          sortOrderRaw = (
            data['SORT_ORDER'] ||  // Underscore variation
            data['SORT NO'] ||
            data['SORT NO.'] ||
            data['SORT_NO'] ||
            data['SORT ORDER'] ||  // Underscore variation


            null
          );
        }

        // IMPORTANT: If we got SNO value, it's wrong - that's row number, not SORT ORDER!
        // SNO is typically 1, 2, 3... so if value matches rowIndex, it's probably wrong
        if (sortOrderRaw && parseInt(sortOrderRaw) === rowIndex) {
          console.log(`⚠️ WARNING: SORT ORDER value (${sortOrderRaw}) matches row number (${rowIndex}). This might be wrong column!`);
          sortOrderRaw = null; // Reset to null to avoid using row number
        }

        // Convert to string, trim whitespace, then parse
        const sortOrderStr = sortOrderRaw ? sortOrderRaw.toString().trim() : '';
        const sortOrder = sortOrderStr ? parseInt(sortOrderStr, 10) : 0;

        // Debug logging only for suspiciously large values (reduce console spam)
        if (buildingName && sortOrder > 100) {
          console.log(`⚠️ Row ${rowIndex} - Building "${buildingName}": SORT ORDER seems too large (${sortOrder}). Expected 1-100.`);
        }

        // Store order data for this building and day
        deliveryDays.forEach(day => {
          if (day && sortOrder > 0) {
            if (!buildingOrderData[buildingKey]) {
              buildingOrderData[buildingKey] = {};
            }
            // Only update if not already set, or use the first occurrence
            if (!buildingOrderData[buildingKey][day] || buildingOrderData[buildingKey][day] === 0) {
              buildingOrderData[buildingKey][day] = sortOrder;
              // Only log first 10 order assignments to reduce console spam
              if (Object.keys(buildingOrderData).length <= 10) {
                console.log(`📋 Building "${buildingName}" - ${day}: Order ${sortOrder}`);
              }
            }
          }
        });
      }

      // Extract staff info
      // ⭐ FIX: Prioritize SUPR (Salesman) over SAL.EXE to correctly identify Salesmen
      const supr = (data['SUPR'] || '').toString().trim();
      const salExe = (data['SAL.EXE'] || '').toString().trim();

      let staffName = '';
      let staffJobRole = '';
      let staffJobRoleId = '';

      // ⭐ FIX: Check SUPR first (Salesman) to prioritize Salesman role
      if (supr) {
        staffName = supr;
        staffJobRole = 'Salesman';
        staffJobRoleId = 'JOBROLL1739250375080000';
      } else if (salExe) {
        staffName = salExe;
        staffJobRole = 'Sales Executive';
        staffJobRoleId = 'JOBROLL1739354017421000';
      }

      if (staffName) {
        // Include job role in key to prevent Salesman and Sales Executive from overwriting each other
        const staffKey = `${staffName}_${staffJobRole}_${routeId}_${regionId}`;
        if (!staffMap[staffKey]) {
          // Generate phone number based on route parameter
          // Salesman: routeNumber + "200200" (e.g., 999 -> 999200200)
          // Sales Executive: routeNumber + "500500" (e.g., 999 -> 999500500)
          let staffPhoneNumber = '';
          if (staffJobRole === 'Salesman') {
            staffPhoneNumber = currentRouteNumber + '200200';
          } else if (staffJobRole === 'Sales Executive') {
            staffPhoneNumber = currentRouteNumber + '500500';
          }

          console.log(`📞 Adding ${staffJobRole} "${staffName}": Route=${currentRouteNumber}, Phone=${staffPhoneNumber}`);

          staffMap[staffKey] = {
            STAFF_NAME: staffName.trim(),
            STAFF_JOB_ROLE: staffJobRole,
            STAFF_JOB_ROLE_ID: staffJobRoleId,
            STAFF_PHONE_NUMBER: staffPhoneNumber,
            ROUTE_NUMBER: currentRouteNumber, // Store route number for reference
            ROUTE_ID: routeId,
            REGION_ID: regionId
          };
        } else {
          console.log(`ℹ️ ${staffJobRole} "${staffName}" already in map, skipping duplicate`);
        }
      }

      // Extract unique locations
      const locName = (
        data['LOCAT.'] ||
        data['LOCAT'] ||
        data['LOCATION'] ||
        data['Location'] ||
        ''
      ).toString().trim();

      if (locName) {
        // Unique key: normalized name + region + route (matches your Dart logic)
        const locationKey = `${locName.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`;
        if (!locationMap[locationKey]) {
          locationMap[locationKey] = {
            LOCATION_NAME: locName,
            LOCATION_REGION: regionName,
            LOCATION_REGION_ID: regionId,
            LOCATION_ROUTE: routeNumber,
            LOCATION_ROUTE_ID: routeId
          };
        }
      }
    }

    // Count buildings with data vs empty
    let rowsWithBuildingData = 0;
    let rowsWithEmptyBuilding = 0;
    for (let data of sheetData.slice(0, Math.min(100, sheetData.length))) { // Check first 100 rows
      const buildingName = (data['BUILDING'] || '').toString().trim();
      const buildingNumber = (data['BLD.NO'] || '').toString().trim();
      if (buildingName || buildingNumber) {
        rowsWithBuildingData++;
      } else {
        rowsWithEmptyBuilding++;
      }
    }

    console.log(`✅ Found ${Object.keys(buildingMap).length} unique buildings`);
    console.log(`📊 Sample check (first 100 rows): ${rowsWithBuildingData} rows have building data, ${rowsWithEmptyBuilding} rows are empty`);
    console.log(`✅ Found ${Object.keys(staffMap).length} unique staff members`);

    // Count by job role
    let salesmanCount = 0;
    let salesExecCount = 0;
    for (const staffData of Object.values(staffMap)) {
      if (staffData.STAFF_JOB_ROLE === 'Salesman') {
        salesmanCount++;
      } else if (staffData.STAFF_JOB_ROLE === 'Sales Executive') {
        salesExecCount++;
      }
    }
    console.log(`   - Salesman: ${salesmanCount}`);
    console.log(`   - Sales Executive: ${salesExecCount}`);

    // ⭐ STEP 1.5: Create Salesman-to-Section mapping for staff
    // Collect all unique Salesmen and assign sections dynamically
    console.log("\n📋 STEP 1.5: Creating Salesman-to-Section mapping for staff...");
    const uniqueSalesmen = new Set();

    // Collect all unique Salesmen (from SUPR column) from Excel
    for (let data of sheetData) {
      const supr = (data['SUPR'] || '').toString().trim();
      if (supr && !uniqueSalesmen.has(supr)) {
        uniqueSalesmen.add(supr);
      }
    }

    // Assign sections: First Salesman gets Section A, Second gets Section B, etc.
    const salesmenArray = Array.from(uniqueSalesmen);
    salesmenArray.forEach((salesman, index) => {
      // Alternate between Section A and Section B
      const assignedSection = index % 2 === 0 ? "Section A" : "Section B";
      salesmanToSectionMap[salesman] = assignedSection;
      console.log(`📋 Assigned ${salesman} → ${assignedSection}`);
    });

    console.log(`✅ Created section mapping for ${salesmenArray.length} Salesmen`);

    // ⭐ Add SECTION to staffMap for Salesmen
    for (const [staffKey, staffData] of Object.entries(staffMap)) {
      if (staffData.STAFF_JOB_ROLE === 'Salesman' && salesmanToSectionMap[staffData.STAFF_NAME]) {
        staffData.SECTION = salesmanToSectionMap[staffData.STAFF_NAME];
        console.log(`✅ Added SECTION "${staffData.SECTION}" to ${staffData.STAFF_NAME} (${staffData.STAFF_JOB_ROLE})`);
      } else if (staffData.STAFF_JOB_ROLE === 'Sales Executive') {
        // Sales Executives don't get assigned to sections (or assign to Section A as default)
        staffData.SECTION = "Section A"; // Or leave empty, depending on requirements
      }
    }

    // ⭐ STEP 2: Add buildings to BUILDINGS collection
    // Store summary data to print at the end
    const totalBuildingsCollected = Object.keys(buildingMap).length;
    let totalBuildingsProcessed = 0;
    let totalBuildingsCommitted = 0;

    if (totalBuildingsCollected === 0) {
      console.log(`⚠️ WARNING: No buildings found in buildingMap! BUILDING or BLD.NO columns are empty for all rows.`);
    }

    let buildingBatch = db.batch();
    let buildingOperationCount = 0;
    const buildingIdMap = {}; // Map building key to building ID

    for (const [buildingKey, buildingData] of Object.entries(buildingMap)) {
      totalBuildingsProcessed++;
      const buildingId = Date.now().toString() + Math.floor(Math.random() * 1000);
      buildingIdMap[buildingKey] = buildingId;

      const buildingDoc = {
        BUILDING_ID: buildingId,
        REGION: regionName,
        REGION_ID: regionId,
        ROUTE_NUMBER: buildingData.ROUTE_NUMBER,
        BUILDING_NAME: buildingData.BUILDING_NAME,
        BUILDING_NUMBER: buildingData.BUILDING_NUMBER,
        LOCATION: buildingData.LOCATION || '',
        STREET_NAME: streetName || '',
        STREET: streetName || '',

        LATITUDE: 0.0,
        LONGITUDE: 0.0,
        ADDED_BY: "Admin",
        ADDED_DATE: yesterdayTs,
        SECTION: section
      };

      // ⭐ Add order number fields based on DAY and SORT ORDER from Excel
      const orderData = buildingOrderData[buildingKey] || {};

      const orderFieldMap = {
        'Sunday': 'SUNDAY_ORDER_NUMBER',
        'Monday': 'MONDAY_ORDER_NUMBER',
        'Tuesday': 'TUESDAY_ORDER_NUMBER',
        'Wednesday': 'WEDNESDAY_ORDER_NUMBER',
        'Thursday': 'THURSDAY_ORDER_NUMBER',
        'Friday': 'FRIDAY_ORDER_NUMBER',
        'Saturday': 'SATURDAY_ORDER_NUMBER'
      };

      // Add order numbers to buildingDoc
      for (const [dayName, orderNumber] of Object.entries(orderData)) {
        const orderField = orderFieldMap[dayName];
        if (orderField && orderNumber > 0) {
          buildingDoc[orderField] = orderNumber;
        }
      }

      const buildingRef = db.collection('BUILDINGS').doc(buildingId);
      buildingBatch.set(buildingRef, buildingDoc);
      buildingOperationCount++;

      if (buildingOperationCount >= 500) {
        await buildingBatch.commit();
        totalBuildingsCommitted += buildingOperationCount;
        buildingBatch = db.batch();
        buildingOperationCount = 0;
      }
    }

    if (buildingOperationCount > 0) {
      await buildingBatch.commit();
      totalBuildingsCommitted += buildingOperationCount;
    }

    // ⭐ STEP 2.5: Add locations to LOCATIONS collection
    console.log(`\n📍 STEP 2.5: Adding ${Object.keys(locationMap).length} unique locations to LOCATIONS collection...`);
    let locationBatch = db.batch();
    const locationIdMap = {}; // Map location key to location ID
    let locationOperationCount = 0;

    for (const [locKey, locData] of Object.entries(locationMap)) {
      const locId = "L" + Date.now().toString() + Math.floor(Math.random() * 1000);
      locationIdMap[locKey] = locId;

      const locDoc = {
        LOCATION_ID: locId,
        LOCATION_NAME: locData.LOCATION_NAME,
        LOCATION_REGION: locData.LOCATION_REGION,
        LOCATION_REGION_ID: locData.LOCATION_REGION_ID,
        LOCATION_ROUTE: locData.LOCATION_ROUTE,
        LOCATION_ROUTE_ID: locData.LOCATION_ROUTE_ID,
        ADDED_BY: "Admin",
        ADDED_DATE: yesterdayTs
      };

      const locRef = db.collection('LOCATIONS').doc(locId);
      locationBatch.set(locRef, locDoc);
      locationOperationCount++;

      if (locationOperationCount >= 500) {
        await locationBatch.commit();
        locationBatch = db.batch();
        locationOperationCount = 0;
      }
    }

    if (locationOperationCount > 0) {
      await locationBatch.commit();
    }
    console.log(`✅ Successfully indexed and created ${Object.keys(locationMap).length} locations`);

    // ⭐ STEP 4: Now process customers with building IDs and staff IDs
    console.log("\n👥 STEP 4: Processing customers with building and staff references...");


    let buildingNameToIdMap = {};
    let i = 0;

    // ⭐ STEP 4.5: Section mapping already created in STEP 1.5, reuse it for customers
    // The salesmanToSectionMap was already created and used for staff, now use it for customers too
    console.log("\n👥 STEP 4.5: Using existing Salesman-to-Section mapping for customers...");

    let corporateCreditToggle = true;

    const BATCH_SIZE = 250;
    let batch = db.batch();
    let operationCount = 0;

    let processedRecords = 0;
    let skippedRecords = 0;
    let errorRecords = [];

    for (let data of sheetData) {
      i++;


      try {
        console.log(`Processing customer data #${i}`);

        // Skipped Records Check (Only for truly invalid data)
        if (typeof data !== "object") {
          console.log(`Skipped record #${i}: Data row is empty or invalid.`);
          skippedRecords++;
          continue;
        }

        // Data reading and Fallback Logic
        // ⭐ DEBUG: Log raw data for first few records to diagnose issues
        if (i <= 3) {
          console.log(`📋 RAW DATA for Record #${i}:`, JSON.stringify(data, null, 2));
        }

        // 1. NAME AND PHONE FALLBACK FIX - Try multiple possible column names
        let customerName = (
          data['CUST.NAME'] ||
          data['CUST. NAME'] ||
          data['CUSTNAME'] ||
          data['CUSTOMER NAME'] ||
          data['Customer Name'] ||
          ''
        ).toString().trim();

        // Extract all phone numbers from MOBILE 1, MOBILE 2, MOBILE 3, MOBILE 4
        const phoneNumbers = [];

        // Try MOBILE 1, MOBILE 2, MOBILE 3, MOBILE 4 columns
        for (let mobileIndex = 1; mobileIndex <= 4; mobileIndex++) {
          const mobileValue = (
            data[`MOBILE ${mobileIndex}`] ||
            data[`Mobile ${mobileIndex}`] ||
            data[`MOBILE${mobileIndex}`] ||
            ''
          ).toString().replace(/[\s-]/g, '').trim();

          if (mobileValue && mobileValue.length > 0) {
            phoneNumbers.push(mobileValue);
          }
        }

        // Fallback: If no MOBILE 1-4 found, try old column names
        if (phoneNumbers.length === 0) {
          const fallbackPhone = (
            data['MOBILE #'] ||
            data['MOBILE#'] ||
            data['MOBILE'] ||
            data['PHONE'] ||
            data['Mobile'] ||
            ''
          ).toString().replace(/[\s-]/g, '').trim();

          if (fallbackPhone) {
            phoneNumbers.push(fallbackPhone);
          }
        }

        // Primary phone is the first one (or empty string if none)
        const customerPhone = phoneNumbers.length > 0 ? phoneNumbers[0] : '';

        let finalCustomerName = customerName;

        if (!finalCustomerName) {
          if (customerPhone) {
            finalCustomerName = customerPhone;
            console.log(`Warning: Record #${i} using Phone (${customerPhone}) as Customer Name fallback.`);
          } else {
            finalCustomerName = `Customer-${i}`;
            console.log(`Warning: Record #${i} using generic ID as Customer Name fallback.`);
          }
        }

        const route = (data['ROUTE'] || data['Route'] || '').toString();
        const customerCode = (data['CODE'] || data['Code'] || '').toString().trim();

        // Building Name Fallback - Try multiple possible column names
        let buildingName = (
          data['BUILDING'] ||
          data['Building'] ||
          data['BLDG NAME'] ||
          data['Bldg Name'] ||
          ''
        ).toString().trim();

        let buildingNumber = (
          data['BLD.NO'] ||
          data['BLD NO'] ||
          data['BLDG NO'] ||
          data['Bldg No'] ||
          ''
        ).toString().trim();

        // Building name fallback logic - MUST match STEP 1 logic!
        // If BUILDING is empty, use BLD.NO as BUILDING_NAME (same as STEP 1)
        if (!buildingName && buildingNumber) {
          buildingName = buildingNumber; // Use BLD.NO directly (not "BLD NO: X")
          console.log(`✅ Record #${i} (${finalCustomerName}): BUILDING empty, using BLD.NO "${buildingNumber}" as building name`);
        }
        // If BLD.NO is empty, use BUILDING as BUILDING_NUMBER (same as STEP 1)
        if (!buildingNumber && buildingName) {
          buildingNumber = buildingName;
          console.log(`✅ Record #${i} (${finalCustomerName}): BLD.NO empty, using BUILDING "${buildingName}" as building number`);
        }
        // If both are empty, use fallback
        if (!buildingName && !buildingNumber) {
          buildingName = `UNKNOWN BLD ${i}`;
          buildingNumber = `UNKNOWN BLD ${i}`;
          console.log(`⚠️ Warning: Record #${i} (${finalCustomerName}) is using generic placeholder for Building Name (both BUILDING and BLD.NO are empty).`);
        }

        // Salesman Fallback - Try multiple possible column names
        let salesman = (
          data['SUPR'] ||
          data['SUPERVISOR'] ||
          data['SAL.EXE'] ||
          data['SALESMAN'] ||
          data['SALESMAN '] ||

          ''
        ).toString().trim();

        if (!salesman) {
          salesman = "UNKNOWN_SUPR";
          console.log(`Warning: Record #${i} (${finalCustomerName}): Missing SUPR. Assigned fallback: ${salesman}.`);
        }

        // -------------------------------------------------------------------------
        // VAT Include/Exclude Logic - Read from Excel columns
        // -------------------------------------------------------------------------
        const vatInclude = (data['VAT Include'] || data['VAT INCLUDE'] || data['VAT_INCLUDE'] || '').toString().trim();
        const vatExclude = (data['VAT Exclude'] || data['VAT EXCLUDE'] || data['VAT_EXCLUDE'] || '').toString().trim();

        let taxCategory = "";
        if (vatInclude && vatInclude.length > 0) {
          taxCategory = "INCLUDING";
        } else if (vatExclude && vatExclude.length > 0) {
          taxCategory = "EXCLUDING";
        } else {
          // Fallback: Default to INCLUDING if neither column has value
          taxCategory = "INCLUDING";
        }

        // Keep approved logic (if still needed)
        let approved = "";
        const patternIndex = (i - 1) % 4;
        switch (patternIndex) {
          case 0: approved = "NO"; break;
          case 1: approved = "YES"; break;
          case 2: approved = "YES"; break;
          case 3: approved = "NO"; break;
        }

        // -------------------------------------------------------------------------
        // ACTIVE/INACTIVE Logic - Read from Excel columns
        // -------------------------------------------------------------------------
        const activeStatus = (data['ACTIVE'] || '').toString().trim();
        const inactiveStatus = (data['INACTIVE'] || '').toString().trim();

        let customerStatus = "";
        if (activeStatus && activeStatus.length > 0) {
          customerStatus = "ACTIVE";
        } else if (inactiveStatus && inactiveStatus.length > 0) {
          customerStatus = "INACTIVE";
        } else {
          // Fallback: Default to ACTIVE if neither column has value
          customerStatus = "ACTIVE";
        }

        let inactiveDateRaw = (
          data['IN ACTIVE DATE'] ||
          data['IN ACTIVE DATE?'] ||
          data['INACTIVE DATE'] ||
          data['INACTIVE_DATE'] ||
          ''
        );

        let inactiveDate = '';
        if (inactiveDateRaw) {
          const parsedDate = new Date(inactiveDateRaw);
          if (!isNaN(parsedDate.getTime())) {
            inactiveDate = admin.firestore.Timestamp.fromDate(parsedDate);
          } else {
            inactiveDate = inactiveDateRaw.toString().trim();
          }
        }

        const floor = (
          data['FLR'] ||
          data['FLOOR'] ||
          data['Floor'] ||
          data['FLR\t'] ||  // <--- Add this if 'FLR' doesn't work
          ''
        ).toString();

        const room = (
          data['ROOM#'] ||
          data['ROOM #'] ||
          data['ROOM'] ||
          data['Room'] ||
          ''
        ).toString();

        const sortNumber = parseInt(
          data['SORT NO'] ||
          data['SNO'] ||
          data['S.NO'] ||
          data['S.No'] ||
          0
        ) || 0;

        const rawCustomerCategory = (
          data['CUST- CATEGORY'] ||
          data['CUST-CATEGORY'] ||
          data['CUST CATEGORY'] ||
          data['CUSTOMER CATEGORY'] ||
          'Residence Customer'
        ).toString().trim();

        const customerPrice = parseFloat(
          data['CUST _ PRICE'] ||
          data['CUST_PRICE'] ||
          data['CUST PRICE'] ||
          data['PRICE'] ||
          data['Rate'] ||
          6.5
        ) || 6.5;

        const focBottles = parseInt(
          data['FOC'] ||
          data['Foc'] ||
          0
        ) || 0;

        const mFocBottles = parseInt(
          data['M-FOC'] ||
          data['M_FOC'] ||
          data['M FOC'] ||
          data['MFOC'] ||
          0
        ) || 0;

        // Map Excel customer category values to database values
        let currentCategory;
        const categoryUpper = rawCustomerCategory.toUpperCase().trim();

        if (categoryUpper === "RESIDENCE" || categoryUpper === "RESIDENCE CUSTOMER" || categoryUpper === "residence customer") {
          currentCategory = "Residence Customer";
        } else if (categoryUpper === "WATCHMAN" || categoryUpper === "Watchman") {
          currentCategory = "Watchman";
        } else if (categoryUpper === "OFFICE" || categoryUpper === "CORPORATE" || categoryUpper === "CORPORATE CUSTOMER" || categoryUpper === "CO CORPORATE") {
          currentCategory = "Corporate Customer";
        } else if (categoryUpper === "SHOP") {
          currentCategory = "Shop";
        } else {
          // Default fallback - use as-is if already in correct format
          currentCategory = rawCustomerCategory;
        }

        // Bottle counts - Try multiple column name variations
        const depositBottleFromExcel = parseInt(data['BD'] || data['DEPOSIT'] || 0) || 0;
        let depositBottle = depositBottleFromExcel > 0 ? depositBottleFromExcel : 0; // Default to 6 if not found

        let facilityBottle = parseInt(data['BN'] || data['FACILITY'] || 0) || 0;
        let dsrBottle = parseInt(data['BT'] || 0) || (depositBottle + facilityBottle);

        // Fallback for combined BT / BN column (e.g. "100 / 100")
        const btBnHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '') === 'BT/BN');
        if (btBnHeader && data[btBnHeader]) {
          const parts = data[btBnHeader].toString().split('/');
          if (parts.length >= 2) {
            const parsedBt = parseInt(parts[0].trim()) || 0;
            const parsedBn = parseInt(parts[1].trim()) || 0;
            facilityBottle = parsedBn;
            depositBottle = Math.max(0, parsedBt - parsedBn);
            dsrBottle = parsedBt;
          } else {
            const parsedBt = parseInt(data[btBnHeader]) || 0;
            facilityBottle = parsedBt;
            dsrBottle = parsedBt;
            depositBottle = 0;
          }
        }

        // Subtract FOC & MFOC from facilityBottle (BN) and dsrBottle (BT/Total)
        const totalFocMfoc = focBottles + mFocBottles;
        if (totalFocMfoc > 0) {
          facilityBottle = Math.max(0, facilityBottle - totalFocMfoc);
          dsrBottle = Math.max(0, dsrBottle - totalFocMfoc);
        }

        let minidispensorDeposit = parseInt(data['DD'] || 0) || 0;
        let minidispensorFacility = parseInt(data['DN'] || 0) || 0;
        const dispenserTotalFromExcel = parseInt(data['DT'] || 0) || 0;

        let coolerDeposit = parseInt(data['CD'] || 0) || 0;
        let coolerFacility = parseInt(data['CN'] || 0) || 0;
        const coolerTotalFromExcel = parseInt(data['CT'] || 0) || 0;

        let pumpDeposit = parseInt(data['PD'] || data['PT'] || 0) || 0;
        let pumpFacility = parseInt(data['PN'] || 0) || 0;

        // Prices from Excel with hardcoded fallbacks
        let dispenserPrice = parseFloat(data['DISPENSER PRICE'] || 0) || 0;
        let coolerPrice = parseFloat(data['COOLER PRICE'] || 0) || 0;
        let pumpPrice = parseFloat(data['PUMP PRICE'] || 0) || 0;
        let btlDepositPrice = parseFloat(data['BTL DST PRICE'] || 20) || 20;
        let rakPrice = parseFloat(data['RAK PRICE'] || 0) || 0;

        // Fallback for combined Equipment Prices column
        const equipPricesHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '').toLowerCase() === 'equipmentprices');
        if (equipPricesHeader && data[equipPricesHeader]) {
          const equipStr = data[equipPricesHeader].toString();
          const lines = equipStr.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
          const parsedEquip = {};

          if (lines.length > 1) {
            for (const line of lines) {
              const parts = line.split(':');
              if (parts.length >= 2) {
                const name = parts[0].trim().toLowerCase();
                const price = parseFloat(parts.slice(1).join(':').trim()) || 0;
                parsedEquip[name] = price;
              }
            }
          } else {
            const equipNames = ["bottle deposit", "cooler", "dispenser", "pump", "rak"];
            const lowerEquipStr = equipStr.toLowerCase().replace(/\s+/g, '');
            const matches = [];

            for (const name of equipNames) {
              const normalizedName = name.replace(/\s+/g, '');
              let idx = lowerEquipStr.indexOf(normalizedName);
              while (idx !== -1) {
                matches.push({ index: idx, length: normalizedName.length, name });
                idx = lowerEquipStr.indexOf(normalizedName, idx + 1);
              }
            }

            matches.sort((a, b) => a.index - b.index);

            for (let j = 0; j < matches.length; j++) {
              const curr = matches[j];
              const start = curr.index + curr.length;
              const end = (j + 1 < matches.length) ? matches[j + 1].index : lowerEquipStr.length;
              let priceSub = lowerEquipStr.substring(start, end).replace(/^[^0-9.]+/, '');
              const priceMatch = priceSub.match(/^([0-9.]+)/);
              const price = priceMatch ? parseFloat(priceMatch[1]) : 0;
              parsedEquip[curr.name] = price;
            }
          }

          if (parsedEquip['bottle deposit'] !== undefined) btlDepositPrice = parsedEquip['bottle deposit'];
          if (parsedEquip['cooler'] !== undefined) {
            coolerPrice = parsedEquip['cooler'];
            if (coolerDeposit === 0 && coolerFacility === 0 && coolerPrice > 0) {
              coolerDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
            }
          }
          if (parsedEquip['dispenser'] !== undefined) {
            dispenserPrice = parsedEquip['dispenser'];
            if (minidispensorDeposit === 0 && minidispensorFacility === 0 && dispenserPrice > 0) {
              minidispensorDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
            }
          }
          if (parsedEquip['pump'] !== undefined) {
            pumpPrice = parsedEquip['pump'];
            if (pumpDeposit === 0 && pumpFacility === 0 && pumpPrice > 0) {
              pumpDeposit = 1; // Default to deposit/sale quantity of 1 if price listed
            }
          }
          if (parsedEquip['rak'] !== undefined) rakPrice = parsedEquip['rak'];
        }

        let productsList = [];
        function addProduct(id, name, price, quantity, plan, image, returnProductId) {
          if (quantity > 0) {
            productsList.push({
              productId: id, productName: name, price: price, quantity: quantity, plan: plan, category: 'Accessories', region: 'Abu Dhabi', image: image, returnProductId: returnProductId
            });
          }
        }
        addProduct("1747819536664", "Fresh Mini Water Dispenser", dispenserPrice, minidispensorDeposit, "Sale", "...", "1747819518679");
        addProduct("1747819536664", "Fresh Mini Water Dispenser", dispenserPrice, minidispensorFacility, "Facility", "...", "1747819518679");
        addProduct("1747819277742", "Fresh Hot & Cool Dispenser", coolerPrice, coolerDeposit, "Sale", "...", "1747819381960");
        addProduct("1747819277742", "Fresh Hot & Cool Dispenser", coolerPrice, coolerFacility, "Facility", "...", "1747819381960");
        addProduct("1747819407171", "Fresh Manual Pump", pumpPrice, pumpDeposit, "Sale", "...", "1747819381960");
        addProduct("1747819407171", "Fresh Manual Pump", pumpPrice, pumpFacility, "Facility", "...", "1747819381960");

        let productsMap = {};
        for (let item of productsList) {
          productsMap[item.productName] = { PRODUCT_ID: item.productId, NAME: item.productName, PRICE: item.price, IMAGE_URL: item.image, QUANTITY: item.quantity, PLAN: item.plan, CATEGORY: item.category, RETURN_PRODUCT_ID: item.returnProductId };
        }

        // Parse PET products from combined "Product Prices" column if present
        const PET_PRODUCT_MAP = {
          '1500 (6 pcs)': { NAME: '1500ml (6 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364328864' },
          '500 ( 12 pcs)': { NAME: '500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364450306' },
          '330 (12 pcs)': { NAME: '330ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364675893' },
          '1500 (12 pcs)': { NAME: '1500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364394280' },
          '500(24 pcs)': { NAME: '500ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364522942' },
          '330(24 pcs)': { NAME: '330ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756365900874' },
          '200 (30 pcs)': { NAME: '30x200ml', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756366044032' },
          '4 Gallon Bottle': { NAME: '4 Gallon Bottle', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820112305' },
          'Tissue (5pcs)': { NAME: 'Tissue (5pcs)', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820280804' }
        };

        let petBottleProductsMap = {};
        const productPricesHeader = Object.keys(data).find(k => k.trim().replace(/\s+/g, '').toLowerCase() === 'productprices');
        const productPricesVal = productPricesHeader ? data[productPricesHeader] : null;

        if (productPricesVal && productPricesVal.toString().trim()) {
          const valStr = productPricesVal.toString();
          const normalizedStr = valStr.toLowerCase().replace(/\s+/g, '');
          const matches = [];

          for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
            const normalizedHeader = header.toLowerCase().replace(/\s+/g, '');
            let index = normalizedStr.indexOf(normalizedHeader);
            while (index !== -1) {
              matches.push({
                index,
                length: normalizedHeader.length,
                header,
                info
              });
              index = normalizedStr.indexOf(normalizedHeader, index + 1);
            }
          }

          matches.sort((a, b) => a.index - b.index);

          for (let j = 0; j < matches.length; j++) {
            const current = matches[j];
            const startIndex = current.index + current.length;
            const endIndex = (j + 1 < matches.length) ? matches[j + 1].index : normalizedStr.length;

            let priceSubStr = normalizedStr.substring(startIndex, endIndex);
            priceSubStr = priceSubStr.replace(/^[^0-9.]+/, '');
            const priceMatch = priceSubStr.match(/^([0-9.]+)/);
            const productPrice = priceMatch ? parseFloat(priceMatch[1]) : 0;

            productsMap[current.info.NAME] = {
              PRODUCT_ID: current.info.PRODUCT_ID,
              NAME: current.info.NAME,
              PRICE: productPrice,
              IMAGE_URL: "...",
              QUANTITY: 1,
              PLAN: current.info.PLAN,
              CATEGORY: current.info.CATEGORY,
              RETURN_PRODUCT_ID: ""
            };

            if (current.info.CATEGORY === 'Pet Bottles') {
              petBottleProductsMap[current.info.NAME] = {
                FOC_APPROVAL_STATUS: "APPROVED",
                FOC_QUANTITY: 0,
                NAME: current.info.NAME,
                PRODUCT_ID: current.info.PRODUCT_ID
              };
            }
          }
        } else {
          // Fallback to individual product columns (similar to importPetBottlesCustomers)
          for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
            const actualHeader = Object.keys(data).find(k => k.trim().toLowerCase() === header.toLowerCase());
            const val = actualHeader ? data[actualHeader] : null;

            const actualFocHeader = Object.keys(data).find(k => {
              const kUpper = k.toUpperCase().trim();
              const hUpper = header.toUpperCase().trim();
              return kUpper.includes(hUpper) && kUpper.includes('FOC');
            });
            const focVal = actualFocHeader ? data[actualFocHeader] : null;

            if (val || focVal) {
              const productPrice = parseFloat(val) || 0;

              let focQty = 0;
              if (focVal) {
                const strVal = String(focVal).trim().toUpperCase();
                const parsedNum = parseFloat(strVal);
                if (!isNaN(parsedNum)) {
                  focQty = parsedNum;
                } else if (strVal.includes("FOC")) {
                  focQty = 50;
                }
              }

              productsMap[info.NAME] = {
                APPROVAL_STATUS: "APPROVED",
                CATEGORY: info.CATEGORY,
                NAME: info.NAME,
                PLAN: info.PLAN,
                PRICE: productPrice,
                ORIGINAL_PRICE: productPrice,
                PRODUCT_ID: info.PRODUCT_ID,
                QUANTITY: 1,
                FOC: focQty,
                FOC_QUANTITY: focQty,
                FOC_APPROVAL_STATUS: focQty > 0 ? "APPROVED" : "PENDING"
              };

              if (info.CATEGORY === 'Pet Bottles') {
                petBottleProductsMap[info.NAME] = {
                  FOC_APPROVAL_STATUS: "APPROVED",
                  FOC_QUANTITY: focQty,
                  NAME: info.NAME,
                  PRODUCT_ID: info.PRODUCT_ID
                };
              }
            }
          }
        }

        const location = (
          data['LOCAT.'] ||
          data['LOCAT'] ||
          data['LOCATION'] ||
          data['Location'] ||
          ''
        ).toString();

        // Get building ID from building map
        let buildingId = "";
        let finalBuildingName = buildingName;
        let finalBuildingNumber = buildingNumber;

        // Building name fallback logic (same as in first pass)
        if (!finalBuildingName && finalBuildingNumber) {
          finalBuildingName = finalBuildingNumber;
        }
        if (!finalBuildingNumber && finalBuildingName) {
          finalBuildingNumber = finalBuildingName;
        }

        if (finalBuildingName) {
          const buildingKey = `${finalBuildingName}_${finalBuildingNumber}_${routeNumber}_${location.toLowerCase().replace(/\s+/g, '')}`;
          buildingId = buildingIdMap[buildingKey];

          if (!buildingId) {
            console.log(`⚠️ Warning: Building not found in map for key: ${buildingKey}. Using fallback.`);
            // Fallback: create a temporary ID
            buildingId = "BID" + (Date.now() + i);
          }
        } else {
          buildingId = "BID" + (Date.now() + i);
          console.log(`⚠️ Warning: No building name/number found. Using fallback ID.`);
        }

        // Get staff ID from staff map
        // ⭐ FIX: Match the staff lookup logic with staff collection logic (prioritize SUPR)
        let staffId = "";
        let addedById = "";

        const supr = (data['SUPR'] || '').toString().trim();
        const salExe = (data['SAL.EXE'] || '').toString().trim();

        let staffName = '';
        let staffJobRole = '';
        // ⭐ FIX: Prioritize SUPR (Salesman) first, same as in staff collection
        if (supr) {
          staffName = supr;
          staffJobRole = 'Salesman';
        } else if (salExe) {
          staffName = salExe;
          staffJobRole = 'Sales Executive';
        }

        // if (staffName) {
        //   // ⭐ FIX: Use the same key format as staffMap (includes job role)
        //   const staffKey = `${staffName}_${staffJobRole}_${routeId}_${regionId}`;
        //   addedById = staffIdMap[staffKey];

        //   if (!addedById) {
        //     console.log(`⚠️ Warning: Staff not found in map for key: ${staffKey}.`);
        //   }
        // }

        // ⭐ FIX: Section assignment based on Salesman mapping (not fixed parameter)
        // Use the pre-created salesmanToSectionMap to assign sections dynamically
        let assignedSection = salesmanToSectionMap[salesman] || "Section A"; // Default to Section A if not found
        if (!salesmanToSectionMap[salesman] && salesman) {
          // If salesman not in map, assign based on existing logic
          assignedSection = Object.keys(salesmanToSectionMap).length % 2 === 0 ? "Section A" : "Section B";
          salesmanToSectionMap[salesman] = assignedSection;
          console.log(`📋 New Salesman "${salesman}" assigned to ${assignedSection}`);
        }



        // Delivery Day Logic - SMART DETECTION: Find any column containing 'DAY'
        let deliveryDayCode = '';

        // First try exact column names
        deliveryDayCode = (
          data['DAY'] ||
          data['Day'] ||
          data[' DAY'] ||
          data['DELIVERY DAY'] ||
          data['DELIVERY_DAY'] ||
          data['Delivery Day'] ||
          ''
        ).toString().trim().toUpperCase();

        // If still empty, search for any column containing 'DAY' in its name
        if (!deliveryDayCode) {
          const allKeys = Object.keys(data);
          const dayKey = allKeys.find(k => k.toUpperCase().includes('DAY'));
          if (dayKey) {
            deliveryDayCode = (data[dayKey] || '').toString().trim().toUpperCase();
            if (i <= 3) {
              console.log(`📅 Found DAY column: "${dayKey}" with value: "${deliveryDayCode}"`);
            }
          }
        }

        // ⭐ DEBUG: Log delivery day for first few records
        if (i <= 3) {
          console.log(`📅 Record #${i} - Parsed DAY: "${deliveryDayCode}"`);
          const dayKeys = Object.keys(data).filter(k => k.toUpperCase().includes('DAY'));
          console.log(`📅 All columns containing 'DAY': ${JSON.stringify(dayKeys)}`);
          dayKeys.forEach(k => console.log(`   - ${k}: "${data[k]}"`));
        }

        // ⭐ FIX: Added FRI/FRIDAY to the map
        const dayNameMap = {
          'SUN': 'Sunday', 'SUNDAY': 'Sunday',
          'MON': 'Monday', 'MONDAY': 'Monday',
          'TUE': 'Tuesday', 'TUESDAY': 'Tuesday',
          'WED': 'Wednesday', 'WEDNESDAY': 'Wednesday',
          'THU': 'Thursday', 'THURSDAY': 'Thursday',
          'FRI': 'Friday', 'FRIDAY': 'Friday',
          'SAT': 'Saturday', 'SATURDAY': 'Saturday'
        };
        let deliveryDay = [];
        if (deliveryDayCode === 'ALL') {
          deliveryDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        } else if (deliveryDayCode) {
          const tokens = deliveryDayCode.split(/[\s,;/]+/).filter(Boolean);
          for (const token of tokens) {
            const mapped = dayNameMap[token];
            if (mapped) {
              if (!deliveryDay.includes(mapped)) {
                deliveryDay.push(mapped);
              }
            } else {
              const capToken = capitalizeFirstLetter(token.toLowerCase());
              if (Object.values(dayNameMap).includes(capToken)) {
                if (!deliveryDay.includes(capToken)) {
                  deliveryDay.push(capToken);
                }
              } else if (capToken) {
                if (!deliveryDay.includes(capToken)) {
                  deliveryDay.push(capToken);
                }
              }
            }
          }
        }
        console.log("deliveryDay:", deliveryDay);


        // if (deliveryDay.length === 0) {
        //   deliveryDay = ['Friday'];
        //   console.log(`⚠️ Warning: Record #${i} has no valid Delivery Day. Raw value was empty or invalid. Defaulting to Friday.`);
        // }

        const totalDepositPrice = depositBottle * btlDepositPrice;
        const totalFacilityPrice = facilityBottle * customerPrice;
        const agreementTotalFiveGallonPrice = totalDepositPrice + totalFacilityPrice;
        const totalCount = depositBottle + facilityBottle;
        const totalFiveGallonPrice = agreementTotalFiveGallonPrice;

        const searchableField = generateTrigrams(
          finalCustomerName, customerPhone, buildingName, "Abu Dhabi", location, "", "", "", "", customerCode
        );

        let creditCustomerForThisRow; let approvedCreditForThisRow; let creditCustomerStatusForThisRow;
        if (rawCustomerCategory === "Credit Customer"
          || rawCustomerCategory === "CREDIT"
        ) {
          // Only Credit Customer category gets credit customer fields
          creditCustomerForThisRow = "YES";
          approvedCreditForThisRow = "YES";
          creditCustomerStatusForThisRow = "APPROVED";
        } else {
          // All other categories (including Office/Corporate Customer): NO credit customer
          creditCustomerForThisRow = "NO";
          approvedCreditForThisRow = "NO";
          creditCustomerStatusForThisRow = "PENDING";
        }

        // Clean route number (same as in first pass)
        const cleanedRouteNumber = routeNumber;

        // Get building data from map
        let currentBuilding = null;
        if (finalBuildingName) {
          const buildingKey = `${finalBuildingName}_${finalBuildingNumber}_${cleanedRouteNumber}_${location.toLowerCase().replace(/\s+/g, '')}`;
          const buildingData = buildingMap[buildingKey];
          if (buildingData) {
            currentBuilding = {
              ROUTE_NUMBER: cleanedRouteNumber,
              REGION: regionName,
              REGION_LOWERCASE: regionName.toLowerCase(),
              REGION_ID: regionId,
              BUILDING_ID: buildingId,
              BUILDING_NUMBER: finalBuildingNumber,
              BUILDING_NAME: finalBuildingName,
              BUILDING_NAME_LOWERCASE: finalBuildingName.toLowerCase(),
              STREET_NAME: streetName || '',
              STREET: streetName || '',

              SECTION: assignedSection
            };
          }
        }

        // Fallback if building not found
        if (!currentBuilding) {
          currentBuilding = {
            ROUTE_NUMBER: cleanedRouteNumber,
            REGION: regionName,
            REGION_LOWERCASE: regionName.toLowerCase(),
            REGION_ID: regionId,
            BUILDING_ID: buildingId,
            BUILDING_NUMBER: finalBuildingNumber || '',
            BUILDING_NAME: finalBuildingName || 'UNKNOWN',
            BUILDING_NAME_LOWERCASE: (finalBuildingName || 'UNKNOWN').toLowerCase(),
            STREET_NAME: streetName || '',
            STREET: streetName || '',

            SECTION: assignedSection
          };
        }

        // -------------------------
        // Build excelData
        // -------------------------
        const excelData = {


          // ✅ ADD THIS
          ADDED_DATE: yesterdayTs,

          ADDED_DATE_MILLIS: yesterdayMillis,
          LOOP_NUMBER_NEW: 1,




          CUSTOMER_ID: "CT" + (Date.now() + i),
          CUSTOMER_NAME: finalCustomerName,
          CUSTOMER_NAME_LOWERCASE: finalCustomerName.toLowerCase(),
          CUSTOMER_PHONE: customerPhone,
          WHATSAPP_NUMBER: customerPhone,
          CUSTOMER_CATEGORY: currentCategory,
          CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
          CUSTOMER_PHONE_NUMBERS: phoneNumbers,
          FIVE_GALLON_BOTTLE: { DEPOSIT: depositBottle, FACILITY: facilityBottle, TOTAL_PRICE: agreementTotalFiveGallonPrice, TOTAL_COUNT: totalCount, DEPOSIT_PRICE: btlDepositPrice, FACILITY_PRICE: customerPrice },
          EMAIL: `user${i}@example.com`,
          BACHELOR: i % 2 === 0 ? "YES" : "NO",
          SECTION: assignedSection,
          SEARCHABLE_FIELD: searchableField,
          CUSTOMER_CODE: customerCode,
          EXISTING_CUSTOMER: "NO",
          SAME_AS_MOBILE: i % 2 === 0 ? "YES" : "NO",
          DND_STATUS: i % 2 === 0 ? "YES" : "NO",
          CUSTOMER_TAX_CATEGORY: taxCategory,

          DSR_BOTTLES: dsrBottle,
          LOCATION: location,
          LOCATION_LOWERCASE: location.toLowerCase(),
          LOCATION_ID: locationIdMap[`${location.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`] || "",
          REQUIRED_BOTTLES: dsrBottle,
          FLOOR: floor,
          NAME_SEARCH: finalCustomerName.toLowerCase(),

          ROOM_NUMBER: room,
          SORT_NUMBER: sortNumber,
          EXISTING_CUSTOMER: "YES",

          // ⭐ Building data from map
          ROUTE_NUMBER: currentBuilding.ROUTE_NUMBER,
          ROUTE_ID: routeId,
          REGION: currentBuilding.REGION,
          REGION_LOWERCASE: currentBuilding.REGION_LOWERCASE,
          REGION_ID: currentBuilding.REGION_ID,
          BUILDING_ID: currentBuilding.BUILDING_ID,
          BUILDING_NUMBER: currentBuilding.BUILDING_NUMBER,
          BUILDING_NAME: currentBuilding.BUILDING_NAME,
          BUILDING_NAME_LOWERCASE: currentBuilding.BUILDING_NAME_LOWERCASE,
          STREET_NAME: currentBuilding.STREET_NAME,
          STREET: currentBuilding.STREET_NAME,

          SECTION: currentBuilding.SECTION,

          // ⭐ Staff reference
          ADDED_BY_ID: addedById || '',

          FOLLOWUP_STATUS: "NOT_VIEWED",
          // RECENTLY_ADDED: "YES", 
          VACATION_STATUS: "NO",
          CUSTOMER_STATUS: customerStatus,
          CUSTOMER_PRICE: customerPrice,
          REMARKS: i % 3 === 0 ? "Existing customer" : "New customer",
          ///for day
          DELIVERY_DAY: deliveryDay,
          DELIVERY_DAY_LOWERCASE: deliveryDay.map(d => d.toLowerCase()),



          INACTIVE_DATE: inactiveDate,
          PRODUCTS: productsMap,
          PET_BOTTLE_PRODUCTS: petBottleProductsMap, // Use parsed PET products
          LOOP_TYPE: "EXCEL",
          LOOP_NUMBER: 86,
          TOTAL_FIVE_GALLON_PRICE: totalFacilityPrice,
          CREDIT_CUSTOMER: creditCustomerForThisRow,
          APPROVED_CREDIT_CUSTOMER: approvedCreditForThisRow,
          CREDIT_CUSTOMER_STATUS: creditCustomerStatusForThisRow
        };

        if (focBottles > 0) { excelData["APPROVED_FOC_BOTTLES"] = focBottles; excelData["NUMBER_OF_FOC_BOTTLES"] = focBottles; excelData["FOC_STATUS"] = "APPROVED"; }
        if (mFocBottles > 0) { excelData["APPROVED_MARKETING_FOC_BOTTLES"] = mFocBottles; excelData["NUMBER_OF_MARKETING_FOC_BOTTLES"] = mFocBottles; excelData["MARKETING_FOC_STATUS"] = "APPROVED"; }

        // -------------------------------------------------------------------------
        // salesMap (base)
        // -------------------------------------------------------------------------
        const customerNewId = "CT" + (Date.now() + i);
        const couponMap = {};
        let salesMap = {
          FILLED_FIVE_GALLON_BOTTLE: totalCount,
          FIVE_GALLON_BOTTLE: { DEPOSIT: depositBottle, FACILITY: facilityBottle, TOTAL_PRICE: agreementTotalFiveGallonPrice, TOTAL_COUNT: totalCount, DEPOSIT_PRICE: btlDepositPrice, FACILITY_PRICE: customerPrice, },
          PRODUCTS: productsMap,
          PET_BOTTLE_PRODUCTS: petBottleProductsMap, // Use parsed PET products
          COUPON_DATA: couponMap, CASH: 0.0, CREDIT: 0.0, CARD: 0.0, COUPON: 0.0,
          CREDIT_CUSTOMER: creditCustomerForThisRow, APPROVED_CREDIT_CUSTOMER: approvedCreditForThisRow, CREDIT_CUSTOMER_STATUS: creditCustomerStatusForThisRow
        };

        if (focBottles > 0) {
          salesMap["APPROVED_FOC_BOTTLES"] = focBottles;
          salesMap["NUMBER_OF_FOC_BOTTLES"] = focBottles;
          salesMap["FOC_STATUS"] = "APPROVED";
        }
        if (mFocBottles > 0) {
          salesMap["APPROVED_MARKETING_FOC_BOTTLES"] = mFocBottles;
          salesMap["NUMBER_OF_MARKETING_FOC_BOTTLES"] = mFocBottles;
          salesMap["MARKETING_FOC_STATUS"] = "APPROVED";
        }


        salesMap = {
          ...salesMap,
          BILL_ID: `${route}_${customerNewId}`,
          DSR_BOTTLES: totalCount,
          LAST_SERVICE_QUANTITY: totalCount,
          LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),
          RETURN_BOTTLES: 0,
          NUMBER_OF_COUPONS: 0,
          TOTAL_FIVE_GALLON_BOTTLE_PRICE: totalFacilityPrice,
          CUSTOMER_ID: customerNewId,
          CUSTOMER_PHONE: customerPhone,
          CUSTOMER_NAME: finalCustomerName,
          CUSTOMER_CODE: customerCode,
          CUSTOMER_CATEGORY: currentCategory,
          CUSTOMER_CATEGORY_LOWERCASE: currentCategory.toLowerCase(),
          CUSTOMER_TAX_CATEGORY: taxCategory,
          LOCATION: location,
          LOCATION_LOWERCASE: location.toLowerCase(),
          LOCATION_ID: locationIdMap[`${location.toLowerCase().replace(/\s+/g, '')}_${regionId}_${routeId}`] || "",
          FLOOR: floor,
          ROOM_NUMBER: room,
          SORT_NUMBER: sortNumber,
          CUSTOMER_PRICE: customerPrice,
          // ⭐ Building data from map
          ROUTE_NUMBER: currentBuilding.ROUTE_NUMBER,
          REGION: currentBuilding.REGION,
          REGION_LOWERCASE: currentBuilding.REGION_LOWERCASE,
          REGION_ID: currentBuilding.REGION_ID,
          BUILDING_ID: currentBuilding.BUILDING_ID,
          BUILDING_NUMBER: currentBuilding.BUILDING_NUMBER,
          BUILDING_NAME: currentBuilding.BUILDING_NAME,
          BUILDING_NAME_LOWERCASE: currentBuilding.BUILDING_NAME_LOWERCASE,
          STREET_NAME: currentBuilding.STREET_NAME,
          STREET: currentBuilding.STREET_NAME,
          SECTION: currentBuilding.SECTION,
          // ⭐ Staff reference
          ADDED_BY_ID: addedById || '',
          ADDED_DATE: yesterdayTs,
          ADDED_BY_DATE: formatDateToString(yesterday),
          ADDED_DATE_MILLIS: yesterdayMillis,
          ADDED_BY_DATE_MILLIS: yesterdayMillis,
          GRAND_TOTAL: 0,
          TOTAL_PRICE: 0,
          AGREEMENT_TYPE: "NEW",
          AGREEMENT_ID: `Nw${customerNewId}`,
          STATUS: "COMPLETED",
          BILL_TYPE: "SALE",
          INACTIVE_DATE: inactiveDate
        };

        // -------------------------------------------------------------------------
        // Firestore Writes (batch)
        // -------------------------------------------------------------------------
        const customerRef = db.collection("CUSTOMERS").doc(excelData.CUSTOMER_ID);
        const agreementRef = db.collection("SERVICE_AGREEMENTS").doc(`Nw${customerNewId}`);

        batch.set(customerRef, excelData);
        batch.set(agreementRef, salesMap);

        operationCount += 2;
        processedRecords++;

        if (operationCount >= BATCH_SIZE) {
          await batch.commit();
          console.log(`Batch committed: ${operationCount / 2} customers. Total Processed so far: ${processedRecords}`);
          batch = db.batch();
          operationCount = 0;
        }

        console.log(`Prepared customer #${i}: ${finalCustomerName}`);

      } catch (error) {
        const customerNameForError = typeof finalCustomerName !== 'undefined' ? finalCustomerName : 'Unknown';
        console.error(`CRITICAL ERROR PROCESSING RECORD #${i} (${customerNameForError}):`, error.message);
        console.error(`Error stack:`, error.stack);
        errorRecords.push(i);
      }
    }

    // Commit any remaining records (0-10)
    if (operationCount > 0) {
      await batch.commit();
      console.log(`Final batch committed: ${operationCount / 2} customers.`);
    }

    // ⭐ BUILDING SUMMARY (printed at the end)
    console.log("\n" + "=".repeat(60));
    console.log("🏢 BUILDING IMPORT SUMMARY");
    console.log("=".repeat(60));
    console.log(`📊 Total buildings collected from Excel: ${totalBuildingsCollected}`);
    console.log(`📊 Total buildings processed: ${totalBuildingsProcessed}`);
    console.log(`📊 Total buildings committed to Firestore: ${totalBuildingsCommitted}`);

    if (totalBuildingsCollected === 0) {
      console.log(`\n⚠️  WARNING: No buildings were found!`);
      console.log(`\n🔍 DIAGNOSTIC INFO:`);

      // Check first row for column existence
      if (sheetData.length > 0) {
        const firstRow = sheetData[0];
        const allColumns = Object.keys(firstRow);
        const buildingCols = allColumns.filter(k => k.toUpperCase().includes('BUILD'));
        const bldCols = allColumns.filter(k => k.toUpperCase().includes('BLD'));

        console.log(`   📋 Total columns in Excel: ${allColumns.length}`);
        console.log(`   📋 Columns containing "BUILD": ${buildingCols.length > 0 ? buildingCols.join(', ') : 'NONE FOUND'}`);
        console.log(`   📋 Columns containing "BLD": ${bldCols.length > 0 ? bldCols.join(', ') : 'NONE FOUND'}`);
        console.log(`   📋 Looking for exact columns: "BUILDING" and "BLD.NO"`);
        console.log(`   📋 BUILDING column exists: ${firstRow.hasOwnProperty('BUILDING') ? 'YES ✅' : 'NO ❌'}`);
        console.log(`   📋 BLD.NO column exists: ${firstRow.hasOwnProperty('BLD.NO') ? 'YES ✅' : 'NO ❌'}`);

        console.log("📋 ALL Column Headers:");
        allColumns.forEach((col, idx) => {
          console.log(`   ${idx + 1}. "${col}" = "${sheetData[0][col]}"`);
        });
        // Check first 10 rows for data
        let rowsWithData = 0;
        let rowsEmpty = 0;
        for (let i = 0; i < Math.min(10, sheetData.length); i++) {
          const row = sheetData[i];
          const bName = (row['BUILDING'] || '').toString().trim();
          const bNo = (row['BLD.NO'] || '').toString().trim();
          if (bName || bNo) {
            rowsWithData++;
            if (rowsWithData <= 3) {
              console.log(`   📝 Row ${i + 1} has data: BUILDING="${bName}", BLD.NO="${bNo}"`);
            }
          } else {
            rowsEmpty++;
          }
        }
        console.log(`   📊 Sample (first 10 rows): ${rowsWithData} with data, ${rowsEmpty} empty`);
      }

      console.log(`\n💡 SOLUTIONS:`);
      console.log(`   1. Verify Excel has columns named exactly "BUILDING" and "BLD.NO"`);
      console.log(`   2. Check if these columns have data (not empty)`);
      console.log(`   3. If BUILDING is empty, BLD.NO will be used as building name`);
      console.log(`   4. If both are empty, no building will be added for that row`);
    } else if (totalBuildingsCollected !== totalBuildingsCommitted) {
      console.log(`⚠️  WARNING: Mismatch! Collected: ${totalBuildingsCollected}, Committed: ${totalBuildingsCommitted}`);
    } else {
      console.log(`✅ All ${totalBuildingsCollected} buildings successfully added to BUILDINGS collection`);
    }
    console.log("=".repeat(60));

    console.log("\n--- IMPORT SUMMARY ---");
    console.log(`Total rows read from Excel: ${sheetData.length}. Maximum set to: ${MAX_RECORDS}`);
    console.log(`Total records SUCCESSFULLY prepared for DB: ${processedRecords}`);
    console.log(`Total records SKIPPED (only for truly invalid data): ${skippedRecords}`);
    console.log(`Total records FAILED due to a script error: ${errorRecords.length}`);
    console.log("------------------------");
    console.log("All data import process finished.");
    console.log(routeNumber, regionName, routeId);


  } catch (error) {
    console.error("FATAL Error during import process (Outside loop):", error.message);
    console.error(error.stack);
  }
}

function generateTrigrams(name, phone, buildingName, mainRoad, whatsappNumber, streetName, region, locationName, email, customerCode = '') {
  const keywords = [];

  const lowerCaseName = name.toLowerCase();
  for (let i = 1; i <= lowerCaseName.length; i++) {
    keywords.push(lowerCaseName.substring(0, i));
  }

  const email1 = email.toLowerCase();
  for (let i = 1; i <= email1.length; i++) {
    keywords.push(email1.substring(0, i));
  }

  const buildingName1 = buildingName.toLowerCase();
  for (let i = 1; i <= buildingName1.length; i++) {
    keywords.push(buildingName1.substring(0, i));
  }

  const mainRoad1 = mainRoad.toLowerCase();
  for (let i = 1; i <= mainRoad1.length; i++) {
    keywords.push(mainRoad1.substring(0, i));
  }

  const streetName1 = streetName.toLowerCase();
  for (let i = 1; i <= streetName1.length; i++) {
    keywords.push(streetName1.substring(0, i));
  }

  const region1 = region.toLowerCase();
  for (let i = 1; i <= region1.length; i++) {
    keywords.push(region1.substring(0, i));
  }

  const locationName1 = locationName.toLowerCase();
  for (let i = 1; i <= locationName1.length; i++) {
    keywords.push(locationName1.substring(0, i));
  }

  for (let i = 1; i <= phone.length; i++) {
    keywords.push(phone.substring(0, i));
  }

  for (let i = 1; i <= whatsappNumber.length; i++) {
    keywords.push(whatsappNumber.substring(0, i));
  }

  if (customerCode) {
    const lowerCode = customerCode.toLowerCase();
    for (let i = 1; i <= lowerCode.length; i++) {
      keywords.push(lowerCode.substring(0, i));
    }
  }

  console.log(keywords);
  console.log("keywords");
  return keywords;
}

// importAllRoutesFromFirebase();


// Call the function with required parameters:
// importCustomerData(regionId, regionName, routeNumber, routeId, section, streetName)
// Example:
/////////////////////////////////////////////////////////////////////
// 
// importCustomerData('1739871714485000', 'Dubai', '427', 'Route1775822981694', 'Section A', 'Main Street');
importCustomerData('1739871723728000', 'Abu Dhabi', '125', 'Route1778159369928', 'Section A', 'Main Street');
// importCustomerData('1739871714485000', 'Dubai', '411', 'Route1778482003945', 'Section A', 'Main Street');
// 

// const targetCustomer = {
//   ADDED_BY_ID: "",
//   ADDED_DATE_MILLIS: 1779462032696,
//   APPROVED_CREDIT_CUSTOMER: "NO",
//   BACHELOR: "YES",
//   BUILDING_ID: "1779461679966216",
//   BUILDING_NAME: "Al Bazam Gharbi St",
//   BUILDING_NUMBER: "VL 08",
//   CREDIT_CUSTOMER: "NO",
//   CREDIT_CUSTOMER_STATUS: "PENDING",
//   CUSTOMER_CATEGORY: "Residence Customer",
//   CUSTOMER_CODE: "K15750",
//   CUSTOMER_ID: "CT1779462036324",
//   CUSTOMER_NAME: "Abdul Saif",
//   CUSTOMER_PHONE: "0556668461",
//   CUSTOMER_PRICE: 6,
//   CUSTOMER_STATUS: "ACTIVE",
//   CUSTOMER_TAX_CATEGORY: "INCLUDING",
//   DELIVERY_DAY: ["Thursday"],
//   DELIVERY_DAY_LOWERCASE: ["thursday"],
//   DND_STATUS: "YES",
//   DSR_BOTTLES: 4,
//   EMAIL: "user3628@example.com",
//   EXISTING_CUSTOMER: "YES",
//   FIVE_GALLON_BOTTLE: {
//     DEPOSIT: 0,
//     DEPOSIT_PRICE: 20,
//     FACILITY: 4,
//     FACILITY_PRICE: 6,
//     TOTAL_COUNT: 4,
//     TOTAL_PRICE: 24
//   },
//   FLOOR: "G",
//   FOLLOWUP_STATUS: "NOT_VIEWED",
//   INACTIVE_DATE: "",
//   LOCATION: "Opp Al Dhaher st",
//   LOCATION_ID: "L1779461680998499",
//   LOOP_NUMBER: 86,
//   LOOP_NUMBER_NEW: 1,
//   LOOP_TYPE: "EXCEL",
//   PET_BOTTLE_PRODUCTS: {},
//   PRODUCTS: {},
//   REGION: "Al Ain",
//   REGION_ID: "1739871736669000",
//   REMARKS: "New customer",
//   REQUIRED_BOTTLES: 4,
//   ROOM_NUMBER: "HOME",
//   ROUTE_ID: "Route1775327380073",
//   ROUTE_NUMBER: "307",
//   SAME_AS_MOBILE: "YES",
//   SECTION: "Section A",
//   SORT_NUMBER: 3628,
//   STREET: "Main Street",
//   STREET_NAME: "Main Street",
//   VACATION_STATUS: "NO"
// };

// // Execute the insertion
// createAgreementFromCustomer(targetCustomer)
//   .then((id) => console.log("Insertion finished successfully! ID:", id))
//   .catch((err) => console.error("Error during insertion:", err));


// /**
// * Creates and writes a new service agreement in the 'SERVICE_AGREEMENTS' collection
// * using fields extracted from a customer document.
// * 
// * @param {Object} customer - The CUSTOMERS document data object
// * @returns {Promise<string>} The generated agreement document ID
// */
// async function createAgreementFromCustomer(customer) {
//   if (!customer || !customer.CUSTOMER_ID) {
//     throw new Error("Invalid customer data: CUSTOMER_ID is required.");
//   }

//   const customerId = customer.CUSTOMER_ID;
//   const agreementId = `Nw${customerId}`;
//   const route = customer.ROUTE_NUMBER || "";

//   // Extract 5-Gallon Bottle details
//   const fiveGallon = customer.FIVE_GALLON_BOTTLE || {};
//   const deposit = parseInt(fiveGallon.DEPOSIT || 0, 10);
//   const facility = parseInt(fiveGallon.FACILITY || 0, 10);
//   const totalCount = deposit + facility;

//   const depositPrice = parseFloat(fiveGallon.DEPOSIT_PRICE || 20);
//   const facilityPrice = parseFloat(fiveGallon.FACILITY_PRICE || customer.CUSTOMER_PRICE || 6.5);
//   const totalFiveGallonPrice = facility * facilityPrice;

//   // Build the Service Agreement payload
//   const salesMap = {
//     // 1. Core Bottle Quantities
//     FILLED_FIVE_GALLON_BOTTLE: totalCount,
//     FIVE_GALLON_BOTTLE: {
//       DEPOSIT: deposit,
//       FACILITY: facility,
//       TOTAL_PRICE: (deposit * depositPrice) + (facility * facilityPrice),
//       TOTAL_COUNT: totalCount,
//       DEPOSIT_PRICE: depositPrice,
//       FACILITY_PRICE: facilityPrice,
//     },
//     PRODUCTS: customer.PRODUCTS || {},
//     PET_BOTTLE_PRODUCTS: customer.PET_BOTTLE_PRODUCTS || {},
//     COUPON_DATA: {},
//     CASH: 0.0,
//     CREDIT: 0.0,
//     CARD: 0.0,
//     COUPON: 0.0,
//     GRAND_TOTAL: 0.0,
//     TOTAL_PRICE: 0.0,
//     TOTAL_FIVE_GALLON_BOTTLE_PRICE: totalFiveGallonPrice,

//     // 2. Billing & IDs
//     BILL_ID: `${route}_${customerId}`,
//     AGREEMENT_ID: agreementId,
//     AGREEMENT_TYPE: "NEW",
//     STATUS: "COMPLETED",
//     BILL_TYPE: "SALE",

//     // 3. Customer Information
//     CUSTOMER_ID: customerId,
//     CUSTOMER_PHONE: customer.CUSTOMER_PHONE || "",
//     CUSTOMER_NAME: customer.CUSTOMER_NAME || "",
//     CUSTOMER_CODE: customer.CUSTOMER_CODE || "",
//     CUSTOMER_CATEGORY: customer.CUSTOMER_CATEGORY || "Residence Customer",
//     CUSTOMER_CATEGORY_LOWERCASE: (customer.CUSTOMER_CATEGORY || "Residence Customer").toLowerCase(),
//     CUSTOMER_TAX_CATEGORY: customer.CUSTOMER_TAX_CATEGORY || "INCLUDING",
//     CUSTOMER_PRICE: facilityPrice,

//     // 4. Credit Settings
//     CREDIT_CUSTOMER: customer.CREDIT_CUSTOMER || "NO",
//     APPROVED_CREDIT_CUSTOMER: customer.APPROVED_CREDIT_CUSTOMER || "NO",
//     CREDIT_CUSTOMER_STATUS: customer.CREDIT_CUSTOMER_STATUS || "PENDING",

//     // 5. Schedules
//     DELIVERY_DAY: customer.DELIVERY_DAY || [],
//     DELIVERY_DAY_LOWERCASE: customer.DELIVERY_DAY_LOWERCASE || [],

//     // 6. Address / Navigation Meta
//     LOCATION: customer.LOCATION || "",
//     LOCATION_LOWERCASE: (customer.LOCATION || "").toLowerCase(),
//     LOCATION_ID: customer.LOCATION_ID || "",
//     FLOOR: customer.FLOOR || "",
//     ROOM_NUMBER: customer.ROOM_NUMBER || "",
//     SORT_NUMBER: parseInt(customer.SORT_NUMBER || 0, 10),

//     // 7. Route and Geographic Details
//     ROUTE_NUMBER: route,
//     ROUTE_ID: customer.ROUTE_ID || "",
//     REGION: customer.REGION || "",
//     REGION_LOWERCASE: (customer.REGION || "").toLowerCase(),
//     REGION_ID: customer.REGION_ID || "",
//     BUILDING_ID: customer.BUILDING_ID || "",
//     BUILDING_NUMBER: customer.BUILDING_NUMBER || "",
//     BUILDING_NAME: customer.BUILDING_NAME || "",
//     BUILDING_NAME_LOWERCASE: (customer.BUILDING_NAME || "").toLowerCase(),
//     STREET_NAME: customer.STREET_NAME || customer.STREET || "",
//     STREET: customer.STREET || customer.STREET_NAME || "",
//     SECTION: customer.SECTION || "Section A",

//     // 8. FOC / Marketing FOC (Free of cost)
//     ...(customer.APPROVED_FOC_BOTTLES > 0 && {
//       APPROVED_FOC_BOTTLES: customer.APPROVED_FOC_BOTTLES,
//       NUMBER_OF_FOC_BOTTLES: customer.NUMBER_OF_FOC_BOTTLES,
//       FOC_STATUS: customer.FOC_STATUS || "APPROVED"
//     }),
//     ...(customer.APPROVED_MARKETING_FOC_BOTTLES > 0 && {
//       APPROVED_MARKETING_FOC_BOTTLES: customer.APPROVED_MARKETING_FOC_BOTTLES,
//       NUMBER_OF_MARKETING_FOC_BOTTLES: customer.NUMBER_OF_MARKETING_FOC_BOTTLES,
//       MARKETING_FOC_STATUS: customer.MARKETING_FOC_STATUS || "APPROVED"
//     }),

//     // 9. Delivery Details
//     DSR_BOTTLES: totalCount,
//     LAST_SERVICE_QUANTITY: totalCount,
//     RETURN_BOTTLES: 0,
//     NUMBER_OF_COUPONS: 0,

//     // 10. Audit Timestamps
//     ADDED_BY_ID: customer.ADDED_BY_ID || "",
//     ADDED_DATE: customer.ADDED_DATE_MILLIS
//       ? admin.firestore.Timestamp.fromMillis(customer.ADDED_DATE_MILLIS)
//       : admin.firestore.FieldValue.serverTimestamp(),
//     ADDED_BY_DATE: customer.ADDED_DATE_MILLIS
//       ? admin.firestore.Timestamp.fromMillis(customer.ADDED_DATE_MILLIS)
//       : admin.firestore.FieldValue.serverTimestamp(),
//     ADDED_DATE_MILLIS: customer.ADDED_DATE_MILLIS || Date.now(),
//     ADDED_BY_DATE_MILLIS: customer.ADDED_DATE_MILLIS || Date.now(),
//     LAST_SERVICE_DATE: admin.firestore.FieldValue.serverTimestamp(),
//     INACTIVE_DATE: customer.INACTIVE_DATE || ""
//   };

//   // Write directly to the SERVICE_AGREEMENTS collection
//   await db.collection("SERVICE_AGREEMENTS").doc(agreementId).set(salesMap);
//   console.log(`✅ Service Agreement created: ${agreementId} for customer ${customer.CUSTOMER_NAME}`);

//   return agreementId;
// }


// scanAllDocuments();
async function scanAllDocuments() {
  console.log("======================================================================");
  console.log("🔍 Scanning CUSTOMER_CARE_LOGS for ALL potentially crashing fields...");
  console.log("======================================================================\n");
  try {
    const snapshot = await db.collection("CUSTOMER_CARE_LOGS").get();
    let malformedCount = 0;
    let totalCount = 0;
    snapshot.forEach(doc => {
      totalCount++;
      const data = doc.data();
      const issues = [];
      // 1. Check CUSTOMER_PHONE
      if (data.CUSTOMER_PHONE === undefined || data.CUSTOMER_PHONE === null) {
        issues.push("Missing or null 'CUSTOMER_PHONE'");
      }
      // 2. Check REJECTION_REMARK (Could crash the old Branch Manager code)
      if (data.REJECTION_REMARK === undefined || data.REJECTION_REMARK === null) {
        issues.push("Missing or null 'REJECTION_REMARK' (will crash old branch manager code)");
      }
      // 3. Check DSR_BOTTLES type (Must be an integer/number if present, or will cause cast errors)
      if (data.DSR_BOTTLES !== undefined && data.DSR_BOTTLES !== null && typeof data.DSR_BOTTLES !== 'number') {
        issues.push(`'DSR_BOTTLES' is not a number (is currently a ${typeof data.DSR_BOTTLES}: "${data.DSR_BOTTLES}")`);
      }
      // 4. Check ADDED_BY_DSR type
      if (data.ADDED_BY_DSR !== undefined && data.ADDED_BY_DSR !== null && typeof data.ADDED_BY_DSR !== 'number') {
        issues.push(`'ADDED_BY_DSR' is not a number (is currently a ${typeof data.ADDED_BY_DSR}: "${data.ADDED_BY_DSR}")`);
      }
      // 5. Check COMPLAINT_STATUS
      if (data.COMPLAINT_STATUS === undefined || data.COMPLAINT_STATUS === null) {
        issues.push("Missing or null 'COMPLAINT_STATUS'");
      }
      // 6. Check ORDERED_PRODUCTS type (Could cause List/Map cast error if it is an array [] instead of a map {})
      if (data.ORDERED_PRODUCTS !== undefined && data.ORDERED_PRODUCTS !== null) {
        if (Array.isArray(data.ORDERED_PRODUCTS)) {
          issues.push("'ORDERED_PRODUCTS' is an Array [] instead of a Map {}");
        }
      }
      // If we found any potential crash-causers, log the document info
      if (issues.length > 0) {
        console.log(`❌ Document ID: ${doc.id}`);
        console.log(`   Customer Name: ${data.CUSTOMER_NAME || 'Unknown'}`);
        console.log(`   Issues found:`);
        issues.forEach(issue => console.log(`     • ${issue}`));
        console.log("----------------------------------------------------------------------");
        malformedCount++;
      }
    });
    console.log(`\nScan finished.`);
    console.log(`Total documents scanned: ${totalCount}`);
    console.log(`Documents with potential issues: ${malformedCount}`);
  } catch (error) {
    console.error("Error executing scanner query:", error);
    console.log("\n💡 Tip: Make sure you are logged in to your Google Account on this machine.");
    console.log("Run: gcloud auth application-default login");
  }
}
// updateCustomersDepositPrice();
// async function importAllRoutesFromFirebase() {
//   try {
//     console.log("🚀 Fetching all routes from ROUTES collection...");

//     const routesSnapshot = await db.collection('ROUTES').get();

//     if (routesSnapshot.empty) {
//       console.log("❌ No routes found in ROUTES collection.");
//       return;
//     }


//     const routes = [];
//     routesSnapshot.forEach(doc => {
//       const data = doc.data();
//       routes.push({
//         ROUTE_NO: data.ROUTE_NO,
//         ROUTE_ID: data.ROUTE_ID,
//         REGION_NAME: data.REGION_NAME,
//         REGION_ID: data.REGION_ID,
//       });
//     });

//     console.log(`✅ Found ${routes.length} routes. Starting import loop...\n`);

//     for (let idx = 0; idx < routes.length; idx++) {
//       const route = routes[idx];

//       console.log(`\n${"=".repeat(60)}`);
//       console.log(`📦 Processing Route ${idx + 1} of ${routes.length}`);
//       console.log(`   ROUTE_NO   : ${route.ROUTE_NO}`);
//       console.log(`   ROUTE_ID   : ${route.ROUTE_ID}`);
//       console.log(`   REGION_NAME: ${route.REGION_NAME}`);
//       console.log(`   REGION_ID  : ${route.REGION_ID}`);
//       console.log(`${"=".repeat(60)}`);

//       await importCustomerData(
//         route.REGION_ID,    // regionId
//         route.REGION_NAME,  // regionName
//         route.ROUTE_NO,     // routeNumber
//         route.ROUTE_ID,     // routeId
//         "Section A",        // section (default)
//         ""                  // streetName (default)
//       );

//       console.log(`✅ Route ${route.ROUTE_NO} import DONE.\n`);
//     }

//     console.log("\n🎉 ALL ROUTES IMPORT COMPLETED!");

//   } catch (error) {
//     console.error("❌ FATAL ERROR in importAllRoutesFromFirebase:", error.message);
//     console.error(error.stack);
//   }
// }

// ▶️ Run this instead of importCustomerData() directly
// importCustomerData('1756891204994000', 'Test Region', '8086', 'Route1756891259864', 'Section A', 'Main Street');
// importPetBottlesCustomers('1739871723728000', 'Abu Dhabi', '160', 'Route1776955661171', 'Section A', 'Main Street');


// addOrderByIdToPhoneOrders();
async function addOrderByIdToPhoneOrders() {
  try {

    console.log("STARTED ADDING ORDER_BY_ID");

    // TODAY START
    const now = new Date();

    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0
    );

    const todayEnd = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59
    );

    // FETCH TODAY PHONE ORDERS
    const phoneOrdersSnapshot = await db
      .collection("PHONE_ORDERS")
      .where("ADDED_DATE", ">=", todayStart)
      .where("ADDED_DATE", "<=", todayEnd)
      .get();

    console.log(
      "TOTAL TODAY PHONE ORDERS :",
      phoneOrdersSnapshot.docs.length
    );

    for (const orderDoc of phoneOrdersSnapshot.docs) {

      try {

        const orderData = orderDoc.data();

        const assignedRoute =
          (orderData.ASSIGNED_ROUTE || "").trim();

        console.log("=================================");
        console.log("ORDER DOC ID :", orderDoc.id);
        console.log("ASSIGNED ROUTE :", assignedRoute);

        // SKIP EMPTY ROUTE
        if (!assignedRoute) {
          console.log("ROUTE EMPTY");
          continue;
        }

        // FETCH STAFF
        const staffSnapshot = await db
          .collection("STAFF_DETAILS")
          .where("STAFF_ROUTE", "array-contains", assignedRoute)
          // .where("STATUS", "==", "ACTIVE")
          .where("STAFF_JOB_ROLE", "==", "Salesman")
          .limit(1)
          .get();

        if (!staffSnapshot.empty) {

          const staffData = staffSnapshot.docs[0].data();

          const staffId =
            (staffData.STAFF_ID || "").trim();

          const staffName =
            (staffData.STAFF_NAME || "").trim();

          console.log("STAFF FOUND :", staffName);

          // UPDATE PHONE ORDER
          await db
            .collection("PHONE_ORDERS")
            .doc(orderDoc.id)
            .update({
              ORDER_BY_ID: staffId,
              // ORDER_BY_NAME: staffName,
            });

          console.log("UPDATED :", orderDoc.id);

        } else {

          console.log(
            "NO SALESMAN FOUND FOR ROUTE :",
            assignedRoute
          );
        }

      } catch (e) {

        console.log("SINGLE DOC ERROR :", e);

      }
    }

    console.log("COMPLETED");

  } catch (e) {

    console.log("MAIN ERROR :", e);

  }
}
/////////////////////////////////////////////////////////////////////

// importPetBottlesCustomers('1757318619480000', 'Al Barsha', '9048', 'Route1757319805607', 'Section A', 'Main Street');
/////////////////////////////////////////////////////////////////////*

// addCustomerCareUsers();


// async function addCustomerCareUsers() {
//   try {

//     const baseDoc = await db
//       .collection("STAFF_DETAILS")
//       .doc("1758778082303")
//       .get();

//     if (!baseDoc.exists) {
//       console.log("Base document not found");
//       return;
//     }

//     const baseData = baseDoc.data();

//     for (let i = 1; i <= 4; i++) {

//       const newDocId = (Date.now() + i).toString();

//       // clone all existing fields
//       let newData = {
//         ...baseData,
//       };

//       // change only needed fields
//       newData.STAFF_ID = newDocId;
//       newData.STAFF_NAME = `customercare ${i}`;
//       newData.STAFF_EMPLOYEE_ID = `1235455${i}`;
//       newData.PHONE_NUMBER = `901232123${i}`;

//       // optional
//       newData.ADDED_TIME = new Date();
//       newData.ACTIVE_DATE = new Date();

//       await db
//         .collection("STAFF_DETAILS")
//         .doc(newDocId)
//         .set(newData);

//       console.log(`Created customercare ${i}`);
//     }

//     console.log("All customer care users created successfully");

//   } catch (error) {
//     console.log("Error:", error);
//   }
// }

// importCustomerData();


// async function importPetBottlesCustomers(regionId, regionName, routeNumber, routeId, section, streetName) {
//   try {
//     const excelFilePath = path.resolve('C:/Users/asifm/Downloads/PET BOTTLE ROUTE  DATA SHEET( ROUTE 160) AUH MODIF.xlsx');
//     const workbook = XLSX.readFile(excelFilePath);
//     const sheetName = workbook.SheetNames[0];
//     const sheet = workbook.Sheets[sheetName];

//     // Read starting from row 1 (contains headers)
//     const sheetData = XLSX.utils.sheet_to_json(sheet, {
//       defval: '',
//       range: 0
//     });

//     console.log(`📊 Total rows found: ${sheetData.length}`);

//     // ⭐ PRINT HEADINGS
//     if (sheetData.length > 0) {
//       const headers = Object.keys(sheetData[0]);
//       console.log("\n" + "=".repeat(30));
//       console.log("📋 EXCEL COLUMN HEADINGS:");
//       headers.forEach((h, i) => console.log(`${i + 1}. ${h}`));
//       console.log("=".repeat(30) + "\n");
//     }

//     // Filter valid rows - rows that have customer name
//     const validRows = sheetData.filter(row => {
//       const customerName = (row['CUST.NAME'] || row['Customer Name'] || row['__EMPTY_1'] || row[Object.keys(row)[1]] || '').toString().trim();
//       return customerName !== '';
//     });
//     console.log(`✅ Valid rows after filtering: ${validRows.length}`);

//     let batch = db.batch();
//     let count = 0;

//     const PET_PRODUCT_MAP = {
//       '1500 (6 pcs)': { NAME: '1500ml (6 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364328864' },
//       '500 ( 12 pcs)': { NAME: '500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364450306' },
//       '330 (12 pcs)': { NAME: '330ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364675893' },
//       '1500 (12 pcs)': { NAME: '1500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364394280' },
//       '500(24 pcs)': { NAME: '500ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364522942' },
//       '330(24 pcs)': { NAME: '330ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756365900874' },
//       '200 (30 pcs)': { NAME: '30x200ml', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756366044032' },
//       '4 Gallon Bottle': { NAME: '4 Gallon Bottle', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820112305' },
//       'Tissue (5pcs)': { NAME: 'Tissue (5pcs)', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820280804' }
//     };

//     // ⭐ DEBUG: Log row keys for first row to verify headers
//     if (validRows.length > 0) {
//         console.log("📋 Row Column Headers:", Object.keys(validRows[0]));
//     }

//     for (let i = 0; i < validRows.length; i++) {
//         const row = validRows[i];
//         const rowKeys = Object.keys(row);

//         // Extract data using headers from screenshot
//         const customerName = (row['CUST.NAME'] || row['Customer Name'] || row['__EMPTY_1'] || row[rowKeys[1]] || '').toString().trim();
//         const customerPhone = (row['MOBILE 1'] || row['Mobile'] || row['__EMPTY_2'] || row[rowKeys[2]] || '').toString().trim();
//         const location = (row['LOCAT.'] || row['Location'] || row['__EMPTY_3'] || row[rowKeys[3]] || '').toString().trim();
//         const buildingNumber = (row['BLD.NO'] || row['Bldg No'] || row['__EMPTY_4'] || row[rowKeys[4]] || '').toString().trim();
//         const buildingName = (row['BUILDING'] || row['Bldg Name'] || row['__EMPTY_5'] || row[rowKeys[5]] || '').toString().trim();
//         const floor = (row['FLR'] || '').toString().trim();
//         const roomNumber = (row['ROO'] || '').toString().trim();
//         const customerCategory = (row['CUST- CATEGORY'] || 'Residence Customer').toString().trim();
//         // const excelRoute = (row['ROUTE'] || '').toString().trim();
//         const salesmanName = (row['SAL.EXE'] || 'al salesMan').toString().trim();

//         const rate = Number(row['Rate'] || row['__EMPTY_6'] || row[rowKeys[6]]) || 0;

//         const timestamp = new Date().valueOf() + i;
//         const customerIdPrefix = "CT" + timestamp;
//         const nowTs = admin.firestore.FieldValue.serverTimestamp();
//         const nowMillis = new Date().valueOf();

//         // Build PRODUCTS map from the PET columns (Price and FOC)
//         const productsMap = {};
//         const petBottleProductsMap = {};
//         let totalAmount = 0;

//         for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
//             // Find actual header in Excel row (case-insensitive and trimmed)
//             const actualHeader = rowKeys.find(k => k.trim().toLowerCase() === header.toLowerCase());
//             const val = actualHeader ? row[actualHeader] : null;

//             // Find FOC header (case-insensitive, contains product and 'FOC')
//             const actualFocHeader = rowKeys.find(k => {
//                 const kUpper = k.toUpperCase().trim();
//                 const hUpper = header.toUpperCase().trim();
//                 return kUpper.includes(hUpper) && kUpper.includes('FOC');
//             });
//             const focVal = actualFocHeader ? row[actualFocHeader] : null;

//             const hasPrice = val && parseFloat(val) > 0;
//             const hasFoc = focVal && parseFloat(focVal) > 0;

//             if (hasPrice || hasFoc) {
//                 const productPrice = hasPrice ? parseFloat(val) : 0;
//                 const focQty = hasFoc ? parseFloat(focVal) : 0;
//                 const dbProductId = info.PRODUCT_ID;

//                 productsMap[info.NAME] = {
//                     APPROVAL_STATUS: "APPROVED",
//                     CATEGORY: info.CATEGORY,
//                     NAME: info.NAME,
//                     PLAN: info.PLAN,
//                     PRICE: productPrice,
//                     ORIGINAL_PRICE: productPrice,
//                     PRODUCT_ID: dbProductId,
//                     QUANTITY: 1,
//                     FOC: focQty,
//                     FOC_QUANTITY: focQty,
//                     FOC_APPROVAL_STATUS: focQty > 0 ? "APPROVED" : "PENDING"
//                 };

//                 if (focQty > 0) {
//                     petBottleProductsMap[info.NAME] = {
//                         FOC_APPROVAL_STATUS: "APPROVED",
//                         FOC_QUANTITY: focQty,
//                         NAME: info.NAME,
//                         PRODUCT_ID: dbProductId
//                     };
//                 }

//                 totalAmount += productPrice;
//                 if (i === 0) console.log(`📦 Matched: ${info.NAME} | FOC Col: "${actualFocHeader}" | Value: ${focQty}`);
//             }
//         }

//         // Delivery Day Logic
//         const rawDay = (row['DAY'] || '').toString().trim().toUpperCase();
//         let deliveryDay;
//         if (rawDay === "ALL DAYS") {
//             deliveryDay = ["Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Sunday"];
//         } else {
//             deliveryDay = rawDay ? [rawDay] : ["Tuesday"]; // Default if empty
//         }

//         const excelData = {
//             ACTIVE_ACCESSORIES: {},
//             ADDED_ADMIN_TYPE: "salesman",
//             ADDED_BY_DATE: nowTs,
//             ADDED_BY_DATE_MILLIS: nowMillis,
//             ADDED_BY_ID: "1757320361836",
//             ADDED_BY_NAME: salesmanName,
//             ADDED_BY_PHONE: "9048555555",
//             ADDED_DATE: nowTs,
//             APPROVED_CREDIT_CUSTOMER: "NO",
//             BACHELOR: "NO",
//             BUILDING_ID: "1774338455098", // Updated to match sample
//             BUILDING_LOCATION: location || "Down Hill, Malappuram, 676519, India",
//             BUILDING_NAME: buildingName,
//             BUILDING_NAME_SEARCH: (buildingName || "").toLowerCase(),
//             BUILDING_NUMBER: buildingNumber,
//             CONSUMPTION_STATUS: "NORMAL",
//             COUPON_AMOUNT: 0,
//             COUPON_COUNT: 0,
//             COUPON_PURCHASED: "NO",
//             CREDIT_CUSTOMER: "NO",
//             CURRENT_PRICE: 0,
//             CURRENT_SUPPLIER: row['SUPR'] || "",
//             CURRENT_SUPPLIER_ID: "",
//             CURRENT_WEEKLY_CONSUMPTION: 0,
//             CUSTOMER_CATEGORY: customerCategory,
//             CUSTOMER_ID: customerIdPrefix,
//             CUSTOMER_NAME: customerName,
//             CUSTOMER_NAME_LOWERCASE: customerName.toLowerCase(),
//             CUSTOMER_PHONE: customerPhone,
//             CUSTOMER_PHONE_NUMBERS: customerPhone ? [customerPhone] : [],
//             CUSTOMER_PRICE: rate || totalAmount || 6,
//             CUSTOMER_STATUS: "ACTIVE",
//             CUSTOMER_TAX_CATEGORY: row['VAT Include'] ? "INCLUDING" : "EXCLUDING",
//             DELIVERY_DAY: deliveryDay,
//             DND_STATUS: "NO",
//             DSR_BOTTLES: 0,
//             EMAIL_ID: "",
//             ENQUIRY_DATE: nowTs,
//             ENQUIRY_ID: "EN" + customerIdPrefix,
//             ENQUIRY_STATUS: "SALE",
//             EXISTING_CUSTOMER: "NO",
//             EXTRA_APPROVED_FOC_COUNT: 0,
//             FOC_STATUS: "APPROVED",
//             FIVE_GALLON_BOTTLE: {
//                 DEPOSIT: 0,
//                 DEPOSIT_PRICE: 20,
//                 FACILITY: 0,
//                 FACILITY_PRICE: 6,
//                 TOTAL_COUNT: 0,
//                 TOTAL_PRICE: 0
//             },
//             FLOOR: floor || "B",
//             FOLLOW_UP_DATE: nowTs,
//             FOLLOW_UP_DATE_MILLIS: nowMillis,
//             LAND_MARK: "",
//             LAST_SERVICE_DATE: nowTs,
//             LAST_SERVICE_QUANTITY: 0,
//             LAST_UPDATED: nowTs,
//             LATITUDE: 11.043,
//             LOCATION: location,
//             LONGITUDE: 76.0720473,
//             MAIN_ROAD: "",
//             MARKETING_FOC_STATUS: "",
//             NUMBER_OF_MARKETING_FOC_BOTTLES: 0,
//             NAME_SEARCH: customerName.toLowerCase(),
//             NAME_SEARCH_LOWERCASE: customerName.toLowerCase(),
//             NEW_REGISTERED: "FALSE",
//             PAYMENT_TYPE: ["Cash"],
//             PET_BOTTLE_CUSTOMER: "YES",
//             IS_PETBOTTLE_CUSTOMER: true,
//             PRODUCTS: productsMap,
//             PET_BOTTLE_PRODUCTS: productsMap, // Added new map
//             RECENTLY_ADDED: "YES",
//             REGION: regionName,
//             REGION_ID: regionId,
//             REMARKS: row['Remarks'] || "",
//             REQUIRED_BOTTLES: 0,
//             ROOM_NUMBER: roomNumber || "",
//             ROUTE_NUMBER: routeNumber,
//             ROUTE_ID: routeId,
//             SALE_DATE: nowTs,
//             SALE_DATE_MILLI: nowMillis,
//             SAME_AS_MOBILE: true,
//             SEARCHABLE_FIELD: [customerName.toLowerCase(), customerPhone, customerIdPrefix.toLowerCase()],
//             SECTION: section,
//             STREET_NAME: streetName || buildingName || "Down Hill",
//             TOTAL_AMOUNT: totalAmount,
//             UPDATED_BY: "1772255709837200",
//             VACATION_STATUS: "NO",
//             VAT_AMOUNT: 0,
//             WHATSAPP_NUMBER: customerPhone,
//             LOOP_NUMBER: 100,
//             LOOP_TYPE: 'EXCEL',
//             PETBOTTLE_LOOP_NUMBER: '3'
//         };

//       const docRef = db.collection('CUSTOMERS').doc(customerIdPrefix);
//       batch.set(docRef, excelData);

//       count++;
//       if (count % 500 === 0) {
//         await batch.commit();
//         console.log(`🚀 Committed ${count} customers so far...`);
//         batch = db.batch();
//       }
//     }

//     if (count % 500 !== 0) {
//       await batch.commit();
//     }

//     console.log(`🎉 Successfully uploaded ${count} customers to Firestore!`);

//   } catch (error) {
//     console.error('❌ Error importing customers:', error);
//     console.error('Error details:', error.message);
//   }
// }

async function importPetBottlesCustomers(regionId, regionName, routeNumber, routeId, section, streetName) {
  try {
    const excelFilePath = path.resolve("/Users/asifkp/Downloads/PET ROUTE DATA ( ROUTE 160 AUH ).xlsx");
    const workbook = XLSX.readFile(excelFilePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];

    const sheetData = XLSX.utils.sheet_to_json(sheet, {
      defval: '',
      range: 0
    });

    console.log(`📊 Total rows found: ${sheetData.length}`);

    const validRows = sheetData.filter(row => {
      const rowKeys = Object.keys(row);
      const customerName = (row['CUST.NAME'] || row['Customer Name'] || row['__EMPTY_1'] || row[rowKeys[1]] || '').toString().trim();
      return customerName !== '';
    });

    let batch = db.batch();
    let count = 0;

    const PET_PRODUCT_MAP = {
      '1500 (6 pcs)': { NAME: '1500ml (6 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364328864' },
      '500 ( 12 pcs)': { NAME: '500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364450306' },
      '330 (12 pcs)': { NAME: '330ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364675893' },
      '1500 (12 pcs)': { NAME: '1500ml (12 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364394280' },
      '500(24 pcs)': { NAME: '500ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756364522942' },
      '330(24 pcs)': { NAME: '330ml (24 Pcs)', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756365900874' },
      '200 (30 pcs)': { NAME: '30x200ml', CATEGORY: 'Pet Bottles', PLAN: 'One Time', PRODUCT_ID: '1756366044032' },
      '4 Gallon Bottle': { NAME: '4 Gallon Bottle', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820112305' },
      'Tissue (5pcs)': { NAME: 'Tissue (5pcs)', CATEGORY: 'Accessories', PLAN: 'One Time', PRODUCT_ID: '1747820280804' }
    };

    for (let i = 0; i < validRows.length; i++) {
      const row = validRows[i];
      const rowKeys = Object.keys(row);

      const customerName = (row['CUST.NAME'] || row['Customer Name'] || row['__EMPTY_1'] || row[rowKeys[1]] || '').toString().trim();
      const customerPhone = (row['MOBILE 1'] || row['Mobile'] || row['__EMPTY_2'] || row[rowKeys[2]] || '').toString().trim();
      const locationStr = (row['LOCAT.'] || row['Location'] || row['__EMPTY_3'] || row[rowKeys[3]] || '').toString().trim();
      const bldNo = (row['BLD.NO'] || row['Bldg No'] || row['__EMPTY_4'] || row[rowKeys[4]] || '').toString().trim();
      const bldName = (row['BUILDING'] || row['Bldg Name'] || row['__EMPTY_5'] || row[rowKeys[5]] || '').toString().trim();
      const rate = Number(row['Rate'] || row['__EMPTY_6'] || row[rowKeys[6]]) || 0;

      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const timestamp = yesterday.valueOf() + i;
      const customerIdPrefix = "CT" + timestamp;
      const nowTs = admin.firestore.Timestamp.fromDate(yesterday);
      const nowMillis = yesterday.getTime();

      const productsMap = {};
      const petBottleProductsMap = {};
      let totalAmount = 0;

      // Check for a combined Product Prices column
      const productPricesHeader = rowKeys.find(k => k.trim().replace(/\s+/g, '').toLowerCase() === 'productprices');
      const productPricesVal = productPricesHeader ? row[productPricesHeader] : null;

      if (productPricesVal && productPricesVal.toString().trim()) {
        const valStr = productPricesVal.toString();
        const normalizedStr = valStr.toLowerCase().replace(/\s+/g, '');
        const matches = [];

        for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
          const normalizedHeader = header.toLowerCase().replace(/\s+/g, '');
          let index = normalizedStr.indexOf(normalizedHeader);
          while (index !== -1) {
            matches.push({
              index,
              length: normalizedHeader.length,
              header,
              info
            });
            index = normalizedStr.indexOf(normalizedHeader, index + 1);
          }
        }

        matches.sort((a, b) => a.index - b.index);

        for (let j = 0; j < matches.length; j++) {
          const current = matches[j];
          const startIndex = current.index + current.length;
          const endIndex = (j + 1 < matches.length) ? matches[j + 1].index : normalizedStr.length;

          let priceSubStr = normalizedStr.substring(startIndex, endIndex);
          priceSubStr = priceSubStr.replace(/^[^0-9.]+/, '');
          const priceMatch = priceSubStr.match(/^([0-9.]+)/);
          const productPrice = priceMatch ? parseFloat(priceMatch[1]) : 0;

          productsMap[current.info.NAME] = {
            APPROVAL_STATUS: "APPROVED",
            CATEGORY: current.info.CATEGORY,
            NAME: current.info.NAME,
            PLAN: current.info.PLAN,
            PRICE: productPrice,
            ORIGINAL_PRICE: productPrice,
            PRODUCT_ID: current.info.PRODUCT_ID,
            QUANTITY: 1,
            FOC: 0,
            FOC_QUANTITY: 0,
            FOC_APPROVAL_STATUS: "PENDING"
          };
          totalAmount += productPrice;
        }
      } else {
        // Fall back to original logic (looping through individual headers)
        for (const [header, info] of Object.entries(PET_PRODUCT_MAP)) {
          const actualHeader = rowKeys.find(k => k.trim().toLowerCase() === header.toLowerCase());
          const val = actualHeader ? row[actualHeader] : null;

          const actualFocHeader = rowKeys.find(k => {
            const kUpper = k.toUpperCase().trim();
            const hUpper = header.toUpperCase().trim();
            return kUpper.includes(hUpper) && kUpper.includes('FOC');
          });
          const focVal = actualFocHeader ? row[actualFocHeader] : null;

          if (val || focVal) {
            const productPrice = parseFloat(val) || 0;

            let focQty = 0;
            if (focVal) {
              const strVal = String(focVal).trim().toUpperCase();
              const parsedNum = parseFloat(strVal);
              if (!isNaN(parsedNum)) {
                focQty = parsedNum;
              } else if (strVal.includes("FOC")) {
                focQty = 50;
              }
            }

            productsMap[info.NAME] = {
              APPROVAL_STATUS: "APPROVED",
              CATEGORY: info.CATEGORY,
              NAME: info.NAME,
              PLAN: info.PLAN,
              PRICE: productPrice,
              ORIGINAL_PRICE: productPrice,
              PRODUCT_ID: info.PRODUCT_ID,
              QUANTITY: 1,
              FOC: focQty,
              FOC_QUANTITY: focQty,
              FOC_APPROVAL_STATUS: focQty > 0 ? "APPROVED" : "PENDING"
            };

            if (focQty > 0) {
              petBottleProductsMap[info.NAME] = {
                FOC_APPROVAL_STATUS: "APPROVED",
                FOC_QUANTITY: focQty,
                NAME: info.NAME,
                PRODUCT_ID: info.PRODUCT_ID
              };
            }
            totalAmount += productPrice;
          }
        }
      }

      const rawDay = (row['DAY'] || '').toString().trim().toUpperCase();
      let deliveryDay = (rawDay === "ALL") ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Friday", "Sunday"] : (rawDay ? [rawDay] : ["Tuesday"]);

      const rawCustomerCategory = (
        row['CUST- CATEGORY'] ||
        row['CUST-CATEGORY'] ||
        row['CUST CATEGORY'] ||
        row['CUSTOMER CATEGORY'] ||
        'SHOP'
      ).toString().trim();

      let creditCustomerForThisRow; let approvedCreditForThisRow; let creditCustomerStatusForThisRow;
      if (rawCustomerCategory === "Credit Customer"
        || rawCustomerCategory === "CREDIT"
      ) {
        // Only Credit Customer category gets credit customer fields
        creditCustomerForThisRow = "YES";
        approvedCreditForThisRow = "YES";
        creditCustomerStatusForThisRow = "APPROVED";
      } else {
        // All other categories (including Office/Corporate Customer): NO credit customer
        creditCustomerForThisRow = "NO";
        approvedCreditForThisRow = "NO";
        creditCustomerStatusForThisRow = "PENDING";
      }

      const excelData = {
        ACTIVE_ACCESSORIES: {},
        ADDED_ADMIN_TYPE: "salesman",
        ADDED_BY_DATE: formatDateToString(new Date(nowMillis)),
        ADDED_BY_DATE_MILLIS: nowMillis,
        ADDED_BY_ID: "1757320361836",
        ADDED_BY_NAME: (row['SAL.EXE'] || "Company").toString().trim(),
        ADDED_BY_PHONE: "9048555555",
        ADDED_DATE: nowTs,
        APPROVED_CREDIT_CUSTOMER: approvedCreditForThisRow,
        BACHELOR: "NO",
        BUILDING_ID: "1774338455098",
        BUILDING_LOCATION: locationStr || "Down Hill, India",
        BUILDING_NAME: bldName,
        BUILDING_NAME_SEARCH: bldName.toLowerCase(),
        BUILDING_NUMBER: bldNo,
        CONSUMPTION_STATUS: "NORMAL",
        COUPON_AMOUNT: 0,
        COUPON_COUNT: 0,
        COUPON_PURCHASED: "NO",
        CREDIT_CUSTOMER: creditCustomerForThisRow,
        CREDIT_CUSTOMER_STATUS: creditCustomerStatusForThisRow,
        CURRENT_PRICE: 0,
        CURRENT_SUPPLIER: row['SUPR'] || "SOUKATH ALI I P",
        CURRENT_SUPPLIER_ID: "",
        CURRENT_WEEKLY_CONSUMPTION: 0,
        CUSTOMER_CATEGORY: rawCustomerCategory,
        CUSTOMER_ID: customerIdPrefix,
        CUSTOMER_NAME: customerName,
        CUSTOMER_NAME_LOWERCASE: customerName.toLowerCase(),
        CUSTOMER_PHONE: customerPhone,
        CUSTOMER_PHONE_NUMBERS: [customerPhone],
        CUSTOMER_PRICE: 0,
        CUSTOMER_STATUS: "ACTIVE",
        CUSTOMER_TAX_CATEGORY: row['VAT Include'] ? "INCLUDING" : "EXCLUDING",
        DELIVERY_DAY: deliveryDay,
        DND_STATUS: "NO",
        DSR_BOTTLES: 0,
        EMAIL_ID: "",
        ENQUIRY_DATE: nowTs,
        ENQUIRY_ID: "EN" + customerIdPrefix,
        ENQUIRY_STATUS: "SALE",
        EXISTING_CUSTOMER: "NO",
        EXTRA_APPROVED_FOC_COUNT: 0,
        FOC_STATUS: "APPROVED",
        FIVE_GALLON_BOTTLE: {
          DEPOSIT: 0,
          DEPOSIT_PRICE: 20,
          FACILITY: 0,
          FACILITY_PRICE: 6,
          TOTAL_COUNT: 0,
          TOTAL_PRICE: 0
        },
        FLOOR: row['FLR'] || "B",
        FOLLOW_UP_DATE: nowTs,
        FOLLOW_UP_DATE_MILLIS: nowMillis,
        IS_PETBOTTLE_CUSTOMER: true,
        LAND_MARK: "",
        LAST_SERVICE_DATE: nowTs,
        LAST_SERVICE_QUANTITY: 0,
        LAST_UPDATED: nowTs,
        LATITUDE: 11.043,
        LOCATION: locationStr,
        LONGITUDE: 76.0720473,
        LOOP_NUMBER: 100,
        LOOP_TYPE: "EXCEL",
        MAIN_ROAD: "",
        MARKETING_FOC_STATUS: "",
        NUMBER_OF_MARKETING_FOC_BOTTLES: 0,
        NAME_SEARCH: customerName.toLowerCase(),
        NAME_SEARCH_LOWERCASE: customerName.toLowerCase(),
        NEW_REGISTERED: "FALSE",
        PAYMENT_TYPE: ["Cash"],
        PET_BOTTLE_CUSTOMER: "YES",
        PETBOTTLE_LOOP_NUMBER: "3",

        // ✅ ALL CRITICAL DATA MAPS
        PRODUCTS: productsMap,
        PET_BOTTLE_PRODUCTS: productsMap,

        RECENTLY_ADDED: "YES",
        REGION: regionName,
        REGION_ID: regionId,
        REMARKS: row['Remarks'] || "",
        REQUIRED_BOTTLES: 0,
        ROOM_NUMBER: (row['ROO'] || "").toString().trim(),
        ROUTE_ID: routeId,
        ROUTE_NUMBER: routeNumber,
        SALE_DATE: nowTs,
        SALE_DATE_MILLI: nowMillis,
        SAME_AS_MOBILE: true,
        SEARCHABLE_FIELD: [customerName.toLowerCase(), customerPhone, customerIdPrefix.toLowerCase()],
        SECTION: section,
        STREET_NAME: streetName,
        TOTAL_AMOUNT: totalAmount,
        UPDATED_BY: "1772255709837200",
        VACATION_STATUS: "NO",
        VAT_AMOUNT: 0,
        WHATSAPP_NUMBER: customerPhone
      };

      batch.set(db.collection('CUSTOMERS').doc(customerIdPrefix), excelData);
      count++;
      if (count % 500 === 0) {
        await batch.commit();
        batch = db.batch();
      }
    }
    await batch.commit();
    console.log(`🎉 Successfully uploaded ${count} customers!`);
  } catch (error) {
    console.error('❌ Error:', error);
  }
}




async function deleteLoop25Customers() {
  try {
    console.log('🔍 Searching for customers with LOOP_NUMBER = 25...');

    // Query all customers with LOOP_NUMBER = 25
    const snapshot = await db.collection('CUSTOMERS')
      .where('LOOP_NUMBER', '==', 25)
      .get();

    if (snapshot.empty) {
      console.log('✅ No customers found with LOOP_NUMBER = 25');
      return;
    }

    console.log(`📊 Found ${snapshot.size} customers with LOOP_NUMBER = 25`);
    console.log('🗑️  Starting deletion process...');

    // Delete in batches of 500 (Firestore batch limit)
    let batch = db.batch();
    let count = 0;
    let totalDeleted = 0;

    snapshot.docs.forEach((doc) => {
      batch.delete(doc.ref);
      count++;
      totalDeleted++;

      // Commit batch every 500 deletions
      if (count === 500) {
        batch.commit();
        console.log(`🚀 Deleted ${totalDeleted} customers so far...`);
        batch = db.batch();
        count = 0;
      }
    });

    // Commit remaining deletions
    if (count > 0) {
      await batch.commit();
    }

    console.log(`🎉 Successfully deleted ${totalDeleted} customers with LOOP_NUMBER = 25!`);

  } catch (error) {
    console.error('❌ Error deleting customers:', error);
    console.error('Error details:', error.message);
  } finally {
    // Close the connection
    await admin.app().delete();
    console.log('👋 Connection closed');
  }
}

// deleteLoop25Customers();



// async function shuffleCustomers() {
//   const firestore = admin.firestore();

//   // fetch customers by route
//   const snapshot = await db
//     .collection("CUSTOMERS")
//     .where("ROUTE_NUMBER", "==", "4444")
//     .get();

//   if (!snapshot.empty) {
//     let docs = snapshot.docs;

//     // shuffle array (Fisher-Yates shuffle)
//     docs = docs.sort(() => Math.random() - 0.5);

//     // define how many sections you want
//     const sections = ["Section A", "Section B"];

//     // assign sections in round-robin style
//     const batch = db.batch();
//     docs.forEach((doc, i) => {
//       const section = sections[i % sections.length];
//       const ref = db.collection("CUSTOMERS").doc(doc.id);
//       batch.update(ref, { SECTION: section });
//     });

//     await batch.commit();
//     console.log("Shuffling completed ✅");
//   } else {
//     console.log("No customers found for route 2211 ❌");
//   }
// }

// shuffleCustomers();

/// delete customers

// async function deleteCustomers() {
//   const querySnapshot = await db
//     .collection("CUSTOMERS")
//     .where("ROUTE_NUMBER", "==", "1122")
//     .get();

//   if (querySnapshot.empty) {
//     console.log("No matching documents.");
//     return;
//   }

//   const batchSize = 500;
//   let batch = db.batch();
//   let count = 0;
//   let totalDeleted = 0;
//   const commitPromises = [];

//   querySnapshot.docs.forEach((doc) => {
//     batch.delete(doc.ref);
//     count++;
//     totalDeleted++;

//     // Commit and start a new batch if limit reached
//     if (count === batchSize) {
//       commitPromises.push(batch.commit());
//       batch = db.batch();
//       count = 0;
//     }
//   });

//   // Commit any remaining deletes
//   if (count > 0) {
//     commitPromises.push(batch.commit());
//   }

//   // Wait for all commits
//   await Promise.all(commitPromises);

//   console.log(`${totalDeleted} customers deleted successfully.`);
// }

// deleteCustomers().catch(console.error);