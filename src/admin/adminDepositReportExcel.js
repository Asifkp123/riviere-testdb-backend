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
    console.log("📥 [DEP EXCEL ROUTE HIT]", JSON.stringify(req.query));
    req.setTimeout(0);
    res.setTimeout(0);
    const hb = setInterval(() => {
        console.log(`⏳ [DEP EXCEL] working... heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
    }, 5000);

    try {
        const result = await fetchDepositReportBigQuery({
            ...req.query,
            isExport: true,
        });

        const rowsData = result.data || [];
        console.log(`📊 [DEP EXCEL] data rows: ${rowsData.length}`);
        const tBuild = Date.now();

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

        const dataBorder = {
            top: { style: "thin", color: { argb: "FFEAEAEA" } },
            bottom: { style: "thin", color: { argb: "FFEAEAEA" } },
            left: { style: "thin", color: { argb: "FFEAEAEA" } },
            right: { style: "thin", color: { argb: "FFEAEAEA" } },
        };

        const { startDate, endDate } = req.query || {};
        let dateStr = new Date().toISOString().slice(0, 10);
        if (startDate && endDate) {
            dateStr = (startDate === endDate) ? startDate : `${startDate}_to_${endDate}`;
        }
        const fileName = `deposit_report_${dateStr}.xlsx`;

        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

        // STREAMING WRITER
        const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
            stream: res,
            useStyles: true,
            useSharedStrings: false,
        });
        workbook.creator = "Riviere Water";
        workbook.created = new Date();

        const sheet = workbook.addWorksheet("Deposit Report", {
            views: [{ showGridLines: true }],
        });

        // Column-level style: font + border + alignment for data cells (no per-cell loop)
        const centerCols = [1, 5, 11, 14, 15, 16];
        sheet.columns = columns.map((c, i) => {
            const colNumber = i + 1;
            let horizontal = "left";
            if (centerCols.includes(colNumber)) horizontal = "center";
            else if (colNumber === 4) horizontal = "right";
            return {
                width: c.width,
                style: {
                    font: { name: "Arial", size: 10 },
                    border: dataBorder,
                    alignment: { vertical: "middle", horizontal },
                },
            };
        });

        // Title (row 1)
        sheet.mergeCells("A1:P1");
        const titleRow = sheet.getRow(1);
        const titleCell = titleRow.getCell(1);
        titleCell.value = "Deposit Report";
        titleCell.font = { name: "Arial", size: 16, bold: true, color: { argb: "FFFFFFFF" } };
        titleCell.alignment = { vertical: "middle", horizontal: "center" };
        titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2B549B" } };
        titleCell.border = {};
        titleRow.height = 35;
        titleRow.commit();

        // Subtitle (row 2)
        sheet.mergeCells("A2:P2");
        const subRow = sheet.getRow(2);
        const subtitleCell = subRow.getCell(1);
        subtitleCell.value = `Exported on: ${new Date().toLocaleString()} | Total Records: ${rowsData.length}`;
        subtitleCell.font = { name: "Arial", size: 10, italic: true, color: { argb: "FF555555" } };
        subtitleCell.alignment = { vertical: "middle", horizontal: "center" };
        subtitleCell.border = {};
        subRow.height = 20;
        subRow.commit();

        // Empty row 3
        sheet.getRow(3).commit();

        // Header row (row 4)
        const headerRow = sheet.getRow(4);
        headerRow.height = 28;
        columns.forEach((c, i) => {
            const cell = headerRow.getCell(i + 1);
            cell.value = c.header;
            cell.font = { name: "Arial", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF3F9DFF" } };
            cell.alignment = { vertical: "middle", horizontal: "center" };
            cell.border = {
                top: { style: "thin", color: { argb: "FFCCCCCC" } },
                bottom: { style: "medium", color: { argb: "FF2B549B" } },
                left: { style: "thin", color: { argb: "FFCCCCCC" } },
                right: { style: "thin", color: { argb: "FFCCCCCC" } },
            };
        });
        headerRow.commit();

        // Data rows (start row 5)
        for (let index = 0; index < rowsData.length; index++) {
            const item = rowsData[index];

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

            const row = sheet.getRow(5 + index);
            row.height = 22;
            row.values = [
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
            ];

            // Zebra stripe: only odd rows get a light fill (even rows stay white)
            if (index % 2 === 1) {
                for (let c = 1; c <= columns.length; c++) {
                    row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFC" } };
                }
            }
            row.commit();

            if (index > 0 && index % 5000 === 0) {
                console.log(`✍️ [DEP EXCEL] written ${index}/${rowsData.length} heapMB=${Math.round(process.memoryUsage().heapUsed / 1048576)}`);
                await new Promise((resolve) => setImmediate(resolve));
            }
        }

        sheet.commit();
        await workbook.commit();
        console.log(`✅ [DEP EXCEL] DONE rows=${rowsData.length} total=${Date.now() - tBuild}ms`);
    } catch (error) {
        console.error("❌ [DEP EXCEL ERROR] Deposit Report Excel:", error.message, error.stack);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: error.message });
        } else {
            res.destroy(error);
        }
    } finally {
        clearInterval(hb);
    }
}
module.exports = { generateDepositReportExcel };
module.exports.generateDepositReportExcel = generateDepositReportExcel;
