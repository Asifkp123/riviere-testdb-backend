const admin = require("./firebase");
const db = admin.firestore();

module.exports = async function selectAllCustomersId(req, res) {
    console.log("🔥 API HIT SUCCESS - selectAllCustomersId");
    try {
        const {
            fromWhere,
            fromPetBottle,
            fromPetBottleFoc,
            queryText,
            regionQuery,
            salesExecutiveQuery,
            customerTypeQuery,
            serviceDayQuery,
            statusQuery,
            routeNumber,
            dsrBottlesQuery,
            building,
            buildingNumber,
            location,
            salesManQuery,
            fromDate,
            toDate,
            foc,
            mFoc,
            staffId,
            productQuery,
            customerPrice,
            customerStatus,
            customerVatCategory,
            customerCategory,
            customerType,
            customerLocation,
            customerBuildingName,
            customerBuildingNumber,
            staffTypeQuery,
            section,
        } = req.body;

        let query = db.collection("CUSTOMERS");

        if (routeNumber && routeNumber !== "" && routeNumber !== "Route") {
            query = query.where("ROUTE_NUMBER", "==", routeNumber);
        }

        if (regionQuery && regionQuery !== "" && regionQuery !== "Region") {
            query = query.where("REGION", "==", regionQuery);
        }

        let staffName = null;
        if (staffId && staffId !== "") {
            staffName = await staffNameForCustomerReportFilter(staffId);
        } else if (
            salesExecutiveQuery &&
            salesExecutiveQuery !== "" &&
            salesExecutiveQuery !== "Sales Executive"
        ) {
            staffName = await staffNameForCustomerReportFilter(salesExecutiveQuery);
        } else if (
            salesManQuery &&
            salesManQuery !== "" &&
            salesManQuery !== "Sales Man"
        ) {
            staffName = await staffNameForCustomerReportFilter(salesManQuery);
        }

        if (staffName != null) {
            query = query.where("ADDED_BY_NAME", "==", staffName);
        }

        if (
            customerTypeQuery &&
            customerTypeQuery !== "" &&
            customerTypeQuery !== "Customer Type"
        ) {
            query = query.where("CUSTOMER_CATEGORY", "==", customerTypeQuery);
        }

        if (
            serviceDayQuery &&
            serviceDayQuery !== "" &&
            serviceDayQuery !== "Service Day"
        ) {
            query = query.where("DELIVERY_DAY", "==", serviceDayQuery);
        }

        if (statusQuery && statusQuery !== "" && statusQuery !== "Status") {
            query = query.where("CUSTOMER_STATUS", "==", statusQuery);
        }

        if (dsrBottlesQuery && dsrBottlesQuery !== "") {
            const parsed = parseInt(dsrBottlesQuery, 10);
            if (!Number.isNaN(parsed)) {
                query = query.where("DSR_BOTTLES", "==", parsed);
            }
        }

        if (
            staffTypeQuery &&
            staffTypeQuery !== "" &&
            staffTypeQuery !== "Staff Type"
        ) {
            query = query.where("ADDED_ADMIN_TYPE", "==", staffTypeQuery);
        }

        if (fromWhere === "Existing") {
            query = query.where("CALL_TYPE", "==", "EXISTING CUSTOMER");
        }

        if (fromPetBottle === "Yes") {
            query = query.where("PET_BOTTLE_CUSTOMER", "==", "YES");
        }

        if (
            customerLocation &&
            customerLocation !== "" &&
            customerLocation !== "Location" &&
            customerLocation !== "All"
        ) {
            query = query.where("LOCATION", "==", customerLocation);
        }

        if (
            building &&
            building !== "" &&
            building !== "Building Name" &&
            building !== "All"
        ) {
            query = query.where("BUILDING_NAME", "==", building);
        }

        if (
            buildingNumber &&
            buildingNumber !== "" &&
            buildingNumber !== "Building Number" &&
            buildingNumber !== "All"
        ) {
            query = query.where("BUILDING_NUMBER", "==", buildingNumber);
        }

        if (customerPrice && customerPrice !== "") {
            const parsedPrice = parseFloat(customerPrice);
            if (!Number.isNaN(parsedPrice)) {
                query = query.where("CUSTOMER_PRICE", "==", parsedPrice);
            }
        }

        if (customerVatCategory && customerVatCategory !== "") {
            query = query.where("CUSTOMER_TAX_CATEGORY", "==", customerVatCategory);
        }

        if (section && section !== "") {
            query = query.where("SECTION", "==", section);
        }

        if (fromDate && toDate) {
            const fromD = new Date(fromDate);
            const toD = new Date(toDate);

            const fromMillis = new Date(
                fromD.getFullYear(),
                fromD.getMonth(),
                fromD.getDate()
            ).getTime();

            const toMillis = new Date(
                toD.getFullYear(),
                toD.getMonth(),
                toD.getDate(),
                23,
                59,
                59,
                999
            ).getTime();

            query = query
                .where("ADDED_DATE", ">=", fromMillis)
                .where("ADDED_DATE", "<=", toMillis);
        }

        const snapshot = await query.get();

        const selectedBulkCustomerListIndex = snapshot.docs.map((doc) => doc.id);
        const totalPossibleDocCount = selectedBulkCustomerListIndex.length;

        console.log(`=======${totalPossibleDocCount} customer selected`);

        return res.status(200).json({
            success: true,
            totalPossibleDocCount,
            selectedBulkCustomerListIndex,
        });
    } catch (e) {
        console.error(e);
        console.error(e.stack);
        return res.status(500).json({ error: e.message });
    }
};

async function staffNameForCustomerReportFilter(idOrQuery) {
    console.warn(
        "⚠️ staffNameForCustomerReportFilter is a placeholder — implement actual staff lookup logic."
    );
    return idOrQuery;
}