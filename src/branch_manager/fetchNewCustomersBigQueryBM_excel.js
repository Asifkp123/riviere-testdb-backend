const ExcelJS = require('exceljs');
const { bigquery, bqTable } = require('../bigquery');
const { db } = require('../firebase');

// Clean, fully-featured, 100% real-time hybrid search view:
const VIEW_REF = bqTable("CUSTOMERS", "customers_search_live");

function resolveStaffTypeRoles(staffType) {
  if (!staffType || staffType === 'All' || staffType === 'Select Added Type') {
    return [];
  }
  const clean = String(staffType).trim().toLowerCase();
  if (clean === 'salesman' || clean === 'sales man') {
    return ['salesman', 'sales man', 'sales_man'];
  }
  if (clean === 'sales executive' || clean === 'salesexecutive') {
    return ['sales executive', 'sales_executive', 'salesexecutive'];
  }
  if (clean === 'driver') {
    return ['driver'];
  }
  if (clean === 'sales manager' || clean === 'salesmanager') {
    return ['sales manager', 'salesmanager', 'sales_manager'];
  }
  return [clean];
}

function formatDateStr(raw) {
  if (!raw || raw === '-') return '-';
  const clean = String(raw).trim();
  const parts = clean.split(' ')[0].split('T')[0].split(/[/-]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
    }
    return `${parts[0].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[2]}`;
  }
  return clean;
}

// In-memory region cache to resolve regionId -> regionName
const regionCache = new Map();

async function resolveRegion(regionId, regionName) {
  let effId = (regionId || "").trim();
  let effName = (regionName || "").trim();

  if (effId && effId !== "all" && effId !== "All") {
    if (regionCache.has(effId)) {
      effName = regionCache.get(effId);
    } else {
      try {
        const snap = await db.collection("REGIONS").doc(effId).get();
        if (snap.exists) {
          const d = snap.data() || {};
          const nm = d.REGION_NAME || d.NAME || d.REGION || "";
          if (nm) {
            regionCache.set(effId, nm);
            effName = nm;
          }
        }
      } catch (_) {}
    }
  }

  return { regionId: effId, regionName: effName };
}

/**
 * Controller: Stream New Customers Excel report from BigQuery (based on fetchNewCustomersBigQueryBM.js)
 * 
 * Columns (14 in exact specified order):
 * 1. Sl No
 * 2. Region
 * 3. Route
 * 4. Join Date
 * 5. Customer Category
 * 6. Added By Type
 * 7. Added By Staff
 * 8. Customer ID
 * 9. Customer Name
 * 10. Initial Bottles
 * 11. DSR Bottles
 * 12. This Week
 * 13. Last Week
 * 14. 2nd Last Week
 */
