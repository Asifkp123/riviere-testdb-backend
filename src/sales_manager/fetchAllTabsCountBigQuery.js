const { bigquery } = require("../bigquery");

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";
const T_LOGS = `\`${BQ_PROJECT}.CUSTOMER_CARE_LOGS.CUSTOMER_CARE_LOGS_raw_changelog\``;
const T_BILLS = `\`${BQ_PROJECT}.BILLS.bills_search_live\``;
const T_SHORTAGE = `\`${BQ_PROJECT}.SHORTAGE_OR_EXCESS.SHORTAGE_OR_EXCESS_raw_changelog\``;
const T_FOC = `\`${BQ_PROJECT}.FOC_REQUESTS.foc_search_live\``;
const T_MFOC = `\`${BQ_PROJECT}.MARKETING_FOC_REQUESTS.marketing_foc_search_live\``;
const T_PET_FOC = `\`${BQ_PROJECT}.PETBOTTLE_FOC_REQUESTS.petbottle_foc_search_live\``;
const T_ENQUIRIES = `\`${BQ_PROJECT}.ENQUIRIES.enquiries_search_live\``;
const T_DSR_CLEARANCE = `\`${BQ_PROJECT}.DSR_CLEARANCE_REQUESTS.DSR_CLEARANCE_REQUESTS_raw_changelog\``;
const T_SA = `\`${BQ_PROJECT}.SERVICE_AGREEMENTS.service_agreements_search_live\``;
const T_WATER_PRICE = `\`${BQ_PROJECT}.WATER_PRICE_DISCOUNT_APPROVALS.water_price_search_live\``;
const T_PET_PRICE = `\`${BQ_PROJECT}.PETBOTTLE_PRICE_DISCOUNT_APPROVALS.petbottle_price_search_live\``;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function parseDateInput(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
    const str = val.trim();
    const d = new Date(str);
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

function formatDateTimeRangeBounds({ startDate, endDate, startMillis, endMillis, startDateStr, endDateStr, startString, endString }) {
  const sDate = parseDateInput(startDate);
  const eDate = parseDateInput(endDate);

  const effStartStr =
    startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(startDateStr).trim())
      ? String(startDateStr).trim()
      : sDate
        ? `${sDate.getFullYear()}-${pad2(sDate.getMonth() + 1)}-${pad2(sDate.getDate())}`
        : null;

  const effEndStr =
    endDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(endDateStr).trim())
      ? String(endDateStr).trim()
      : eDate
        ? `${eDate.getFullYear()}-${pad2(eDate.getMonth() + 1)}-${pad2(eDate.getDate())}`
        : null;

  if (!effStartStr || !effEndStr) {
    throw new Error("startDate and endDate are required");
  }

  const effStartOfDay = startString || `${effStartStr} 00:00:00`;
  const effEndOfDay = endString || `${effEndStr} 23:59:59`;

  const parsedStartMs = Number(startMillis);
  const parsedEndMs = Number(endMillis);

  const effStartMs =
    Number.isFinite(parsedStartMs) && parsedStartMs > 0
      ? parsedStartMs
      : sDate
        ? sDate.getTime()
        : new Date(`${effStartStr}T00:00:00`).getTime();

  const effEndMs =
    Number.isFinite(parsedEndMs) && parsedEndMs > 0
      ? parsedEndMs
      : eDate
        ? eDate.getTime()
        : new Date(`${effEndStr}T23:59:59`).getTime();

  // Compute timezone offset (ms) between client local midnight and UTC midnight so date-only strings match Dart DateFormat.parse
  const utcMidnightMs = Date.parse(`${effStartStr}T00:00:00Z`);
  const clientOffsetMs = Number.isFinite(utcMidnightMs) ? effStartMs - utcMidnightMs : 0;

  return {
    startDateStr: effStartStr,
    endDateStr: effEndStr,
    startOfDay: effStartOfDay,
    endOfDay: effEndOfDay,
    startMillis: effStartMs,
    endMillis: effEndMs,
    clientOffsetMs,
  };
}

