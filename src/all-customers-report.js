const express = require('express');
const ExcelJS = require('exceljs');
const admin = require('./firebase');

const router = express.Router();

// ---------------- FIRESTORE ----------------
const db = admin.firestore();
const CUSTOMERS_COLLECTION = 'CUSTOMERS';

// ---------------- STAFF NAME LOOKUP ----------------
async function staffNameForCustomerReportFilter(staffIdOrName) {
    return staffIdOrName;
}

// ---------------- DEFENSIVE FIELD PICKER ----------------
function pick(obj, keys) {
    if (!obj) return undefined;
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
            return obj[k];
        }
    }
    return undefined;
}

function pickStr(obj, keys) {
    const v = pick(obj, keys);
    return v === undefined ? '' : String(v);
}

function pickNum(obj, keys) {
    const v = pick(obj, keys);
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function pickArray(obj, keys) {
    const v = pick(obj, keys);
    if (Array.isArray(v)) return v;
    if (typeof v === 'string' && v.trim()) {
        return v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    return [];
}

// ---------------- EXCEL COLUMN NAME HELPER ----------------
function getExcelColumnName(index) {
    let name = '';
    let n = index;
    while (n > 0) {
        const rem = (n - 1) % 26;
        name = String.fromCharCode(65 + rem) + name;
        n = Math.floor((n - 1) / 26);
    }
    return name;
}

// ---------------- DATE FORMAT HELPER ----------------
function fmt(dateLike) {
    if (!dateLike) return '';
    const val = dateLike && dateLike.value ? dateLike.value : dateLike;
    const d = typeof val === 'object' && typeof val.toDate === 'function'
        ? val.toDate()
        : new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
}

// ---------------- PRODUCT FORMAT HELPER ----------------
function formatProductsAndCoupons(row) {
    const items = [];

    const rawProducts = pick(row, ['PRODUCTS', 'products']);
    if (rawProducts) {
        let pObj = rawProducts;
        if (typeof rawProducts === 'string') {
            try { pObj = JSON.parse(rawProducts); } catch (e) { }
        }
        if (typeof pObj === 'object' && pObj !== null) {
            Object.values(pObj).forEach((item) => {
                if (item && typeof item === 'object') {
                    const name = item.NAME || item.name || '';
                    const qty = item.QUANTITY || item.quantity || 0;
                    if (name && qty) {
                        items.push(`${name}(${qty})`);
                    }
                }
            });
        }
    }

    const rawCoupons = pick(row, ['COUPON_DATA', 'couponData', 'COUPONS', 'coupons']);
    if (rawCoupons) {
        let cObj = rawCoupons;
        if (typeof rawCoupons === 'string') {
            try { cObj = JSON.parse(rawCoupons); } catch (e) { }
        }
        if (typeof cObj === 'object' && cObj !== null) {
            Object.values(cObj).forEach((item) => {
                if (item && typeof item === 'object') {
                    const name = item.NAME || item.name || '';
                    const qty = item.QUANTITY || item.quantity || 0;
                    if (name && qty) {
                        items.push(`${name}(${qty})`);
                    }
                }
            });
        }
    }

    return items.length > 0 ? items.join(', ') : '-';
}

function extractSearchTerm(params) {
    return (
        params.queryText ||
        params.searchQuery ||
        params.searchTerm ||
        params.searchText ||
        params.search ||
        params.query ||
        ''
    ).trim();
}

// ---------------- BUILD BASE FIRESTORE QUERY ----------------
async function buildCustomersQuery(params) {
    const {
        routeNumber,
        routeQuery,
        regionQuery,
        customerTypeQuery,
        staffTypeQuery,
        salesExecutiveQuery,
        staffName,
        fromPetBottle,
        serviceDayQuery,
        serviceDay,
        fromDate,
        toDate,
        statusQuery,
        fromWhere,
    } = params;

    let ref = db.collection(CUSTOMERS_COLLECTION);

    if (fromWhere === 'Existing') {
        ref = ref.where('CALL_TYPE', '==', 'EXISTING CUSTOMER');
    }

    if (statusQuery && statusQuery !== 'All') {
        let mappedStatus = statusQuery;
        const upper = statusQuery.toUpperCase();
        if (upper === 'ACTIVE') mappedStatus = 'ACTIVE';
        else if (upper === 'INACTIVE') mappedStatus = 'INACTIVE';
        else if (upper === 'VACATION' || upper === 'ONVACATION') mappedStatus = 'VACATION';
        ref = ref.where('CUSTOMER_STATUS', '==', mappedStatus);
    }

    const route = routeNumber || routeQuery;
    if (route && route !== 'Route' && route !== 'All') {
        ref = ref.where('ROUTE_NUMBER', '==', route);
    }

    if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All') {
        ref = ref.where('REGION', '==', regionQuery);
    }

    if (customerTypeQuery && customerTypeQuery !== 'Customer Type' && customerTypeQuery !== 'All') {
        ref = ref.where('CUSTOMER_CATEGORY', '==', customerTypeQuery);
    }

    if (staffTypeQuery && staffTypeQuery !== 'Staff Type' && staffTypeQuery !== 'All' && String(staffTypeQuery).trim()) {
        ref = ref.where('ADDED_ADMIN_TYPE', '==', staffTypeQuery.trim());
    }

    const staff = salesExecutiveQuery || staffName;
    if (staff && staff !== 'Sales Executive' && staff !== 'All' && String(staff).trim()) {
        const resolvedStaffName = await staffNameForCustomerReportFilter(staff.trim());
        ref = ref.where('ADDED_BY_NAME', '==', resolvedStaffName);
    }

    if (fromPetBottle === 'Yes') {
        ref = ref.where('PET_BOTTLE_CUSTOMER', '==', 'YES');
    }

    const sDay = serviceDayQuery || serviceDay;
    if (sDay && sDay !== 'Service Day' && sDay !== 'All') {
        const days = (Array.isArray(sDay) ? sDay : String(sDay).split(','))
            .map(d => String(d).trim())
            .filter(d => d && d !== 'All' && d !== 'Service Day');
        if (days.length === 1) {
            ref = ref.where('DELIVERY_DAY', 'array-contains', days[0]);
        } else if (days.length > 1) {
            ref = ref.where('DELIVERY_DAY', 'array-contains-any', days.slice(0, 10));
        }
    }

    // Date inequality check with Firestore Timestamp
    if (fromDate && toDate) {
        const from = new Date(fromDate);
        const to = new Date(toDate);
        const startOfDay = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0);
        const endOfDay = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);

        ref = ref
            .where('ADDED_DATE', '>=', admin.firestore.Timestamp.fromDate(startOfDay))
            .where('ADDED_DATE', '<=', admin.firestore.Timestamp.fromDate(endOfDay));
    }

    return ref.orderBy('ADDED_DATE', 'desc');
}

