const admin = require("./firebase");
const db = admin.firestore();

module.exports = async function searchCustomers(req, res) {
    console.log("🔥 API HIT SUCCESS - searchCustomers");
    try {
        const { fromWhere, userId, regionId, route, queryText } = req.body;

        const query = (queryText || "").trim();

        // Handle empty query immediately - same as the client-side short circuit
        if (!query) {
            return res.status(200).json({
                success: true,
                totalCount: 0,
                customersList: [],
            });
        }

        let combinedDocs = [];

        if (fromWhere === "Customer") {
            const [nameSnapshot, numberSnapshot] = await Promise.all([
                db
                    .collection("CUSTOMERS")
                    .where("REGION_ID", "==", regionId)
                    .where("ROUTE_NUMBER", "==", route)
                    .where("NAME_SEARCH", ">=", query.toLowerCase())
                    .where("NAME_SEARCH", "<=", `${query.toLowerCase()}\uf8ff`)
                    // .where("CUSTOMER_STATUS", "==", "ACTIVE")
                    // .limit(15)
                    .get(),
                db
                    .collection("CUSTOMERS")
                    .where("REGION_ID", "==", regionId)
                    .where("ROUTE_NUMBER", "==", route)
                    .where("CUSTOMER_PHONE", ">=", query)
                    .where("CUSTOMER_PHONE", "<=", `${query}\uf8ff`)
                    // .where("CUSTOMER_STATUS", "==", "ACTIVE")
                    // .limit(20)
                    .get(),
            ]);

            combinedDocs = [...nameSnapshot.docs, ...numberSnapshot.docs];
        } else {
            const [nameSnapshot, numberSnapshot] = await Promise.all([
                db
                    .collection("CUSTOMERS")
                    .where("REGION_ID", "==", regionId)
                    .where("ROUTE_NUMBER", "==", route)
                    .where("BUILDING_NAME_SEARCH", ">=", query.toLowerCase())
                    .where("BUILDING_NAME_SEARCH", "<=", `${query.toLowerCase()}\uf8ff`)
                    // .limit(15)
                    .get(),
                db
                    .collection("CUSTOMERS")
                    .where("REGION_ID", "==", regionId)
                    .where("ROUTE_NUMBER", "==", route)
                    .where("BUILDING_NUMBER", ">=", query)
                    .where("BUILDING_NUMBER", "<=", `${query}\uf8ff`)
                    // .limit(20)
                    .get(),
            ]);

            combinedDocs = [...nameSnapshot.docs, ...numberSnapshot.docs];
        }

        // Dedupe by document ID
        const uniqueDocs = new Map();
        for (const doc of combinedDocs) {
            uniqueDocs.set(doc.id, doc);
        }

        const customersList = Array.from(uniqueDocs.values()).map((element) =>
            buildEnquiryModel(element.data(), element.id)
        );

        console.log(`=======${customersList.length} customer(s) matched`);

        return res.status(200).json({
            success: true,
            totalCount: customersList.length,
            customersList,
        });
    } catch (e) {
        console.error(e);
        console.error(e.stack);
        return res.status(500).json({ error: e.message });
    }
};

function buildEnquiryModel(map, docId) {
    const toIsoDate = (field) => {
        const ts = map[field];
        if (ts && typeof ts.toDate === "function") return ts.toDate();
        return null;
    };

    const toDoubleOrZero = (val) => {
        const n = parseFloat(val);
        return Number.isNaN(n) ? 0.0 : n;
    };

    return {
        ENQUIRY_ID: map.ENQUIRY_ID ?? "",
        CUSTOMER_CATEGORY: map.CUSTOMER_CATEGORY ?? "",
        BUILDING_NAME: map.BUILDING_NAME ?? "",
        BUILDING_ID: map.BUILDING_ID ?? "",
        SORT_NUMBER: map.SORT_NUMBER ?? 0,
        CUSTOMER_NAME: map.CUSTOMER_NAME ?? "",
        CUSTOMER_PHONE: map.CUSTOMER_PHONE ?? "",
        CUSTOMER_ID: docId ?? "",
        ROUTE_NUMBER: map.ROUTE_NUMBER ?? "",
        BUILDING_NUMBER: map.BUILDING_NUMBER ?? "",
        BUILDING_LOCATION: map.BUILDING_LOCATION ?? "",
        DND_STATUS: map.DND_STATUS ?? "",
        RECENTLY_ADDED: map.RECENTLY_ADDED ?? "",
        VACATION_STATUS: map.VACATION_STATUS ?? "",
        ENQUIRY_STATUS: map.ENQUIRY_STATUS ?? "",
        FOLLOWUP_STATUS: map.FOLLOWUP_STATUS ?? "",
        ROOM_NUMBER: map.ROOM_NUMBER ?? "",
        FLOOR: map.FLOOR ?? "",
        DSR_BOTTLES: map.DSR_BOTTLES ?? 0,
        CUSTOMER_PRICE: toDoubleOrZero(map.CUSTOMER_PRICE ?? 0),
        ENQUIRY_DATE: toIsoDate("ENQUIRY_DATE"),
        FOLLOW_UP_DATE: toIsoDate("FOLLOW_UP_DATE"),
        FOLLOWUP_STATUS_DATE: toIsoDate("FOLLOWUP_STATUS_DATE"),
        WHATSAPP_NUMBER: map.WHATSAPP_NUMBER ?? "",
        DELIVERY_DAY: map.DELIVERY_DAY ?? "",
        EMAIL_ID: map.EMAIL_ID ?? "",
        LOCATION: map.LOCATION ?? "",
        STREET_NAME: map.STREET_NAME ?? "",
        MAIN_ROAD: map.MAIN_ROAD ?? "",
        ADDED_BY_NAME: map.ADDED_BY_NAME ?? "",
        LATITUDE: toDoubleOrZero(map.LATITUDE ?? ""),
        LONGITUDE: toDoubleOrZero(map.LONGITUDE ?? ""),
        ADDED_ADMIN_TYPE: map.ADDED_ADMIN_TYPE ?? "",
        REGION: map.REGION ?? "",
        LAND_MARK: map.LAND_MARK ?? "",
        REMARKS: map.REMARKS ?? "",
        CUSTOMER_COMMON_REMARK: map.CUSTOMER_COMMON_REMARK ?? "",
        SECTION: map.SECTION ?? "",
        CREDIT_LIMIT: map.CREDIT_LIMIT ?? "",
        PAYMENT_MODE: map.PAYMENT_MODE ?? "",
        PAYMENT_TERM: map.PAYMENT_TERM ?? "",
        CURRENT_SUPPLIER: map.CURRENT_SUPPLIER ?? "",
        ORDER_STATUS: map.ORDER_STATUS ?? "",
        PET_BOTTLE_CUSTOMER: map.PET_BOTTLE_CUSTOMER ?? "",
        IS_NEW_CUSTOMER_ENQUIRY: map.IS_NEW_CUSTOMER_ENQUIRY ?? "",
        CUSTOMER_CODE: (map.CUSTOMER_CODE ?? "").toString(),
    };
}