function parseFirestoreTimestampOrString(val, clientOffsetMs = 0) {
  if (val === null || val === undefined) return null;
  if (typeof val === "object") {
    if (val._seconds !== undefined && val._seconds !== null) {
      const sec = Number(val._seconds);
      const nano = Number(val._nanoseconds || 0);
      if (Number.isFinite(sec)) {
        return sec * 1000 + Math.floor((Number.isFinite(nano) ? nano : 0) / 1000000);
      }
    }
    if (val.seconds !== undefined && val.seconds !== null) {
      const sec = Number(val.seconds);
      const nano = Number(val.nanoseconds || 0);
      if (Number.isFinite(sec)) {
        return sec * 1000 + Math.floor((Number.isFinite(nano) ? nano : 0) / 1000000);
      }
    }
  }
  if (typeof val === "string") {
    const s = val.trim();
    if (!s) return null;
    // Match DateTime.tryParse behavior: date-only or 'YYYY-MM-DD HH:mm:ss' without TZ offset uses client local timezone
    const localDtMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/);
    if (localDtMatch) {
      const y = Number(localDtMatch[1]);
      const m = Number(localDtMatch[2]);
      const d = Number(localDtMatch[3]);
      const hh = Number(localDtMatch[4] || 0);
      const mm = Number(localDtMatch[5] || 0);
      const ss = Number(localDtMatch[6] || 0);
      const ms = localDtMatch[7] ? Number(localDtMatch[7].slice(0, 3).padEnd(3, "0")) : 0;
      return Date.UTC(y, m - 1, d, hh, mm, ss, ms) + clientOffsetMs;
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseCareLogDateField(val, clientOffsetMs = 0) {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str) return null;

  // Match Dart formats: yyyy-MM-dd, dd-MM-yyyy, MM/dd/yyyy, dd/MM/yyyy, yyyy/MM/dd, dd-MM-yy, MM-dd-yyyy
  const ymdDash = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymdDash) {
    return Date.UTC(Number(ymdDash[1]), Number(ymdDash[2]) - 1, Number(ymdDash[3])) + clientOffsetMs;
  }
  const ymdSlash = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (ymdSlash) {
    return Date.UTC(Number(ymdSlash[1]), Number(ymdSlash[2]) - 1, Number(ymdSlash[3])) + clientOffsetMs;
  }
  const dmyDash = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmyDash) {
    const a = Number(dmyDash[1]);
    const b = Number(dmyDash[2]);
    const y = Number(dmyDash[3]);
    // Dart tries dd-MM-yyyy first, then MM-dd-yyyy
    if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      return Date.UTC(y, b - 1, a) + clientOffsetMs;
    }
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      return Date.UTC(y, a - 1, b) + clientOffsetMs;
    }
  }
  const slashDmyOrMdy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashDmyOrMdy) {
    // Dart tries MM/dd/yyyy before dd/MM/yyyy
    const a = Number(slashDmyOrMdy[1]);
    const b = Number(slashDmyOrMdy[2]);
    const y = Number(slashDmyOrMdy[3]);
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      return Date.UTC(y, a - 1, b) + clientOffsetMs;
    }
    if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      return Date.UTC(y, b - 1, a) + clientOffsetMs;
    }
  }
  const dmyShort = str.match(/^(\d{1,2})-(\d{1,2})-(\d{2})$/);
  if (dmyShort) {
    const d = Number(dmyShort[1]);
    const m = Number(dmyShort[2]);
    const yy = Number(dmyShort[3]);
    const y = yy >= 70 ? 1900 + yy : 2000 + yy;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return Date.UTC(y, m - 1, d) + clientOffsetMs;
    }
  }

  return parseFirestoreTimestampOrString(str, clientOffsetMs);
}

/**
 * Dual-date SQL condition matching both Firestore String ('YYYY-MM-DD HH:mm:ss')
 * and Firestore Timestamp ({_seconds, _nanoseconds}) on a given JSON field.
 */