// ---------------- CLIENT-SIDE POST FILTERS ----------------
function matchesPostFilters(data, params) {
    const {
        foc,
        focQty,
        mFoc,
        mFocQty,
        fromPetBottleFoc,
        dsrBottlesQuery,
        dsrBottles,
        regionQuery,
        routeNumber,
        routeQuery,
        customerTypeQuery,
        statusQuery,
        staffTypeQuery,
        salesExecutiveQuery,
        staffName,
        serviceDayQuery,
        serviceDay,
        fromDate,
        toDate,
    } = params;

    // Service Day Filter
    const sDay = serviceDayQuery || serviceDay;
    if (sDay && sDay !== 'Service Day' && sDay !== 'All') {
        const days = (Array.isArray(sDay) ? sDay : String(sDay).split(','))
            .map(d => String(d).trim().toLowerCase())
            .filter(d => d && d !== 'all' && d !== 'service day');
        if (days.length > 0) {
            const rawDeliveryDay = data.DELIVERY_DAY || data.serviceDay || [];
            const custDays = (Array.isArray(rawDeliveryDay) ? rawDeliveryDay : [rawDeliveryDay])
                .map(d => String(d).trim().toLowerCase());
            const hasMatch = days.some(d => custDays.includes(d));
            if (!hasMatch) return false;
        }
    }

    // Region
    if (regionQuery && regionQuery !== 'Region' && regionQuery !== 'All') {
        const reg = String(data.REGION || data.region || '');
        if (reg.toUpperCase() !== regionQuery.toUpperCase()) return false;
    }

    // Route
    const route = routeNumber || routeQuery;
    if (route && route !== 'Route' && route !== 'All') {
        const r = String(data.ROUTE_NUMBER || data.ROUTE || data.route || '');
        if (r !== String(route)) return false;
    }

    // Customer Type / Category
    if (customerTypeQuery && customerTypeQuery !== 'Customer Type' && customerTypeQuery !== 'All') {
        const cat = String(data.CUSTOMER_CATEGORY || data.customerCategory || data.customerType || '');
        if (cat.toUpperCase() !== customerTypeQuery.toUpperCase()) return false;
    }

    // Status
    if (statusQuery && statusQuery !== 'All') {
        const st = String(data.CUSTOMER_STATUS || data.customerStatus || data.status || '');
        if (st.toUpperCase() !== statusQuery.toUpperCase()) return false;
    }

    // Staff Type
    if (staffTypeQuery && staffTypeQuery !== 'Staff Type' && staffTypeQuery !== 'All') {
        const stType = String(data.ADDED_ADMIN_TYPE || '');
        if (stType.toUpperCase() !== staffTypeQuery.toUpperCase()) return false;
    }

    // Staff Name
    const staff = salesExecutiveQuery || staffName;
    if (staff && staff !== 'Sales Executive' && staff !== 'All') {
        const stName = String(data.ADDED_BY_NAME || data.SALES_EXECUTIVE || data.salesExecutive || '');
        if (!stName.toLowerCase().includes(staff.toLowerCase())) return false;
    }

    // Date range
    if (fromDate && toDate) {
        const rawDate = pick(data, ['ADDED_DATE', 'enquiryDate', 'addedDate']);
        if (rawDate) {
            const d = typeof rawDate.toDate === 'function' ? rawDate.toDate() : new Date(rawDate);
            const from = new Date(fromDate);
            const to = new Date(toDate);
            const start = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0);
            const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
            if (d < start || d > end) return false;
        }
    }

    // DSR Bottles Filter
    const dsrFilter = dsrBottlesQuery || dsrBottles;
    if (dsrFilter && dsrFilter !== 'All') {
        if (String(data.DSR_BOTTLES) !== String(dsrFilter)) {
            return false;
        }
    }

    // FOC Filter
    if (foc && foc !== 'All') {
        if (foc === 'FOC' || foc === 'Yes') {
            const count = Number(data.APPROVED_FOC_BOTTLES || data.EXTRA_APPROVED_FOC_COUNT || 0);
            if (!(count > 0)) return false;
        } else if (String(data.APPROVED_FOC_BOTTLES || data.EXTRA_APPROVED_FOC_COUNT) !== String(foc)) {
            return false;
        }
    } else if (focQty && focQty.trim() !== '') {
        if (String(data.APPROVED_FOC_BOTTLES || data.EXTRA_APPROVED_FOC_COUNT) !== String(focQty)) {
            return false;
        }
    }

    // M-FOC Filter
    if (mFoc && mFoc !== 'All') {
        if (mFoc === 'MFOC' || mFoc === 'Yes') {
            const count = Number(data.APPROVED_MARKETING_FOC_BOTTLES || data.NUMBER_OF_MARKETING_FOC_BOTTLES || 0);
            if (!(count > 0)) return false;
        } else if (String(data.APPROVED_MARKETING_FOC_BOTTLES || data.NUMBER_OF_MARKETING_FOC_BOTTLES) !== String(mFoc)) {
            return false;
        }
    } else if (mFocQty && mFocQty.trim() !== '') {
        if (String(data.APPROVED_MARKETING_FOC_BOTTLES || data.NUMBER_OF_MARKETING_FOC_BOTTLES) !== String(mFocQty)) {
            return false;
        }
    }

    // Pet Bottle FOC Filter
    if (fromPetBottleFoc && fromPetBottleFoc !== 'All') {
        const count = Number(data.PET_BOTTLE_FOC_COUNT || data.PET_BOTTLE_FOC || 0);
        if (!(count > 0)) return false;
    }

    return true;
}

