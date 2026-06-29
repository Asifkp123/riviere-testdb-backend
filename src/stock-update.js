const admin = require("./firebase");
const db = admin.firestore();

module.exports = async function updateFiveGallonStock(req, res) {
    try {
        // ===============================
        // 1️⃣ PARAMETERS (FROM FLUTTER)
        // ===============================
        const {
            loginUserId,
            billId,
            routeIdList,
            route,
            loginJobRole,
            regionId,
            freshCoolerProductId
        } = req.body;

        // ===============================
        // 2️⃣ STRICT VALIDATION
        // ===============================
        if (!loginUserId || typeof loginUserId !== "string")
            return res.status(400).json({ error: "Invalid loginUserId" });

        if (!billId || typeof billId !== "string")
            return res.status(400).json({ error: "Invalid billId" });

        if (!loginJobRole || typeof loginJobRole !== "string")
            return res.status(400).json({ error: "Invalid loginJobRole" });

        if (!regionId || typeof regionId !== "string")
            return res.status(400).json({ error: "Invalid regionId" });

        if (!freshCoolerProductId || typeof freshCoolerProductId !== "string")
            return res.status(400).json({ error: "Invalid freshCoolerProductId" });

        // ===============================
        // 3️⃣ DATE SETUP
        // ===============================
        // const now = new Date();
        // const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        // const startOfTomorrow = new Date(startOfToday);
        // startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

        // const startOfTodayTs = admin.firestore.Timestamp.fromDate(startOfToday);
        // const startOfTomorrowTs = admin.firestore.Timestamp.fromDate(startOfTomorrow);
        const now = new Date();
        const uaeNow = new Date(now.getTime() + (4 * 60 * 60 * 1000));
        const pad = (n) => String(n).padStart(2, '0');
        const startDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 00:00:00`;
        const endDate = `${uaeNow.getUTCFullYear()}-${pad(uaeNow.getUTCMonth() + 1)}-${pad(uaeNow.getUTCDate())} 23:59:59`;
        console.log(`--- DEBUG: Role: ${loginJobRole} | Route: ${route} | User: ${loginUserId} ---`);

        // ===============================
        // 4️⃣ DETERMINE USER TYPE
        // ===============================
        const isSalesman = loginJobRole === "Salesman" || loginJobRole === "Driver";

        let docId, billField, billValue, addedByType, transferField, transferValue;

        if (!isSalesman) {
            docId = loginUserId;
            billField = 'ADDED_BY_ID';
            billValue = loginUserId;
            addedByType = "Sales Executive";
            transferField = 'TRANSFER_TO_EXECUTIVE_ID';
            transferValue = loginUserId;
        } else {
            const staffRouteId = routeIdList;
            if (!staffRouteId || staffRouteId.length === 0) {
                console.log("No route ID available for this staff.");
                return res.status(200).json({ message: "No route ID available for this staff." });
            }
            if (!route) {
                console.error("READ ERROR | updateFiveGallonStock | route is null or missing for Salesman/Driver role.");
                return res.status(400).json({ error: "Route is required for Salesman/Driver role." });
            }
            docId = staffRouteId[0];
            billField = 'ROUTE_NUMBER';
            billValue = route;
            transferField = 'TRANSFER_TO_ROUTE_NUMBER';
            transferValue = route;
            addedByType = "Driver";
        }

        // ===============================
        // 5️⃣ BUILD QUERIES
        // ===============================
        let baseBillQuery = db.collection('STOCK_TRANSFER')
            .where('REGION_ID', '==', regionId)
            .where(billField, '==', billValue)
            .where('ADDED_BY_DATE', '>=', startDate)
            .where('ADDED_BY_DATE', '<', endDate)

        if (isSalesman) {
            baseBillQuery = baseBillQuery.where('ADDED_BY_DESIGNATION', 'in', ['SALESMAN', 'DRIVER']);
        }

        let damageFilledQuery = db.collection('MARK_DAMAGE')
            .where('REGION_ID', '==', regionId)
            .where('ADDED_DATE', '>=', startDate)
            .where('ADDED_DATE', '<', endDate)

        if (!isSalesman) {
            damageFilledQuery = damageFilledQuery.where('ADDED_BY', '==', loginUserId);
        } else {
            damageFilledQuery = damageFilledQuery.where('ROUTE_NUMBER', 'array-contains', route);
        }

        let damageEmptyQuery = db.collection('MARK_DAMAGE')
            .where('REGION_ID', '==', regionId)
            .where('ADDED_DATE', '>=', startDate)
            .where('ADDED_DATE', '<', endDate)

        if (!isSalesman) {
            damageEmptyQuery = damageEmptyQuery.where('ADDED_BY', '==', loginUserId);
        } else {
            damageEmptyQuery = damageEmptyQuery.where('ROUTE_NUMBER', 'array-contains', route);
        }

        // ===============================
        // 6️⃣ EXECUTE ALL READS IN PARALLEL (#1 to #11)
        // ===============================
        console.log("READ START | updateFiveGallonStock | Executing parallel Firestore reads READ #1 to READ #11...");

        let stockDoc, transferQuery, unloadedTransferQuery, sentTransferQuery,
            billDocs, fiveGallonResult, emptyGallonResult, focBottleResult,
            mfocBottleResult, couponTransferDocs, couponUnloadingDocs, couponBillDocs;

        try {
            [
                stockDoc,
                transferQuery,
                unloadedTransferQuery,
                sentTransferQuery,
                billDocs,
                fiveGallonResult,
                emptyGallonResult,
                focBottleResult,
                mfocBottleResult,
                couponTransferDocs,
                couponUnloadingDocs,
                couponBillDocs,
            ] = await Promise.all([

                // READ #1 — STOCKS/{docId}
                db.collection("STOCKS").doc(docId).get(),

                // READ #2 — STOCK_TRANSFER: Loaded transfers
                db.collection('STOCK_TRANSFER')
                    .where(transferField, '==', transferValue)
                    .where('TRANSFER_STATUS', '==', 'Approved')
                    .where('REGION_ID', '==', regionId)
                    .where('TRANSFER_TYPE', '==', 'LOADED')
                    .where('ADDED_DATE', '>=', startDate)
                    .where('ADDED_DATE', '<', endDate)
                    .get(),

                // READ #3 — STOCK_TRANSFER: Unloaded transfers
                db.collection('STOCK_TRANSFER')
                    .where(transferField, '==', transferValue)
                    .where('TRANSFER_STATUS', '==', 'Approved')
                    .where('REGION_ID', '==', regionId)
                    .where('TRANSFER_TYPE', '==', 'UNLOADED')
                    .where('ADDED_DATE', '>=', startDate)
                    .where('ADDED_DATE', '<', endDate)
                    .get(),

                // READ #4 — STOCK_TRANSFER: Sent transfers
                db.collection('STOCK_TRANSFER')
                    .where('ADDED_BY', '==', loginUserId)
                    .where('TRANSFER_STATUS', '==', 'Approved')
                    .where('REGION_ID', '==', regionId)
                    .where('TRANSFER_TYPE', '==', 'LOADED')
                    .where('ADDED_DATE', '>=', startDate)
                    .where('ADDED_DATE', '<', endDate)
                    .get(),

                // READ #5 — STOCK_TRANSFER: Bill docs (baseBillQuery)
                baseBillQuery.get(),

                // READ #6 — Aggregate: FILLED_FIVE_GALLON_BOTTLE on baseBillQuery
                baseBillQuery.aggregate({ fiveGallon: admin.firestore.AggregateField.sum('FILLED_FIVE_GALLON_BOTTLE') }).get(),

                // READ #7 — Aggregate: RETURN_BOTTLES on baseBillQuery
                baseBillQuery.aggregate({ returnBottles: admin.firestore.AggregateField.sum('RETURN_BOTTLES') }).get(),

                // READ #8 — Aggregate: FOC_BOTTLES on baseBillQuery
                baseBillQuery.aggregate({ focBottles: admin.firestore.AggregateField.sum('FOC_BOTTLES') }).get(),

                // READ #9 — Aggregate: M_FOC_BOTTLES on baseBillQuery
                baseBillQuery.aggregate({ mfocBottles: admin.firestore.AggregateField.sum('M_FOC_BOTTLES') }).get(),

                // READ #10 — STOCK_TRANSFER: Coupon transfers (no date filter — all-time)
                db.collection('STOCK_TRANSFER')
                    .where('TRANSFER_TO_STAFF_ID', '==', loginUserId)
                    .where('TRANSFER_TYPE', '==', 'COUPON_TRANSFER')
                    .where('TRANSFER_STATUS', '==', 'Approved')
                    .where('TYPE', '==', 'LOADING')
                    .get(),
                db.collection('STOCK_TRANSFER')
                    .where('TRANSFER_TO_STAFF_ID', '==', loginUserId)
                    .where('TRANSFER_TYPE', '==', 'COUPON_TRANSFER')
                    .where('TRANSFER_STATUS', '==', 'Approved')
                    .where('TYPE', '==', 'UNLOADING')
                    .get(),
                // READ #11 — BILLS: Coupon book docs (no date filter — all-time)
                db.collection('BILLS')
                    .where('ADDED_BY_ID', '==', loginUserId)
                    .where('COUPON_BOOK', '==', 'YES')
                    .get(),
            ]);

            console.log(`READ SUCCESS | READ #1  | STOCKS/${docId} | exists=${stockDoc.exists}`);
            console.log(`READ SUCCESS | READ #2  | STOCK_TRANSFER Loaded Transfers | docs=${transferQuery.size}`);
            console.log(`READ SUCCESS | READ #3  | STOCK_TRANSFER Unloaded Transfers | docs=${unloadedTransferQuery.size}`);
            console.log(`READ SUCCESS | READ #4  | STOCK_TRANSFER Sent Transfers | docs=${sentTransferQuery.size}`);
            console.log(`READ SUCCESS | READ #5  | STOCK_TRANSFER Bill Docs (baseBillQuery) | docs=${billDocs.size}`);
            console.log(`READ SUCCESS | READ #6  | Aggregate STOCK_TRANSFER FILLED_FIVE_GALLON_BOTTLE | value=${fiveGallonResult.data()['fiveGallon'] ?? 0}`);
            console.log(`READ SUCCESS | READ #7  | Aggregate STOCK_TRANSFER RETURN_BOTTLES | value=${emptyGallonResult.data()['returnBottles'] ?? 0}`);
            console.log(`READ SUCCESS | READ #8  | Aggregate STOCK_TRANSFER FOC_BOTTLES | value=${focBottleResult.data()['focBottles'] ?? 0}`);
            console.log(`READ SUCCESS | READ #9  | Aggregate STOCK_TRANSFER M_FOC_BOTTLES | value=${mfocBottleResult.data()['mfocBottles'] ?? 0}`);
            console.log(`READ SUCCESS | READ #10 | STOCK_TRANSFER Coupon Transfers (all-time) | docs=${couponTransferDocs.size}`);
            console.log(`READ SUCCESS | READ #11 | BILLS Coupon Book (all-time) | docs=${couponBillDocs.size}`);

        } catch (readError) {
            console.error(`READ ERROR | updateFiveGallonStock | Parallel reads READ #1 to READ #11 failed | Error: ${readError.message}`);
            throw readError;
        }

        // ===============================
        // 7️⃣ DAMAGE AGGREGATE READS (#12 & #13)
        // ===============================
        console.log("READ START | updateFiveGallonStock | Executing damage aggregate reads READ #12 and READ #13...");

        let damageFilledAgg, damageEmptyAgg;

        try {
            [damageFilledAgg, damageEmptyAgg] = await Promise.all([
                // READ #12 — Aggregate: FILLED_FIVE_GALLON_BOTTLE on MARK_DAMAGE
                damageFilledQuery.aggregate({ filledSum: admin.firestore.AggregateField.sum('FILLED_FIVE_GALLON_BOTTLE') }).get(),

                // READ #13 — Aggregate: EMPTY_FIVE_GALLON_BOTTLE on MARK_DAMAGE
                damageEmptyQuery.aggregate({ emptySum: admin.firestore.AggregateField.sum('EMPTY_FIVE_GALLON_BOTTLE') }).get(),
            ]);

            console.log(`READ SUCCESS | READ #12 | Aggregate MARK_DAMAGE FILLED_FIVE_GALLON_BOTTLE (damage filled) | value=${damageFilledAgg.data()['filledSum'] ?? 0}`);
            console.log(`READ SUCCESS | READ #13 | Aggregate MARK_DAMAGE EMPTY_FIVE_GALLON_BOTTLE (damage empty) | value=${damageEmptyAgg.data()['emptySum'] ?? 0}`);

        } catch (damageReadError) {
            console.error(`READ ERROR | updateFiveGallonStock | Damage aggregate reads READ #12 and READ #13 failed | Error: ${damageReadError.message}`);
            throw damageReadError;
        }

        // ===============================
        // 8️⃣ VALIDATE STOCK DOC
        // ===============================
        if (!stockDoc.exists) {
            console.error(`READ ERROR | READ #1 | STOCKS/${docId} | Document does not exist. Stock update aborted.`);
            return res.status(200).json({ message: `Stock document not found for docId: ${docId}` });
        }

        const stockData = stockDoc.data();
        const filledFiveGallonId = stockData['FILLED_FIVE_GALLON_BOTTLE_ID'] ?? "";
        const emptyFiveGallonId = stockData['EMPTY_FIVE_GALLON_BOTTLE_ID'] ?? "";
        console.log(`READ SUCCESS | READ #1 | STOCKS/${docId} | filledFiveGallonId=${filledFiveGallonId} | emptyFiveGallonId=${emptyFiveGallonId}`);

        // ===============================
        // 9️⃣ PROCESS LOADED TRANSFERS
        // ===============================
        const productStockMap = {};
        let totalFilledGallonStock = 0;
        let totalEmptyGallonStock = 0;

        for (const doc of transferQuery.docs) {
            const data = doc.data();
            totalFilledGallonStock += (typeof data['FILLED_FIVE_GALLON_BOTTLE'] === 'number' ? data['FILLED_FIVE_GALLON_BOTTLE'] : 0);
            totalEmptyGallonStock += (typeof data['EMPTY_FIVE_GALLON_BOTTLE'] === 'number' ? data['EMPTY_FIVE_GALLON_BOTTLE'] : 0);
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
        console.log(`PROCESS SUCCESS | READ #2 | STOCK_TRANSFER Loaded | totalFilledGallonStock=${totalFilledGallonStock} | totalEmptyGallonStock=${totalEmptyGallonStock} | otherProductIds=${Object.keys(productStockMap).length}`);

        // ===============================
        // 🔟 PROCESS UNLOADED TRANSFERS
        // ===============================
        let totalUnloadedFilledGallonStock = 0;
        let totalUnloadedEmptyGallonStock = 0;
        const unloadedProductStockMap = {};

        for (const doc of unloadedTransferQuery.docs) {
            const data = doc.data();
            totalUnloadedFilledGallonStock += (typeof data['FILLED_FIVE_GALLON_BOTTLE'] === 'number' ? data['FILLED_FIVE_GALLON_BOTTLE'] : 0);
            totalUnloadedEmptyGallonStock += (typeof data['EMPTY_FIVE_GALLON_BOTTLE'] === 'number' ? data['EMPTY_FIVE_GALLON_BOTTLE'] : 0);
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
        console.log(`PROCESS SUCCESS | READ #3 | STOCK_TRANSFER Unloaded | totalUnloadedFilledGallonStock=${totalUnloadedFilledGallonStock} | totalUnloadedEmptyGallonStock=${totalUnloadedEmptyGallonStock}`);

        // ===============================
        // 1️⃣1️⃣ PROCESS SENT TRANSFERS
        // ===============================
        let totalSentFilledGallonStock = 0;
        let totalSentEmptyGallonStock = 0;
        const sentProductStockMap = {};

        for (const doc of sentTransferQuery.docs) {
            const data = doc.data();
            totalSentFilledGallonStock += (typeof data['FILLED_FIVE_GALLON_BOTTLE'] === 'number' ? data['FILLED_FIVE_GALLON_BOTTLE'] : 0);
            totalSentEmptyGallonStock += (typeof data['EMPTY_FIVE_GALLON_BOTTLE'] === 'number' ? data['EMPTY_FIVE_GALLON_BOTTLE'] : 0);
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
        console.log(`PROCESS SUCCESS | READ #4 | STOCK_TRANSFER Sent | totalSentFilledGallonStock=${totalSentFilledGallonStock} | totalSentEmptyGallonStock=${totalSentEmptyGallonStock}`);

        // ===============================
        // 1️⃣2️⃣ PROCESS COUPON TRANSFERS
        // ===============================
        const couponApprovedMap = {};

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
        console.log(`PROCESS SUCCESS | READ #10 | STOCK_TRANSFER Coupon Transfers | uniqueCouponIds=${Object.keys(couponApprovedMap).length} | approvedMap=${JSON.stringify(couponApprovedMap)}`);
        const couponUnloadingMap = {};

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
        console.log(`PROCESS SUCCESS | READ #10 | UNLOADING | uniqueCouponIds=${Object.keys(couponUnloadingMap).length} | unloadingMap=${JSON.stringify(couponUnloadingMap)}`);
        // ===============================
        // 1️⃣3️⃣ PROCESS COUPON BILLS
        // ===============================
        const couponSoldMap = {};

        for (const doc of couponBillDocs.docs) {
            const data = doc.data();
            const couponsMap = data['COUPON_DATA'];
            if (couponsMap && typeof couponsMap === 'object') {
                for (const [key, couponData] of Object.entries(couponsMap)) {
                    const couponId = couponData['COUPON_ID'] ?? '';
                    let quantity = 0;
                    if (typeof couponData['QUANTITY'] === 'number') {
                        quantity = Math.trunc(couponData['QUANTITY']);
                    }
                    if (couponId !== '' && quantity > 0) {
                        couponSoldMap[couponId] = (couponSoldMap[couponId] ?? 0) + quantity;
                    }
                }
            }
        }
        console.log(`PROCESS SUCCESS | READ #11 | BILLS Coupon Book | uniqueCouponIds=${Object.keys(couponSoldMap).length} | soldMap=${JSON.stringify(couponSoldMap)}`);

        // ===============================
        // 1️⃣4️⃣ EXTRACT AGGREGATES
        // ===============================
        const damageFilledSum = Math.trunc(damageFilledAgg.data()['filledSum'] ?? 0);
        const damageEmptySum = Math.trunc(damageEmptyAgg.data()['emptySum'] ?? 0);
        const fiveGallonBottleCount = Math.trunc(fiveGallonResult.data()['fiveGallon'] ?? 0);
        const emptyGallonBottleCount = Math.trunc(emptyGallonResult.data()['returnBottles'] ?? 0);
        const focBottleCount = Math.trunc(focBottleResult.data()['focBottles'] ?? 0);
        const mfocBottleCount = Math.trunc(mfocBottleResult.data()['mfocBottles'] ?? 0);

        // ===============================
        // 1️⃣5️⃣ FINAL CALCULATIONS
        // ===============================
        const actualFilledGallonStock = totalFilledGallonStock -
            (totalUnloadedFilledGallonStock + totalSentFilledGallonStock);

        const actualEmptyGallonStock = totalEmptyGallonStock -
            (totalUnloadedEmptyGallonStock + totalSentEmptyGallonStock);

        const updatedStock = actualFilledGallonStock -
            (fiveGallonBottleCount + damageFilledSum + focBottleCount + mfocBottleCount);

        const updatedEmptyStock = actualEmptyGallonStock + (emptyGallonBottleCount - damageEmptySum);

        console.log("--- CALCULATION RESULTS ---");
        console.log(`Actual Load Base (Loaded - Unloaded - Sent): ${actualFilledGallonStock}`);
        console.log(`Sales Count Found: ${fiveGallonBottleCount}`);
        console.log(`M_FOC Count Found: ${mfocBottleCount}`);
        console.log(`FOC Count Found: ${focBottleCount}`);
        console.log(`Damage Found: ${damageFilledSum}`);
        console.log(`FINAL STOCK VALUE: ${updatedStock}`);
        console.log("---------------------------");

        // ===============================
        // 1️⃣6️⃣ PROCESS BILLS FOR OTHER PRODUCTS
        // ===============================
        const allBillProducts = {};
        const productSalesMap = {};
        let couponPlusCoolerQuantity = 0;

        for (const doc of billDocs.docs) {
            const data = doc.data();
            const productsMap = data['PRODUCTS'];
            if (productsMap && typeof productsMap === 'object') {
                for (const [key, productData] of Object.entries(productsMap)) {
                    const productId = productData['PRODUCT_ID'] ?? '';
                    const returnProductId = productData['RETURN_PRODUCT_ID'] ?? '';
                    const agreementType = productData['AGREEMENT_TYPE'] ?? '';
                    let quantity = 0;
                    if (typeof productData['QUANTITY'] === 'number') {
                        quantity = Math.trunc(productData['QUANTITY'] || 0) + Math.trunc(productData['FOC'] || 0);
                    }
                    // ✅ FOC add
                    const focQty = typeof productData['FOC'] === 'number' ? Math.trunc(productData['FOC']) : 0;
                    quantity = quantity + focQty;

                    if (productId !== '' && agreementType !== '') {
                        const targetProductId =
                            (agreementType === "RETURN" || agreementType === "CANCEL") && returnProductId !== ''
                                ? returnProductId
                                : productId;

                        allBillProducts[targetProductId] = agreementType;
                        const currentSales = productSalesMap[targetProductId] ?? 0;
                        if (agreementType === "RETURN" || agreementType === "CANCEL") {
                            productSalesMap[targetProductId] = currentSales - quantity;
                        } else {
                            productSalesMap[targetProductId] = currentSales + quantity;
                        }
                    }
                }
            }

            const couponsMap = data['COUPON_DATA'];
            if (couponsMap && typeof couponsMap === 'object') {
                for (const [key, couponData] of Object.entries(couponsMap)) {
                    const name = couponData['NAME'] ?? '';
                    let quantity = 0;
                    if (typeof couponData['QUANTITY'] === 'number') {
                        quantity = Math.trunc(couponData['QUANTITY']);
                    }
                    if (name.includes('J Coupon- 28+Cooler') || name.includes('U Coupon Cooler - 11')) {
                        allBillProducts[freshCoolerProductId] = "NIL";
                        couponPlusCoolerQuantity += quantity;
                    }
                }
            }
        }

        if (Object.prototype.hasOwnProperty.call(allBillProducts, freshCoolerProductId)) {
            productSalesMap[freshCoolerProductId] =
                (productSalesMap[freshCoolerProductId] ?? 0) + couponPlusCoolerQuantity;
        }

        console.log(`PROCESS SUCCESS | READ #5 | STOCK_TRANSFER Bill Docs | otherProductsFound=${Object.keys(allBillProducts).length} | couponPlusCoolerQuantity=${couponPlusCoolerQuantity}`);

        // ===============================
        // 1️⃣7️⃣ QUEUE BATCH WRITES
        // ===============================
        console.log("WRITE START | updateFiveGallonStock | Preparing and queuing batch writes WRITE #1 to WRITE #6...");

        const batch = db.batch();
        const stockRef = db.collection("STOCKS").doc(docId);

        // WRITE #1 — STOCKS/{docId}/PRODUCTS/{filledFiveGallonId} → { STOCK: updatedStock }
        batch.set(
            stockRef.collection("PRODUCTS").doc(filledFiveGallonId),
            { STOCK: updatedStock },
            { merge: true }
        );
        console.log(`WRITE QUEUED | WRITE #1 | STOCKS/${docId}/PRODUCTS/${filledFiveGallonId} | STOCK=${updatedStock}`);

        // WRITE #2 — STOCKS/{docId} → { FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedStock }
        batch.set(
            stockRef,
            { FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedStock },
            { merge: true }
        );
        console.log(`WRITE QUEUED | WRITE #2 | STOCKS/${docId} | FILLED_FIVE_GALLON_BOTTLE_STOCK=${updatedStock}`);

        // WRITE #3 — STOCKS/{docId}/PRODUCTS/{emptyFiveGallonId} → { STOCK: updatedEmptyStock }
        batch.set(
            stockRef.collection("PRODUCTS").doc(emptyFiveGallonId),
            { STOCK: updatedEmptyStock },
            { merge: true }
        );
        console.log(`WRITE QUEUED | WRITE #3 | STOCKS/${docId}/PRODUCTS/${emptyFiveGallonId} | STOCK=${updatedEmptyStock}`);

        // WRITE #4 — STOCKS/{docId} → { EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock }
        batch.set(
            stockRef,
            { EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock },
            { merge: true }
        );
        console.log(`WRITE QUEUED | WRITE #4 | STOCKS/${docId} | EMPTY_FIVE_GALLON_BOTTLE_STOCK=${updatedEmptyStock}`);

        // WRITE #5 — STOCKS/{docId}/PRODUCTS/{productId} → { STOCK: remainingStock } (other products loop)
        let otherProductWriteCount = 0;
        const allProductIds = new Set([
            ...Object.keys(productStockMap),
            ...Object.keys(allBillProducts),
        ]);
        // for (const productId of Object.keys(allBillProducts)) {
        for (const productId of allProductIds) {
            const actualTransferQuantity =
                (productStockMap[productId] ?? 0) -
                (unloadedProductStockMap[productId] ?? 0) -
                (sentProductStockMap[productId] ?? 0);

            const remainingStock = actualTransferQuantity - (productSalesMap[productId] ?? 0);

            batch.set(
                stockRef.collection("PRODUCTS").doc(productId),
                { STOCK: remainingStock },
                { merge: true }
            );
            console.log(`WRITE QUEUED | WRITE #5 | STOCKS/${docId}/PRODUCTS/${productId} | STOCK=${remainingStock} | actualTransfer=${actualTransferQuantity} | sold=${productSalesMap[productId] ?? 0}`);
            otherProductWriteCount++;
        }
        console.log(`WRITE QUEUED | WRITE #5 SUMMARY | Other Products loop complete | totalProductsQueued=${otherProductWriteCount}`);
        const allCouponIds = new Set([
            ...Object.keys(couponApprovedMap),
            ...Object.keys(couponUnloadingMap),
            ...Object.keys(couponSoldMap),
        ]);

        // WRITE #6 — STOCKS/{loginUserId}/PRODUCTS/{couponId} → { STOCK: finalCouponStock } (coupon loop)
        let couponWriteCount = 0;
        for (const couponId of allCouponIds) {
            const approvedQty = couponApprovedMap[couponId] ?? 0;
            const unloadingQty = couponUnloadingMap[couponId] ?? 0;
            const soldQty = couponSoldMap[couponId] ?? 0;
            const finalCouponStock = approvedQty - unloadingQty - soldQty;
            console.log(`DEBUG COUPON | couponId=${couponId} | Loaded=${approvedQty} | Unloaded=${unloadingQty} | Sold=${soldQty} | Final=${finalCouponStock}`);
            batch.set(
                db.collection("STOCKS").doc(loginUserId).collection("PRODUCTS").doc(couponId),
                { STOCK: finalCouponStock },
                { merge: true }
            );
            console.log(`WRITE QUEUED | WRITE #6 | STOCKS/${loginUserId}/PRODUCTS/${couponId} | Approved=${approvedQty} | Unloading=${unloadingQty} | Sold=${soldQty} | STOCK=${finalCouponStock}`);
            couponWriteCount++;
        }
        console.log(`WRITE QUEUED | WRITE #6 SUMMARY | Coupon Stock loop complete | totalCouponsQueued=${couponWriteCount}`);

        // ===============================
        // 1️⃣8️⃣ COMMIT BATCH + lastBillStockUpdate IN PARALLEL
        // ===============================
        console.log("WRITE START | updateFiveGallonStock | Committing batch (WRITE #1–#6) and lastBillStockUpdate (WRITE #7) in parallel...");

        try {
            await Promise.all([
                batch.commit(),
                lastBillStockUpdate(loginUserId, billId, loginJobRole, routeIdList),
            ]);

            console.log(`WRITE SUCCESS | WRITE #1 | STOCKS/${docId}/PRODUCTS/${filledFiveGallonId} | STOCK=${updatedStock} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #2 | STOCKS/${docId} | FILLED_FIVE_GALLON_BOTTLE_STOCK=${updatedStock} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #3 | STOCKS/${docId}/PRODUCTS/${emptyFiveGallonId} | STOCK=${updatedEmptyStock} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #4 | STOCKS/${docId} | EMPTY_FIVE_GALLON_BOTTLE_STOCK=${updatedEmptyStock} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #5 | STOCKS/${docId}/PRODUCTS/[otherProducts] | totalProducts=${otherProductWriteCount} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #6 | STOCKS/${loginUserId}/PRODUCTS/[coupons] | totalCoupons=${couponWriteCount} | Written successfully`);
            console.log(`WRITE SUCCESS | WRITE #7 | lastBillStockUpdate | BILLS/${billId} | Written successfully`);

        } catch (writeError) {
            console.error(`WRITE ERROR | updateFiveGallonStock | batch.commit() or lastBillStockUpdate (WRITE #1–#7) failed | BILLS/${billId} | Error: ${writeError.message}`);
            throw writeError;
        }

        console.log("--- Stock Update Successfully Completed ---");
        return res.status(200).json({
            success: true,
            message: "Stock Update Successfully Completed",
            data: {
                updatedStock,
                updatedEmptyStock,
                actualFilledGallonStock,
                actualEmptyGallonStock,
                fiveGallonBottleCount,
                damageFilledSum,
                focBottleCount,
                mfocBottleCount,
                damageEmptySum
            }
        });

    } catch (e) {
        console.error(`ERROR | updateFiveGallonStock | Unhandled top-level error | Error: ${e.message}`);
        return res.status(500).json({ error: e.message || "Internal server error" });
    }
};

// ===============================
// HELPER: lastBillStockUpdate (WRITE #7)
// ===============================
async function lastBillStockUpdate(loginUserId, billId, loginJobRole, routeIdList) {
    try {
        const addedDate = new Date();

        let docId;
        if (loginJobRole !== "Salesman") {
            docId = loginUserId;
        } else {
            if (!routeIdList || routeIdList.length === 0) {
                console.log("lastBillStockUpdate | No route ID available for this staff. Skipping.");
                return;
            }
            docId = routeIdList[0];
        }

        console.log(`lastBillStockUpdate | START | docId=${docId} | billId=${billId} | loginJobRole=${loginJobRole}`);

        const stockSnapshot = await db
            .collection("STOCKS")
            .doc(docId)
            .collection("PRODUCTS")
            .get();

        if (stockSnapshot.empty) {
            console.log(`lastBillStockUpdate | STOCKS/${docId}/PRODUCTS is empty. Skipping writes.`);
            return;
        }

        console.log(`lastBillStockUpdate | READ SUCCESS | STOCKS/${docId}/PRODUCTS | docs=${stockSnapshot.size}`);

        const productWritePromises = stockSnapshot.docs.map((productDoc) => {
            const map = productDoc.data();
            return db
                .collection("LAST_BILL_STOCK")
                .doc(billId)
                .collection("PRODUCTS_STOCK")
                .doc(productDoc.id)
                .set(map);
        });

        await Promise.all(productWritePromises);
        console.log(`lastBillStockUpdate | WRITE SUCCESS | LAST_BILL_STOCK/${billId}/PRODUCTS_STOCK | totalProducts=${stockSnapshot.size} | Written successfully`);

        await db.collection("LAST_BILL_STOCK").doc(billId).set({
            ADDED_DATE: admin.firestore.Timestamp.fromDate(addedDate),
            ADDED_DATE_MILLI: addedDate.getTime(),
            BILL_ID: billId,
            ADDED_BY: loginUserId,
            FROM_WHERE: "NEW",
        });

        console.log(`lastBillStockUpdate | WRITE SUCCESS | LAST_BILL_STOCK/${billId} | ADDED_BY=${loginUserId} | FROM_WHERE=NEW | Written successfully`);

    } catch (error) {
        console.error(`lastBillStockUpdate | WRITE ERROR | LAST_BILL_STOCK/${billId} | Failed | Error: ${error.message}`);
        throw error;
    }
}