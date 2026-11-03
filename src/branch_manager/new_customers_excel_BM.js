const admin = require('firebase-admin');
const ExcelJS = require('exceljs');

const db = admin.firestore();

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
    // Handle DD/MM/YYYY or DD-MM-YYYY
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

function resolveAddedTypeMatch(adminType, filterType) {
  if (!filterType || filterType === 'All' || filterType === 'Select Added Type') return true;
  const a = String(adminType || '').trim().toLowerCase();
  const f = String(filterType).trim().toLowerCase();
  if (a === f) return true;

  if (f === 'salesman' || f === 'sales man') {
    return a === 'salesman' || a === 'sales man' || a === 'sales_man';
  }
  if (f === 'sales executive') {
    return a === 'sales executive' || a === 'sales_executive' || a === 'salesexecutive';
  }
  if (f === 'driver') {
    return a === 'driver';
  }
  if (f === 'sales manager') {
    return a === 'sales manager' || a === 'salesmanager' || a === 'sales_manager';
  }
  return a.includes(f) || f.includes(a);
}

/**
 * Generates and streams New Customers Excel report.
 * Follows the EXACT collection architecture of newCustomer.dart:
 * - CUSTOMERS collection (where RECENTLY_ADDED == 'YES')
 * - BILLS collection (calculating weekly consumption for This Week, Last Week, 2nd Last Week)
 */
