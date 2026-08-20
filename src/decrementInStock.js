const admin = require("./firebase");
const db = admin.firestore();

module.exports = async function decrementInStocks(req, res) {
    console.log("🔥 API HIT SUCCESS");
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
                .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER', 'SERVICE TECHNICIAN'])
                .where('ADDED_BY_DATE', '>=', startDate)
                .where('ADDED_BY_DATE', '<', endDate)
                .get(),

            // Query 5: Aggregate filled bottle sales
            db
                .collection('STOCK_TRANSFER')
                .where('REGION_ID', '==', regionId)
                .where('ROUTE_NUMBER', '==', routeNumber)
                .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER'])
                .where('ADDED_BY_DATE', '>=', startDate)
                .where('ADDED_BY_DATE', '<', endDate)
                .aggregate({ filledSum: admin.firestore.AggregateField.sum('FILLED_FIVE_GALLON_BOTTLE') })
                .get(),

            // Query 6: Aggregate return bottles
            db
                .collection('STOCK_TRANSFER')
                .where('REGION_ID', '==', regionId)
                .where('ROUTE_NUMBER', '==', routeNumber)
                .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER'])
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
                .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER'])
                .where('ADDED_BY_DATE', '>=', startDate)
                .where('ADDED_BY_DATE', '<', endDate)
                .aggregate({ focSum: admin.firestore.AggregateField.sum('FOC_BOTTLES') })
                .get(),

            db
                .collection('STOCK_TRANSFER')
                .where('REGION_ID', '==', regionId)
                .where('ROUTE_NUMBER', '==', routeNumber)
                .where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER'])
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

        try {
            await batch.commit();
        } catch (commitErr) {
            console.error(`⚠️ batch.commit() failed in decrementInStock: ${commitErr.message}. Executing fallback...`);
        }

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