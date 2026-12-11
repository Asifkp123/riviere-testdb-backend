const { bigquery, bqTable } = require("./bigquery");
const admin = require("./firebase");
const db = admin.firestore();

const VIEW_REF = bqTable("CUSTOMERS", "customers_search_live");

// Region mapping cache (regionId -> regionName)
const regionMap = new Map();
let lastRegionFetch = 0;
const REGION_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

async function getRegionMap() {
    const now = Date.now();
    if (regionMap.size > 0 && now - lastRegionFetch < REGION_CACHE_TTL) {
        return regionMap;
    }
    try {
        const snap = await db.collection("REGIONS").get();
        regionMap.clear();
        snap.forEach((doc) => {
            const data = doc.data();
            const name = data.REGION_NAME || "";
            if (name) {
                // Map document ID (regionId) -> REGION_NAME
                regionMap.set(doc.id, name);
                // Map REGION_NAME (lowercase) -> REGION_NAME
                regionMap.set(name.toLowerCase(), name);
            }
        });
        lastRegionFetch = now;
    } catch (err) {
        console.error("⚠️ [searchCustomers] Failed to fetch REGIONS from Firestore:", err.message);
    }
    return regionMap;
}

async function resolveRegionName(regionInput) {
    if (!regionInput) return null;
    const str = String(regionInput).trim();
    if (!str || str.toLowerCase() === "all" || str.toLowerCase() === "region") {
        return null;
    }
    const map = await getRegionMap();
    if (map.has(str)) return map.get(str);
    if (map.has(str.toLowerCase())) return map.get(str.toLowerCase());
    return str;
}

// In-memory query result cache (TTL: 30 seconds)
const searchCache = new Map();
const CACHE_TTL_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getCachedResult(key) {
    const entry = searchCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        searchCache.delete(key);
        return null;
    }
    return entry.data;
}

function setCachedResult(key, data) {
    if (searchCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = searchCache.keys().next().value;
        searchCache.delete(oldestKey);
    }
    searchCache.set(key, { data, timestamp: Date.now() });
}

