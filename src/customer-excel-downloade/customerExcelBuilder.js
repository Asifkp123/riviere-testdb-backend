// src/excel/customerExcelBuilder.js
// ─────────────────────────────────────────────────────────────────────────────
// Builds the Customer Report Excel export per the requested field mapping.
// ─────────────────────────────────────────────────────────────────────────────

const ExcelJS = require('exceljs');
const { fetchAllCustomersForExcel } = require('./customerService');

function fmt(dateLike) {
  if (!dateLike) return '';
  const d = dateLike && typeof dateLike.toDate === 'function'
    ? dateLike.toDate()
    : (dateLike && typeof dateLike._seconds === 'number'
        ? new Date(dateLike._seconds * 1000)
        : new Date(dateLike));
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function pickCustomerCode(c) {
  const code = (c.customerCode == null ? '' : String(c.customerCode)).trim();
  if (code) return code;
  const id = (c.customerId == null ? '' : String(c.customerId)).trim();
  return id;
}

function phoneNumbersText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item == null) return '';
        if (typeof item === 'object') {
          return String(
            item.PHONE_NUMBER || item.phoneNumber || item.phone ||
            item.number || item.name || ''
          ).trim();
        }
        return String(item).trim();
      })
      .filter(Boolean)
      .join(', ');
  }
  return String(value).trim();
}

function fiveGallonProductValue(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'object') return String(value).trim();
  const total = value.TOTAL_COUNT ?? value.totalCount ?? value.TOTALCOUNT;
  if (typeof total === 'number' && !Number.isNaN(total)) return total;
  if (typeof total === 'string' && total.trim() !== '' && !Number.isNaN(Number(total))) {
    return Number(total);
  }
  const deposit = Number(value.DEPOSIT ?? value.deposit ?? 0);
  const facility = Number(value.FACILITY ?? value.facility ?? 0);
  if (deposit || facility) return deposit + facility;
  return '';
}

function vacationStatusText(value) {
  const v = String(value == null ? '' : value).trim().toUpperCase();
  if (v === 'INACTIVE') return 'On Vacation';
  return '-';
}

function serviceValue(c) {
  const days = c.deliveryDay || c.serviceDay;
  if (Array.isArray(days) && days.length > 0) {
    return days.filter(Boolean).join(', ');
  }
  if (typeof days === 'string' && days.trim()) {
    return days.trim();
  }
  if (c.lastServiceDate) {
    return fmt(c.lastServiceDate);
  }
  return '';
}

async function buildCustomerDetailsExcel(filterParams = {}) {
  const customers = await fetchAllCustomersForExcel(filterParams);
  console.log(`Total customers fetched => ${customers.length}`);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Customer Report API';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Customer Details');

  const headers = [
    'SL', 'Joined Date', 'Region', 'Route', 'Customer ID', 'Customer Name',
    'Customer Phone Number', 'Location', 'Building Name', 'Building Number',
    'Floor', 'Room', 'Email', 'Added By Name', 'Customer Category',
    'Service', 'FOC', 'MFOC', 'Five Gallon Product', 'VAT',
    'Customer Status', 'Inactive Date', 'Vacation Status',
  ];

  const headerStyle = {
    font:      { bold: true, name: 'Calibri', size: 11 },
    fill:      { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
    border: {
      top:    { style: 'thin' },
      left:   { style: 'thin' },
      bottom: { style: 'thin' },
      right:  { style: 'thin' },
    },
  };

  sheet.addRow(['Customer Details Report']);
  sheet.mergeCells(`A1:${getExcelCol(headers.length)}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.font = { bold: true, size: 14, name: 'Calibri' };
  titleCell.alignment = { horizontal: 'center' };

  sheet.addRow([]); // blank row

  const headerRow = sheet.addRow(headers);
  headerRow.eachCell((cell) => {
    cell.font = headerStyle.font;
    cell.fill = headerStyle.fill;
    cell.alignment = headerStyle.alignment;
    cell.border = headerStyle.border;
  });

  sheet.columns = headers.map((h) => ({ width: Math.max(14, h.length + 4) }));

  let serial = 1;
  for (const c of customers) {
    const taxCat = String(c.customerTaxCategory == null ? '' : c.customerTaxCategory).trim().toUpperCase();
    const row = [
      serial++,
      fmt(c.customerJoinedDate),
      (c.region == null ? '' : String(c.region)),
      (c.route == null ? '' : String(c.route)),
      pickCustomerCode(c),
      (c.customerName == null ? '' : String(c.customerName)),
      phoneNumbersText(c.customerPhoneNumbers),
      (c.location == null ? '' : String(c.location)),
      (c.buildingName == null ? '' : String(c.buildingName)),
      (c.buildingNumber == null ? '' : String(c.buildingNumber)),
      (c.floor == null ? '' : String(c.floor)),
      (c.roomNumber == null ? '' : String(c.roomNumber)),
      (c.email == null ? '' : String(c.email)),
      (c.addedByName == null ? '' : String(c.addedByName)),
      (c.customerCategory == null ? '' : String(c.customerCategory)),
      serviceValue(c),
      Number(c.approvedFocBottles ?? 0),
      Number(c.approvedMarketingFocBottles ?? 0),
      fiveGallonProductValue(c.fiveGallonBottle),
      taxCat,
      (c.customerStatus == null ? '' : String(c.customerStatus)),
      fmt(c.inactiveDate),
      vacationStatusText(c.vacationStatus),
    ];
    sheet.addRow(row);
  }

  sheet.views = [{ state: 'frozen', ySplit: 4 }];

  const buffer = await workbook.xlsx.writeBuffer();
  console.log('Excel buffer size:', buffer.byteLength);
  return buffer;
}

function getExcelCol(index) {
  let name = '';
  let n = index;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

module.exports = { buildCustomerDetailsExcel };