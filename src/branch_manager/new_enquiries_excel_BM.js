const ExcelJS = require('exceljs');
const { bigquery: defaultBigQuery } = require('../bigquery');
const { db } = require('../firebase');

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
// Use the high-performance partitioned & clustered hybrid live view
const T_ENQUIRIES = `\`${BQ_PROJECT}.ENQUIRIES.enquiries_search_live\``;

// In-memory LRU cache for New Enquiries BM report results (TTL: 60 seconds)
const enquiryCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function getEnquiryCache(key) {
  const entry = enquiryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    enquiryCache.delete(key);
    return null;
  }
  return entry.data;
}

function setEnquiryCache(key, data) {
  if (enquiryCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = enquiryCache.keys().next().value;
    enquiryCache.delete(firstKey);
  }
  enquiryCache.set(key, { data, timestamp: Date.now() });
}

function clearEnquiryCacheBM() {
  enquiryCache.clear();
}

function pad2(n) {
  return n.toString().padStart(2, '0');
}

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegionName(regionId, regionName) {
  let effId = (regionId || "").trim();
  let effName = (regionName || "").trim();

  if (effName && effName !== "All" && effName !== "Region") {
    return effName;
  }
  if (!effId || effId === "All" || effId === "all") {
    return "";
  }
  if (regionCache.has(effId)) {
    return regionCache.get(effId);
  }

  try {
    const doc = await db.collection("REGIONS").doc(effId).get();
    if (doc.exists) {
      const data = doc.data() || {};
      const name = data.REGION_NAME || data.NAME || data.REGION || "";
      if (name) {
        regionCache.set(effId, name);
        return name;
      }
    }
  } catch (err) {
    console.warn("⚠️ [new_enquiries_excel_BM] Region lookup failed for ID:", effId, err.message);
  }

  return "";
}

