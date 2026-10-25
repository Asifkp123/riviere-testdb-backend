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
 * Streaming Excel generator for Branch Manager's New Enquiries Report.
 * Follows the ENQUIRIES Firestore collection matching EnquiriesScreen.dart
 */
async function generateNewEnquiriesExcel(req, res) {
  console.log('📥 [NEW ENQUIRIES EXCEL] Request received:', JSON.stringify(req.query || req.body));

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
      routeText,
      executiveId,
      staffId,
      addedById,
      salesExecutive,
      staffName,
      enquiryType,
      type,
      status,
      fromDate,
      startDate,
      toDate,
      endDate,
      searchText,
      queryText,
      search,
    } = params;

    // 1. Build Base Firestore Query on ENQUIRIES
    let queryRef = db.collection('ENQUIRIES');

    const effRegionId = (regionId || '').trim();
    const effRegion = (region || regionName || '').trim();
    if (effRegionId && effRegionId !== 'all' && effRegionId !== 'All') {
      queryRef = queryRef.where('REGION_ID', '==', effRegionId);
    } else if (effRegion && effRegion !== 'all' && effRegion !== 'All' && effRegion !== 'Region') {
      queryRef = queryRef.where('REGION', '==', effRegion);
    }

    const effRoute = (route || routeNumber || routeText || '').trim();
    if (effRoute && effRoute !== 'All' && effRoute !== 'Route') {
      queryRef = queryRef.where('ROUTE_NUMBER', '==', effRoute);
    }

    const effExecutiveId = (executiveId || staffId || addedById || '').trim();
    if (effExecutiveId && effExecutiveId !== 'All') {
      queryRef = queryRef.where('ADDED_BY_ID', '==', effExecutiveId);
    }

    const snapshot = await queryRef.get();
    console.log(`📦 [NEW ENQUIRIES EXCEL] Found ${snapshot.size} candidates from ENQUIRIES`);

    // 2. In-Memory Filtering: Date Range, Type/Status, Staff Name, Search Text
    const effFromStr = fromDate || startDate;
    const effToStr = toDate || endDate;
    let fromDt = effFromStr ? new Date(effFromStr) : null;
    let toDt = effToStr ? new Date(effToStr) : null;
    if (toDt && !isNaN(toDt.getTime())) {
      toDt.setHours(23, 59, 59, 999);
    }

    const effType = (enquiryType || type || '').trim();
    const effStatus = (status || '').trim().toUpperCase();
    const effStaff = (salesExecutive || staffName || '').trim().toLowerCase();
    const effSearch = (searchText || queryText || search || '').trim().toLowerCase();

    const enquiriesList = [];

    snapshot.forEach((doc) => {
      const data = doc.data() || {};
      const enquiryDate = parseDate(data.ENQUIRY_DATE || data.CREATED_AT || data.ADDED_DATE);
      const followUpDate = parseDate(data.FOLLOW_UP_DATE || data.FOLLOWUP_DATE || data.followUpDate);
      const enqStatus = String(data.ENQUIRY_STATUS || data.status || '').trim().toUpperCase();

      // Enquiry Type / Status Filter (matching SalesManagerMainProvider logic)
      if (effType === 'Enq') {
        if (!['SAVED', 'FOLLOW_UP'].includes(enqStatus)) return;
      } else if (effType === 'Sale') {
        if (enqStatus !== 'SALE') return;
      } else if (effType === 'followUp') {
        if (!['SAVED', 'FOLLOW_UP'].includes(enqStatus)) return;
      } else if (effStatus && effStatus !== 'ALL') {
        if (enqStatus !== effStatus) return;
      }

      // Date Range Filter
      const relevantDate = effType === 'followUp' ? followUpDate : enquiryDate;
      if (fromDt && !isNaN(fromDt.getTime()) && relevantDate && relevantDate < fromDt) return;
      if (toDt && !isNaN(toDt.getTime()) && relevantDate && relevantDate > toDt) return;

      // Staff Name Filter
      if (effStaff && effStaff !== 'all' && effStaff !== 'staff') {
        const staffInDoc = String(data.ADDED_BY_NAME || data.salesExecutive || data.STAFF_NAME || data.ADDED_BY || '').toLowerCase();
        if (!staffInDoc.includes(effStaff)) return;
      }

      // Search Query Filter
      if (effSearch) {
        const cName = String(data.CUSTOMER_NAME || '').toLowerCase();
        const cPhone = parseCustomerPhone(data).toLowerCase();
        const bName = String(data.BUILDING_NAME || '').toLowerCase();
        const cCode = String(data.CUSTOMER_CODE || data.CUSTOMER_ID || '').toLowerCase();
        if (
          !cName.includes(effSearch) &&
          !cPhone.includes(effSearch) &&
          !bName.includes(effSearch) &&
          !cCode.includes(effSearch)
        ) {
          return;
        }
      }

      enquiriesList.push({
        id: doc.id,
        ...data,
        _resolvedEnquiryDate: enquiryDate,
        _resolvedFollowUpDate: followUpDate,
      });
    });

    // 3. Sort descending by date
    enquiriesList.sort((a, b) => {
      const da = effType === 'followUp' ? a._resolvedFollowUpDate : a._resolvedEnquiryDate;
      const dbDate = effType === 'followUp' ? b._resolvedFollowUpDate : b._resolvedEnquiryDate;
      const ta = da ? da.getTime() : 0;
      const tb = dbDate ? dbDate.getTime() : 0;
      return tb - ta;
    });

    console.log(`✅ [NEW ENQUIRIES EXCEL] Filtered down to ${enquiriesList.length} enquiries`);

    // 4. Setup ExcelJS Workbook and Streaming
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
        horizontal: [1, 3, 4, 6, 7, 8, 9, 10, 11, 12].includes(colNum) ? 'center' : 'left',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        bottom: { style: 'medium', color: { argb: 'FF1E293B' } },
        left: { style: 'thin', color: { argb: 'FFD0D5DD' } },
        right: { style: 'thin', color: { argb: 'FFD0D5DD' } },
      };
    });
    headerRow.commit();

    // 5. Write Data Rows
    const borderStyle = {
      top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
    };

    for (let i = 0; i < enquiriesList.length; i++) {
      const e = enquiriesList[i];
      const rowValues = {
        sl: i + 1,
        name: e.CUSTOMER_NAME || e.customerName || '-',
        phone: parseCustomerPhone(e),
        route: e.ROUTE_NUMBER || e.ROUTE || e.route || '-',
        buildingName: e.BUILDING_NAME || e.buildingName || '-',
        buildingNumber: e.BUILDING_NUMBER || e.buildingNumber || '-',
        roomNumber: e.ROOM_NUMBER || e.roomNumber || '-',
        floor: e.FLOOR || e.floor || '-',
        requiredBottles: Number(e.REQUIRED_BOTTLES || e.requiredBottles || 0),
        dsrBottles: Number(e.DSR_BOTTLES || e.dsrBottles || 0),
        enquiryDate: formatDate(e._resolvedEnquiryDate),
        followUpDate: formatDate(e._resolvedFollowUpDate),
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
    console.log(`🎉 [NEW ENQUIRIES EXCEL] Generated successfully with ${enquiriesList.length} rows.`);
  } catch (err) {
    console.error('❌ [NEW ENQUIRIES EXCEL] Fatal error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate New Enquiries Excel', details: err.message });
    }
  }
}

module.exports = { generateNewEnquiriesExcel };
