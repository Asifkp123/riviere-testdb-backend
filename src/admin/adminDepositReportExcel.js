const ExcelJS = require("exceljs");
const fetchDepositReportBigQuery = require("./fetchDepositReportBigQuery");

function pick(obj, keys) {
    if (!obj) return undefined;
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
            return obj[k];
        }
    }
    return undefined;
}

function pickStr(obj, keys) {
    const v = pick(obj, keys);
    return v === undefined ? "" : String(v);
}

function safeInt(value) {
    if (value === null || value === undefined) return 0;
    if (typeof value === "number") return Math.trunc(value);
    if (typeof value === "string") {
        const n = parseInt(value, 10);
        return Number.isFinite(n) ? n : 0;
    }
    return 0;
}

function formatDate(val) {
    if (!val) return "";
    let d = null;
    if (val instanceof Date) d = val;
    else if (typeof val === "object") {
        if (val._seconds !== undefined) d = new Date(val._seconds * 1000);
        else if (val.seconds !== undefined) d = new Date(val.seconds * 1000);
        else if (val.millisecondsSinceEpoch !== undefined) d = new Date(val.millisecondsSinceEpoch);
    } else if (typeof val === "number") {
        d = new Date(val < 10000000000 ? val * 1000 : val);
    } else if (typeof val === "string") {
        if (/^\d+$/.test(val)) {
            const n = parseInt(val, 10);
            d = new Date(n < 10000000000 ? n * 1000 : n);
        } else {
            d = new Date(val);
        }
    }

    if (!d || isNaN(d.getTime())) return String(val || "");
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
}