// ---------------- FAST INDEXED FIRESTORE SEARCH ----------------
async function searchCustomersIndexed(query, params) {
    const qLower = query.toLowerCase();
    const qUpper = query.toUpperCase();
    const qCap = query.charAt(0).toUpperCase() + query.slice(1);

    const queries = [
        // 1. Direct document ID lookup
        db.collection(CUSTOMERS_COLLECTION).doc(query).get(),
        // 2. Exact CUSTOMER_ID
        db.collection(CUSTOMERS_COLLECTION).where('CUSTOMER_ID', '==', query).limit(50).get(),
        // 3. Exact CUSTOMER_CODE
        db.collection(CUSTOMERS_COLLECTION).where('CUSTOMER_CODE', '==', query).limit(50).get(),
        // 4. CUSTOMER_PHONE range prefix
        db.collection(CUSTOMERS_COLLECTION).where('CUSTOMER_PHONE', '>=', query).where('CUSTOMER_PHONE', '<=', query + '\uf8ff').limit(50).get(),
        // 5. NAME_SEARCH lowercase prefix
        db.collection(CUSTOMERS_COLLECTION).where('NAME_SEARCH', '>=', qLower).where('NAME_SEARCH', '<=', qLower + '\uf8ff').limit(50).get(),
        // 6. BUILDING_NAME_SEARCH lowercase prefix
        db.collection(CUSTOMERS_COLLECTION).where('BUILDING_NAME_SEARCH', '>=', qLower).where('BUILDING_NAME_SEARCH', '<=', qLower + '\uf8ff').limit(50).get(),
        // 7. CUSTOMER_NAME capitalized prefix
        db.collection(CUSTOMERS_COLLECTION).where('CUSTOMER_NAME', '>=', qCap).where('CUSTOMER_NAME', '<=', qCap + '\uf8ff').limit(50).get(),
        // 8. CUSTOMER_NAME as-is prefix
        db.collection(CUSTOMERS_COLLECTION).where('CUSTOMER_NAME', '>=', query).where('CUSTOMER_NAME', '<=', query + '\uf8ff').limit(50).get(),
        // 9. BUILDING_NAME as-is prefix
        db.collection(CUSTOMERS_COLLECTION).where('BUILDING_NAME', '>=', query).where('BUILDING_NAME', '<=', query + '\uf8ff').limit(50).get(),
    ];

    const results = await Promise.all(queries);
    const [docSnap, idSnap, codeSnap, phoneSnap, nameSearchSnap, bldgSearchSnap, custNameCapSnap, custNameSnap, bldgSnap] = results;

    const matchedMap = new Map();

    if (docSnap.exists) {
        matchedMap.set(docSnap.id, { ...docSnap.data(), CUSTOMER_ID: docSnap.data().CUSTOMER_ID ?? docSnap.id });
    }

    const addDocs = (snap) => {
        if (snap && snap.docs) {
            snap.docs.forEach((d) => {
                const data = d.data();
                matchedMap.set(d.id, { ...data, CUSTOMER_ID: data.CUSTOMER_ID ?? d.id });
            });
        }
    };

    addDocs(idSnap);
    addDocs(codeSnap);
    addDocs(phoneSnap);
    addDocs(nameSearchSnap);
    addDocs(bldgSearchSnap);
    addDocs(custNameCapSnap);
    addDocs(custNameSnap);
    addDocs(bldgSnap);

    // Filter by active dropdown criteria
    const filtered = [];
    for (const [id, data] of matchedMap) {
        if (matchesPostFilters(data, params)) {
            filtered.push(data);
        }
    }

    // Sort newest first
    filtered.sort((a, b) => {
        const getMillis = (row) => {
            const raw = row.ADDED_DATE || row.addedDate;
            if (!raw) return 0;
            if (typeof raw.toMillis === 'function') return raw.toMillis();
            if (raw.toDate) return raw.toDate().getTime();
            return new Date(raw).getTime() || 0;
        };
        return getMillis(b) - getMillis(a);
    });

    return filtered;
}

