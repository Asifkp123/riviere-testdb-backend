const express = require('express');
const ExcelJS = require('exceljs');
const { bigquery, bqTable } = require('../bigquery');

const router = express.Router();

/**
 * Format timestamp or millis into 'DD/MM/YYYY hh:mm A'
 */
function formatDateTime(val) {
  if (!val && val !== 0) return '-';
  let d = null;
  if (val instanceof Date) {
    d = isNaN(val.getTime()) ? null : val;
  } else if (typeof val === 'object') {
    const sec = val._seconds !== undefined ? val._seconds : (val.seconds !== undefined ? val.seconds : null);
    if (sec !== null) {
      d = new Date(sec * 1000);
    } else {
      const millis = val.millisecondsSinceEpoch || val._milliseconds;
      if (millis !== undefined) {
        d = new Date(Number(millis));
      }
    }
  } else if (typeof val === 'number') {
    d = new Date(val < 10000000000 ? val * 1000 : val);
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === '-' || trimmed === 'null' || trimmed === 'undefined') {
      return '-';
    }
    if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      d = new Date(n < 10000000000 ? n * 1000 : n);
    } else {
      d = new Date(trimmed);
      if (isNaN(d.getTime())) return trimmed;
    }
  }

  if (!d || isNaN(d.getTime())) return '-';

  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const strHours = String(hours).padStart(2, '0');
  return `${day}/${month}/${year} ${strHours}:${minutes} ${ampm}`;
}

/**
 * Fetch staff records directly from BigQuery for Excel Export without pagination.
 */