async function generateNewCustomersExcel(req, res) {
  console.log('📥 [NEW CUSTOMERS EXCEL] Request received:', JSON.stringify(req.query || req.body));

  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);

  try {
    const params = { ...(req.query || {}), ...(req.body || {}) };
    const {
      regionId,
      region,
      regionName,
      route,
      routeNumber,
      staffType,
      addedAdminType,
      fromDate,
      startDate,
      toDate,
      endDate,
    } = params;

    // 1. Calculate Week Boundaries (Sunday - Saturday)
    const now = new Date();
    const dayOfWeek = now.getUTCDay(); // 0 is Sunday
    const thisWeekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek, 0, 0, 0, 0));
    const thisWeekEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOfWeek + 6, 23, 59, 59, 999));

    const lastWeekStart = new Date(thisWeekStart.getTime() - 7 * 86400000);
    const lastWeekEnd = new Date(thisWeekEnd.getTime() - 7 * 86400000);

    const secondLastWeekStart = new Date(lastWeekStart.getTime() - 7 * 86400000);
    const secondLastWeekEnd = new Date(lastWeekEnd.getTime() - 7 * 86400000);

    // 2. Query Firestore CUSTOMERS collection with RECENTLY_ADDED == 'YES'
    let queryRef = db.collection('CUSTOMERS').where('RECENTLY_ADDED', '==', 'YES');

    const effRegionId = (regionId || '').trim();
    const effRegion = (region || regionName || '').trim();
    if (effRegionId && effRegionId !== 'all' && effRegionId !== 'All') {
      queryRef = queryRef.where('REGION_ID', '==', effRegionId);
    } else if (effRegion && effRegion !== 'all' && effRegion !== 'All' && effRegion !== 'Region') {
      queryRef = queryRef.where('REGION', '==', effRegion);
    }

    const effRoute = (route || routeNumber || '').trim();
    if (effRoute && effRoute !== 'All' && effRoute !== 'Route') {
      queryRef = queryRef.where('ROUTE_NUMBER', '==', effRoute);
    }

    const snapshot = await queryRef.get();
    console.log(`📦 [NEW CUSTOMERS EXCEL] Found ${snapshot.size} customer candidates with RECENTLY_ADDED == YES`);

    // 3. In-Memory Filter: Date Range & Staff Type
    const effFromStr = fromDate || startDate;
    const effToStr = toDate || endDate;
    let fromDt = effFromStr ? new Date(effFromStr) : null;
    let toDt = effToStr ? new Date(effToStr) : null;
    if (toDt && !isNaN(toDt.getTime())) {
      toDt.setHours(23, 59, 59, 999);
    }

    const effStaffType = staffType || addedAdminType;

    const customersList = [];
    snapshot.forEach((doc) => {
      const data = doc.data() || {};
      const joinDate = parseDate(
        data.joinedDate ||
        data.CUSTOMER_JOINED_DATE ||
        data.JOINED_DATE ||
        data.ADDED_DATE
      );

      // Date Range Filter
      if (fromDt && !isNaN(fromDt.getTime()) && joinDate && joinDate < fromDt) return;
      if (toDt && !isNaN(toDt.getTime()) && joinDate && joinDate > toDt) return;

      // Staff Type Filter
      if (effStaffType && !resolveAddedTypeMatch(data.ADDED_ADMIN_TYPE, effStaffType)) {
        return;
      }

      customersList.push({
        id: doc.id,
        ...data,
        _resolvedJoinDate: joinDate,
      });
    });

    // 4. Sort descending by joinDate / addedDate
    customersList.sort((a, b) => {
      const ta = a._resolvedJoinDate ? a._resolvedJoinDate.getTime() : 0;
      const tb = b._resolvedJoinDate ? b._resolvedJoinDate.getTime() : 0;
      return tb - ta;
    });

    console.log(`✅ [NEW CUSTOMERS EXCEL] Filtered down to ${customersList.length} customers`);

    // 5. Fetch BILLS collection in batches of 30
    const customerIds = customersList
      .map((c) => c.CUSTOMER_ID)
      .filter((id) => id && String(id).trim().length > 0);

    const billsByCustomer = {};
    const batchSize = 30;

    for (let i = 0; i < customerIds.length; i += batchSize) {
      const batch = customerIds.slice(i, i + batchSize);
      try {
        const billsSnap = await db
          .collection('BILLS')
          .where('CUSTOMER_ID', 'in', batch)
          .where('ADDED_BY_DATE', '>=', admin.firestore.Timestamp.fromDate(secondLastWeekStart))
          .where('ADDED_BY_DATE', '<=', admin.firestore.Timestamp.fromDate(thisWeekEnd))
          .get();

        for (const doc of billsSnap.docs) {
          const bData = doc.data() || {};
          const cId = bData.CUSTOMER_ID;
          if (!cId) continue;

          const bDate = parseDate(bData.ADDED_BY_DATE);
          if (!bDate) continue;

          const bottles = Number(bData.FILLED_FIVE_GALLON_BOTTLE || 0) || 0;
          if (!billsByCustomer[cId]) {
            billsByCustomer[cId] = { week1: 0, week2: 0, week3: 0 };
          }

          if (bDate >= thisWeekStart && bDate <= thisWeekEnd) {
            billsByCustomer[cId].week1 += bottles;
          } else if (bDate >= lastWeekStart && bDate <= lastWeekEnd) {
            billsByCustomer[cId].week2 += bottles;
          } else if (bDate >= secondLastWeekStart && bDate <= secondLastWeekEnd) {
            billsByCustomer[cId].week3 += bottles;
          }
        }
      } catch (billErr) {
        console.error('⚠️ [NEW CUSTOMERS EXCEL] Error querying BILLS batch:', billErr);
      }
    }

    // 6. Setup ExcelJS Workbook and Streaming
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

    const columns = [
      { header: 'Sl No', key: 'slNo', width: 8 },
      { header: 'Region', key: 'region', width: 18 },
      { header: 'Route', key: 'route', width: 14 },
      { header: 'Join Date', key: 'joinDate', width: 16 },
      { header: 'Customer Category', key: 'category', width: 20 },
      { header: 'Added By Type', key: 'addedByType', width: 18 },
      { header: 'Added By Staff', key: 'addedByStaff', width: 22 },
      { header: 'Customer ID', key: 'customerId', width: 20 },
      { header: 'Customer Name', key: 'name', width: 26 },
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

    for (let i = 0; i < customersList.length; i++) {
      const c = customersList[i];
      const cId = c.CUSTOMER_ID || '';
      const weekData = billsByCustomer[cId] || { week1: 0, week2: 0, week3: 0 };

      const initialBottles =
        c.FIVE_GALLON_BOTTLE && c.FIVE_GALLON_BOTTLE.TOTAL_COUNT != null
          ? Number(c.FIVE_GALLON_BOTTLE.TOTAL_COUNT) || 0
          : 0;
      const dsrBottles = Number(c.DSR_BOTTLES) || 0;

      const rawCode = c.CUSTOMER_CODE ? String(c.CUSTOMER_CODE).trim() : '';
      const rawId = c.CUSTOMER_ID ? String(c.CUSTOMER_ID).trim() : '';
      const displayCustomerId = (rawCode && rawCode.toLowerCase() !== 'null' && rawCode !== '-')
        ? rawCode
        : ((rawId && rawId.toLowerCase() !== 'null' && rawId !== '-') ? rawId : '-');

      const rowValues = {
        slNo: i + 1,
        region: c.REGION || c.REGION_NAME || '-',
        route: c.ROUTE_NUMBER || '-',
        joinDate: formatDate(c._resolvedJoinDate),
        category: c.CUSTOMER_CATEGORY || '-',
        addedByType: c.ADDED_ADMIN_TYPE || '-',
        addedByStaff: c.ADDED_BY_NAME || c.ADDED_BY || c.SALES_MAN || c.SALES_EXECUTIVE || '-',
        customerId: displayCustomerId,
        name: c.CUSTOMER_NAME ? String(c.CUSTOMER_NAME).trim() : '-',
        initialBottles: initialBottles,
        dsrBottles: dsrBottles,
        thisWeek: weekData.week1,
        lastWeek: weekData.week2,
        secondLastWeek: weekData.week3,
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
          horizontal: [1, 3, 4].includes(colNum) ? 'center' : colNum >= 10 ? 'right' : 'left',
        };
        cell.border = borderStyle;
      });

      row.commit();
    }

    sheet.commit();
    await workbook.commit();
    console.log(`🎉 [NEW CUSTOMERS EXCEL] Generated successfully with ${customersList.length} rows.`);
  } catch (err) {
    console.error('❌ [NEW CUSTOMERS EXCEL] Fatal error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate New Customers Excel', details: err.message });
    }
  }
}

module.exports = { generateNewCustomersExcel };
