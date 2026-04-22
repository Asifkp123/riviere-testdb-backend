const admin = require("./firebase");
const db = admin.firestore();

// ====================== 1. FETCH SALES CLEARANCE ======================
async function fetchSalesClearance(req, res) {
    try {
        const { lastDocId, limit = 20, searchQuery = "" } = req.body;

        const today = new Date();
        const todayStart = admin.firestore.Timestamp.fromDate(
            new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0)
        );
        const todayEnd = admin.firestore.Timestamp.fromDate(
            new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999)
        );

        let query = db.collection('BILLS')
            .where('ADDED_BY_DATE', '>=', todayStart)
            .where('ADDED_BY_DATE', '<=', todayEnd)
            .orderBy('ADDED_BY_DATE', 'desc')
            .limit(parseInt(limit));

        if (lastDocId) {
            const lastDoc = await db.collection('BILLS').doc(lastDocId).get();
            if (lastDoc.exists) query = query.startAfter(lastDoc);
        }

        const snapshot = await query.get();

        const sales = [];
        let lastVisible = null;

        for (const doc of snapshot.docs) {
            const data = doc.data();
            const item = {
                billId: data.BILL_ID || doc.id,
                customerName: data.CUSTOMER_NAME || '',
                customerPhone: data.CUSTOMER_PHONE || '',
                routeNumber: (data.ROUTE_NUMBER || '').toString(),
                regionName: data.REGION || '',
                regionId: data.REGION_ID || '',
                addedByName: data.ADDED_BY_NAME || '',
                addedById: data.ADDED_BY_ID || '',
                addedByDesignation: data.ADDED_BY_DESIGNATION || '',
                agreementType: data.AGREEMENT_TYPE || '',
                addedByDate: data.ADDED_BY_DATE ? data.ADDED_BY_DATE.toDate() : new Date(),
                source: 'BILLS',
                agreementId: data.AGREEMENT_ID || '',
            };

            const q = (searchQuery || "").toLowerCase().trim();
            if (!q ||
                item.customerName.toLowerCase().includes(q) ||
                item.customerPhone.includes(q) ||
                item.billId.toLowerCase().includes(q) ||
                item.routeNumber === q ||
                item.addedByName.toLowerCase().includes(q)) {
                sales.push(item);
            }

            lastVisible = doc.id;
        }

        res.status(200).json({
            success: true,
            sales: sales,
            lastDocId: lastVisible,
            hasMore: snapshot.docs.length >= parseInt(limit)
        });

    } catch (error) {
        console.error("fetchSalesClearance error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
}

// ====================== 2. DELETE SALE ======================
async function deleteSaleBackend(req, res) {
    try {
        const { billId, agreementId, agreementType, addedByDesignation, addedById, routeNumber, regionId } = req.body;

        if (!billId) return res.status(400).json({ success: false, error: "billId is required" });

        const batch = db.batch();

        batch.delete(db.collection('BILLS').doc(billId));

        if (agreementType && agreementId) {
            batch.delete(db.collection('SERVICE_AGREEMENTS').doc(agreementId));
        }

        let stocksQuery;
        if (addedByDesignation === "SALES EXECUTIVE") {
            stocksQuery = db.collection('STOCKS').where('TYPE_ID', '==', addedById);
        } else {
            stocksQuery = db.collection('STOCKS')
                .where('TYPE_NAME', '==', routeNumber)
                .where('REGION_ID', '==', regionId);
        }

        const stocksSnap = await stocksQuery.get();
        for (const stockDoc of stocksSnap.docs) {
            batch.delete(stockDoc.ref.collection('STOCK_TRANSFER').doc(billId));
        }

        batch.delete(db.collection('STOCK_TRANSFER').doc(billId));

        await batch.commit();

        res.status(200).json({ success: true, message: "Sale deleted successfully", billId });

    } catch (error) {
        console.error("deleteSaleBackend error:", error);
        res.status(500).json({ success: false, error: error.message });
    }
}


module.exports = { fetchSalesClearance, deleteSaleBackend };