function buildDualDateCondition(jsonColExpr, dateField, startStrParam = "@startOfDay", endStrParam = "@endOfDay") {
  const secExpr = `SAFE_CAST(JSON_VALUE(${jsonColExpr}, '$.${dateField}._seconds') AS INT64)`;
  const nanoExpr = `COALESCE(SAFE_CAST(JSON_VALUE(${jsonColExpr}, '$.${dateField}._nanoseconds') AS INT64), 0)`;
  const tsMillisExpr = `(${secExpr} * 1000 + DIV(${nanoExpr}, 1000000))`;

  return `(
    (
      JSON_VALUE(${jsonColExpr}, '$.${dateField}') IS NOT NULL
      AND JSON_VALUE(${jsonColExpr}, '$.${dateField}') >= ${startStrParam}
      AND JSON_VALUE(${jsonColExpr}, '$.${dateField}') <= ${endStrParam}
    )
    OR
    (
      ${secExpr} IS NOT NULL
      AND ${tsMillisExpr} >= @startMillis
      AND ${tsMillisExpr} <= @endMillis
    )
  )`;
}

async function runQuery(query, params) {
  const [job] = await bigquery.createQueryJob({ query, params });
  const [rows] = await job.getQueryResults();
  return rows;
}

/**
 * BigQuery-backed replacement for SalesManagerHomeScreenProvider.fetchAllTabsCount
 */