async function fetchStaffDataForExcel(params = {}) {
  const {
    queryText = '',
    searchTerm = '',
    searchText = '',
    query = '',
    regionQuery = '',
    region = '',
    staffRegion = '',
    staffRoleQuery = '',
    staffRole = '',
    staffType = '',
    jobRole = '',
    routeNumber = '',
    routeQuery = '',
    route = '',
    staffRoute = '',
    statusQuery = '',
    status = '',
  } = params;

  const rawQuery = (queryText || searchTerm || searchText || query || '').trim();
  const rawRegion = (regionQuery || region || staffRegion || '').trim();
  const rawRole = (staffRoleQuery || staffRole || staffType || jobRole || '').trim();
  const rawRoute = (routeNumber || routeQuery || route || staffRoute || '').trim();
  const rawStatus = (statusQuery || status || '').trim();

  const conditions = [];
  const queryParams = {};

  // 1. Text Search across name, employee ID, phone, whatsapp, emirates ID
  if (rawQuery.length > 0) {
    conditions.push(`(
      LOWER(STAFF_NAME) LIKE @queryPattern OR
      LOWER(STAFF_EMPLOYEE_ID) LIKE @queryPattern OR
      STAFF_PHONE_NUMBER LIKE @queryPattern OR
      STAFF_WHATSAPP_NUMBER LIKE @queryPattern OR
      STAFF_EMIRATES_ID LIKE @queryPattern
    )`);
    queryParams.queryPattern = `%${rawQuery.toLowerCase()}%`;
  }

  // 2. Region Filter (Supports String and List/Array)
  if (rawRegion.length > 0 && rawRegion !== 'All' && rawRegion !== 'Region') {
    conditions.push(`(
      STAFF_REGION_LOWERCASE = @regionLower OR
      EXISTS (SELECT 1 FROM UNNEST(STAFF_REGION_ARRAY) AS r WHERE LOWER(TRIM(r)) = @regionLower) OR
      STAFF_REGION_LOWERCASE LIKE CONCAT('%', @regionLower, '%')
    )`);
    queryParams.regionLower = rawRegion.toLowerCase();
  }

  // 3. Job Role / Designation Filter
  if (rawRole.length > 0 && rawRole !== 'All' && rawRole !== 'Designation' && rawRole !== 'Staff Type') {
    conditions.push(`STAFF_JOB_ROLE_LOWERCASE = @roleLower`);
    queryParams.roleLower = rawRole.toLowerCase();
  }

  // 4. Route Filter (Array UNNEST)
  if (rawRoute.length > 0 && rawRoute !== 'All' && rawRoute !== 'Route') {
    conditions.push(`EXISTS (SELECT 1 FROM UNNEST(STAFF_ROUTE) AS r WHERE LOWER(TRIM(r)) = @routeLower)`);
    queryParams.routeLower = rawRoute.toLowerCase();
  }

  // 5. Status Filter
  if (rawStatus.length > 0 && rawStatus !== 'All' && rawStatus !== 'Status') {
    const statusUpper = rawStatus.toUpperCase();
    if (statusUpper === 'ACTIVE') {
      conditions.push(`(
        UPPER(STATUS) = 'ACTIVE' AND
        UPPER(VACATION_STATUS) != 'ON VACATION' AND
        UPPER(ACTIVE_STATUS) != 'NO' AND
        UPPER(ACTIVE_CUSTOMER) != 'NO'
      )`);
    } else if (statusUpper === 'VACATION' || statusUpper === 'ON VACATION' || statusUpper === 'ONVACATION') {
      conditions.push(`(UPPER(STATUS) = 'VACATION' OR UPPER(VACATION_STATUS) = 'ON VACATION')`);
    } else if (statusUpper === 'INACTIVE') {
      conditions.push(`(UPPER(STATUS) = 'INACTIVE' OR UPPER(ACTIVE_STATUS) = 'NO')`);
    } else {
      conditions.push(`UPPER(STATUS) = @statusUpper`);
      queryParams.statusUpper = statusUpper;
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sql = `
    WITH LatestStaff AS (
      SELECT 
        document_id,
        data,
        operation,
        ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) AS rn
      FROM ${bqTable("STAFF_DETAILS", "STAFF_DETAILS_raw_changelog")}
    ),
    StaffRows AS (
      SELECT 
        document_id AS STAFF_ID,
        JSON_VALUE(data, '$.STAFF_EMPLOYEE_ID') AS STAFF_EMPLOYEE_ID,
        JSON_VALUE(data, '$.STAFF_NAME') AS STAFF_NAME,
        LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_NAME_LOWERCASE'), JSON_VALUE(data, '$.STAFF_NAME'), '')) AS STAFF_NAME_LOWERCASE,
        JSON_VALUE(data, '$.STAFF_PHONE_NUMBER') AS STAFF_PHONE_NUMBER,
        JSON_VALUE(data, '$.STAFF_WHATSAPP_NUMBER') AS STAFF_WHATSAPP_NUMBER,
        COALESCE(
          JSON_VALUE(data, '$.STAFF_REGION'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION'), ', '),
          JSON_VALUE(data, '$.REGION'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.REGION'), ', '),
          ''
        ) AS STAFF_REGION,
        LOWER(COALESCE(
          JSON_VALUE(data, '$.STAFF_REGION_LOWERCASE'),
          JSON_VALUE(data, '$.STAFF_REGION'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION'), ', '),
          JSON_VALUE(data, '$.REGION'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.REGION'), ', '),
          ''
        )) AS STAFF_REGION_LOWERCASE,
        COALESCE(
          JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION'),
          JSON_EXTRACT_STRING_ARRAY(data, '$.REGION'),
          []
        ) AS STAFF_REGION_ARRAY,
        COALESCE(
          JSON_VALUE(data, '$.STAFF_REGION_ID'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_REGION_ID'), ', '),
          JSON_VALUE(data, '$.REGION_ID'),
          ARRAY_TO_STRING(JSON_EXTRACT_STRING_ARRAY(data, '$.REGION_ID'), ', '),
          ''
        ) AS STAFF_REGION_ID,
        JSON_VALUE(data, '$.STAFF_EMIRATES_ID') AS STAFF_EMIRATES_ID,
        JSON_VALUE(data, '$.STAFF_JOB_ROLE') AS STAFF_JOB_ROLE,
        LOWER(COALESCE(JSON_VALUE(data, '$.STAFF_JOB_ROLE'), '')) AS STAFF_JOB_ROLE_LOWERCASE,
        JSON_EXTRACT_STRING_ARRAY(data, '$.STAFF_ROUTE') AS STAFF_ROUTE,
        COALESCE(JSON_VALUE(data, '$.ADDED_BY'), '-') AS ADDED_BY,
        COALESCE(
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_TIME._seconds') AS INT64) * 1000,
          SAFE_CAST(JSON_VALUE(data, '$.ADDED_DATE_MILLIS') AS INT64),
          0
        ) AS ADDED_TIME_MILLIS,
        COALESCE(JSON_VALUE(data, '$.STATUS'), 'ACTIVE') AS STATUS,
        COALESCE(JSON_VALUE(data, '$.VACATION_STATUS'), 'NO') AS VACATION_STATUS,
        COALESCE(JSON_VALUE(data, '$.ACTIVE_STATUS'), 'YES') AS ACTIVE_STATUS,
        COALESCE(JSON_VALUE(data, '$.ACTIVE_CUSTOMER'), 'YES') AS ACTIVE_CUSTOMER
      FROM LatestStaff
      WHERE rn = 1 
        AND operation != 'DELETE' 
        AND (JSON_VALUE(data, '$.STAFF_NAME') IS NOT NULL OR JSON_VALUE(data, '$.STAFF_ID') IS NOT NULL)
    )
    SELECT * FROM StaffRows
    ${whereClause}
    ORDER BY ADDED_TIME_MILLIS DESC
  `;

  console.log('📊 [adminstaffExcel] Executing BigQuery Export Query with filters:', queryParams);
  const [rows] = await bigquery.query({ query: sql, params: queryParams });
  console.log(`✅ [adminstaffExcel] BigQuery returned ${rows.length} records for Excel export.`);
  return rows;
}

/**
 * Main Controller: Generate and stream staffexcel.xlsx
 */
async function generateStaffReportExcel(req, res) {
  const startTime = Date.now();
  try {
    const params = {
      ...req.query,
      ...(req.body || {}),
    };

    console.log('🚀 [adminstaffExcel] Staff Excel Download Requested with params:', params);

    const staffData = await fetchStaffDataForExcel(params);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Riviere Admin';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Staff List', {
      views: [{ showGridLines: true }],
    });

    // Exact 12 columns requested in exact order
    const columns = [
      { header: 'SL', key: 'sl', width: 8 },
      { header: 'STAFF_NAME', key: 'staffName', width: 28 },
      { header: 'STAFF_PHONE_NUMBER', key: 'staffPhone', width: 20 },
      { header: 'STAFF_WHATSAPP_NUMBER', key: 'staffWhatsapp', width: 20 },
      { header: 'STAFF_REGION', key: 'staffRegion', width: 20 },
      { header: 'STAFF_EMIRATES_ID', key: 'staffEmiratesId', width: 22 },
      { header: 'STAFF_EMPLOYEE_ID', key: 'staffEmployeeId', width: 20 },
      { header: 'STAFF_JOB_ROLE', key: 'staffJobRole', width: 20 },
      { header: 'STAFF_ROUTE', key: 'staffRoute', width: 18 },
      { header: 'ADDED_BY', key: 'addedBy', width: 20 },
      { header: 'ADDED_TIME', key: 'addedTime', width: 24 },
      { header: 'STATUS', key: 'status', width: 15 },
    ];

    sheet.columns = columns;

    // Header styling
    const headerRow = sheet.getRow(1);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2C3F9D' }, // Brand primary blue
      };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        right: { style: 'thin', color: { argb: 'FFE0E0E0' } },
      };
    });

    // Populate data rows
    staffData.forEach((staff, index) => {
      let routeStr = '-';
      if (Array.isArray(staff.STAFF_ROUTE) && staff.STAFF_ROUTE.length > 0) {
        routeStr = staff.STAFF_ROUTE.join(', ');
      } else if (staff.STAFF_ROUTE && String(staff.STAFF_ROUTE).trim().length > 0) {
        routeStr = String(staff.STAFF_ROUTE).trim();
      }

      const row = sheet.addRow({
        sl: index + 1,
        staffName: staff.STAFF_NAME || '-',
        staffPhone: staff.STAFF_PHONE_NUMBER || '-',
        staffWhatsapp: staff.STAFF_WHATSAPP_NUMBER || '-',
        staffRegion: staff.STAFF_REGION || '-',
        staffEmiratesId: staff.STAFF_EMIRATES_ID || '-',
        staffEmployeeId: staff.STAFF_EMPLOYEE_ID || '-',
        staffJobRole: staff.STAFF_JOB_ROLE || '-',
        staffRoute: routeStr,
        addedBy: staff.ADDED_BY || '-',
        addedTime: formatDateTime(staff.ADDED_TIME_MILLIS),
        status: staff.STATUS || 'ACTIVE',
      });

      row.height = 22;
      row.eachCell((cell, colNumber) => {
        cell.font = { name: 'Arial', size: 10, color: { argb: 'FF333333' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: colNumber === 1 || colNumber === 12 ? 'center' : 'left',
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFF0F0F0' } },
          bottom: { style: 'thin', color: { argb: 'FFF0F0F0' } },
          left: { style: 'thin', color: { argb: 'FFF0F0F0' } },
          right: { style: 'thin', color: { argb: 'FFF0F0F0' } },
        };
        // Alternating row background for clean readability
        if (index % 2 === 1) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF9FAFB' },
          };
        }
      });
    });

    

    const fileName = 'staffexcel.xlsx';
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName}"`
    );
    res.setHeader('Content-Length', buffer.length);

    res.send(buffer);

    console.log(`✅ [adminstaffExcel] Exported ${staffData.length} staff to ${fileName} in ${Date.now() - startTime}ms`);
  } catch (error) {
    console.error('❌ [adminstaffExcel] Error generating staff excel:', error);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: error.message || 'Failed to generate staff excel',
      });
    }
  }
}

// Router definitions
router.get('/excel', generateStaffReportExcel);
router.post('/excel', generateStaffReportExcel);
router.all('/staffexcel', generateStaffReportExcel);

module.exports = router;
module.exports.generateStaffReportExcel = generateStaffReportExcel;
module.exports.adminstaffExcel = router;