module.exports = async function searchCustomers(req, res) {
    console.log("🔥 API HIT SUCCESS - searchCustomers (BigQuery)");
    try {
        const { fromWhere, userId, regionId, route, queryText, limit, offset } = req.body || {};

        const query = (queryText || "").trim();

        // Handle empty query immediately - same as client-side short circuit
        if (!query) {
            return res.status(200).json({
                success: true,
                totalCount: 0,
                customersList: [],
                hasMore: false,
            });
        }

        const maxLimit = Math.min(parseInt(limit, 10) || 100, 500);
        const pageOffset = Math.max(parseInt(offset, 10) || 0, 0);

        const cacheKey = JSON.stringify({
            fromWhere: fromWhere || "",
            regionId: regionId || "",
            route: route || "",
            query: query.toLowerCase(),
            limit: maxLimit,
            offset: pageOffset,
        });
        const cached = getCachedResult(cacheKey);
        if (cached) {
            console.log("⚡ [searchCustomers] Served from In-Memory Cache [CACHE HIT]");
            return res.status(200).json(cached);
        }

        const conditions = [];
        const params = {};

        // 1. Region filter
        const resolvedRegion = await resolveRegionName(regionId);
        if (resolvedRegion) {
            conditions.push("REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)");
            conditions.push("(REGION = @region OR REGION_LOWERCASE = LOWER(@region))");
            params.region = resolvedRegion;
        }

        // 2. Route filter
        if (route && String(route).trim() !== "" && String(route).trim().toLowerCase() !== "all") {
            conditions.push("ROUTE_NUMBER = @routeNumber");
            params.routeNumber = String(route).trim();
        }

        // 3. Search filter by fromWhere using parameterized query
        const cleanQuery = query.toLowerCase();
        params.searchPattern = `%${cleanQuery}%`;
        params.prefixPattern = `${cleanQuery}%`;
        params.rawPrefixPattern = `${query}%`;
        params.cleanQuery = cleanQuery;
        params.rawQuery = query;

        let orderByClause = "";

        if (fromWhere === "Customer") {
            conditions.push(`(
                CUSTOMER_NAME_LOWERCASE LIKE @searchPattern
                OR CUSTOMER_PHONE LIKE @searchPattern
                OR LOWER(CUSTOMER_CODE) LIKE @searchPattern
                OR LOWER(CUSTOMER_ID) LIKE @searchPattern
                OR EXISTS(SELECT 1 FROM UNNEST(CUSTOMER_PHONE_NUMBERS) p WHERE LOWER(p) LIKE @searchPattern)
            )`);

            orderByClause = `
                ORDER BY
                    CASE
                        WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 1
                        WHEN CUSTOMER_NAME_LOWERCASE LIKE @prefixPattern THEN 2
                        WHEN CUSTOMER_PHONE LIKE @rawPrefixPattern THEN 3
                        WHEN LOWER(CUSTOMER_CODE) = @cleanQuery THEN 4
                        ELSE 5
                    END ASC,
                    CUSTOMER_NAME_LOWERCASE ASC,
                    CUSTOMER_ID ASC
            `;
        } else if (fromWhere === "Building") {
            conditions.push(`(
                BUILDING_NAME_LOWERCASE LIKE @searchPattern
                OR BUILDING_NUMBER LIKE @searchPattern
                OR LOWER(BUILDING_ID) LIKE @searchPattern
            )`);

            orderByClause = `
                ORDER BY
                    CASE
                        WHEN BUILDING_NAME_LOWERCASE = @cleanQuery THEN 1
                        WHEN BUILDING_NAME_LOWERCASE LIKE @prefixPattern THEN 2
                        WHEN BUILDING_NUMBER LIKE @rawPrefixPattern THEN 3
                        ELSE 4
                    END ASC,
                    BUILDING_NAME_LOWERCASE ASC,
                    BUILDING_ID ASC
            `;
        } else {
            // General / unselected search: check building and customer fields
            conditions.push(`(
                BUILDING_NAME_LOWERCASE LIKE @searchPattern
                OR BUILDING_NUMBER LIKE @searchPattern
                OR LOWER(BUILDING_ID) LIKE @searchPattern
                OR CUSTOMER_NAME_LOWERCASE LIKE @searchPattern
                OR CUSTOMER_PHONE LIKE @searchPattern
                OR LOWER(CUSTOMER_CODE) LIKE @searchPattern
                OR LOWER(CUSTOMER_ID) LIKE @searchPattern
                OR EXISTS(SELECT 1 FROM UNNEST(CUSTOMER_PHONE_NUMBERS) p WHERE LOWER(p) LIKE @searchPattern)
            )`);

            orderByClause = `
                ORDER BY
                    CASE
                        WHEN BUILDING_NAME_LOWERCASE = @cleanQuery THEN 1
                        WHEN CUSTOMER_NAME_LOWERCASE = @cleanQuery THEN 2
                        WHEN BUILDING_NAME_LOWERCASE LIKE @prefixPattern THEN 3
                        WHEN CUSTOMER_NAME_LOWERCASE LIKE @prefixPattern THEN 4
                        ELSE 5
                    END ASC,
                    CUSTOMER_NAME_LOWERCASE ASC,
                    CUSTOMER_ID ASC
            `;
        }

        params.limit = maxLimit;
        params.offset = pageOffset;

        const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

        const sql = `
            SELECT
                CUSTOMER_ID,
                CUSTOMER_CODE,
                CUSTOMER_NAME,
                CUSTOMER_PHONE,
                WHATSAPP_NUMBER,
                BUILDING_NAME,
                BUILDING_NUMBER,
                BUILDING_ID,
                BUILDING_LOCATION,
                LOCATION,
                ROOM_NUMBER,
                FLOOR,
                REGION,
                ROUTE_NUMBER,
                CUSTOMER_CATEGORY,
                CUSTOMER_STATUS,
                VACATION_STATUS,
                DND_STATUS,
                ENQUIRY_STATUS,
                FOLLOWUP_STATUS,
                DELIVERY_DAY,
                CUSTOMER_PRICE,
                CUSTOMER_TAX_CATEGORY,
                VAT_AMOUNT,
                REQUIRED_BOTTLES,
                DSR_BOTTLES,
                EMAIL_ID,
                STREET_NAME,
                MAIN_ROAD,
                LAND_MARK,
                REMARKS,
                SECTION,
                PET_BOTTLE_CUSTOMER,
                LATITUDE,
                LONGITUDE,
                ADDED_ADMIN_TYPE,
                ADDED_BY_NAME,
                ADDED_BY,
                SALES_MAN,
                SALES_EXECUTIVE
            FROM ${VIEW_REF}
            ${whereSql}
            ${orderByClause}
            LIMIT @limit OFFSET @offset
        `;

        const [rows] = await bigquery.query({
            query: sql,
            params,
        });

        const customersList = (rows || []).map((row) => buildEnquiryModel(row));

        console.log(`=======${customersList.length} customer(s) matched (BigQuery, limit=${maxLimit}, offset=${pageOffset})`);

        const responsePayload = {
            success: true,
            totalCount: customersList.length,
            customersList,
            hasMore: customersList.length === maxLimit,
            limit: maxLimit,
            offset: pageOffset,
        };

        setCachedResult(cacheKey, responsePayload);

        return res.status(200).json(responsePayload);
    } catch (e) {
        console.error("❌ BigQuery searchCustomers error:", e);
        console.error(e.stack);
        return res.status(500).json({ error: e.message });
    }
};