function parseDate(val) {
  if (!val) return null;
  if (val.toDate && typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (val._seconds !== undefined) {
    return new Date(Number(val._seconds) * 1000);
  }
  if (val.seconds !== undefined) {
    return new Date(Number(val.seconds) * 1000);
  }
  if (typeof val === 'number') {
    return new Date(val < 10000000000 ? val * 1000 : val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      return new Date(num < 10000000000 ? num * 1000 : num);
    }
    const parts = trimmed.split(/[/-]/);
    if (parts.length === 3 && parts[0].length <= 2 && parts[2].length === 4) {
      const d = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const y = parseInt(parts[2], 10);
      const parsed = new Date(y, m, d);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function formatDate(d) {
  if (!d || isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function parseCustomerPhone(doc) {
  if (!doc) return '-';
  const p = doc.CUSTOMER_PHONE || doc.phoneNumber || doc.PHONE_NUMBER;
  if (Array.isArray(p) && p.length > 0) {
    const valid = p.filter((x) => x !== null && x !== undefined && String(x).trim() !== '');
    if (valid.length > 0) return String(valid[0]).trim();
  } else if (typeof p === 'string' && p.trim().length > 0) {
    return p.trim();
  }
  if (Array.isArray(doc.CUSTOMER_PHONE_NUMBERS) && doc.CUSTOMER_PHONE_NUMBERS.length > 0) {
    const valid = doc.CUSTOMER_PHONE_NUMBERS.filter((x) => x !== null && x !== undefined && String(x).trim() !== '');
    if (valid.length > 0) return String(valid[0]).trim();
  }
  if (doc.WHATSAPP_NUMBER && String(doc.WHATSAPP_NUMBER).trim().length > 0) {
    return String(doc.WHATSAPP_NUMBER).trim();
  }
  return '-';
}

/**
 * Streaming Excel generator for Branch Manager's New Enquiries Report using BigQuery T_ENQUIRIES.
 */
async function generateNewEnquiriesExcel(req, res) {
  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);

  try {
    const filters = { ...(req.query || {}), ...(req.body || {}) };
    const {
      fromDate,
      toDate,
      startDate,
      endDate,
      rQuery,
      routeQuery,
      routeNumber,
      routeNo,
      route,
      sName,
      staffName,
      salesExecutiveQuery,
      salesExecutive,
      executiveId,
      staffId,
      addedById,
      regionQuery,
      regionName,
      region,
      regionId,
      foc,
      mFoc,
      customerTypeQuery,
      customerType,
      customerCategory,
      staffType,
      addedAdminType,
      addedByType,
      fromPetBottle,
      isPetBottleCustomer,
      fromPetBottleFoc,
      isPetBottleFoc,
      petBottleFocQty,
      oneTimeCustomer,
      enquiryStatus,
      status,
      statusQuery,
      enquiryType,
      type,
      locationQuery,
      location,
      customerName,
      customerNameQuery,
      buildingName,
      buildingNameQuery,
      buildingNumber,
      buildingNumberQuery,
      queryText,
      search,
      searchText,
    } = filters;

    // Resolve Region
    const resolvedRegion = await resolveRegionName(
      regionId,
      regionName || region || regionQuery
    );

    const effectiveFromDate = fromDate || startDate;
    const effectiveToDate = toDate || endDate;
    const effectiveRegion = resolvedRegion || regionName || region || regionQuery;
    const effectiveRoute = (rQuery || routeQuery || routeNumber || routeNo || route || "").trim();
    const effectiveCustomerType = customerTypeQuery || customerType || customerCategory;
    const effectiveStaffName = sName || staffName || salesExecutiveQuery || salesExecutive;
    const effectiveStaffId = executiveId || staffId || addedById;
    const effectiveLocation = locationQuery || location;
    const effectiveCustomerName = customerName || customerNameQuery;
    const effectiveStatus = enquiryStatus || status || statusQuery || enquiryType || type;
    const effectivePetBottle = fromPetBottle || isPetBottleCustomer;
    const effectivePetBottleFoc = fromPetBottleFoc || isPetBottleFoc;
    const effectiveBuildingName = buildingName || buildingNameQuery;
    const effectiveBuildingNumber = buildingNumber || buildingNumberQuery;
    const effectiveStaffType = staffType || addedAdminType || addedByType;
    const effSearchText = queryText || search || searchText;

    const cacheKey = JSON.stringify({
      effectiveFromDate,
      effectiveToDate,
      effectiveRegion,
      regionId,
      effectiveRoute,
      effectiveCustomerType,
      effectiveStaffName,
      effectiveStaffId,
      effectiveLocation,
      effectiveCustomerName,
      effectiveStatus,
      effectivePetBottle,
      effectivePetBottleFoc,
      petBottleFocQty,
      oneTimeCustomer,
      effectiveBuildingName,
      effectiveBuildingNumber,
      effectiveStaffType,
      foc,
      mFoc,
      effSearchText,
      export: true,
    });

    let enquiriesList = getEnquiryCache(cacheKey);

    if (enquiriesList) {
      console.log(`[Page: new_enquiries_excel_BM] [Collection: ENQUIRIES] Total Memory Used: 0 MB [CACHE HIT]`);
    } else {
      const conditions = [];
      const queryParams = {};

      // 1. DATE RANGE (Partition Pruning + Millisecond Bounds)
      if (effectiveFromDate && effectiveToDate) {
        const startObj = new Date(effectiveFromDate);
        const endObj = new Date(effectiveToDate);
        if (!isNaN(startObj.getTime()) && !isNaN(endObj.getTime())) {
          startObj.setHours(0, 0, 0, 0);
          endObj.setHours(23, 59, 59, 999);
          const startMs = startObj.getTime();
          const endMs = endObj.getTime();

          const startStr = `${startObj.getFullYear()}-${pad2(startObj.getMonth() + 1)}-${pad2(startObj.getDate())}`;
          const endStr = `${endObj.getFullYear()}-${pad2(endObj.getMonth() + 1)}-${pad2(endObj.getDate())}`;

          queryParams.startDateStr = startStr;
          queryParams.endDateStr = endStr;
          queryParams.startTimestampMs = startMs;
          queryParams.endTimestampMs = endMs;

          conditions.push(`enquiry_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)
                                        AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
          conditions.push(`(enquiry_date_millis >= @startTimestampMs AND enquiry_date_millis <= @endTimestampMs)`);
        }
      } else if (effectiveFromDate) {
        const startObj = new Date(effectiveFromDate);
        if (!isNaN(startObj.getTime())) {
          startObj.setHours(0, 0, 0, 0);
          const startMs = startObj.getTime();
          const startStr = `${startObj.getFullYear()}-${pad2(startObj.getMonth() + 1)}-${pad2(startObj.getDate())}`;

          queryParams.startDateStr = startStr;
          queryParams.startTimestampMs = startMs;

          conditions.push(`enquiry_date >= DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 1 DAY)`);
          conditions.push(`enquiry_date_millis >= @startTimestampMs`);
        }
      } else if (effectiveToDate) {
        const endObj = new Date(effectiveToDate);
        if (!isNaN(endObj.getTime())) {
          endObj.setHours(23, 59, 59, 999);
          const endMs = endObj.getTime();
          const endStr = `${endObj.getFullYear()}-${pad2(endObj.getMonth() + 1)}-${pad2(endObj.getDate())}`;

          queryParams.endDateStr = endStr;
          queryParams.endTimestampMs = endMs;

          conditions.push(`enquiry_date <= DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 1 DAY)`);
          conditions.push(`enquiry_date_millis <= @endTimestampMs`);
        }
      }

      // 2. REGION (Support ID or Name)
      if (regionId && regionId !== "All" && regionId !== "all") {
        if (effectiveRegion && effectiveRegion !== "All" && effectiveRegion !== "All Regions" && effectiveRegion !== "Region") {
          conditions.push(`(LOWER(REGION) = LOWER(@regionQuery) OR JSON_VALUE(raw_data, '$.REGION_ID') = @regionIdParam)`);
          queryParams.regionQuery = effectiveRegion.trim();
          queryParams.regionIdParam = String(regionId).trim();
        } else {
          conditions.push(`JSON_VALUE(raw_data, '$.REGION_ID') = @regionIdParam`);
          queryParams.regionIdParam = String(regionId).trim();
        }
      } else if (effectiveRegion && effectiveRegion !== "All" && effectiveRegion !== "All Regions" && effectiveRegion !== "Region") {
        conditions.push(`LOWER(REGION) = LOWER(@regionQuery)`);
        queryParams.regionQuery = effectiveRegion.trim();
      }

      // 3. ROUTE
      if (effectiveRoute && effectiveRoute !== "All" && effectiveRoute !== "Route") {
        conditions.push(`(ROUTE = @routeQuery OR ROUTE_NUMBER = @routeQuery OR JSON_VALUE(raw_data, '$.ROUTE_NUMBER') = @routeQuery)`);
        queryParams.routeQuery = effectiveRoute;
      }

      // 4. EXECUTIVE / STAFF ID
      if (effectiveStaffId && effectiveStaffId !== "All") {
        conditions.push(`(ADDED_BY_ID = @staffId OR JSON_VALUE(raw_data, '$.ADDED_BY_ID') = @staffId)`);
        queryParams.staffId = effectiveStaffId.trim();
      }

      // 5. STAFF NAME
      if (effectiveStaffName && effectiveStaffName !== "All" && effectiveStaffName !== "staff") {
        conditions.push(`(
          LOWER(ADDED_BY_NAME) = LOWER(@staffName) OR
          LOWER(ADDED_BY) = LOWER(@staffName) OR
          LOWER(SALES_EXECUTIVE) = LOWER(@staffName) OR
          LOWER(STAFF_NAME) = LOWER(@staffName)
        )`);
        queryParams.staffName = effectiveStaffName.trim();
      }

      // 6. STAFF TYPE
      if (effectiveStaffType && effectiveStaffType !== "All" && effectiveStaffType !== "Select Added Type") {
        conditions.push(`(
          LOWER(ADDED_ADMIN_TYPE) = LOWER(@staffType) OR
          LOWER(ADDED_BY_TYPE) = LOWER(@staffType) OR
          LOWER(STAFF_TYPE) = LOWER(@staffType)
        )`);
        queryParams.staffType = effectiveStaffType.trim();
      }

      // 7. CUSTOMER TYPE / CATEGORY
      if (effectiveCustomerType && effectiveCustomerType !== "All" && effectiveCustomerType !== "Select Customer Type") {
        conditions.push(`(CUSTOMER_CATEGORY = @customerType OR CUSTOMER_TYPE = @customerType)`);
        queryParams.customerType = effectiveCustomerType.trim();
      }

      // 8. CUSTOMER NAME
      if (effectiveCustomerName && effectiveCustomerName.trim().length > 0) {
        conditions.push(`CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@customerName), '%')`);
        queryParams.customerName = effectiveCustomerName.trim();
      }

      // 9. LOCATION
      if (effectiveLocation && effectiveLocation !== "All" && effectiveLocation.trim().length > 0) {
        conditions.push(`LOWER(LOCATION) LIKE CONCAT('%', LOWER(@location), '%')`);
        queryParams.location = effectiveLocation.trim();
      }

      // 10. BUILDING NAME & NUMBER
      if (effectiveBuildingName && effectiveBuildingName !== "All" && effectiveBuildingName.trim().length > 0) {
        conditions.push(`LOWER(BUILDING_NAME) LIKE CONCAT('%', LOWER(@buildingName), '%')`);
        queryParams.buildingName = effectiveBuildingName.trim();
      }
      if (effectiveBuildingNumber && effectiveBuildingNumber !== "All" && effectiveBuildingNumber.trim().length > 0) {
        conditions.push(`LOWER(BUILDING_NUMBER) = LOWER(@buildingNumber)`);
        queryParams.buildingNumber = effectiveBuildingNumber.trim();
      }

      // 11. ENQUIRY STATUS (Clustered)
      if (effectiveStatus && effectiveStatus !== "All" && effectiveStatus !== "ALL" && effectiveStatus.trim().length > 0) {
        const normStatus = effectiveStatus.trim().toUpperCase();
        if (normStatus === "SALED" || normStatus === "SALE") {
          conditions.push(`(ENQUIRY_STATUS = 'SALE' OR ENQUIRY_STATUS = 'SALED')`);
        } else if (normStatus === "ENQ" || normStatus === "ENQUIRY") {
          conditions.push(`(ENQUIRY_STATUS IN ('SAVED', 'FOLLOW_UP') OR ENQUIRY_STATUS IS NULL OR ENQUIRY_STATUS = '')`);
        } else if (normStatus === "FOLLOWUP" || normStatus === "FOLLOW_UP") {
          conditions.push(`ENQUIRY_STATUS = 'FOLLOW_UP'`);
        } else if (normStatus === "SAVED") {
          conditions.push(`ENQUIRY_STATUS = 'SAVED'`);
        } else if (normStatus === "CANCELLED") {
          conditions.push(`ENQUIRY_STATUS = 'CANCELLED'`);
        } else {
          conditions.push(`ENQUIRY_STATUS = @enquiryStatus`);
          queryParams.enquiryStatus = normStatus;
        }
      }

      // 12. ONE TIME CUSTOMER
      if (oneTimeCustomer === "Yes" || oneTimeCustomer === "YES" || oneTimeCustomer === true || oneTimeCustomer === "true") {
        conditions.push(`ONE_TIME_CUSTOMER = 'YES'`);
      }

      // 13. PET BOTTLE CUSTOMER
      if (effectivePetBottle === "Yes" || effectivePetBottle === "YES" || effectivePetBottle === true || effectivePetBottle === "true") {
        conditions.push(`PET_BOTTLE_CUSTOMER = 'YES'`);
      }

      // 14. PET BOTTLE FOC
      if (petBottleFocQty && petBottleFocQty !== "" && petBottleFocQty !== "All") {
        conditions.push(`(
          PET_BOTTLE_FOC_COUNT = SAFE_CAST(@petBottleFocQty AS INT64) OR
          EXISTS (
            SELECT 1 
            FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS')))) AS k
            WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
              AND (
                COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
                OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
              )
          ) OR
          EXISTS (
            SELECT 1 
            FROM UNNEST(JSON_QUERY_ARRAY(raw_data, '$.PRODUCTS')) AS p
            WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
              AND (
                COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
                OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) = SAFE_CAST(@petBottleFocQty AS INT64)
              )
          )
        )`);
        queryParams.petBottleFocQty = String(petBottleFocQty);
      } else if (effectivePetBottleFoc === "Yes" || effectivePetBottleFoc === "YES" || effectivePetBottleFoc === true || effectivePetBottleFoc === "true" || effectivePetBottleFoc === "All") {
        conditions.push(`(
          PET_BOTTLE_FOC_COUNT > 0 OR
          EXISTS (
            SELECT 1 
            FROM UNNEST(JSON_KEYS(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS')))) AS k
            WHERE LOWER(STRING(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].CATEGORY)) LIKE '%pet bottle%'
              AND (
                COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC_QUANTITY), 0) > 0
                OR COALESCE(INT64(SAFE.PARSE_JSON(JSON_QUERY(raw_data, '$.PRODUCTS'))[k].FOC), 0) > 0
              )
          ) OR
          EXISTS (
            SELECT 1 
            FROM UNNEST(JSON_QUERY_ARRAY(raw_data, '$.PRODUCTS')) AS p
            WHERE LOWER(JSON_VALUE(p, '$.CATEGORY')) LIKE '%pet bottle%'
              AND (
                COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC_QUANTITY') AS INT64), 0) > 0
                OR COALESCE(SAFE_CAST(JSON_VALUE(p, '$.FOC') AS INT64), 0) > 0
              )
          )
        )`);
      }

      // 15. FOC
      if (foc && foc !== "FOC") {
        if (foc === "All" || foc === "true" || foc === true) {
          conditions.push(`EXTRA_APPROVED_FOC_COUNT > 0`);
        } else {
          conditions.push(`EXTRA_APPROVED_FOC_COUNT = SAFE_CAST(@focVal AS INT64)`);
          queryParams.focVal = String(foc);
        }
      }

      // 16. MFOC
      if (mFoc && mFoc !== "MFOC") {
        if (mFoc === "All" || mFoc === "true" || mFoc === true) {
          conditions.push(`NUMBER_OF_MARKETING_FOC_BOTTLES > 0`);
        } else {
          conditions.push(`NUMBER_OF_MARKETING_FOC_BOTTLES = SAFE_CAST(@mFocVal AS INT64)`);
          queryParams.mFocVal = String(mFoc);
        }
      }

      // 17. SEARCH QUERY TEXT
      if (effSearchText && effSearchText.trim().length > 0) {
        const q = effSearchText.trim();
        conditions.push(`(
          SEARCH(raw_data, @queryText) OR
          CUSTOMER_PHONE LIKE CONCAT('%', @queryText, '%') OR
          CUSTOMER_ID = @queryText OR
          ENQUIRY_ID = @queryText OR
          document_id = @queryText OR
          CUSTOMER_NAME_LOWERCASE LIKE CONCAT('%', LOWER(@queryText), '%')
        )`);
        queryParams.queryText = q;
      }

      const dynamicWhere = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const query = `
        SELECT
          document_id,
          raw_data,
          enquiry_date_millis
        FROM ${T_ENQUIRIES}
        ${dynamicWhere}
        ORDER BY enquiry_date_millis DESC
      `;

      const [job] = await defaultBigQuery.createQueryJob({ query, params: queryParams });
      const [rows] = await job.getQueryResults();

      const [metadata] = await job.getMetadata();
      const queryStats = metadata?.statistics?.query || metadata?.statistics || {};
      const dataBytesProcessed = Number(queryStats.totalBytesProcessed || metadata?.statistics?.totalBytesProcessed || 0);
      const totalBytesProcessed_MB = (dataBytesProcessed / 1024 / 1024).toFixed(4);

      console.log(`[Page: new_enquiries_excel_BM] [Collection: ENQUIRIES] Total Memory Used: ${totalBytesProcessed_MB} MB`);

      enquiriesList = [];
      for (const row of rows) {
        if (!row.raw_data) continue;
        try {
          const dataObj = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data;
          dataObj.id = row.document_id;
          dataObj.objectID = row.document_id;
          enquiriesList.push(dataObj);
        } catch (e) {
          // ignore row JSON parse error
        }
      }

      setEnquiryCache(cacheKey, enquiriesList);
    }

    // Setup ExcelJS Workbook and Streaming
    const todayStr = new Date().toISOString().slice(0, 10);
    const fileName = `new_enquiries_report_${todayStr}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-cache');

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = 'Riviere';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('New Enquiries', {
      views: [{ showGridLines: true }],
    });

    const columns = [
      { header: 'SL', key: 'sl', width: 8 },
      { header: 'Customer Name', key: 'name', width: 26 },
      { header: 'Customer Code', key: 'customerCode', width: 18 },
      { header: 'Phone', key: 'phone', width: 18 },
      { header: 'Route', key: 'route', width: 14 },
      { header: 'Building Name', key: 'buildingName', width: 22 },
      { header: 'Building Number', key: 'buildingNumber', width: 18 },
      { header: 'Room Number', key: 'roomNumber', width: 14 },
      { header: 'Floor', key: 'floor', width: 12 },
      { header: 'Required Bottles', key: 'requiredBottles', width: 18 },
      { header: 'DSR Bottles', key: 'dsrBottles', width: 14 },
      { header: 'Enquiry Date', key: 'enquiryDate', width: 18 },
      { header: 'Follow Up Date', key: 'followUpDate', width: 18 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Added By', key: 'addedBy', width: 24 },
    ];
    sheet.columns = columns;

    // Header styling: #2C3F9D dark blue, bold white text Arial 11
    const headerRow = sheet.getRow(1);
    headerRow.height = 26;
    headerRow.eachCell((cell, colNum) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2C3F9D' },
      };
      cell.font = {
        name: 'Arial',
        size: 11,
        bold: true,
        color: { argb: 'FFFFFFFF' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: [1, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13].includes(colNum) ? 'center' : 'left',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        bottom: { style: 'medium', color: { argb: 'FF1E293B' } },
        left: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        right: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      };
    });
    headerRow.commit();

    const borderStyle = {
      top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
    };

    for (let i = 0; i < enquiriesList.length; i++) {
      const e = enquiriesList[i];
      const enqDate = parseDate(e.ENQUIRY_DATE || e.CREATED_AT || e.ADDED_DATE);
      const folDate = parseDate(e.FOLLOW_UP_DATE || e.FOLLOWUP_DATE || e.followUpDate);

      const rawCode = String(e.CUSTOMER_CODE || e.customerCode || e.CUSTOMER_NUMBER || e.CUST_CODE || '').trim();
      const validCode = (rawCode && rawCode !== 'null' && rawCode !== '-') ? rawCode : '';

      const rawId = String(e.CUSTOMER_ID || e.customerId || e.objectID || e.id || e.ENQUIRY_ID || '').trim();
      const validId = (rawId && rawId !== 'null' && rawId !== '-') ? rawId : '';

      // In the Customer ID column: if CUSTOMER_CODE is null, show CUSTOMER_ID
      const customerIdOrCode = validCode || validId || '-';

      const rowValues = {
        sl: i + 1,
        name: e.CUSTOMER_NAME || e.customerName || '-',
        customerCode: customerIdOrCode,
        phone: parseCustomerPhone(e),
        route: e.ROUTE_NUMBER || e.ROUTE || e.route || '-',
        buildingName: e.BUILDING_NAME || e.buildingName || '-',
        buildingNumber: e.BUILDING_NUMBER || e.buildingNumber || '-',
        roomNumber: e.ROOM_NUMBER || e.roomNumber || '-',
        floor: e.FLOOR || e.floor || '-',
        requiredBottles: Number(e.REQUIRED_BOTTLES || e.requiredBottles || 0),
        dsrBottles: Number(e.DSR_BOTTLES || e.dsrBottles || 0),
        enquiryDate: formatDate(enqDate),
        followUpDate: formatDate(folDate),
        status: e.ENQUIRY_STATUS || e.status || '-',
        addedBy: e.ADDED_BY_NAME || e.salesExecutive || e.STAFF_NAME || e.ADDED_BY || '-',
      };

      const row = sheet.addRow(rowValues);
      row.height = 22;

      const isEven = i % 2 === 0;
      const rowFill = isEven
        ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
        : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };

      row.eachCell((cell, colNum) => {
        cell.fill = rowFill;
        cell.font = {
          name: 'Arial',
          size: 10,
          color: { argb: 'FF333333' },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: [1, 3, 4, 6, 7, 8, 9, 10, 11, 12].includes(colNum) ? 'center' : 'left',
        };
        cell.border = borderStyle;
      });

      row.commit();
    }

    sheet.commit();
    await workbook.commit();
  } catch (err) {
    console.error('❌ [new_enquiries_excel_BM] Fatal error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate New Enquiries Excel', details: err.message });
    }
  }
}

module.exports = {
  generateNewEnquiriesExcel,
  clearEnquiryCacheBM,
};
