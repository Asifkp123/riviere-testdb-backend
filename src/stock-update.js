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
            routeIdList, // List<String>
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
        // 3️⃣ DATE CALCULATION (SAME)
        // ===============================
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const startOfTomorrow = new Date(startOfToday);
        startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

        // ===============================
        // 4️⃣ ROLE RESOLUTION (SAME)
        // ===============================
        const isSalesman =
            loginJobRole === "Salesman" || loginJobRole === "Driver";

        let docId;
        let billField;
        let billValue;
        let transferField;
        let transferValue;

        if (!isSalesman) {
            docId = loginUserId;
            billField = "ADDED_BY_ID";
            billValue = loginUserId;
            transferField = "TRANSFER_TO_EXECUTIVE_ID";
            transferValue = loginUserId;
        } else {
            if (!Array.isArray(routeIdList) || routeIdList.length === 0)
                return res.status(400).json({ error: "No route ID available" });

            if (!route || typeof route !== "string")
                return res.status(400).json({ error: "Invalid route" });

            docId = routeIdList[0];
            billField = "ROUTE_NUMBER";
            billValue = route;
            transferField = "TRANSFER_TO_ROUTE_NUMBER";
            transferValue = route;
        }

        // ===============================
        // 5️⃣ BASE BILL QUERY (SAME)
        // ===============================
        let baseBillQuery = db
            .collection("STOCK_TRANSFER")
            .where("REGION_ID", "==", regionId)
            .where(billField, "==", billValue)
            .where("ADDED_BY_DATE", ">=", startOfToday)
            .where("ADDED_BY_DATE", "<", startOfTomorrow);

        if (isSalesman) {
            baseBillQuery = baseBillQuery.where(
                "ADDED_BY_DESIGNATION",
                "in",
                ["SALESMAN", "DRIVER"]
            );
        }

        // ===============================
        // 6️⃣ DAMAGE QUERIES (SAME)
        // ===============================
        let damageQuery = db
            .collection("MARK_DAMAGE")
            .where("REGION_ID", "==", regionId)
            .where("ADDED_DATE", ">=", startOfToday)
            .where("ADDED_DATE", "<", startOfTomorrow);

        if (!isSalesman) {
            damageQuery = damageQuery.where("ADDED_BY", "==", loginUserId);
        } else {
            damageQuery = damageQuery.where(
                "ROUTE_NUMBER",
                "array-contains",
                route
            );
        }

        // ===============================
        // 7️⃣ PARALLEL FETCH (ALL 11)
        // ===============================
        const [
            stockDoc,
            loadedTransfers,
            unloadedTransfers,
            sentTransfers,
            billDocs,
            billAgg,
            couponTransferDocs,
            couponBillDocs,
            damageAgg
        ] = await Promise.all([

            db.collection("STOCKS").doc(docId).get(),

            // LOADED
            db.collection("STOCK_TRANSFER")
                .where(transferField, "==", transferValue)
                .where("TRANSFER_STATUS", "==", "Approved")
                .where("REGION_ID", "==", regionId)
                .where("TRANSFER_TYPE", "==", "LOADED")
                .where("ADDED_DATE", ">=", startOfToday)
                .where("ADDED_DATE", "<", startOfTomorrow)
                .get(),

            // UNLOADED
            db.collection("STOCK_TRANSFER")
                .where(transferField, "==", transferValue)
                .where("TRANSFER_STATUS", "==", "Approved")
                .where("REGION_ID", "==", regionId)
                .where("TRANSFER_TYPE", "==", "UNLOADED")
                .where("ADDED_DATE", ">=", startOfToday)
                .where("ADDED_DATE", "<", startOfTomorrow)
                .get(),

            // SENT
            db.collection("STOCK_TRANSFER")
                .where("ADDED_BY", "==", loginUserId)
                .where("TRANSFER_STATUS", "==", "Approved")
                .where("REGION_ID", "==", regionId)
                .where("TRANSFER_TYPE", "==", "LOADED")
                .where("ADDED_DATE", ">=", startOfToday)
                .where("ADDED_DATE", "<", startOfTomorrow)
                .get(),

            baseBillQuery.get(),

            baseBillQuery.aggregate({
                filledBottles: admin.firestore.AggregateField.sum("FILLED_FIVE_GALLON_BOTTLE"),
                returnBottles: admin.firestore.AggregateField.sum("RETURN_BOTTLES"),
                focBottles: admin.firestore.AggregateField.sum("FOC_BOTTLES"),
                mfocBottles: admin.firestore.AggregateField.sum("M_FOC_BOTTLES")
            }).get(),

            db.collection("STOCK_TRANSFER")
                .where("TRANSFER_TO_STAFF_ID", "==", loginUserId)
                .where("TRANSFER_TYPE", "==", "COUPON_TRANSFER")
                .where("TRANSFER_STATUS", "==", "Approved")
                .get(),

            db.collection("BILLS")
                .where("ADDED_BY_ID", "==", loginUserId)
                .where("COUPON_BOOK", "==", "YES")
                .get(),

            damageQuery.aggregate({
                filledDamage: admin.firestore.AggregateField.sum("FILLED_FIVE_GALLON_BOTTLE"),
                emptyDamage: admin.firestore.AggregateField.sum("EMPTY_FIVE_GALLON_BOTTLE")
            }).get()
        ]);

        if (!stockDoc.exists)
            return res.status(404).json({ error: "Stock document not found" });

        const stockData = stockDoc.data() || {};
        const filledFiveGallonId =
            stockData["FILLED_FIVE_GALLON_BOTTLE_ID"] || "";
        const emptyFiveGallonId =
            stockData["EMPTY_FIVE_GALLON_BOTTLE_ID"] || "";

        if (!filledFiveGallonId || !emptyFiveGallonId) {
            return res.status(400).json({
                error: "Missing FILLED or EMPTY product IDs in stock document"
            });
        }

        // ===============================
        // 8️⃣ TRANSFER PROCESSING (SAME)
        // ===============================

        let totalFilledGallonStock = 0;
        let totalEmptyGallonStock = 0;

        loadedTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            totalFilledGallonStock += Number(data["FILLED_FIVE_GALLON_BOTTLE"] || 0);
            totalEmptyGallonStock += Number(data["EMPTY_FIVE_GALLON_BOTTLE"] || 0);
        });

        let totalUnloadedFilledGallonStock = 0;
        let totalUnloadedEmptyGallonStock = 0;

        unloadedTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            totalUnloadedFilledGallonStock += Number(data["FILLED_FIVE_GALLON_BOTTLE"] || 0);
            totalUnloadedEmptyGallonStock += Number(data["EMPTY_FIVE_GALLON_BOTTLE"] || 0);
        });

        let totalSentFilledGallonStock = 0;
        let totalSentEmptyGallonStock = 0;

        sentTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            totalSentFilledGallonStock += Number(data["FILLED_FIVE_GALLON_BOTTLE"] || 0);
            totalSentEmptyGallonStock += Number(data["EMPTY_FIVE_GALLON_BOTTLE"] || 0);
        });

        // ===============================
        // 9️⃣ AGGREGATE RESULTS (SAME)
        // ===============================

        const fiveGallonBottleCount = Number(billAgg.data().filledBottles || 0);
        const emptyGallonBottleCount = Number(billAgg.data().returnBottles || 0);
        const focBottleCount = Number(billAgg.data().focBottles || 0);
        const mfocBottleCount = Number(billAgg.data().mfocBottles || 0);

        const damageFilledSum = Number(damageAgg.data().filledDamage || 0);
        const damageEmptySum = Number(damageAgg.data().emptyDamage || 0);

        // ===============================
        // 🔟 FINAL CALCULATIONS (UNCHANGED)
        // ===============================

        const actualFilledGallonStock =
            totalFilledGallonStock -
            (totalUnloadedFilledGallonStock + totalSentFilledGallonStock);

        const actualEmptyGallonStock =
            totalEmptyGallonStock -
            (totalUnloadedEmptyGallonStock + totalSentEmptyGallonStock);

        const updatedStock =
            actualFilledGallonStock -
            (fiveGallonBottleCount +
                damageFilledSum +
                focBottleCount +
                mfocBottleCount);

        const updatedEmptyStock =
            actualEmptyGallonStock +
            (emptyGallonBottleCount - damageEmptySum);

        // PART 1 ENDS HERE

        // ===============================
        // 1️⃣ PRODUCT TRANSFER MAPS (SAME)
        // ===============================

        let productStockMap = {};
        let unloadedProductStockMap = {};
        let sentProductStockMap = {};

        // LOADED PRODUCTS
        loadedTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            const otherProducts = Array.isArray(data["OTHER_PRODUCTS"])
                ? data["OTHER_PRODUCTS"]
                : [];

            otherProducts.forEach(productData => {
                const productId = productData?.productId || "";
                const quantity = Number(productData?.quantity || 0);

                if (productId) {
                    productStockMap[productId] =
                        Number(productStockMap[productId] || 0) + quantity;
                }
            });
        });

        // UNLOADED PRODUCTS
        unloadedTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            const otherProducts = Array.isArray(data["OTHER_PRODUCTS"])
                ? data["OTHER_PRODUCTS"]
                : [];

            otherProducts.forEach(productData => {
                const productId = productData?.productId || "";
                const quantity = Number(productData?.quantity || 0);

                if (productId) {
                    unloadedProductStockMap[productId] =
                        Number(unloadedProductStockMap[productId] || 0) + quantity;
                }
            });
        });

        // SENT PRODUCTS
        sentTransfers.docs.forEach(doc => {
            const data = doc.data() || {};
            const otherProducts = Array.isArray(data["OTHER_PRODUCTS"])
                ? data["OTHER_PRODUCTS"]
                : [];

            otherProducts.forEach(productData => {
                const productId = productData?.productId || "";
                const quantity = Number(productData?.quantity || 0);

                if (productId) {
                    sentProductStockMap[productId] =
                        Number(sentProductStockMap[productId] || 0) + quantity;
                }
            });
        });

        // ===============================
        // 2️⃣ COUPON APPROVED MAP (SAME)
        // ===============================

        let couponApprovedMap = {};

        couponTransferDocs.docs.forEach(doc => {
            const data = doc.data() || {};
            const coupons = Array.isArray(data["COUPONS"])
                ? data["COUPONS"]
                : [];

            coupons.forEach(coupon => {
                const couponId = coupon?.couponId || "";
                const quantity = Number(coupon?.quantity || 0);

                if (couponId) {
                    couponApprovedMap[couponId] =
                        Number(couponApprovedMap[couponId] || 0) + quantity;
                }
            });
        });

        // ===============================
        // 3️⃣ COUPON SOLD MAP (SAME)
        // ===============================

        let couponSoldMap = {};

        couponBillDocs.docs.forEach(doc => {
            const data = doc.data() || {};
            const couponsMap =
                typeof data["COUPON_DATA"] === "object" && data["COUPON_DATA"] !== null
                    ? data["COUPON_DATA"]
                    : {};

            Object.values(couponsMap).forEach(couponData => {
                const couponId = couponData?.["COUPON_ID"] || "";
                const quantity = Number(
                    typeof couponData?.["QUANTITY"] === "number"
                        ? couponData["QUANTITY"]
                        : Number(couponData?.["QUANTITY"] || 0)
                );

                if (couponId && quantity > 0) {
                    couponSoldMap[couponId] =
                        Number(couponSoldMap[couponId] || 0) + quantity;
                }
            });
        });

        // ===============================
        // 4️⃣ BILL PRODUCT PROCESSING (SAME)
        // ===============================

        let allBillProducts = {};
        let productSalesMap = {};
        let couponPlusCoolerQuantity = 0;

        billDocs.docs.forEach(doc => {
            const data = doc.data() || {};

            const productsMap =
                typeof data["PRODUCTS"] === "object" && data["PRODUCTS"] !== null
                    ? data["PRODUCTS"]
                    : {};

            Object.values(productsMap).forEach(productData => {
                const productId = productData?.["PRODUCT_ID"] || "";
                const returnProductId = productData?.["RETURN_PRODUCT_ID"] || "";
                const agreementType = productData?.["AGREEMENT_TYPE"] || "";
                const quantity = Number(
                    typeof productData?.["QUANTITY"] === "number"
                        ? productData["QUANTITY"]
                        : Number(productData?.["QUANTITY"] || 0)
                );

                if (productId && agreementType) {
                    let targetProductId =
                        (agreementType === "RETURN" ||
                            agreementType === "CANCEL") &&
                            returnProductId
                            ? returnProductId
                            : productId;

                    allBillProducts[targetProductId] = agreementType;

                    const currentSales =
                        Number(productSalesMap[targetProductId] || 0);

                    if (
                        agreementType === "RETURN" ||
                        agreementType === "CANCEL"
                    ) {
                        productSalesMap[targetProductId] =
                            currentSales - quantity;
                    } else {
                        productSalesMap[targetProductId] =
                            currentSales + quantity;
                    }
                }
            });

            // COUPON + COOLER LOGIC (UNCHANGED)
            const couponsMap =
                typeof data["COUPON_DATA"] === "object" && data["COUPON_DATA"] !== null
                    ? data["COUPON_DATA"]
                    : {};

            Object.values(couponsMap).forEach(couponData => {
                const name = couponData?.["NAME"] || "";
                const quantity = Number(
                    typeof couponData?.["QUANTITY"] === "number"
                        ? couponData["QUANTITY"]
                        : Number(couponData?.["QUANTITY"] || 0)
                );

                if (
                    name.includes("J Coupon- 28+Cooler") ||
                    name.includes("U Coupon Cooler - 11")
                ) {
                    allBillProducts[freshCoolerProductId] = "NIL";
                    couponPlusCoolerQuantity += quantity;
                }
            });
        });

        if (allBillProducts.hasOwnProperty(freshCoolerProductId)) {
            productSalesMap[freshCoolerProductId] =
                Number(productSalesMap[freshCoolerProductId] || 0) +
                couponPlusCoolerQuantity;
        }

        // ===============================
        // 5️⃣ BATCH UPDATE (SAME)
        // ===============================

        const batch = db.batch();
        const stockRef = db.collection("STOCKS").doc(docId);

        // FILLED FIVE GALLON
        batch.set(
            stockRef.collection("PRODUCTS").doc(filledFiveGallonId),
            { STOCK: updatedStock },
            { merge: true }
        );

        batch.set(
            stockRef,
            { FILLED_FIVE_GALLON_BOTTLE_STOCK: updatedStock },
            { merge: true }
        );

        // EMPTY FIVE GALLON
        batch.set(
            stockRef.collection("PRODUCTS").doc(emptyFiveGallonId),
            { STOCK: updatedEmptyStock },
            { merge: true }
        );

        batch.set(
            stockRef,
            { EMPTY_FIVE_GALLON_BOTTLE_STOCK: updatedEmptyStock },
            { merge: true }
        );

        // OTHER PRODUCTS STOCK UPDATE
        Object.keys(allBillProducts).forEach(productId => {
            const actualTransferQuantity =
                Number(productStockMap[productId] || 0) -
                Number(unloadedProductStockMap[productId] || 0) -
                Number(sentProductStockMap[productId] || 0);

            const remainingStock =
                actualTransferQuantity -
                Number(productSalesMap[productId] || 0);

            batch.set(
                stockRef.collection("PRODUCTS").doc(productId),
                { STOCK: remainingStock },
                { merge: true }
            );
        });

        // COUPON STOCK UPDATE
        Object.keys(couponApprovedMap).forEach(couponId => {
            const approvedQty =
                Number(couponApprovedMap[couponId] || 0);

            const soldQty =
                Number(couponSoldMap[couponId] || 0);

            const finalCouponStock =
                approvedQty - soldQty;

            batch.set(
                db
                    .collection("STOCKS")
                    .doc(loginUserId)
                    .collection("PRODUCTS")
                    .doc(couponId),
                { STOCK: finalCouponStock },
                { merge: true }
            );
        });

        await batch.commit();

        // ============================================
        // 1️⃣ lastBillStockUpdate (IDENTICAL LOGIC)
        // ============================================

        let lastBillDocId;
        if (loginJobRole !== "Salesman") {
            lastBillDocId = loginUserId;
        } else {
            if (!Array.isArray(routeIdList) || routeIdList.length === 0) {
                throw new Error("No route ID available for lastBillStockUpdate");
            }
            lastBillDocId = routeIdList[0];
        }

        // Fetch STOCKS products — same as Flutter
        const stockSnapshot = await db
            .collection("STOCKS")
            .doc(lastBillDocId)
            .collection("PRODUCTS")
            .get();

        // Same as Flutter empty check — silent return
        if (stockSnapshot.docs.length === 0) {
            console.log("Stock document not found for docId: " + lastBillDocId);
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
        }

        // Build lastBillBatch
        const lastBillBatch = db.batch();

        // Write full product map — same as Flutter element.data()
        stockSnapshot.docs.forEach(doc => {
            const map = doc.data() || {};
            lastBillBatch.set(
                db.collection("LAST_BILL_STOCK")
                    .doc(billId)
                    .collection("PRODUCTS_STOCK")
                    .doc(doc.id),
                map  // ← full product map, all fields
            );
        });

        // Bill Metadata — same as Flutter plain .set() no merge
        const addedDate = new Date();
        lastBillBatch.set(
            db.collection("LAST_BILL_STOCK").doc(billId),
            {
                ADDED_DATE: addedDate,
                ADDED_DATE_MILLI: addedDate.getTime(),
                BILL_ID: billId,
                ADDED_BY: loginUserId,
                FROM_WHERE: "NEW"
            }
        );

        await lastBillBatch.commit();

        // ============================================
        // 2️⃣ FINAL SUCCESS RESPONSE
        // ============================================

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

    } catch (error) {
        console.error("Error while updating five gallon stock:", error);

        return res.status(500).json({
            success: false,
            error: "Stock update failed",
            details: error.message
        });
    }
};