async function fetchAllTabsCountBigQuery({
  loginid,
  regionId,
  startDate,
  endDate,
  startMillis,
  endMillis,
  startDateStr,
  endDateStr,
  startString,
  endString,
}) {
  if (!loginid || !regionId || !startDate || !endDate) {
    throw new Error("loginid, regionId, startDate and endDate are required");
  }

  const bounds = formatDateTimeRangeBounds({
    startDate,
    endDate,
    startMillis,
    endMillis,
    startDateStr,
    endDateStr,
    startString,
    endString,
  });

  const sharedParams = {
    loginid: String(loginid),
    regionId: String(regionId),
    startDateStr: bounds.startDateStr,
    endDateStr: bounds.endDateStr,
    startOfDay: bounds.startOfDay,
    endOfDay: bounds.endOfDay,
    startMillis: bounds.startMillis,
    endMillis: bounds.endMillis,
  };

  // 1) CUSTOMER_CARE_LOGS (5 Firestore queries merged)
  const careLogsQuery = `
    WITH latest_logs AS (
      SELECT
        document_id,
        data,
        operation,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${T_LOGS}
    )
    SELECT
      document_id,
      data
    FROM latest_logs
    WHERE rn = 1
      AND (operation IS NULL OR operation != 'DELETE')
      AND JSON_VALUE(data, '$.CALL_TYPE_STATUS') = 'PENDING'
      AND (
        (
          JSON_VALUE(data, '$.CALL_TYPE') IN (
            'OTHERCALL', 'TICKET', 'SERVICE_REQUEST', 'NEW_CONNECTION',
            'SHIFT_LOCATION', 'PHONEORDER', 'ENQUIRY', 'NEW CUSTOMER',
            'EXISTING CUSTOMER', 'EXISTING_CUSTOMER'
          )
          AND EXISTS (
            SELECT 1
            FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ASSIGNED_STAFF_ID')) AS sid
            WHERE sid = @loginid
          )
        )
        OR (
          JSON_VALUE(data, '$.CALL_TYPE') IN (
            'Replacement', 'Service Issue', 'Quality',
            'Equipment Issue', 'Support Agent', 'Other'
          )
          AND JSON_VALUE(data, '$.ADDED_BY') IN ('Salesman', 'Customer Care')
          AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        )
        OR (
          JSON_VALUE(data, '$.CALL_TYPE') IN (
            'LostAdjustment', 'CancelAgreement', 'LostAgreement'
          )
          AND EXISTS (
            SELECT 1
            FROM UNNEST(JSON_EXTRACT_STRING_ARRAY(data, '$.ADDED_BY')) AS ab
            WHERE ab IN ('Salesman', 'Sales Executive', 'Driver')
          )
          AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        )
        OR (
          JSON_VALUE(data, '$.ASSIGNED_REGION_ID') = @regionId
        )
        OR (
          JSON_VALUE(data, '$.CALL_TYPE') IN (
            'Replacement', 'Service Issue', 'Quality',
            'Equipment Issue', 'Support Agent', 'Other', 'LostAdjustment'
          )
          AND JSON_VALUE(data, '$.ADDED_BY') = 'CUSTOMER'
          AND JSON_VALUE(data, '$.REGION_ID') = @regionId
        )
      )
  `;

  // 2) CANCELLED BILLS (DSR)
  const cancelledBillsQuery = `
    SELECT COUNT(1) AS cnt
    FROM ${T_BILLS}
    WHERE bill_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                        AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
      AND STATUS = 'CANCELLED'
      AND JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
      AND JSON_VALUE(raw_data, '$.ORDER_TYPE') = 'DSR'
      AND ${buildDualDateCondition("raw_data", "ADDED_BY_DATE")}
  `;

  // 3) SHORTAGE / EXCESS
  const shortageQuery = `
    WITH latest_shortage AS (
      SELECT
        document_id,
        data,
        operation,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${T_SHORTAGE}
    )
    SELECT COUNT(1) AS cnt
    FROM latest_shortage
    WHERE rn = 1
      AND (operation IS NULL OR operation != 'DELETE')
      AND JSON_VALUE(data, '$.REGION_ID') = @regionId
      AND JSON_VALUE(data, '$.TYPE') IN ('Shortage', 'Excess')
      AND ${buildDualDateCondition("data", "ADDED_DATE")}
  `;

  // 4) FOC REQUESTS (3 collections)
  const focQuery = (table) => `
    SELECT COUNT(1) AS cnt
    FROM ${table}
    WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                         AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
      AND REGION_ID = @regionId
      AND JSON_VALUE(raw_data, '$.STATUS') = 'PENDING'
      AND ${buildDualDateCondition("raw_data", "ADDED_DATE")}
  `;

  // 5) ENQUIRIES
  const enquiriesQuery = `
    SELECT COUNT(1) AS cnt
    FROM ${T_ENQUIRIES}
    WHERE enquiry_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 7 DAY)
                           AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 7 DAY)
      AND JSON_VALUE(raw_data, '$.REGION_ID') = @regionId
      AND JSON_VALUE(raw_data, '$.ENQUIRY_STATUS') = 'SAVED'
      AND ${buildDualDateCondition("raw_data", "ADDED_DATE")}
  `;

  // 6) DSR CLEARANCE REQUESTS
  const dsrClearanceQuery = `
    WITH latest_dsr AS (
      SELECT
        document_id,
        data,
        operation,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${T_DSR_CLEARANCE}
    )
    SELECT COUNT(1) AS cnt
    FROM latest_dsr
    WHERE rn = 1
      AND (operation IS NULL OR operation != 'DELETE')
      AND JSON_VALUE(data, '$.REGION_ID') = @regionId
      AND ${buildDualDateCondition("data", "ADDED_DATE")}
  `;

  // 7) SERVICE AGREEMENTS
  const serviceAgreementsQuery = `
    SELECT COUNT(1) AS cnt
    FROM ${T_SA}
    WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                         AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
      AND REGION_ID = @regionId
      AND ${buildDualDateCondition("raw_data", "ADDED_BY_DATE")}
  `;

  // 8) WATER PRICE DISCOUNT APPROVALS
  const waterPriceQuery = `
    SELECT COUNT(1) AS cnt
    FROM ${T_WATER_PRICE}
    WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                         AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
      AND REGION_ID = @regionId
      AND JSON_VALUE(raw_data, '$.APPROVAL_STATUS') = 'PENDING'
      AND ${buildDualDateCondition("raw_data", "ADDED_BY_DATE")}
  `;

  // 9) PETBOTTLE PRICE DISCOUNT APPROVALS (fetch raw PRODUCTS map to evaluate exact pending condition)
  // Note: getDualDateDocs formats endDate as 'yyyy-MM-dd HH:mm:ss' (same as endOfDay)
  const petBottlePriceQuery = `
    SELECT document_id, raw_data
    FROM ${T_PET_PRICE}
    WHERE added_date BETWEEN DATE_SUB(PARSE_DATE('%Y-%m-%d', @startDateStr), INTERVAL 2 DAY)
                         AND DATE_ADD(PARSE_DATE('%Y-%m-%d', @endDateStr), INTERVAL 2 DAY)
      AND REGION_ID = @regionId
      AND ${buildDualDateCondition("raw_data", "ADDED_BY_DATE")}
  `;

  const [
    careLogRows,
    cancelledRows,
    shortageRows,
    focRows,
    marketingFocRows,
    petBottleFocRows,
    enquiryRows,
    dsrRows,
    saRows,
    waterPriceRows,
    petBottlePriceRows,
  ] = await Promise.all([
    runQuery(careLogsQuery, sharedParams),
    runQuery(cancelledBillsQuery, sharedParams),
    runQuery(shortageQuery, sharedParams),
    runQuery(focQuery(T_FOC), sharedParams),
    runQuery(focQuery(T_MFOC), sharedParams),
    runQuery(focQuery(T_PET_FOC), sharedParams),
    runQuery(enquiriesQuery, sharedParams),
    runQuery(dsrClearanceQuery, sharedParams),
    runQuery(serviceAgreementsQuery, sharedParams),
    runQuery(waterPriceQuery, sharedParams),
    runQuery(petBottlePriceQuery, sharedParams),
  ]);

  // Post-filter CUSTOMER_CARE_LOGS identically to Dart fetchAllTabsCount
  const uniqueMap = new Map();
  for (const row of careLogRows) {
    let data = {};
    try {
      data = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
    } catch (_) {
      continue;
    }

    const callType = String(data.CALL_TYPE || "");
    const assignedTo = String(data.ASSIGNED_TO || "").toUpperCase();
    const assignedRoute = String(data.ASSIGNED_ROUTE || "");
    if (callType === "PHONEORDER" && (assignedTo === "ROUTE" || assignedRoute.length > 0)) {
      continue;
    }

    let resolvedMs = null;
    if (data.EFFECTIVE_DATE !== null && data.EFFECTIVE_DATE !== undefined) {
      resolvedMs = parseFirestoreTimestampOrString(data.EFFECTIVE_DATE, bounds.clientOffsetMs);
    }
    if (resolvedMs === null) {
      if (data.CREATED_AT !== null && data.CREATED_AT !== undefined) {
        resolvedMs = parseFirestoreTimestampOrString(data.CREATED_AT, bounds.clientOffsetMs);
      }
      if (resolvedMs === null && data.DATE !== null && data.DATE !== undefined) {
        resolvedMs = parseCareLogDateField(data.DATE, bounds.clientOffsetMs);
      }
    }

    if (resolvedMs === null || resolvedMs < bounds.startMillis || resolvedMs > bounds.endMillis) {
      continue;
    }

    if (callType === "LostAdjustment" || callType === "LostAgreement") {
      uniqueMap.set(`${data.CUSTOMER_ID ?? null}_${callType}`, true);
    } else {
      uniqueMap.set(row.document_id, true);
    }
  }

  // Post-filter PETBOTTLE_PRICE_DISCOUNT_APPROVALS identically to Dart
  let petBottleDiscountCount = 0;
  for (const row of petBottlePriceRows) {
    let data = {};
    try {
      data = typeof row.raw_data === "string" ? JSON.parse(row.raw_data) : row.raw_data || {};
    } catch (_) {
      continue;
    }
    const productsMap = data.PRODUCTS && typeof data.PRODUCTS === "object" ? data.PRODUCTS : {};
    const hasPending = Object.values(productsMap).some((p) => {
      if (!p || typeof p !== "object") return false;
      const status = String(p.APPROVAL_STATUS ?? "PENDING").toUpperCase();
      return status === "PENDING";
    });
    if (hasPending) petBottleDiscountCount++;
  }

  const getCount = (rows) => (rows && rows.length > 0 ? Number(rows[0].cnt || 0) : 0);

  return {
    taskCount: uniqueMap.size,
    cancelledDRSCount: getCount(cancelledRows),
    missingExcessCount: getCount(shortageRows),
    focRequestCount: getCount(focRows) + getCount(marketingFocRows) + getCount(petBottleFocRows),
    newEnquiryCount: getCount(enquiryRows),
    dSRClearenceRequestCount: getCount(dsrRows),
    serviceAgreementCount: getCount(saRows),
    discountPriceCount: getCount(waterPriceRows) + petBottleDiscountCount,
  };
}

module.exports = { fetchAllTabsCountBigQuery };