// ---------------- FETCH ALL ROWS FOR EXCEL ----------------
async function fetchAllCustomersForExcel(params) {
    const searchTerm = extractSearchTerm(params);
    if (searchTerm) {
        return await searchCustomersIndexed(searchTerm, params);
    }

    const baseQuery = await buildCustomersQuery(params);

    const PAGE_SIZE = 1000;
    const results = [];
    let lastDoc = null;
    let totalScanned = 0;

    while (true) {
        let pageQuery = baseQuery.limit(PAGE_SIZE);
        if (lastDoc) {
            pageQuery = pageQuery.startAfter(lastDoc);
        }

        const snapshot = await pageQuery.get();
        if (snapshot.empty) break;

        totalScanned += snapshot.docs.length;

        for (const doc of snapshot.docs) {
            const data = doc.data();
            if (matchesPostFilters(data, params)) {
                results.push({ ...data, CUSTOMER_ID: data.CUSTOMER_ID ?? doc.id });
            }
        }

        lastDoc = snapshot.docs[snapshot.docs.length - 1];
        if (snapshot.docs.length < PAGE_SIZE) break;
    }

    console.log(`Excel scanned: ${totalScanned}, matching: ${results.length}`);
    return results;
}

// ---------------- 1. FAST PAGINATED DATA API ----------------
router.get(['/all-customers-report-bigquery', '/all-customers-report/data'], async (req, res) => {
    try {
        const page = Math.max(0, parseInt(req.query.page, 10) || 0);
        const pageSize = Math.max(1, parseInt(req.query.pageSize, 10) || 50);
        const searchTerm = extractSearchTerm(req.query);

        // SEARCH PATH: Use parallel indexed search across Name, Phone, ID, Code, Building
        if (searchTerm) {
            const matchingCustomers = await searchCustomersIndexed(searchTerm, req.query);
            const totalCount = matchingCustomers.length;
            const totalPages = Math.ceil(totalCount / pageSize) || 1;
            const startIndex = page * pageSize;
            const paginatedData = matchingCustomers.slice(startIndex, startIndex + pageSize);

            return res.status(200).json({
                success: true,
                totalCount,
                totalPages,
                currentPage: page,
                pageSize,
                data: paginatedData,
            });
        }

        // FAST PATH (No text search): Native Firestore count and pagination
        const baseQuery = await buildCustomersQuery(req.query);

        const countPromise = baseQuery.count().get();
        const dataPromise = baseQuery.offset(page * pageSize).limit(pageSize).get();

        const [countSnap, dataSnap] = await Promise.all([countPromise, dataPromise]);

        const totalCount = countSnap.data().count;
        const totalPages = Math.ceil(totalCount / pageSize) || 1;

        const paginatedData = dataSnap.docs.map((doc) => {
            const data = doc.data();
            return { ...data, CUSTOMER_ID: data.CUSTOMER_ID ?? doc.id };
        });

        return res.status(200).json({
            success: true,
            totalCount,
            totalPages,
            currentPage: page,
            pageSize,
            data: paginatedData,
        });
    } catch (error) {
        console.error('ALL CUSTOMERS REPORT ERROR:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch customer report',
            details: error.message,
        });
    }
});