function buildEnquiryModel(row) {
    const toDoubleOrZero = (val) => {
        const n = parseFloat(val);
        return Number.isNaN(n) ? 0.0 : n;
    };

    const toIsoDate = (val) => {
        if (!val) return null;
        if (typeof val === "object" && val.value) return val.value;
        if (typeof val.toDate === "function") return val.toDate();
        if (val instanceof Date) return val.toISOString();
        if (typeof val === "string") return val;
        if (typeof val === "number") return new Date(val).toISOString();
        return null;
    };

    const deliveryDay = Array.isArray(row.DELIVERY_DAY)
        ? row.DELIVERY_DAY
        : (row.DELIVERY_DAY ? [row.DELIVERY_DAY] : []);

    return {
        ENQUIRY_ID: row.ENQUIRY_ID ?? "",
        CUSTOMER_CATEGORY: row.CUSTOMER_CATEGORY ?? "",
        BUILDING_NAME: row.BUILDING_NAME ?? "",
        BUILDING_ID: row.BUILDING_ID ?? "",
        SORT_NUMBER: row.SORT_NUMBER ?? 0,
        CUSTOMER_NAME: row.CUSTOMER_NAME ?? "",
        CUSTOMER_PHONE: row.CUSTOMER_PHONE ?? "",
        CUSTOMER_ID: row.CUSTOMER_ID ?? "",
        ROUTE_NUMBER: row.ROUTE_NUMBER ?? "",
        ROUTE: row.ROUTE_NUMBER ?? "",
        BUILDING_NUMBER: row.BUILDING_NUMBER ?? "",
        BUILDING_LOCATION: row.BUILDING_LOCATION ?? "",
        DND_STATUS: row.DND_STATUS ?? "",
        RECENTLY_ADDED: row.RECENTLY_ADDED ?? "",
        VACATION_STATUS: row.VACATION_STATUS ?? "",
        ENQUIRY_STATUS: row.ENQUIRY_STATUS ?? "",
        FOLLOWUP_STATUS: row.FOLLOWUP_STATUS ?? "",
        FOLLOW_UP_STATUS: row.FOLLOWUP_STATUS ?? "",
        ROOM_NUMBER: row.ROOM_NUMBER ?? "",
        FLOOR: row.FLOOR ?? "",
        DSR_BOTTLES: row.DSR_BOTTLES ?? 0,
        REQUIRED_BOTTLES: row.REQUIRED_BOTTLES ?? 0,
        CUSTOMER_PRICE: toDoubleOrZero(row.CUSTOMER_PRICE ?? 0),
        ENQUIRY_DATE: toIsoDate(row.ENQUIRY_DATE),
        FOLLOW_UP_DATE: toIsoDate(row.FOLLOW_UP_DATE),
        FOLLOWUP_STATUS_DATE: toIsoDate(row.FOLLOWUP_STATUS_DATE),
        WHATSAPP_NUMBER: row.WHATSAPP_NUMBER ?? "",
        DELIVERY_DAY: deliveryDay,
        SERVICE_DAY: deliveryDay,
        EMAIL_ID: row.EMAIL_ID ?? "",
        EMAIL: row.EMAIL_ID ?? "",
        LOCATION: row.LOCATION ?? "",
        STREET_NAME: row.STREET_NAME ?? "",
        STREET: row.STREET_NAME ?? "",
        MAIN_ROAD: row.MAIN_ROAD ?? "",
        ROAD: row.MAIN_ROAD ?? "",
        ADDED_BY_NAME: row.ADDED_BY_NAME ?? "",
        ADDED_BY: row.ADDED_BY ?? row.ADDED_BY_NAME ?? "",
        SALESMAN: row.SALES_MAN ?? row.ADDED_BY_NAME ?? "",
        SALESEXECUTIVE: row.SALES_EXECUTIVE ?? row.ADDED_BY_NAME ?? "",
        LATITUDE: toDoubleOrZero(row.LATITUDE ?? 0),
        LONGITUDE: toDoubleOrZero(row.LONGITUDE ?? 0),
        CUSTOMER_LAT: toDoubleOrZero(row.LATITUDE ?? 0),
        CUSTOMER_LONG: toDoubleOrZero(row.LONGITUDE ?? 0),
        ADDED_ADMIN_TYPE: row.ADDED_ADMIN_TYPE ?? "",
        ADDED_TYPE: row.ADDED_ADMIN_TYPE ?? "",
        REGION: row.REGION ?? "",
        LAND_MARK: row.LAND_MARK ?? "",
        LANDMARK: row.LAND_MARK ?? "",
        REMARKS: row.REMARKS ?? "",
        REMARK: row.REMARKS ?? "",
        CUSTOMER_COMMON_REMARK: row.CUSTOMER_COMMON_REMARK ?? "",
        SECTION: row.SECTION ?? "",
        CREDIT_LIMIT: row.CREDIT_LIMIT ?? "",
        PAYMENT_MODE: row.PAYMENT_MODE ?? "",
        PAYMENT_TERM: row.PAYMENT_TERM ?? "",
        CURRENT_SUPPLIER: row.CURRENT_SUPPLIER ?? "",
        ORDER_STATUS: row.ORDER_STATUS ?? "",
        PET_BOTTLE_CUSTOMER: row.PET_BOTTLE_CUSTOMER ?? "",
        IS_NEW_CUSTOMER_ENQUIRY: row.IS_NEW_CUSTOMER_ENQUIRY ?? "",
        CUSTOMER_CODE: (row.CUSTOMER_CODE ?? "").toString(),
    };
}