async function generateDepositReportExcel(req, res) {
    try {
        const result = await fetchDepositReportBigQuery({
            ...req.query,
            isExport: true,
        });

        const rowsData = result.data || [];

        const workbook = new ExcelJS.Workbook();
        workbook.creator = "Riviere Water";
        workbook.created = new Date();

        const sheet = workbook.addWorksheet("Deposit Report", {
            views: [{ showGridLines: true }],
        });

        // Title Block
        sheet.mergeCells("A1:P1");
        const titleCell = sheet.getCell("A1");
        titleCell.value = "Deposit Report";
        titleCell.font = { name: "Arial", size: 16, bold: true, color: { argb: "FFFFFFFF" } };
        titleCell.alignment = { vertical: "middle", horizontal: "center" };
        titleCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF2B549B" },
        };
        sheet.getRow(1).height = 35;

        // Subtitle with Export Date
        sheet.mergeCells("A2:P2");
        const subtitleCell = sheet.getCell("A2");
        subtitleCell.value = `Exported on: ${new Date().toLocaleString()} | Total Records: ${rowsData.length}`;
        subtitleCell.font = { name: "Arial", size: 10, italic: true, color: { argb: "FF555555" } };
        subtitleCell.alignment = { vertical: "middle", horizontal: "center" };
        sheet.getRow(2).height = 20;

        // Empty row
        sheet.addRow([]);

        // Columns definition
        const columns = [
            { header: "SL", key: "sl", width: 8 },
            { header: "Region", key: "region", width: 18 },
            { header: "Route", key: "route", width: 14 },
            { header: "Deposit Amount", key: "depositAmount", width: 18 },
            { header: "Quantity", key: "quantity", width: 12 },
            { header: "Customer Type", key: "customerType", width: 20 },
            { header: "Customer Name", key: "customerName", width: 26 },
            { header: "Customer ID", key: "customerId", width: 16 },
            { header: "Phone Number", key: "phoneNumber", width: 18 },
            { header: "Service Day", key: "serviceDay", width: 22 },
            { header: "DSR Bottles", key: "dsrBottles", width: 14 },
            { header: "Building Name", key: "buildingName", width: 24 },
            { header: "Building Number", key: "buildingNumber", width: 18 },
            { header: "Floor", key: "floor", width: 12 },
            { header: "Room Number", key: "roomNumber", width: 14 },
            { header: "Active Date", key: "activeDate", width: 16 },
        ];

        const headerRow = sheet.addRow(columns.map((c) => c.header));
        headerRow.height = 28;
        headerRow.eachCell((cell) => {
            cell.font = { name: "Arial", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
            cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FF3F9DFF" },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
            cell.border = {
                top: { style: "thin", color: { argb: "FFCCCCCC" } },
                bottom: { style: "medium", color: { argb: "FF2B549B" } },
                left: { style: "thin", color: { argb: "FFCCCCCC" } },
                right: { style: "thin", color: { argb: "FFCCCCCC" } },
            };
        });

        // Populate Data Rows
        rowsData.forEach((item, index) => {
            const fiveGallon = pick(item, ["FIVE_GALLON_BOTTLE", "fiveGallonBottle"]) || {};
            const depositQty = safeInt(pick(fiveGallon, ["DEPOSIT", "deposit"]));
            const depositPrice = safeInt(pick(fiveGallon, ["DEPOSIT_PRICE", "depositPrice"]));
            const totalDepositAmount = depositQty * depositPrice;

            let deliveryDayStr = "";
            const deliveryDayVal = pick(item, ["DELIVERY_DAY", "deliveryDay"]);
            if (Array.isArray(deliveryDayVal)) {
                deliveryDayStr = deliveryDayVal.join(", ");
            } else if (deliveryDayVal) {
                deliveryDayStr = String(deliveryDayVal);
            }

            const activeDateVal = pick(item, [
                "ADDED_BY_DATE",
                "ADDED_BY_DATE_MILLIS",
                "addedByDate",
                "addedByDateMillis",
            ]);

            const row = sheet.addRow([
                index + 1,
                pickStr(item, ["REGION", "region"]),
                pickStr(item, ["ROUTE_NUMBER", "routeNumber", "route"]),
                `${totalDepositAmount} AED`,
                depositQty,
                pickStr(item, ["CUSTOMER_CATEGORY", "customerCategory", "customerType"]),
                pickStr(item, ["CUSTOMER_NAME", "customerName"]),
                pickStr(item, ["CUSTOMER_CODE", "customerCode", "CUSTOMER_ID", "customerId"]),
                pickStr(item, ["CUSTOMER_PHONE", "PHONE_NUMBER", "customerPhone", "phoneNumber"]),
                deliveryDayStr,
                safeInt(pick(item, ["DSR_BOTTLES", "dsrBottles"])),
                pickStr(item, ["BUILDING_NAME", "buildingName"]),
                pickStr(item, ["BUILDING_NUMBER", "buildingNumber"]),
                pickStr(item, ["FLOOR", "floor"]),
                pickStr(item, ["ROOM_NUMBER", "roomNumber"]),
                formatDate(activeDateVal),
            ]);

            row.height = 22;
            const isEven = index % 2 === 0;
            row.eachCell((cell, colNumber) => {
                cell.font = { name: "Arial", size: 10 };
                cell.fill = {
                    type: "pattern",
                    pattern: "solid",
                    fgColor: { argb: isEven ? "FFFFFFFF" : "FFF9FAFC" },
                };
                cell.border = {
                    top: { style: "thin", color: { argb: "FFEAEAEA" } },
                    bottom: { style: "thin", color: { argb: "FFEAEAEA" } },
                    left: { style: "thin", color: { argb: "FFEAEAEA" } },
                    right: { style: "thin", color: { argb: "FFEAEAEA" } },
                };

                // Alignment: Numbers / Dates centered, text left-aligned
                if ([1, 5, 11, 14, 15, 16].includes(colNumber)) {
                    cell.alignment = { vertical: "middle", horizontal: "center" };
                } else if (colNumber === 4) {
                    cell.alignment = { vertical: "middle", horizontal: "right" };
                } else {
                    cell.alignment = { vertical: "middle", horizontal: "left" };
                }
            });
        });

        // Set column widths based on configured definitions
        columns.forEach((col, idx) => {
            sheet.getColumn(idx + 1).width = col.width;
        });

        const { startDate, endDate } = req.query || {};
        let dateStr = new Date().toISOString().slice(0, 10);
        if (startDate && endDate) {
            dateStr = (startDate === endDate) ? startDate : `${startDate}_to_${endDate}`;
        }
        const fileName = `deposit_report_${dateStr}.xlsx`;
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="${fileName}"`
        );

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error("Error generating Deposit Report Excel:", error);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

module.exports = { generateDepositReportExcel };
module.exports.generateDepositReportExcel = generateDepositReportExcel;