// ---------------- 2. DIRECT EXCEL DOWNLOAD ----------------
router.get(['/all-customers-report-bigquery/excel', '/all-customers-report/excel-direct'], async (req, res) => {
    try {
        const params = req.query;
        const excelDataList = await fetchAllCustomersForExcel(params);

        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('All Customers Report');

        const headers = [
            'Sl',
            'Added Date',
            'Region',
            'Route',
            'Customer Type',
            'Customer Name',
            'Customer ID',
            'Mobile Number',
            'Service Day',
            'DSR Bottles',
            'Foc',
            'M-Foc',
            'Address',
            'Building Name',
            'Building Number',
            'Floor',
            'Room Number',
            'Sales Executive',
            'Active Date',
            'Products',
        ];

        const totalCols = headers.length;
        const lastColumn = getExcelColumnName(totalCols);

        // Enable grid lines
        sheet.views = [
            { showGridLines: true }
        ];

        const thinBorder = {
            top: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            left: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            bottom: { style: 'thin', color: { argb: 'FFD3D3D3' } },
            right: { style: 'thin', color: { argb: 'FFD3D3D3' } },
        };

        const headerBorder = {
            top: { style: 'thin', color: { argb: 'FF999999' } },
            left: { style: 'thin', color: { argb: 'FF999999' } },
            bottom: { style: 'medium', color: { argb: 'FF666666' } },
            right: { style: 'thin', color: { argb: 'FF999999' } },
        };

        // Title Row
        sheet.mergeCells(`A1:${lastColumn}1`);
        const titleCell = sheet.getCell('A1');
        titleCell.value = 'All Customers Report';
        titleCell.font = { bold: true, size: 14 };
        titleCell.alignment = { vertical: 'middle' };

        // Header Row (Row 3)
        const headerRow = sheet.getRow(3);
        headerRow.height = 24;
        headers.forEach((h, i) => {
            const cell = headerRow.getCell(i + 1);
            cell.value = h;
            cell.font = { bold: true, color: { argb: 'FF000000' } };
            cell.border = headerBorder;
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });

        // Data Rows
        const rows = excelDataList.map((c, idx) => {
            const addedDateRaw = pick(c, ['ADDED_DATE', 'enquiryDate', 'addedDate']);
            const activeDateRaw = pick(c, ['FOLLOW_UP_DATE', 'ACTIVE_DATE', 'activeDate', 'ADDED_BY_DATE']);
            const serviceDayRaw = pick(c, ['DELIVERY_DAY', 'serviceDay']);
            const serviceDayStr = Array.isArray(serviceDayRaw)
                ? serviceDayRaw.join(', ')
                : (serviceDayRaw ? String(serviceDayRaw) : '-');

            return [
                String(idx + 1),
                fmt(addedDateRaw),
                pickStr(c, ['REGION', 'region']),
                pickStr(c, ['ROUTE_NUMBER', 'ROUTE', 'route']),
                pickStr(c, ['CUSTOMER_CATEGORY', 'customerCategory', 'customerType']),
                pickStr(c, ['CUSTOMER_NAME', 'customerName']),
                pickStr(c, ['CUSTOMER_ID', 'customerId']),
                pickStr(c, ['CUSTOMER_PHONE', 'customerPhone', 'phoneNumber']),
                serviceDayStr,
                pickStr(c, ['DSR_BOTTLES', 'dsrBottles']),
                pickStr(c, ['APPROVED_FOC_BOTTLES', 'EXTRA_APPROVED_FOC_COUNT', 'foc']),
                pickStr(c, ['APPROVED_MARKETING_FOC_BOTTLES', 'NUMBER_OF_MARKETING_FOC_BOTTLES', 'mFoc']),
                pickStr(c, ['LOCATION', 'STREET_NAME', 'location', 'address']),
                pickStr(c, ['BUILDING_NAME', 'buildingName']),
                pickStr(c, ['BUILDING_NUMBER', 'buildingNumber']),
                pickStr(c, ['FLOOR', 'floor']),
                pickStr(c, ['ROOM_NUMBER', 'roomNumber']),
                pickStr(c, ['ADDED_BY_NAME', 'SALES_EXECUTIVE', 'salesexecutive', 'salesExecutive']),
                fmt(activeDateRaw),
                formatProductsAndCoupons(c),
            ];
        });

        sheet.addRows(rows, 'i');

        // Apply borders and alignment to data cells
        const dataStartRow = 4;
        const dataEndRow = dataStartRow + rows.length - 1;
        for (let r = dataStartRow; r <= dataEndRow; r++) {
            const row = sheet.getRow(r);
            row.height = 20;
            for (let col = 1; col <= totalCols; col++) {
                const cell = row.getCell(col);
                cell.border = thinBorder;
                cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : 'left' };
            }
        }

        // Dynamic column widths
        const colWidths = headers.map((label, colIdx) => {
            let maxLen = String(label || '').length;
            for (const row of rows) {
                const val = row[colIdx];
                const len = val ? String(val).length : 0;
                if (len > maxLen) maxLen = len;
            }
            return Math.max(maxLen + 3, 12);
        });

        headers.forEach((_, i) => {
            sheet.getColumn(i + 1).width = colWidths[i];
        });

        const fileName = `all_customers_report_${fmt(new Date()).replace(/\//g, '-')}.xlsx`;

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

        await workbook.xlsx.write(res);
        res.end();
    } catch (err) {
        console.error('ALL CUSTOMERS EXCEL DOWNLOAD ERROR:', err);
        res.status(500).json({ error: 'Failed to generate Excel report', details: err.message });
    }
});

module.exports = router;
