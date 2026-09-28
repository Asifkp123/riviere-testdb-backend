const admin = require("./firebase");
const db = admin.firestore();



module.exports = async function decrementInStocks(req, res) {
    console.log("✅✅🔥 API HIT SUCCESS decrementInStockTestDEBUGGGGGGGGGGGG");
    try {
          const {
              routeId,
              regionId,
              routeNumber,
              billId,
              userId,
              customerData,
              billDate
          } = req.body;
  
          const pad = (n) => String(n).padStart(2, '0');
          const uaeNow = billDate
              ? new Date(billDate)
              : new Date(new Date().getTime() + (4 * 60 * 60 * 1000));
          const startDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 00:00:00`;
          const endDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 23:59:59`;
           console.log("startedddddddddddddddddddddddddddddddddddddd");
          console.log("====== TIME DEBUG ======");
          console.log("billDate received : " + billDate);
          console.log("startDate         : " + startDate);
          console.log("endDate           : " + endDate);
          console.log("========================");
          if (!routeId || !regionId || !routeNumber || !billId || !userId) {
              return res.status(400).json({ error: "Missing required fields" });
          }
  
          console.log(`--- DEBUG: decrementInStocks | Route: ${routeNumber} | User: ${userId} ---`);
  
          // Execute all queries in parallel - exact same order as your Flutter code
          const futures = await Promise.all([
              // Query 1: Stock document
              db.collection("STOCKS").doc(routeId).get(),
  
              // Query 2: Loaded transfers
              db
                  .collection('STOCK_TRANSFER')
                  .where('TRANSFER_TO_ROUTE_NUMBER', '==', routeNumber)
                  .where('TRANSFER_STATUS', '==', 'Approved')
                  .where('REGION_ID', '==', regionId)
                  .where('TRANSFER_TYPE', '==', 'LOADED')
                  .where('ADDED_DATE', '>=', startDate)
                  .where('ADDED_DATE', '<', endDate)
                  .get(),
  
              // Query 3: Unloaded transfers
              db
                  .collection('STOCK_TRANSFER')
                  .where('TRANSFER_TO_ROUTE_NUMBER', '==', routeNumber)
                  .where('TRANSFER_STATUS', '==', 'Approved')
                  .where('REGION_ID', '==', regionId)
                  .where('TRANSFER_TYPE', '==', 'UNLOADED')
                  .where('ADDED_DATE', '>=', startDate)
                  .where('ADDED_DATE', '<', endDate)
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('ROUTE_ID', 'array-contains', routeId)
                  .where('TRANSFER_STATUS', '==', 'Approved')
                  .where('ADDED_BY_TYPE', '==', "Driver")
                  .where('REGION_ID', '==', regionId)
                  .where('TRANSFER_TYPE', '==', 'LOADED')
                  .where('ADDED_DATE', '>=', startDate)
                  .where('ADDED_DATE', '<', endDate)
                  .get(),
  
              // Query 4: Bills for today
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER', "CUSTOMER CARE",'SERVICE TECHNICIAN'])
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .get(),
  
              // Query 5: Aggregate filled bottle sales
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER', "CUSTOMER CARE"])
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ filledSum: admin.firestore.AggregateField.sum('FILLED_FIVE_GALLON_BOTTLE') })
                  .get(),
  
              // Query 6: Aggregate return bottles
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER', "CUSTOMER CARE"])
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ returnSum: admin.firestore.AggregateField.sum('RETURN_BOTTLES') })
                  .get(),
  
              db
                  .collection('MARK_DAMAGE')
                  .where('REGION_ID', '==', regionId)
                  .where('ADDED_BY_TYPE', '==', "Driver")
                  .where('ROUTE_NUMBER', 'array-contains', routeNumber)
                  .where('ADDED_DATE', '>=', startDate) // ✅
                  .where('ADDED_DATE', '<', endDate) // ✅
                  .aggregate({ filledSum: admin.firestore.AggregateField.sum('FILLED_FIVE_GALLON_BOTTLE') })
                  .get(),
  
              db
                  .collection('MARK_DAMAGE')
                  .where('REGION_ID', '==', regionId)
                  .where('ADDED_BY_TYPE', '==', "Driver")
                  .where('ROUTE_NUMBER', 'array-contains', routeNumber)
                  .where('ADDED_DATE', '>=', startDate) // ✅
                  .where('ADDED_DATE', '<', endDate) // ✅
                  .aggregate({ emptySum: admin.firestore.AggregateField.sum('EMPTY_FIVE_GALLON_BOTTLE') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER',"CUSTOMER CARE"])
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ focSum: admin.firestore.AggregateField.sum('FOC_BOTTLES') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER',"CUSTOMER CARE"])
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ mfocSum: admin.firestore.AggregateField.sum('M_FOC_BOTTLES') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('TRANSFER_TO_STAFF_ID', '==', userId)
                  .where('TRANSFER_TYPE', '==', 'COUPON_TRANSFER')
                  .where('TRANSFER_STATUS', '==', 'Approved')
                  .where('TYPE', '==', 'LOADING')  
                  .get(),
  
              db
                  .collection('BILLS')
                  .where('ADDED_BY_ID', '==', userId)
                  .where('COUPON_BOOK', '==', 'YES')
                  .get(),
  
              db
                  .collection('BILLS')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('TRANSFER_TYPE', '==', 'SERVICE_RETURN')
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .get(),
  
              // Query: Aggregate total extra FOC count for today (to offset RETURN_BOTTLES)
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('IS_EXTRA_APPROVED_FOC_BILL', '==', 'YES')
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ extraFocSum: admin.firestore.AggregateField.sum('EXTRA_APPROVED_FOC_COUNT') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('TRANSFER_TO_STAFF_ID', '==', userId)
                  .where('TRANSFER_TYPE', '==', 'COUPON_TRANSFER')
                  .where('TRANSFER_STATUS', '==', 'Approved')
                  .where('TYPE', '==', 'UNLOADING')
                  .get(),
  
              db
                  .collection('MARKETING_FOC_REQUESTS')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('ADDED_DATE', '>=', startDate) // ✅
                  .where('ADDED_DATE', '<', endDate) // ✅
                  .aggregate({ mfocDeductionSum: admin.firestore.AggregateField.sum('APPROVED_FOC_BOTTLES') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('IS_EXTRA_APPROVED_MFOC_BILL', '==', 'YES')
                  .where('AGREEMENTS', 'array-contains', 'EXTRA')
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ extraMfocApprovedSum: admin.firestore.AggregateField.sum('EXTRA_APPROVED_MFOC_COUNT') })
                  .get(),
  
              db
                  .collection('STOCK_TRANSFER')
                  .where('REGION_ID', '==', regionId)
                  .where('ROUTE_NUMBER', '==', routeNumber)
                  .where('IS_EXTRA_APPROVED_MFOC_BILL', '==', 'YES')
                  .where('AGREEMENTS', 'array-contains', 'EXTRA')
                  .where('ADDED_BY_DATE', '>=', startDate)
                  .where('ADDED_BY_DATE', '<', endDate)
                  .aggregate({ extraMfocSoldSum: admin.firestore.AggregateField.sum('M_FOC_BOTTLES') })
                  .get(),
          ]);
  
          const stockDoc = futures[0];
          const transferQuery = futures[1];
          const unloadedTransferQuery = futures[2];
          const sentTransferQuery = futures[3];
          const billsSnapshot = futures[4];
          const filledBottleQuery = futures[5];
          const returnQuery = futures[6];
          const damageFilledQuery = futures[7];
          const damageEmptyQuery = futures[8];
          const focBottleQuery = futures[9];
          const mfocBottleQuery = futures[10];
          const couponTransferDocs = futures[11];
          const couponBillDocs = futures[12];
          const serviceReturnQuery = futures[13];
          const totalFocDeductionQuery = futures[14];
          const couponUnloadingDocs = futures[15];
          const totalMFocDeductionQuery = futures[16];
          const extraMfocApprovedQuery = futures[17];
          const extraMfocSoldQuery = futures[18];
  
          console.log("==================DEBUG COUPON QUERIES==================");
          console.log("userId: " + userId);
          console.log("Coupon Transfer Docs Count: " + couponTransferDocs.size);
          console.log("Coupon Bill Docs Count: " + couponBillDocs.size);
          console.log("========================================================");
  
          if (!stockDoc.exists) {
              console.log("Stock document not found for route: " + routeId);
              return res.status(200).json({ message: "Stock document not found for route: " + routeId });
          }
  
          const stockData = stockDoc.data();
          const filledFiveGallonId = stockData['FILLED_FIVE_GALLON_BOTTLE_ID'] ?? "";
          const emptyFiveGallonId = stockData['EMPTY_FIVE_GALLON_BOTTLE_ID'] ?? "";
  
          if (filledFiveGallonId === "" || emptyFiveGallonId === "") {
              console.log("Filled ID: " + filledFiveGallonId + ", Empty ID: " + emptyFiveGallonId);
              return res.status(200).json({ message: "Filled or Empty ID missing" });
          }
  
          // Process loaded transfers - optimized single loop
          let productStockMap = {};
          let totalFilledGallonStock = 0;
          let totalEmptyGallonStock = 0;
  
          for (const doc of transferQuery.docs) {
              const data = doc.data();
  
              totalFilledGallonStock += (data['FILLED_FIVE_GALLON_BOTTLE'] ?? 0);
              totalEmptyGallonStock += (data['EMPTY_FIVE_GALLON_BOTTLE'] ?? 0);
  
              const otherProducts = data['OTHER_PRODUCTS'];
              if (Array.isArray(otherProducts)) {
                  for (const productData of otherProducts) {
                      const productId = productData['productId'] ?? '';
                      const quantity = productData['quantity'] ?? 0;
                      if (productId !== '') {
                          productStockMap[productId] = (productStockMap[productId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          // Process unloaded transfers
          let unloadedProductStockMap = {};
          let totalUnloadedFilledGallonStock = 0;
          let totalUnloadedEmptyGallonStock = 0;
  
          for (const doc of unloadedTransferQuery.docs) {
              const data = doc.data();
  
              totalUnloadedFilledGallonStock += (data['FILLED_FIVE_GALLON_BOTTLE'] ?? 0);
              totalUnloadedEmptyGallonStock += (data['EMPTY_FIVE_GALLON_BOTTLE'] ?? 0);
  
              const otherProducts = data['OTHER_PRODUCTS'];
              if (Array.isArray(otherProducts)) {
                  for (const productData of otherProducts) {
                      const productId = productData['productId'] ?? '';
                      const quantity = productData['quantity'] ?? 0;
                      if (productId !== '') {
                          unloadedProductStockMap[productId] = (unloadedProductStockMap[productId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          let sentProductStockMap = {};
          let totalSentFilledGallonStock = 0;
          let totalSentEmptyGallonStock = 0;
  
          for (const doc of sentTransferQuery.docs) {
              const data = doc.data();
  
              totalSentFilledGallonStock += (data['FILLED_FIVE_GALLON_BOTTLE'] ?? 0);
              totalSentEmptyGallonStock += (data['EMPTY_FIVE_GALLON_BOTTLE'] ?? 0);
  
              const otherProducts = data['OTHER_PRODUCTS'];
              if (Array.isArray(otherProducts)) {
                  for (const productData of otherProducts) {
                      const productId = productData['productId'] ?? '';
                      const quantity = productData['quantity'] ?? 0;
                      if (productId !== '') {
                          sentProductStockMap[productId] = (sentProductStockMap[productId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          // Coupon Approved
          let couponApprovedMap = {};
          for (const doc of couponTransferDocs.docs) {
              const data = doc.data();
              const coupons = data['COUPONS'];
              if (Array.isArray(coupons)) {
                  for (const coupon of coupons) {
                      const couponId = coupon['couponId'] ?? '';
                      const quantity = coupon['quantity'] ?? 0;
                      if (couponId !== '') {
                          couponApprovedMap[couponId] = (couponApprovedMap[couponId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          // Coupon Unloading
          let couponUnloadingMap = {};
          for (const doc of couponUnloadingDocs.docs) {
              const data = doc.data();
              const coupons = data['COUPONS'];
              if (Array.isArray(coupons)) {
                  for (const coupon of coupons) {
                      const couponId = coupon['couponId'] ?? '';
                      const quantity = coupon['quantity'] ?? 0;
                      if (couponId !== '') {
                          couponUnloadingMap[couponId] = (couponUnloadingMap[couponId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          // Coupon Sold
          let couponSoldMap = {};
          for (const doc of couponBillDocs.docs) {
              const data = doc.data();
              const couponsMap = data['COUPON_DATA'];
              if (couponsMap) {
                  for (const couponData of Object.values(couponsMap)) {
                      const couponId = couponData['COUPON_ID'] ?? '';
                      let quantity = 0;
                      if (typeof couponData['QUANTITY'] === 'number') quantity = Math.trunc(couponData['QUANTITY']);
                      if (couponId !== '' && quantity > 0) {
                          couponSoldMap[couponId] = (couponSoldMap[couponId] ?? 0) + quantity;
                      }
                  }
              }
          }
  
          const actualFilledGallonStock = totalFilledGallonStock - totalUnloadedFilledGallonStock - totalSentFilledGallonStock;
          const actualEmptyGallonStock = totalEmptyGallonStock - totalUnloadedEmptyGallonStock - totalSentEmptyGallonStock;
  
          console.log("filled.................." + totalFilledGallonStock);
          console.log("empty.................." + totalEmptyGallonStock);
          console.log("unloaded filled.................." + totalUnloadedFilledGallonStock);
          console.log("unloaded empty.................." + totalUnloadedEmptyGallonStock);
          console.log("ACTUAL Filled: " + actualFilledGallonStock + ", ACTUAL Empty: " + actualEmptyGallonStock);
  
  
  
          // Aggregated values
          const filledSoldCount = Math.trunc(filledBottleQuery.data().filledSum ?? 0);
          const returnBottleCount = Math.trunc(returnQuery.data().returnSum ?? 0);
          const focBottleCount = Math.trunc(focBottleQuery.data().focSum ?? 0);
          const mfocBottleCount = Math.trunc(mfocBottleQuery.data().mfocSum ?? 0);
          const filledDamage = Math.trunc(damageFilledQuery.data().filledSum ?? 0);
          const emptyDamage = Math.trunc(damageEmptyQuery.data().emptySum ?? 0);
          const totalFocDeduction = Math.trunc(totalFocDeductionQuery.data().extraFocSum ?? 0);
  
          console.log("actualFilledGallonStock: " + actualFilledGallonStock);
          console.log("filledSoldCount: " + filledSoldCount);
          console.log("filledDamage: " + filledDamage);
          console.log("focBottleCount: " + focBottleCount);
          console.log("mfocBottleCount: " + mfocBottleCount);
  
          // FILLED STOCK FINAL CALCULATION DEBUG
          console.log("============ FILLED STOCK CALCULATION ============");
          console.log("Loaded Filled (from STOCK_TRANSFER LOADED) : " + totalFilledGallonStock);
          console.log("Unloaded Filled (UNLOADED transfers deducted) : " + totalUnloadedFilledGallonStock);
          console.log("Sent Filled (Driver LOADED deducted) : " + totalSentFilledGallonStock);
          console.log("Actual Filled in Truck : " + actualFilledGallonStock + " [= " + totalFilledGallonStock + " - " + totalUnloadedFilledGallonStock + " - " + totalSentFilledGallonStock + "]");
          console.log("--------------------------------------------------");
          console.log("Filled Sold today (FILLED_FIVE_GALLON_BOTTLE) : " + filledSoldCount);
          console.log("Filled Damaged today (MARK_DAMAGE filled) : " + filledDamage);
          console.log("FOC Bottles today : " + focBottleCount);
          console.log("MFOC Bottles today : " + mfocBottleCount);
          console.log("Total Deductions from Filled : " + (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount));
          console.log("FINAL updatedFilledStock : " + actualFilledGallonStock + " - " + (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount));
          console.log("==================================================");
  
          const updatedFilledStock = actualFilledGallonStock - (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount);
  
          console.log("updatedFilledStock: " + updatedFilledStock);
          console.log("mfocBottleCount - FOC " + focBottleCount + " " + (customerData?.extraRequestedCount ?? 0) + " KRKNF " + updatedFilledStock);
  
          console.log('MFOC FOC ' + (customerData?.extraRequestedMFOCCount ?? 0) + ' ' + totalFocDeduction + ' actualEmptyGallonStock ' + actualEmptyGallonStock + ' returnBottleCount ' + returnBottleCount + ' emptyDamage ' + emptyDamage + ' mFOC ' + mfocBottleCount);
  
          // EMPTY STOCK FINAL CALCULATION DEBUG
          console.log("============ EMPTY STOCK CALCULATION ============");
          console.log("Loaded Empty (from STOCK_TRANSFER LOADED) : " + totalEmptyGallonStock);
          console.log("Unloaded Empty (UNLOADED transfers deducted) : " + totalUnloadedEmptyGallonStock);
          console.log("Sent Empty (Driver LOADED deducted) : " + totalSentEmptyGallonStock);
          console.log("Actual Empty in Truck : " + actualEmptyGallonStock);
          console.log("Return Bottles collected today : " + returnBottleCount);
          console.log("Empty Damaged today (MARK_DAMAGE empty) : " + emptyDamage);
          console.log("Return after damage deduction : " + (returnBottleCount - emptyDamage));
          console.log("Total FOC Deduction (EXTRA_APPROVED_FOC_COUNT) : " + totalFocDeduction);
          console.log("FINAL updatedEmptyStock : " + (actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction));
          console.log("==================================================");
  
          const updatedEmptyStock = actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction;
  
          // Bill products processing
          let allBillProducts = {};
  
          let productSalesMap = {};
          let couponPlusCoolerQuantity = 0;
  
          for (const doc of billsSnapshot.docs) {
              const data = doc.data();
  
              const productsMap = data['PRODUCTS'];
              if (productsMap) {
                  for (const [key, productData] of Object.entries(productsMap)) {
                      const productId = productData['PRODUCT_ID'] ?? '';
                      const returnProductId = productData['RETURN_PRODUCT_ID'] ?? '';
                      const agreementType = productData['AGREEMENT_TYPE'] ?? '';
                      let quantity = 0;
                      if (typeof productData['QUANTITY'] === 'number') quantity += Math.trunc(productData['QUANTITY']);
                      if (typeof productData['FOC'] === 'number') quantity += Math.trunc(productData['FOC']);
  
                      if (productId !== '' && agreementType !== '') {
                          let targetProductId = productId;
                          if ((agreementType === "RETURN" || agreementType === "CANCEL" || agreementType === "WITH_TECHNICIAN") && returnProductId !== '') {
                              targetProductId = returnProductId;
                          }
                          allBillProducts[targetProductId] = agreementType;
  
                          const currentSales = productSalesMap[targetProductId] ?? 0;
                          if (agreementType === "RETURN" || agreementType === "CANCEL") {
                              productSalesMap[targetProductId] = currentSales - quantity;
                          } else if (agreementType === "WITH_TECHNICIAN") {
                              productSalesMap[targetProductId] = currentSales + quantity;
                          } else {
                              productSalesMap[targetProductId] = currentSales + quantity;
                          }
                      }
                  }
              }
  
              const couponsMap = data['COUPON_DATA'];
              if (couponsMap) {
                  for (const couponData of Object.values(couponsMap)) {
                      const name = couponData['NAME'] ?? '';
                      let quantity = 0;
                      if (typeof couponData['QUANTITY'] === 'number') quantity = Math.trunc(couponData['QUANTITY']);
                      if (name.includes('J Coupon- 28+Cooler') || name.includes('U Coupon Cooler - 11')) {
  
                          couponPlusCoolerQuantity += quantity;
                      }
                  }
              }
          }
  
          // Service Return
          let serviceReturnProductMap = {};
          for (const doc of serviceReturnQuery.docs) {
              const data = doc.data();
              const otherProducts = data['OTHER_PRODUCTS'];
              if (Array.isArray(otherProducts)) {
                  for (const productData of otherProducts) {
                      const productId = productData['productId'] ?? '';
                      const quantity = productData['quantity'] ?? 0;
                      if (productId !== '') {
                          allBillProducts[productId] = 'SERVICE_RETURN';
                          serviceReturnProductMap[productId] = (serviceReturnProductMap[productId] ?? 0) + quantity;
                      }
                  }
              }
          }
          const allProductIds = new Set([
              ...Object.keys(productStockMap),
              ...Object.keys(allBillProducts),
              ...Object.keys(serviceReturnProductMap)
          ]);
  
          // Batch write
          const batch = db.batch();
          const stockRef = db.collection("STOCKS").doc(routeId);
  
          batch.set(stockRef.collection("PRODUCTS").doc(filledFiveGallonId), { STOCK: updatedFilledStock }, { merge: true });
          batch.set(stockRef, { FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedFilledStock }, { merge: true });
  
          batch.set(stockRef.collection("PRODUCTS").doc(emptyFiveGallonId), { STOCK: updatedEmptyStock }, { merge: true });
          batch.set(stockRef, { EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock }, { merge: true });
          for (const productId of allProductIds) {
              const totalLoadedQuantity = productStockMap[productId] ?? 0;
              const totalUnloadedQuantity = unloadedProductStockMap[productId] ?? 0;
              const totalSentQuantity = sentProductStockMap[productId] ?? 0;
              const serviceReturnQuantity = serviceReturnProductMap[productId] ?? 0;
  
              const actualTransferQuantity = (totalLoadedQuantity - totalUnloadedQuantity - totalSentQuantity) + serviceReturnQuantity;
              const totalSoldQuantity = productSalesMap[productId] ?? 0;
              const remainingStock = actualTransferQuantity - totalSoldQuantity;
  
              batch.set(stockRef.collection("PRODUCTS").doc(productId), { STOCK: remainingStock }, { merge: true });
          }
          // for (const productId of Object.keys(allBillProducts)) {
          // const totalLoadedQuantity = productStockMap[productId] ?? 0;
          // const totalUnloadedQuantity = unloadedProductStockMap[productId] ?? 0;
          // const totalSentQuantity = sentProductStockMap[productId] ?? 0;
          // const serviceReturnQuantity = serviceReturnProductMap[productId] ?? 0;
  
          // const actualTransferQuantity = (totalLoadedQuantity - totalUnloadedQuantity - totalSentQuantity) + serviceReturnQuantity;
          // const totalSoldQuantity = productSalesMap[productId] ?? 0;
          // const remainingStock = actualTransferQuantity - totalSoldQuantity;
  
          // batch.set(stockRef.collection("PRODUCTS").doc(productId), { STOCK: remainingStock }, { merge: true });
          // }
  
          // Coupon stock update
          for (const couponId of Object.keys(couponApprovedMap)) {
              const approvedQty = couponApprovedMap[couponId] ?? 0;
              const unloadingQty = couponUnloadingMap[couponId] ?? 0;
              const soldQty = couponSoldMap[couponId] ?? 0;
              const finalCouponStock = approvedQty - unloadingQty - soldQty;
  
              batch.set(
                  db.collection("STOCKS").doc(userId).collection("PRODUCTS").doc(couponId),
                  { STOCK: finalCouponStock },
                  { merge: true }
              );
          }
  
          await batch.commit();
  
          console.log("--- Stock Decrement Successfully Completed ---");
  
          return res.status(200).json({
              success: true,
              message: "Stock decremented successfully",
              data: { updatedFilledStock, updatedEmptyStock }
          });
  
      } catch (e) {
          console.error("Error while decrementing stock: " + e);
          return res.status(500).json({ error: e.message });
      }
};




















// const { BigQuery } = require("@google-cloud/bigquery");
// const bigquery = new BigQuery();

// const BQ_PROJECT = "riviere-a1ff4";
// const T = (dataset, table) => `\`${BQ_PROJECT}.${dataset}.${table}\``;

// // ============================================================================
// // TEST_MODE TOGGLE
// // ----------------------------------------------------------------------------
// // TEST_MODE = true  -> code reads from the *_BACKUP_PART test tables
// //                       (safe, does NOT touch the live table at all).
// // TEST_MODE = false -> code reads from the real live tables
// //                       (STOCK_TRANSFER_raw_changelog, BILLS_raw_changelog).
// // ============================================================================
// const TEST_MODE = true; // <-- set to false when going live on the real table
// const STOCKS_TABLE = TEST_MODE
//   ? "STOCKS_raw_changelog_BACKUP_PART"
//   : "STOCKS_raw_changelog";
// const STOCK_TRANSFER_TABLE = TEST_MODE
//   ? "STOCK_TRANSFER_raw_changelog_BACKUP_PART"
//   : "STOCK_TRANSFER_raw_changelog";

// const BILLS_TABLE = TEST_MODE
//   ? "BILLS_raw_changelog_BACKUP_PART"
//   : "BILLS_raw_changelog";

// console.log(`⚙️  TEST_MODE = ${TEST_MODE} | STOCK_TRANSFER_TABLE = ${STOCK_TRANSFER_TABLE} | BILLS_TABLE = ${BILLS_TABLE}`);

// // ============================================================================
// // ⭐ DEBUG SUMMARY COLLECTOR
// // ----------------------------------------------------------------------------
// // Every runQuery() call below now also takes a "scope" label:
// //   "TODAY_ONLY"  -> query is filtered to today's date (added_date /
// //                    added_by_date), so it should NOT be scanning the whole
// //                    3-lakh+ table, only today's partition/cluster blocks.
// //   "USER_SCOPED" -> query has no date filter (by design — coupon balance is
// //                    all-time), but IS filtered by a clustered user id column
// //                    (transfer_to_staff_id / added_by_id), so it should only
// //                    scan that user's blocks, not the whole table.
// //   "SMALL_TABLE" -> table itself is small (STOCKS, MARK_DAMAGE), scan size
// //                    is not a concern here.
// // This does not change any query logic — it is purely a debug label so you
// // can see, per query, whether "today only" or "this user only" data was
// // actually fetched, and how many MB / docs that cost.
// // ============================================================================
// const queryDebugSummary = [];

// async function runQuery(label, sql, params, types, scope = "N/A") {
//   try {
//     console.log(`READ START | ${label} | scope=${scope}`);
//     const [rows, , metadata] = await bigquery.query({ query: sql, params, types, useLegacySql: false });
//     const bytesProcessed = metadata?.totalBytesProcessed
//       ? Number(metadata.totalBytesProcessed)
//       : 0;
//     const mbProcessed = (bytesProcessed / (1024 * 1024)).toFixed(2);
//     const cacheHit = metadata?.cacheHit ?? false;

//     console.log(
//       `READ SUCCESS | ${label} | docsFetched=${rows.length} | MB scanned=${mbProcessed} | cacheHit=${cacheHit} | scope=${scope}`
//     );

//     queryDebugSummary.push({
//       label,
//       scope,
//       docsFetched: rows.length,
//       mbScanned: Number(mbProcessed),
//       cacheHit,
//     });

//     return rows;
//   } catch (err) {
//     console.error(`READ ERROR | ${label} | scope=${scope} | Error: ${err.message}`);
//     queryDebugSummary.push({
//       label,
//       scope,
//       docsFetched: 0,
//       mbScanned: 0,
//       cacheHit: false,
//       error: err.message,
//     });
//     throw err;
//   }
// }

// async function runAggregate(label, sql, params, types, scope = "N/A") {
//   const rows = await runQuery(label, sql, params, types, scope);
//   return rows[0] ?? {};
// }

// // small helper — run a query that returns raw "data" JSON column rows,
// // and parse each row's `data` string into a normal JS object.
// async function runQueryParsed(label, sql, params, types, scope = "N/A") {
//   const rows = await runQuery(label, sql, params, types, scope);
//   return rows
//     .map((r) => {
//       try {
//         return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
//       } catch (e) {
//         console.error(`PROCESS ERROR | ${label} | JSON parse of data column failed | Error: ${e.message}`);
//         return null;
//       }
//     })
//     .filter((d) => d !== null);
// }

// function safeParse(value) {
//   if (value === null || value === undefined) return null;
//   if (typeof value === "string") {
//     try {
//       return JSON.parse(value);
//     } catch (e) {
//       console.error(`PROCESS ERROR | safeParse failed | Error: ${e.message}`);
//       return null;
//     }
//   }
//   return value;
// }

// // ============================================================================
// // PARTITION-AWARE OPTIMIZATION (on top of the earlier merged-query fix)
// //
// // STOCK_TRANSFER_raw_changelog / BILLS_raw_changelog now carry extracted
// // real columns: region_id, route_number, added_date, added_by_date,
// // transfer_to_staff_id (STOCK_TRANSFER), added_by_id (BILLS).
// // JSON_VALUE(...) filters CANNOT trigger BigQuery partition/cluster pruning
// // (they are computed at query time), so every query below ALSO filters on
// // the real extracted columns so BigQuery can skip partitions/blocks that
// // don't match, instead of scanning the whole table.
// //
// // IMPORTANT — these extra filters are ADDITIVE, not a replacement for the
// // original JSON_VALUE(...) conditions. The JSON_VALUE conditions still
// // decide exact correctness exactly like before. Nothing about field names,
// // filter values, or calculation logic below has changed — only (a) the new
// // pruning filters on Q11/Q12/Q15, and (b) debug logging, were added.
// // ============================================================================

// module.exports = async function decrementInStocks(req, res) {
//   console.log("🔥 decrementInStocks STARTtnewpartesion...........");
//   // reset debug summary for this invocation
//   queryDebugSummary.length = 0;

//   try {
//     const {
//       routeId,
//       regionId,
//       routeNumber,
//       billId,
//       userId,
//       customerData, 
//       billDate,
//     } = req.body;

//     console.log("================== REQUEST IDENTIFIERS ==================");
//     console.log("routeId       : " + routeId);
//     console.log("regionId      : " + regionId);
//     console.log("routeNumber   : " + routeNumber);
//     console.log("billId        : " + billId);
//     console.log("userId        : " + userId);
//     console.log("billDate(raw) : " + billDate);
//     console.log("===========================================================");

//     const pad = (n) => String(n).padStart(2, "0");
//     const uaeNow = billDate ? new Date(billDate) : new Date(new Date().getTime() + 4 * 60 * 60 * 1000);
//     const startDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 00:00:00`;
//     const endDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 23:59:59`;
//     const billDateOnly = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())}`;

//     console.log("====== TIME DEBUG ======");
//     console.log("billDate received : " + billDate);
//     console.log("startDate          : " + startDate);
//     console.log("endDate            : " + endDate);
//     console.log("billDateOnly       : " + billDateOnly);
//     console.log("========================");

//     if (!routeId || !regionId || !routeNumber || !billId || !userId) {
//       console.log("❌ VALIDATION FAILED | Missing one or more required fields");
//       return res.status(400).json({ error: "Missing required fields" });
//     }

//     console.log(`--- DEBUG: decrementInStocks | Route: ${routeNumber} | User: ${userId} ---`);

//     const designations1 = ["SALESMAN", "DRIVER", "CUSTOMER CARE", "SERVICE TECHNICIAN"];
//     const designations2 = ["SALESMAN", "DRIVER", "CUSTOMER CARE"];

//     const futures = await Promise.all([

//       // Q0: STOCKS doc — single document_id lookup. Table is small, scan
//       // size not a concern.
//       runQuery(
//         "Q0 STOCKS",
//         `SELECT data FROM ${T("STOCKS", STOCKS_TABLE)}
//          WHERE document_id = @routeId AND operation != 'DELETE'
//          ORDER BY timestamp DESC
//          LIMIT 1`,
//         { routeId },
//         undefined,
//         "SMALL_TABLE"
//       ),

//       // MERGED Q1 + Q2 + Q3 + Q4 — filtered to TODAY (added_date /
//       // added_by_date = billDateOnly) + region_id, so BigQuery should prune
//       // to today's partition/cluster blocks only. NOT scanning all 3+ lakh
//       // historical rows.
//       runQuery(
//         "Q1-Q4 MERGED STOCK_TRANSFER events",
//         `SELECT
//            data,
//            CASE
//              WHEN JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
//                   AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//                   AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//                   AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
//                   AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate
//                THEN 'Q1_LOADED'
//              WHEN JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
//                   AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//                   AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//                   AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'UNLOADED'
//                   AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate
//                THEN 'Q2_UNLOADED'
//              WHEN EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_ID')) AS rid WHERE rid = @routeId)
//                   AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//                   AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
//                   AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//                   AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
//                   AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate
//                THEN 'Q3_SENT'
//              WHEN JSON_VALUE(data, '$.REGION_ID') = @regionId
//                   AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
//                   AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations1)
//                   AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate
//                THEN 'Q4_BILLSTODAY'
//            END AS query_label
//          FROM ${T("STOCK_TRANSFER", STOCK_TRANSFER_TABLE)}
//          WHERE operation != 'DELETE'
//          AND region_id = @regionId
//          AND (added_date = @billDateOnly OR added_by_date = @billDateOnly)
//          AND (
//            (JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
//              AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//              AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//              AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
//              AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate)
//            OR
//            (JSON_VALUE(data, '$.TRANSFER_TO_ROUTE_NUMBER') = @routeNumber
//              AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//              AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//              AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'UNLOADED'
//              AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate)
//            OR
//            (EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_ID')) AS rid WHERE rid = @routeId)
//              AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//              AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
//              AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//              AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'LOADED'
//              AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate)
//            OR
//            (JSON_VALUE(data, '$.REGION_ID') = @regionId
//              AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
//              AND JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations1)
//              AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate)
//          )`,
//         { routeNumber, regionId, routeId, startDate, endDate, designations1, billDateOnly },
//         { designations1: ["STRING"], billDateOnly: "DATE" },
//         "TODAY_ONLY"
//       ),

//       // MERGED Q5 + Q6 + Q9 + Q10 + Q14 — filtered to region_id, route_number,
//       // added_by_date = today. TODAY_ONLY scope.
//       runAggregate(
//         "Q5+Q6+Q9+Q10+Q14 MERGED STOCK_TRANSFER aggregates",
//         `SELECT
//            SUM(CASE WHEN JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
//                 THEN SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64) ELSE 0 END) AS filledSum,
//            SUM(CASE WHEN JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
//                 THEN SAFE_CAST(JSON_VALUE(data, '$.RETURN_BOTTLES') AS FLOAT64) ELSE 0 END) AS returnSum,
//            SUM(CASE WHEN JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
//                 THEN SAFE_CAST(JSON_VALUE(data, '$.FOC_BOTTLES') AS FLOAT64) ELSE 0 END) AS focSum,
//            SUM(CASE WHEN JSON_VALUE(data, '$.ADDED_BY_DESIGNATION') IN UNNEST(@designations2)
//                 THEN SAFE_CAST(JSON_VALUE(data, '$.M_FOC_BOTTLES') AS FLOAT64) ELSE 0 END) AS mfocSum,
//            SUM(CASE WHEN JSON_VALUE(data, '$.IS_EXTRA_APPROVED_FOC_BILL') = 'YES'
//                 THEN SAFE_CAST(JSON_VALUE(data, '$.EXTRA_APPROVED_FOC_COUNT') AS FLOAT64) ELSE 0 END) AS extraFocSum
//          FROM ${T("STOCK_TRANSFER", STOCK_TRANSFER_TABLE)}
//          WHERE operation != 'DELETE'
//          AND region_id = @regionId
//          AND route_number = @routeNumber
//          AND added_by_date = @billDateOnly
//          AND JSON_VALUE(data, '$.REGION_ID') = @regionId
//          AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
//          AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
//         { regionId, routeNumber, designations2, startDate, endDate, billDateOnly },
//         { designations2: ["STRING"], billDateOnly: "DATE" },
//         "TODAY_ONLY"
//       ),

//       // Q7: MARK_DAMAGE filled — small table, not partitioned yet.
//       runAggregate(
//         "Q7 SUM MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE",
//         `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.FILLED_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS filledSum
//          FROM (
//            SELECT data, document_id, operation,
//                   ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
//            FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
//          )
//          WHERE rn = 1 AND operation != 'DELETE'
//          AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
//          AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
//          AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
//         { regionId, routeNumber, startDate, endDate },
//         undefined,
//         "SMALL_TABLE"
//       ),

//       // Q8: MARK_DAMAGE empty — small table, not partitioned yet.
//       runAggregate(
//         "Q8 SUM MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE",
//         `SELECT SUM(SAFE_CAST(JSON_VALUE(data, '$.EMPTY_FIVE_GALLON_BOTTLE') AS FLOAT64)) AS emptySum
//          FROM (
//            SELECT data, document_id, operation,
//                   ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
//            FROM ${T("MARK_DAMAGE", "MARK_DAMAGE_raw_changelog")}
//          )
//          WHERE rn = 1 AND operation != 'DELETE'
//          AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ADDED_BY_TYPE') = 'Driver'
//          AND EXISTS (SELECT 1 FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ROUTE_NUMBER')) AS rn2 WHERE rn2 = @routeNumber)
//          AND JSON_VALUE(data, '$.ADDED_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_DATE') < @endDate`,
//         { regionId, routeNumber, startDate, endDate },
//         undefined,
//         "SMALL_TABLE"
//       ),

//       // Q11: Coupon transfers LOADING — all-time (no date filter, by
//       // design — coupon balance is cumulative, not per-day). ⭐ NEW: added
//       // transfer_to_staff_id = @userId as an ADDITIVE cluster-pruning
//       // filter (same field, same value as the existing JSON_VALUE
//       // condition below it) — this does not change which rows match, it
//       // only lets BigQuery skip other users' blocks. USER_SCOPED.
//       runQueryParsed(
//         "Q11 STOCK_TRANSFER Coupon LOADING",
//         `SELECT data FROM ${T("STOCK_TRANSFER", STOCK_TRANSFER_TABLE)}
//          WHERE operation != 'DELETE'
//          AND transfer_to_staff_id = @userId
//          AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
//          AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'COUPON_TRANSFER'
//          AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//          AND JSON_VALUE(data, '$.TYPE') = 'LOADING'`,
//         { userId },
//         undefined,
//         "USER_SCOPED"
//       ),

//       // Q12: BILLS coupon book — all-time (no date filter, by userId only).
//       // ⭐ NEW: added added_by_id = @userId as an ADDITIVE cluster-pruning
//       // filter (same field/value as the existing JSON_VALUE condition).
//       // USER_SCOPED.
//       runQueryParsed(
//         "Q12 BILLS Coupon Book",
//         `SELECT data FROM ${T("BILLS", BILLS_TABLE)}
//          WHERE operation != 'DELETE'
//          AND added_by_id = @userId
//          AND JSON_VALUE(data, '$.ADDED_BY_ID') = @userId AND JSON_VALUE(data, '$.COUPON_BOOK') = 'YES'`,
//         { userId },
//         undefined,
//         "USER_SCOPED"
//       ),

//       // Q13: BILLS SERVICE_RETURN — TODAY_ONLY (region_id, route_number,
//       // added_by_date = today, same as existing JSON_VALUE conditions).
//       runQueryParsed(
//         "Q13 BILLS SERVICE_RETURN",
//         `SELECT data FROM ${T("BILLS", BILLS_TABLE)}
//          WHERE operation != 'DELETE'
//          AND region_id = @regionId
//          AND route_number = @routeNumber
//          AND added_by_date = @billDateOnly
//          AND JSON_VALUE(data, '$.REGION_ID') = @regionId AND JSON_VALUE(data, '$.ROUTE_NUMBER') = @routeNumber
//          AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'SERVICE_RETURN'
//          AND JSON_VALUE(data, '$.ADDED_BY_DATE') >= @startDate AND JSON_VALUE(data, '$.ADDED_BY_DATE') < @endDate`,
//         { regionId, routeNumber, startDate, endDate, billDateOnly },
//         { billDateOnly: "DATE" },
//         "TODAY_ONLY"
//       ),

//       // Q15: Coupon transfers UNLOADING — all-time (no date filter). ⭐ NEW:
//       // added transfer_to_staff_id = @userId as an ADDITIVE cluster-pruning
//       // filter. USER_SCOPED.
//       runQueryParsed(
//         "Q15 STOCK_TRANSFER Coupon UNLOADING",
//         `SELECT data FROM ${T("STOCK_TRANSFER", STOCK_TRANSFER_TABLE)}
//          WHERE operation != 'DELETE'
//          AND transfer_to_staff_id = @userId
//          AND JSON_VALUE(data, '$.TRANSFER_TO_STAFF_ID') = @userId
//          AND JSON_VALUE(data, '$.TRANSFER_TYPE') = 'COUPON_TRANSFER'
//          AND JSON_VALUE(data, '$.TRANSFER_STATUS') = 'Approved'
//          AND JSON_VALUE(data, '$.TYPE') = 'UNLOADING'`,
//         { userId },
//         undefined,
//         "USER_SCOPED"
//       ),
//     ]);

//     // stockDoc handled specially (rows array, not aggregate row) — futures[0] is rows[]
//     const stockRows = futures[0];
//     const mergedTransferEvents = futures[1];      // raw rows, each with .data + .query_label
//     const mergedStockTransferAgg = futures[2];     // { filledSum, returnSum, focSum, mfocSum, extraFocSum }
//     const damageFilledAgg = futures[3];
//     const damageEmptyAgg = futures[4];
//     const couponTransferRows = futures[5];
//     const couponBillRows = futures[6];
//     const serviceReturnRows = futures[7];
//     const couponUnloadingRows = futures[8];

//     // Split the merged Q1-Q4 result back into the exact same 4 buckets the
//     // original code used, each parsed from the `data` JSON string exactly
//     // as runQueryParsed used to do it.
//     const transferQueryRows = [];         // was Q1
//     const unloadedTransferQueryRows = []; // was Q2
//     const sentTransferQueryRows = [];     // was Q3
//     const billsSnapshotRows = [];         // was Q4

//     for (const row of mergedTransferEvents) {
//       const parsed = safeParse(row.data);
//       if (parsed === null) continue;
//       switch (row.query_label) {
//         case "Q1_LOADED":
//           transferQueryRows.push(parsed);
//           break;
//         case "Q2_UNLOADED":
//           unloadedTransferQueryRows.push(parsed);
//           break;
//         case "Q3_SENT":
//           sentTransferQueryRows.push(parsed);
//           break;
//         case "Q4_BILLSTODAY":
//           billsSnapshotRows.push(parsed);
//           break;
//         default:
//           console.error(`PROCESS ERROR | Q1-Q4 merged row had unexpected query_label: ${row.query_label}`);
//       }
//     }

//     console.log("================== Q1-Q4 SPLIT COUNTS (after partition filter) ==================");
//     console.log("Q1_LOADED rows     : " + transferQueryRows.length);
//     console.log("Q2_UNLOADED rows   : " + unloadedTransferQueryRows.length);
//     console.log("Q3_SENT rows       : " + sentTransferQueryRows.length);
//     console.log("Q4_BILLSTODAY rows : " + billsSnapshotRows.length);
//     console.log("Total merged rows  : " + mergedTransferEvents.length);
//     console.log("===================================================================================");

//     const filledBottleAgg = mergedStockTransferAgg;
//     const returnAgg = mergedStockTransferAgg;
//     const focBottleAgg = mergedStockTransferAgg;
//     const mfocBottleAgg = mergedStockTransferAgg;
//     const totalFocDeductionAgg = mergedStockTransferAgg;

//     console.log("==================DEBUG COUPON QUERIES==================");
//     console.log("userId: " + userId);
//     console.log("Coupon Transfer Docs Count: " + couponTransferRows.length);
//     console.log("Coupon Bill Docs Count: " + couponBillRows.length);
//     console.log("Service Return Docs Count: " + serviceReturnRows.length);
//     console.log("Coupon Unloading Docs Count: " + couponUnloadingRows.length);
//     console.log("========================================================");

//     if (!stockRows || stockRows.length === 0) {
//       console.log("Stock document not found for route: " + routeId);
//       return res.status(200).json({ message: "Stock document not found for route: " + routeId });
//     }

//     const stockData = safeParse(stockRows[0]["data"]) ?? {};

//     console.log("================== Q0 STOCKS | FULL DOC DATA (routeId=" + routeId + ") ==================");
//     console.log(JSON.stringify(stockData, null, 2));
//     console.log("=============================================================================");

//     const filledFiveGallonId = stockData["FILLED_FIVE_GALLON_BOTTLE_ID"] ?? "";
//     const emptyFiveGallonId = stockData["EMPTY_FIVE_GALLON_BOTTLE_ID"] ?? "";

//     console.log("FILLED_FIVE_GALLON_BOTTLE_ID (from STOCKS doc) : " + filledFiveGallonId);
//     console.log("EMPTY_FIVE_GALLON_BOTTLE_ID (from STOCKS doc)  : " + emptyFiveGallonId);
//     console.log("Current FILLED_FIVE_GALLON_BOTTLE_STOCK (STOCKS doc, before update) : " + (stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));
//     console.log("Current EMPTY_FIVE_GALLON_BOTTLE_STOCK (STOCKS doc, before update)  : " + (stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"));

//     if (filledFiveGallonId === "" || emptyFiveGallonId === "") {
//       console.log("Filled ID: " + filledFiveGallonId + ", Empty ID: " + emptyFiveGallonId);
//       return res.status(200).json({ message: "Filled or Empty ID missing" });
//     }

//     let productStockMap = {};
//     let totalFilledGallonStock = 0;
//     let totalEmptyGallonStock = 0;

//     for (const data of transferQueryRows) {
//       totalFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
//       totalEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

//       const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
//       if (Array.isArray(otherProducts)) {
//         for (const productData of otherProducts) {
//           const productId = productData["productId"] ?? "";
//           const quantity = productData["quantity"] ?? 0;
//           if (productId !== "") {
//             productStockMap[productId] = (productStockMap[productId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     let unloadedProductStockMap = {};
//     let totalUnloadedFilledGallonStock = 0;
//     let totalUnloadedEmptyGallonStock = 0;

//     for (const data of unloadedTransferQueryRows) {
//       totalUnloadedFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
//       totalUnloadedEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

//       const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
//       if (Array.isArray(otherProducts)) {
//         for (const productData of otherProducts) {
//           const productId = productData["productId"] ?? "";
//           const quantity = productData["quantity"] ?? 0;
//           if (productId !== "") {
//             unloadedProductStockMap[productId] = (unloadedProductStockMap[productId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     let sentProductStockMap = {};
//     let totalSentFilledGallonStock = 0;
//     let totalSentEmptyGallonStock = 0;

//     for (const data of sentTransferQueryRows) {
//       totalSentFilledGallonStock += data["FILLED_FIVE_GALLON_BOTTLE"] ?? 0;
//       totalSentEmptyGallonStock += data["EMPTY_FIVE_GALLON_BOTTLE"] ?? 0;

//       const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
//       if (Array.isArray(otherProducts)) {
//         for (const productData of otherProducts) {
//           const productId = productData["productId"] ?? "";
//           const quantity = productData["quantity"] ?? 0;
//           if (productId !== "") {
//             sentProductStockMap[productId] = (sentProductStockMap[productId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     let couponApprovedMap = {};
//     for (const data of couponTransferRows) {
//       const coupons = safeParse(data["COUPONS"]);
//       if (Array.isArray(coupons)) {
//         for (const coupon of coupons) {
//           const couponId = coupon["couponId"] ?? "";
//           const quantity = coupon["quantity"] ?? 0;
//           if (couponId !== "") {
//             couponApprovedMap[couponId] = (couponApprovedMap[couponId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     let couponUnloadingMap = {};
//     for (const data of couponUnloadingRows) {
//       const coupons = safeParse(data["COUPONS"]);
//       if (Array.isArray(coupons)) {
//         for (const coupon of coupons) {
//           const couponId = coupon["couponId"] ?? "";
//           const quantity = coupon["quantity"] ?? 0;
//           if (couponId !== "") {
//             couponUnloadingMap[couponId] = (couponUnloadingMap[couponId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     let couponSoldMap = {};
//     for (const data of couponBillRows) {
//       const couponsMap = safeParse(data["COUPON_DATA"]);
//       if (couponsMap) {
//         for (const couponData of Object.values(couponsMap)) {
//           const couponId = couponData["COUPON_ID"] ?? "";
//           let quantity = 0;
//           if (typeof couponData["QUANTITY"] === "number") quantity = Math.trunc(couponData["QUANTITY"]);
//           if (couponId !== "" && quantity > 0) {
//             couponSoldMap[couponId] = (couponSoldMap[couponId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     console.log("================== COUPON SECTION DEBUG ==================");
//     console.log("userId used for coupon queries : " + userId);
//     console.log("couponApprovedMap  : " + JSON.stringify(couponApprovedMap));
//     console.log("couponUnloadingMap : " + JSON.stringify(couponUnloadingMap));
//     console.log("couponSoldMap      : " + JSON.stringify(couponSoldMap));
//     console.log("==========================================================");

//     const actualFilledGallonStock = totalFilledGallonStock - totalUnloadedFilledGallonStock - totalSentFilledGallonStock;
//     const actualEmptyGallonStock = totalEmptyGallonStock - totalUnloadedEmptyGallonStock - totalSentEmptyGallonStock;

//     console.log("filled.................." + totalFilledGallonStock);
//     console.log("empty.................." + totalEmptyGallonStock);
//     console.log("unloaded filled.................." + totalUnloadedFilledGallonStock);
//     console.log("unloaded empty.................." + totalUnloadedEmptyGallonStock);
//     console.log("ACTUAL Filled: " + actualFilledGallonStock + ", ACTUAL Empty: " + actualEmptyGallonStock);

//     const filledSoldCount = Math.trunc(filledBottleAgg.filledSum ?? 0);
//     const returnBottleCount = Math.trunc(returnAgg.returnSum ?? 0);
//     const focBottleCount = Math.trunc(focBottleAgg.focSum ?? 0);
//     const mfocBottleCount = Math.trunc(mfocBottleAgg.mfocSum ?? 0);
//     const filledDamage = Math.trunc(damageFilledAgg.filledSum ?? 0);
//     const emptyDamage = Math.trunc(damageEmptyAgg.emptySum ?? 0);
//     const totalFocDeduction = Math.trunc(totalFocDeductionAgg.extraFocSum ?? 0);

//     console.log("============ FILLED STOCK CALCULATION ============");
//     console.log("Loaded Filled (from STOCK_TRANSFER LOADED)     : " + totalFilledGallonStock);
//     console.log("Unloaded Filled (UNLOADED transfers deducted)  : " + totalUnloadedFilledGallonStock);
//     console.log("Sent Filled (Driver LOADED deducted)           : " + totalSentFilledGallonStock);
//     console.log("Actual Filled in Truck                         : " + actualFilledGallonStock);
//     console.log("Filled Sold today                              : " + filledSoldCount);
//     console.log("Filled Damaged today                           : " + filledDamage);
//     console.log("FOC Bottles today                              : " + focBottleCount);
//     console.log("MFOC Bottles today                             : " + mfocBottleCount);
//     console.log("==================================================");

//     const updatedFilledStock = actualFilledGallonStock - (filledSoldCount + filledDamage + focBottleCount + mfocBottleCount);

//     console.log("updatedFilledStock: " + updatedFilledStock);

//     console.log("============ EMPTY STOCK CALCULATION ============");
//     console.log("Loaded Empty                                   : " + totalEmptyGallonStock);
//     console.log("Unloaded Empty                                 : " + totalUnloadedEmptyGallonStock);
//     console.log("Sent Empty                                     : " + totalSentEmptyGallonStock);
//     console.log("Actual Empty in Truck                          : " + actualEmptyGallonStock);
//     console.log("Return Bottles collected today                 : " + returnBottleCount);
//     console.log("Empty Damaged today                            : " + emptyDamage);
//     console.log("Total FOC Deduction                            : " + totalFocDeduction);
//     console.log("==================================================");

//     const updatedEmptyStock = actualEmptyGallonStock + (returnBottleCount - emptyDamage) - totalFocDeduction;

//     console.log("================== FILLED / EMPTY STOCK SUMMARY ==================");
//     console.log(`FILLED_FIVE_GALLON_BOTTLE_ID=${filledFiveGallonId} | BEFORE=${stockData["FILLED_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedFilledStock)=${updatedFilledStock}`);
//     console.log(`EMPTY_FIVE_GALLON_BOTTLE_ID =${emptyFiveGallonId} | BEFORE=${stockData["EMPTY_FIVE_GALLON_BOTTLE_STOCK"] ?? "N/A"} | AFTER(updatedEmptyStock)=${updatedEmptyStock}`);
//     console.log("====================================================================");

//     let allBillProducts = {};
//     let productSalesMap = {};
//     let couponPlusCoolerQuantity = 0;

//     for (const data of billsSnapshotRows) {
//       const productsMap = safeParse(data["PRODUCTS"]);
//       if (productsMap) {
//         for (const [key, productData] of Object.entries(productsMap)) {
//           const productId = productData["PRODUCT_ID"] ?? "";
//           const returnProductId = productData["RETURN_PRODUCT_ID"] ?? "";
//           const agreementType = productData["AGREEMENT_TYPE"] ?? "";
//           let quantity = 0;
//           if (typeof productData["QUANTITY"] === "number") quantity += Math.trunc(productData["QUANTITY"]);
//           if (typeof productData["FOC"] === "number") quantity += Math.trunc(productData["FOC"]);

//           if (productId !== "" && agreementType !== "") {
//             let targetProductId = productId;
//             if ((agreementType === "RETURN" || agreementType === "CANCEL" || agreementType === "WITH_TECHNICIAN") && returnProductId !== "") {
//               targetProductId = returnProductId;
//             }
//             allBillProducts[targetProductId] = agreementType;

//             const currentSales = productSalesMap[targetProductId] ?? 0;
//             if (agreementType === "RETURN" || agreementType === "CANCEL") {
//               productSalesMap[targetProductId] = currentSales - quantity;
//             } else if (agreementType === "WITH_TECHNICIAN") {
//               productSalesMap[targetProductId] = currentSales + quantity;
//             } else {
//               productSalesMap[targetProductId] = currentSales + quantity;
//             }
//           }
//         }
//       }

//       const couponsMap = safeParse(data["COUPON_DATA"]);
//       if (couponsMap) {
//         for (const couponData of Object.values(couponsMap)) {
//           const name = couponData["NAME"] ?? "";
//           let quantity = 0;
//           if (typeof couponData["QUANTITY"] === "number") quantity = Math.trunc(couponData["QUANTITY"]);
//           if (name.includes("J Coupon- 28+Cooler") || name.includes("U Coupon Cooler - 11")) {
//             couponPlusCoolerQuantity += quantity;
//           }
//         }
//       }
//     }

//     let serviceReturnProductMap = {};
//     for (const data of serviceReturnRows) {
//       const otherProducts = safeParse(data["OTHER_PRODUCTS"]);
//       if (Array.isArray(otherProducts)) {
//         for (const productData of otherProducts) {
//           const productId = productData["productId"] ?? "";
//           const quantity = productData["quantity"] ?? 0;
//           if (productId !== "") {
//             allBillProducts[productId] = "SERVICE_RETURN";
//             serviceReturnProductMap[productId] = (serviceReturnProductMap[productId] ?? 0) + quantity;
//           }
//         }
//       }
//     }

//     const allProductIds = new Set([
//       ...Object.keys(productStockMap),
//       ...Object.keys(allBillProducts),
//       ...Object.keys(serviceReturnProductMap),
//     ]);

//     console.log("================== PRODUCTS TO UPDATE ==================");
//     console.log("Total distinct PRODUCT_IDs (excluding filled/empty gallon) : " + allProductIds.size);
//     console.log("PRODUCT_IDs list : " + JSON.stringify(Array.from(allProductIds)));
//     console.log("==========================================================");

//     console.log("WRITE START | decrementInStock | Preparing BigQuery writes...");

//     const routeProductsRows = [];
//     routeProductsRows.push({ productId: filledFiveGallonId, stock: updatedFilledStock });
//     routeProductsRows.push({ productId: emptyFiveGallonId, stock: updatedEmptyStock });

//     for (const productId of allProductIds) {
//       const totalLoadedQuantity = productStockMap[productId] ?? 0;
//       const totalUnloadedQuantity = unloadedProductStockMap[productId] ?? 0;
//       const totalSentQuantity = sentProductStockMap[productId] ?? 0;
//       const serviceReturnQuantity = serviceReturnProductMap[productId] ?? 0;

//       const actualTransferQuantity = totalLoadedQuantity - totalUnloadedQuantity - totalSentQuantity + serviceReturnQuantity;
//       const totalSoldQuantity = productSalesMap[productId] ?? 0;
//       const remainingStock = actualTransferQuantity - totalSoldQuantity;

//       routeProductsRows.push({ productId, stock: remainingStock });

//       console.log(
//         `${productId} | LOADED=${totalLoadedQuantity} | UNLOADED=${totalUnloadedQuantity} | SENT=${totalSentQuantity} | SERVICE_RETURN=${serviceReturnQuantity} | ACTUAL_TRANSFER=${actualTransferQuantity} | SOLD=${totalSoldQuantity} | FINAL_STOCK=${remainingStock}`
//       );
//     }

//     const couponRows = [];
//     const allCouponIds = new Set([
//       ...Object.keys(couponApprovedMap),
//       ...Object.keys(couponUnloadingMap),
//       ...Object.keys(couponSoldMap),
//     ]);
//     for (const couponId of allCouponIds) {
//       const approvedQty = couponApprovedMap[couponId] ?? 0;
//       const unloadingQty = couponUnloadingMap[couponId] ?? 0;
//       const soldQty = couponSoldMap[couponId] ?? 0;
//       const finalCouponStock = approvedQty - unloadingQty - soldQty;
//       couponRows.push({ productId: couponId, stock: finalCouponStock });
//     }

//     console.log("================== WRITE SUMMARY (BEFORE COMMIT) ==================");
//     console.log("routeProductsRows count : " + routeProductsRows.length);
//     console.log("couponRows count        : " + couponRows.length);
//     console.log("TEST_MODE               : " + TEST_MODE);
//     console.log("======================================================================");

//     // ============================================================================
//     // ⭐ FINAL DEBUG SUMMARY — every query (Q0 to Q15), one table, so you can
//     // see at a glance: how many docs each query fetched, how many MB it
//     // scanned, and whether it was TODAY_ONLY / USER_SCOPED / SMALL_TABLE.
//     // Nothing here changes any query result or calculation — display only.
//     // ============================================================================
//     console.log("================== FULL QUERY DEBUG SUMMARY (Q0 -> LAST) ==================");
//     console.table(
//       queryDebugSummary.map((q) => ({
//         Query: q.label,
//         Scope: q.scope,
//         DocsFetched: q.docsFetched,
//         "MB Scanned": q.mbScanned,
//         CacheHit: q.cacheHit,
//       }))
//     );
//     const totalMbScanned = queryDebugSummary.reduce((sum, q) => sum + (q.mbScanned || 0), 0);
//     const totalDocsFetched = queryDebugSummary.reduce((sum, q) => sum + (q.docsFetched || 0), 0);
//     console.log(`TOTAL across all queries this run | MB scanned = ${totalMbScanned.toFixed(2)} | Docs fetched = ${totalDocsFetched}`);
//     console.log("=============================================================================");

//     const writeScript = `
//       BEGIN TRANSACTION;

//       MERGE ${T("STOCKS", "STOCKS_PRODUCTS")} T
//       USING (SELECT * FROM UNNEST(@routeProductsRows)) S
//       ON T.DOC_ID = @routeId AND T.PRODUCT_ID = S.productId
//       WHEN MATCHED THEN UPDATE SET STOCK = S.stock
//       WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@routeId, S.productId, S.stock);

//       ${
//         couponRows.length > 0
//           ? `MERGE ${T("STOCKS", "STOCKS_PRODUCTS")} T
//              USING (SELECT * FROM UNNEST(@couponRows)) S
//              ON T.DOC_ID = @userId AND T.PRODUCT_ID = S.productId
//              WHEN MATCHED THEN UPDATE SET STOCK = S.stock
//              WHEN NOT MATCHED THEN INSERT (DOC_ID, PRODUCT_ID, STOCK) VALUES (@userId, S.productId, S.stock);`
//           : "-- no coupon rows to write"
//       }

//       COMMIT TRANSACTION;
//     `;

//     try {
//       let bqWriteSuccess = false;
//       let lastError = null;
//       const maxRetries = 5;

//       for (let attempt = 1; attempt <= maxRetries && !bqWriteSuccess; attempt++) {
//         try {
//           await bigquery.query({
//             query: writeScript,
//             params: {
//               routeProductsRows,
//               couponRows: couponRows.length > 0 ? couponRows : [{ productId: "", stock: 0 }],
//               routeId,
//               userId,
//               updatedFilledStock,
//               updatedEmptyStock,
//             },
//             types: {
//               routeProductsRows: [{ productId: "STRING", stock: "NUMERIC" }],
//               couponRows: [{ productId: "STRING", stock: "NUMERIC" }],
//             },
//             useLegacySql: false,
//           });
//           bqWriteSuccess = true;
//           console.log(`WRITE SUCCESS | decrementInStock | attempt=${attempt} | STOCKS_PRODUCTS write committed`);
//         } catch (err) {
//           lastError = err;
//           const isConcurrencyError = err.message && err.message.includes("concurrent update");
//           console.error(`WRITE ATTEMPT FAILED | attempt=${attempt}/${maxRetries} | isConcurrencyError=${isConcurrencyError} | Error: ${err.message}`);

//           if (!isConcurrencyError) {
//             throw err;
//           }
//           if (attempt < maxRetries) {
//             const delayMs = 300 * attempt + Math.floor(Math.random() * 200);
//             console.log(`RETRYING BQ WRITE | waiting ${delayMs}ms before attempt ${attempt + 1}`);
//             await new Promise((resolve) => setTimeout(resolve, delayMs));
//           }
//         }
//       }

//       if (!bqWriteSuccess) {
//         throw lastError;
//       }

//       try {
//         await db.collection("STOCKS").doc(routeId).set(
//           {
//             FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedFilledStock,
//             EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock,
//           },
//           { merge: true }
//         );

//         const fsBatch = db.batch();
//         const stockRef = db.collection("STOCKS").doc(routeId);

//         for (const row of routeProductsRows) {
//           fsBatch.set(
//             stockRef.collection("PRODUCTS").doc(row.productId),
//             { STOCK: row.stock },
//             { merge: true }
//           );
//         }

//         for (const row of couponRows) {
//           fsBatch.set(
//             db.collection("STOCKS").doc(userId).collection("PRODUCTS").doc(row.productId),
//             { STOCK: row.stock },
//             { merge: true }
//           );
//         }

//         await fsBatch.commit();
//         console.log(`FIRESTORE WRITE SUCCESS | STOCKS/${routeId} + PRODUCTS subcollection`);
//       } catch (fsError) {
//         console.error(`FIRESTORE MIRROR WRITE ERROR | STOCKS/${routeId} | Error: ${fsError.message}`);
//       }

//       console.log("================== WRITE CONFIRMATION (AFTER COMMIT) ==================");
//       console.log(`DOC_ID (route) : ${routeId} | Rows written : ${routeProductsRows.length}`);
//       console.log(`DOC_ID (userId) : ${userId} | Coupon rows written : ${couponRows.length}`);
//       console.log("=========================================================================");
//     } catch (writeError) {
//       console.error(`WRITE ERROR | decrementInStock | write transaction failed | Error: ${writeError.message}`);
//       throw writeError;
//     }

//     console.log("--- Stock Decrement Successfully Completed ---");

//     return res.status(200).json({
//       success: true,
//       message: "Stock decremented successfully",
//       data: { updatedFilledStock, updatedEmptyStock },
//     });
//   } catch (e) {
//     console.error("Error while decrementing stock: " + e);
//     return res.status(500).json({ error: e.message });
//   }
// };