async function downloadNewCustomersBigQueryExcelBM(req, res) {
  const startTime = Date.now();
  const params = { ...(req.query || {}), ...(req.body || {}) };

  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);

  try {
    const {
      regionId,
      region,
      regionName,
      route,
      routeNumber,
      routeNo,
      staffType,
      addedAdminType,
      startDate,
      fromDate,
      endDate,
      toDate,
    } = params;

    const conditions = [];
    const queryParams = {};

    // 1. Region Filter
    const { regionId: resolvedRegionId, regionName: resolvedRegionName } = await resolveRegion(
      regionId,
      region || regionName
    );

    const effRegion = resolvedRegionName || region || regionName || "";
    if (effRegion && effRegion !== 'all' && effRegion !== 'All' && effRegion !== 'Region' && effRegion !== 'All Regions' && effRegion.trim() !== '') {
      conditions.push(`REGION_BUCKET = MOD(ABS(FARM_FINGERPRINT(UPPER(TRIM(@region)))), 100)`);
      conditions.push(`(REGION = @region OR REGION_LOWERCASE = LOWER(@region))`);
      queryParams.region = effRegion.trim();
    }

    // 2. Route Filter
    const effRoute = (route || routeNumber || routeNo || '').trim();
    if (effRoute && effRoute !== 'All' && effRoute !== 'all' && effRoute !== 'Route' && effRoute !== 'Select Route' && effRoute !== 'All Routes') {
      conditions.push(`ROUTE_NUMBER = @route`);
      queryParams.route = effRoute;
    }

    // 3. Staff / Admin Type Filter
    const effStaffType = staffType || addedAdminType;
    const roles = resolveStaffTypeRoles(effStaffType);
    if (roles.length > 0) {
      conditions.push(`LOWER(COALESCE(ADDED_ADMIN_TYPE, '')) IN UNNEST(@roles)`);
      queryParams.roles = roles;
    }

    // 4. Date Range Filter
    const rawStart = startDate || fromDate;
    const rawEnd = endDate || toDate;
    let startMillis = null;
    let endMillis = null;
    if (rawStart) {
      const s = new Date(rawStart);
      if (!isNaN(s.getTime())) {
        startMillis = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 0, 0, 0, 0)).getTime();
      }
    }
    if (rawEnd) {
      const e = new Date(rawEnd);
      if (!isNaN(e.getTime())) {
        endMillis = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59, 999)).getTime();
      }
    }

    if (startMillis && endMillis) {
      conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @startMillis AND COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @endMillis`);
      queryParams.startMillis = startMillis;
      queryParams.endMillis = endMillis;
    } else if (startMillis) {
      conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) >= @startMillis`);
      queryParams.startMillis = startMillis;
    } else if (endMillis) {
      conditions.push(`COALESCE(NULLIF(ADDED_DATE_MILLIS, 0), NULLIF(ADDED_BY_DATE_MILLIS, 0), 0) <= @endMillis`);
      queryParams.endMillis = endMillis;
    }

    // Week boundaries (Sunday - Saturday)
    const now = new Date();
    const dayOfWeek = now.getUTCDay(); // 0 is Sunday
    const thisWeekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek, 0, 0, 0, 0));
    const thisWeekEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek + 6, 23, 59, 59, 999));
    const lastWeekStart = new Date(thisWeekStart.getTime() - 7 * 86400000);
    const lastWeekEnd = new Date(thisWeekEnd.getTime() - 7 * 86400000);
    const secondLastWeekStart = new Date(lastWeekStart.getTime() - 7 * 86400000);
    const secondLastWeekEnd = new Date(lastWeekEnd.getTime() - 7 * 86400000);

    queryParams.thisWeekStart = thisWeekStart.getTime();
    queryParams.thisWeekEnd = thisWeekEnd.getTime();
    queryParams.lastWeekStart = lastWeekStart.getTime();
    queryParams.lastWeekEnd = lastWeekEnd.getTime();
    queryParams.secondLastWeekStart = secondLastWeekStart.getTime();
    queryParams.secondLastWeekEnd = secondLastWeekEnd.getTime();

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : "";

    const sql = `
      WITH filtered_customers AS (
        SELECT 
          CUSTOMER_ID,
          COALESCE(CUSTOMER_CODE, '') AS CUSTOMER_CODE,
          COALESCE(CUSTOMER_NAME, '-') AS CUSTOMER_NAME,
          COALESCE(REGION, '-') AS REGION,
          COALESCE(ROUTE_NUMBER, '-') AS ROUTE_NUMBER,
          COALESCE(CUSTOMER_CATEGORY, '-') AS CUSTOMER_CATEGORY,
          COALESCE(ADDED_ADMIN_TYPE, '-') AS ADDED_ADMIN_TYPE,
          COALESCE(NULLIF(ADDED_BY_NAME, ''), NULLIF(ADDED_BY, ''), NULLIF(SALES_MAN, ''), NULLIF(SALES_EXECUTIVE, ''), '-') AS ADDED_BY_STAFF,
          COALESCE(
            NULLIF(CUSTOMER_JOINED_DATE, ''),
            NULLIF(ADDED_BY_DATE, ''),
            NULLIF(CAST(NULLIF(ADDED_BY_DATE_MILLIS, 0) AS STRING), ''),
            NULLIF(CAST(NULLIF(ADDED_DATE_MILLIS, 0) AS STRING), ''),
            '-'
          ) AS JOIN_DATE,
          COALESCE(REQUIRED_BOTTLES, 0) AS INITIAL_BOTTLES,
          COALESCE(DSR_BOTTLES, 0) AS DSR_BOTTLES
        FROM ${VIEW_REF}
        ${whereClause}
        ORDER BY JOIN_DATE DESC
      )
      SELECT 
        c.*,
        COALESCE(b.THIS_WEEK, 0) AS THIS_WEEK,
        COALESCE(b.LAST_WEEK, 0) AS LAST_WEEK,
        COALESCE(b.SECOND_LAST_WEEK, 0) AS SECOND_LAST_WEEK
      FROM filtered_customers c
      LEFT JOIN (
        SELECT 
          CUSTOMER_ID,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @thisWeekStart AND ADDED_BY_DATE_MILLIS <= @thisWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS THIS_WEEK,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @lastWeekStart AND ADDED_BY_DATE_MILLIS <= @lastWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS LAST_WEEK,
          SUM(CASE WHEN ADDED_BY_DATE_MILLIS >= @secondLastWeekStart AND ADDED_BY_DATE_MILLIS <= @secondLastWeekEnd THEN FILLED_FIVE_GALLON_BOTTLE ELSE 0 END) AS SECOND_LAST_WEEK
        FROM ${bqTable("BILLS", "bills_search_live")}
        WHERE ADDED_BY_DATE_MILLIS >= @secondLastWeekStart
          AND ADDED_BY_DATE_MILLIS <= @thisWeekEnd
        GROUP BY CUSTOMER_ID
      ) b ON c.CUSTOMER_ID = b.CUSTOMER_ID
      ORDER BY c.JOIN_DATE DESC
    `;

    console.log(`[Page: fetchNewCustomersBigQueryBM_excel] [Collection: CUSTOMERS] Streaming Excel`);

    const todayStr = new Date().toISOString().slice(0, 10);
    const fileName = `new_customers_report_${todayStr}.xlsx`;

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

    const sheet = workbook.addWorksheet('New Customers', {
      views: [{ showGridLines: true }],
    });

    // 14 columns in exact specified order
    const columns = [
      { header: 'Sl No', key: 'slNo', width: 8 },
      { header: 'Region', key: 'region', width: 18 },
      { header: 'Route', key: 'route', width: 14 },
      { header: 'Join Date', key: 'joinDate', width: 16 },
      { header: 'Customer Category', key: 'customerCategory', width: 22 },
      { header: 'Added By Type', key: 'addedByType', width: 18 },
      { header: 'Added By Staff', key: 'addedByStaff', width: 24 },
      { header: 'Customer ID', key: 'customerId', width: 20 },
      { header: 'Customer Name', key: 'customerName', width: 26 },
      { header: 'Initial Bottles', key: 'initialBottles', width: 16 },
      { header: 'DSR Bottles', key: 'dsrBottles', width: 14 },
      { header: 'This Week', key: 'thisWeek', width: 14 },
      { header: 'Last Week', key: 'lastWeek', width: 14 },
      { header: '2nd Last Week', key: 'secondLastWeek', width: 16 },
    ];
    sheet.columns = columns;

    // Header styling: #2C3F9D dark blue, bold white text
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
        horizontal: [1, 3, 4].includes(colNum) ? 'center' : colNum >= 10 ? 'right' : 'left',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        bottom: { style: 'medium', color: { argb: 'FF1E293B' } },
        left: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        right: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      };
    });
    headerRow.commit();

    // 7. Write Data Rows
    const borderStyle = {
      top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
    };

    let rowIndex = 0;
    const queryStream = bigquery.createQueryStream({ query: sql, params: queryParams });

    queryStream.on('data', (row) => {
      rowIndex++;
      const isEven = rowIndex % 2 === 0;
      const rowFill = isEven
        ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
        : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };

      const rawCode = row.CUSTOMER_CODE ? String(row.CUSTOMER_CODE).trim() : '';
      const rawId = row.CUSTOMER_ID ? String(row.CUSTOMER_ID).trim() : '';
      const displayCustomerId = (rawCode && rawCode.toLowerCase() !== 'null' && rawCode !== '-')
        ? rawCode
        : ((rawId && rawId.toLowerCase() !== 'null' && rawId !== '-') ? rawId : '-');

      const rowValues = {
        slNo: rowIndex,
        region: row.REGION || '-',
        route: row.ROUTE_NUMBER || '-',
        joinDate: formatDateStr(row.JOIN_DATE),
        customerCategory: row.CUSTOMER_CATEGORY || '-',
        addedByType: row.ADDED_ADMIN_TYPE || '-',
        addedByStaff: row.ADDED_BY_STAFF || '-',
        customerId: displayCustomerId,
        customerName: row.CUSTOMER_NAME ? String(row.CUSTOMER_NAME).trim() : '-',
        initialBottles: Number(row.INITIAL_BOTTLES || 0),
        dsrBottles: Number(row.DSR_BOTTLES || 0),
        thisWeek: Number(row.THIS_WEEK || 0),
        lastWeek: Number(row.LAST_WEEK || 0),
        secondLastWeek: Number(row.SECOND_LAST_WEEK || 0),
      };

      const excelRow = sheet.addRow(rowValues);
      excelRow.height = 22;

      excelRow.eachCell((cell, colNum) => {
        cell.fill = rowFill;
        cell.font = {
          name: 'Arial',
          size: 10,
          color: { argb: 'FF333333' },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: [1, 3, 4].includes(colNum) ? 'center' : colNum >= 10 ? 'right' : 'left',
        };
        cell.border = borderStyle;
      });

      excelRow.commit();
    });

    queryStream.on('end', async () => {
      sheet.commit();
      await workbook.commit();
      const duration = Date.now() - startTime;
      console.log(`[Page: fetchNewCustomersBigQueryBM_excel] [Collection: CUSTOMERS] Generated successfully with ${rowIndex} rows (${duration}ms)`);
    });

    queryStream.on('error', (streamErr) => {
      console.error('❌ [fetchNewCustomersBigQueryBM_excel] Stream error:', streamErr);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: 'Failed to stream Excel from BigQuery',
          error: streamErr.message,
        });
      }
    });
  } catch (err) {
    console.error('❌ [fetchNewCustomersBigQueryBM_excel] Fatal error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: 'Failed to generate New Customers Excel',
        error: err.message,
      });
    }
  }
}

module.exports = {
  downloadNewCustomersBigQueryExcelBM,
  generateNewCustomersExcel: downloadNewCustomersBigQueryExcelBM,
};

