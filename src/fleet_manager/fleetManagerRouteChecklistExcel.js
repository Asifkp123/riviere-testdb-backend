const ExcelJS = require("exceljs");
const { db } = require("../firebase");

function shortenChecklistTitle(title) {
  const raw = String(title || "").trim();
  if (raw.length <= 20) return raw;
  return `${raw.slice(0, 18).trim()}…`;
}

const UAE_OFFSET_MS = 4 * 60 * 60 * 1000; // Asia/Dubai (UTC+4)
const BATCH_SIZE = 500;

function normalizeTitle(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function toDateObj(val) {
  if (!val && val !== 0) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val.toDate === "function") {
    const d = val.toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === "object") {
    const sec =
      val._seconds !== undefined
        ? val._seconds
        : val.seconds !== undefined
          ? val.seconds
          : null;
    if (sec !== null) return new Date(sec * 1000);
    if (val.millisecondsSinceEpoch !== undefined) {
      return new Date(Number(val.millisecondsSinceEpoch));
    }
  }
  if (typeof val === "number") {
    return new Date(val < 10000000000 ? val * 1000 : val);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      return new Date(n < 10000000000 ? n * 1000 : n);
    }
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toUaeDate(val) {
  const d = toDateObj(val);
  if (!d) return null;
  return new Date(d.getTime() + UAE_OFFSET_MS);
}

function formatDateDDMMYYYY(val) {
  const d = toUaeDate(val);
  if (!d) return "-";
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function formatDayName(val) {
  const d = toUaeDate(val);
  if (!d) return "-";
  const days = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  return days[d.getUTCDay()] || "-";
}

function formatTime12h(val) {
  const d = toUaeDate(val);
  if (!d) return "-";
  let hours = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${String(hours).padStart(2, "0")}:${minutes} ${ampm}`;
}

function formatStatusValue(raw) {
  const str = String(raw || "").trim();
  const lower = str.toLowerCase();
  if (lower === "pass" || lower === "passed" || lower === "ok" || lower === "yes") {
    return "Pass";
  }
  if (
    lower === "fail" ||
    lower === "failed" ||
    lower === "defect" ||
    lower === "defective" ||
    lower === "not ok" ||
    lower === "no"
  ) {
    return "Fail";
  }
  if (lower === "fixed") return "Fixed";
  if (lower === "pending") return "Pending";
  if (str.length > 0) return str;
  return "Pending";
}

function resolveChecklistStatus(docStatus, checkItems, col) {
  const normColTitle = normalizeTitle(col.title);

  if (Array.isArray(checkItems) && checkItems.length > 0) {
    // 1. Match by ITEM_ID
    if (col.itemId) {
      for (const check of checkItems) {
        const itemId = String(check.ITEM_ID || check.itemId || "").trim();
        if (itemId && itemId === col.itemId) {
          const rawStatus = check.STATUS ?? check.status;
          const st =
            rawStatus !== null && rawStatus !== undefined
              ? String(rawStatus).trim()
              : "";
          if (st) return formatStatusValue(st);
          if (check.IS_FIXED === true || check.is_fixed === true) return "Fixed";
          return "Pending";
        }
      }
    }

    // 2. Match by normalized title
    for (const check of checkItems) {
      const checkTitle = String(check.TITLE || check.title || "").trim();
      if (checkTitle && normalizeTitle(checkTitle) === normColTitle) {
        const rawStatus = check.STATUS ?? check.status;
        const st =
          rawStatus !== null && rawStatus !== undefined
            ? String(rawStatus).trim()
            : "";
        if (st) return formatStatusValue(st);
        if (check.IS_FIXED === true || check.is_fixed === true) return "Fixed";
        return "Pending";
      }
    }
  }

  return "Pending";
}

function parseDateBoundsUae(selectedDateStr) {
  if (!selectedDateStr) return null;
  const trimmed = String(selectedDateStr).trim();
  // Accept YYYY-MM-DD or DD/MM/YYYY
  let year, month, day;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const parts = trimmed.slice(0, 10).split("-");
    year = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10);
    day = parseInt(parts[2], 10);
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    const parts = trimmed.split("/");
    day = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10);
    year = parseInt(parts[2], 10);
  } else {
    const parsed = new Date(trimmed);
    if (isNaN(parsed.getTime())) return null;
    year = parsed.getUTCFullYear();
    month = parsed.getUTCMonth() + 1;
    day = parsed.getUTCDate();
  }

  // Start & end of day in UAE (UTC+4), converted back to UTC
  const startUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - UAE_OFFSET_MS;
  const endUtcMs = Date.UTC(year, month - 1, day, 23, 59, 59, 999) - UAE_OFFSET_MS;
  return {
    startDate: new Date(startUtcMs),
    endDate: new Date(endUtcMs),
  };
}

function extractChecklistItems(data) {
  const raw = data.FLEET_CHECKLIST_ITEMS || data.FLEET_CHECK_ITEMS;
  return Array.isArray(raw) ? raw : [];
}

function extractSubmittedTime(data, checkItems, isCompleted) {
  if (!isCompleted) return "-";
  let submitted = toDateObj(data.SUBMITTED_TIME || data.SUBMITTED_AT);
  if (!submitted && Array.isArray(checkItems)) {
    for (const c of checkItems) {
      const t = toDateObj(c.SUBMITTED_TIME || c.submittedTime);
      if (t && (!submitted || t.getTime() > submitted.getTime())) {
        submitted = t;
      }
    }
  }
  if (!submitted) {
    submitted = toDateObj(data.CREATED_AT);
  }
  return submitted ? formatTime12h(submitted) : "-";
}

function matchesStatusTab(data, checkItems, statusTab) {
  const tab = String(statusTab || "").trim().toLowerCase();
  if (!tab || tab === "all") return true;

  const status = String(data.STATUS || "Pending").trim().toLowerCase();
  const failedCount = parseInt(data.FAILED_COUNT ?? 0, 10) || 0;
  const fixedCount =
    parseInt(data.FIXED_COUNT ?? 0, 10) ||
    checkItems.filter((c) => c.IS_FIXED === true || c.is_fixed === true).length;
  const extraComments = String(data.EXTRA_COMMENTS || "").trim();

  if (tab === "pending") return status === "pending";
  if (tab === "completed") return status === "completed";
  if (tab === "failed inspections") return failedCount > 0;
  if (tab === "fixed inspections") {
    return (
      fixedCount > 0 ||
      checkItems.some((c) => c.IS_FIXED === true || c.is_fixed === true) ||
      status === "fixed"
    );
  }
  if (tab === "extra comments") {
    return extraComments.length > 0 && extraComments !== "-";
  }
  return true;
}

function matchesSearchQuery(docId, data, searchQuery) {
  const q = String(searchQuery || "").trim().toLowerCase();
  if (!q) return true;

  const route = String(data.ROUTE || data.ROUTE_ID || "").toLowerCase();
  const vehicle = String(data.VEHICLE_NUMBER || "").toLowerCase();
  const staff = String(
    data.STAFF_NAME || data.STAFFNAME || data.DRIVER_NAME || ""
  ).toLowerCase();
  const region = String(data.REGION || "").toLowerCase();
  const id = String(data.ID || docId || "").toLowerCase();

  return (
    route.includes(q) ||
    vehicle.includes(q) ||
    staff.includes(q) ||
    region.includes(q) ||
    id.includes(q)
  );
}

/**
 * Generates and streams the Fleet Manager Route Checklist Excel report
 * using ExcelJS.stream.xlsx.WorkbookWriter and batched Firestore fetching
 * to minimize server RAM usage.
 */
async function generateRouteChecklistExcel(req, res) {
  const params = { ...(req.query || {}), ...(req.body || {}) };
  console.log("📥 [FLEET EXCEL ROUTE HIT]", JSON.stringify(params));

  req.setTimeout(0);
  res.setTimeout(0);

  try {
    const selectedRegion = String(params.selectedRegion || params.region || "").trim();
    const rawAssigned = params.assignedRegions;
    let assignedRegions = [];
    if (Array.isArray(rawAssigned)) {
      assignedRegions = rawAssigned.map((r) => String(r).trim()).filter(Boolean);
    } else if (typeof rawAssigned === "string" && rawAssigned.trim()) {
      assignedRegions = rawAssigned
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
    }

    const selectedDate = params.selectedDate || params.date || "";
    const selectedStatusTab = params.selectedStatusTab || params.statusTab || "All";
    const searchQuery = params.searchQuery || params.search || "";
    const isExtraCommentsOnly =
      String(selectedStatusTab || "").trim().toLowerCase() === "extra comments";

    const effectiveRegion =
      selectedRegion && selectedRegion.toLowerCase() !== "all"
        ? selectedRegion
        : null;
    const assignedRegionSet = new Set(
      assignedRegions.map((r) => r.toLowerCase())
    );
    const dateBounds = parseDateBoundsUae(selectedDate);

    // 1. Fetch master checklist items from FLEET_CHECKLIST_ITEMS (sorted by SORT_ORDER)
    //    Skipped for "Extra Comments" tab since only the Extra Comments column is exported.
    const masterItems = [];
    if (!isExtraCommentsOnly) {
      try {
        const masterSnap = await db.collection("FLEET_CHECKLIST_ITEMS").get();
        masterSnap.forEach((doc) => {
          const d = doc.data() || {};
          const title = String(d.TITLE || d.title || "").trim();
          const itemId = String(d.ITEM_ID || d.itemId || doc.id).trim();
          const sortOrder =
            Number(d.SORT_ORDER ?? d.sortOrder ?? Number.MAX_SAFE_INTEGER) || 0;
          if (title) {
            masterItems.push({ title, itemId: itemId || null, sortOrder });
          }
        });
        masterItems.sort((a, b) => {
          if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
          return a.title.localeCompare(b.title);
        });
      } catch (masterErr) {
        console.warn(
          "⚠️ [FLEET EXCEL] Could not query FLEET_CHECKLIST_ITEMS:",
          masterErr.message
        );
      }
    }

    const checklistColumns = masterItems.map(({ title, itemId }) => ({
      title,
      itemId,
    }));

    // 2. Prepare response headers & streaming WorkbookWriter
    const fileName = "Fleet Manager - Route Checklist Report.xlsx";
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName}"`
    );

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = "Riviere Fleet Manager";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("Sheet1", {
      views: [{ showGridLines: true }],
    });

    const basicHeaders = [
      { header: "Sl No", width: 8 },
      { header: "Route", width: 14 },
      { header: "Region", width: 16 },
      { header: "Inspection Date", width: 16 },
      { header: "Day", width: 14 },
      { header: "Vehicle", width: 18 },
      { header: "Staff Name", width: 22 },
      { header: "Submitted Time", width: 16 },
      { header: "Passed Count", width: 14 },
      { header: "Failed Count", width: 14 },
      { header: "Inspection Status", width: 18 },
    ];

    const allColumnDefs = isExtraCommentsOnly
      ? [
          ...basicHeaders,
          { header: "Extra Comments", width: 40 },
        ]
      : [
          ...basicHeaders,
          ...checklistColumns.map((c) => {
            const shortHeader = shortenChecklistTitle(c.title);
            return {
              header: shortHeader,
              width: Math.max(shortHeader.length + 4, 12),
            };
          }),
        ];

    sheet.columns = allColumnDefs.map((col) => ({
      width: col.width,
    }));

    // 3. Header Row: dark blue fill (#2C3F9D), white bold Arial 11
    const headerRow = sheet.addRow(allColumnDefs.map((c) => c.header));
    headerRow.height = 28;
    for (let c = 1; c <= allColumnDefs.length; c++) {
      const cell = headerRow.getCell(c);
      cell.font = {
        name: "Arial",
        size: 11,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF2C3F9D" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: "center",
      };
    }
    headerRow.commit();

    // 4. Batch-fetch DAILY_ROUTE_INSPECTION and stream rows
    const centerBasicCols = new Set([1, 2, 4, 5, 6, 8, 9, 10]);
    const seenIds = new Set();
    let rowIndex = 0;
    let lastDoc = null;

    while (true) {
      let query = db.collection("DAILY_ROUTE_INSPECTION");

      if (dateBounds) {
        query = query
          .where("CREATED_AT", ">=", dateBounds.startDate)
          .where("CREATED_AT", "<=", dateBounds.endDate)
          .orderBy("CREATED_AT", "asc");
      } else {
        query = query.orderBy("__name__", "asc");
      }

      if (lastDoc) {
        query = query.startAfter(lastDoc);
      }

      const snapshot = await query.limit(BATCH_SIZE).get();
      if (snapshot.empty) break;

      lastDoc = snapshot.docs[snapshot.docs.length - 1];

      for (const doc of snapshot.docs) {
        const data = doc.data() || {};
        const docId = String(data.ID || doc.id || "").trim();
        if (docId) {
          if (seenIds.has(docId)) continue;
          seenIds.add(docId);
        }

        // Region filtering
        const rowRegion = String(data.REGION || "").trim();
        if (effectiveRegion) {
          if (rowRegion.toLowerCase() !== effectiveRegion.toLowerCase()) {
            continue;
          }
        } else if (assignedRegionSet.size > 0) {
          if (!assignedRegionSet.has(rowRegion.toLowerCase())) {
            continue;
          }
        }

        const checkItems = extractChecklistItems(data);

        // Search & status tab filtering
        if (!matchesSearchQuery(doc.id, data, searchQuery)) continue;
        if (!matchesStatusTab(data, checkItems, selectedStatusTab)) continue;

        const statusRaw = String(data.STATUS || "Pending").trim() || "Pending";
        const statusLower = statusRaw.toLowerCase();
        const isCompleted =
          statusLower === "completed" || statusLower === "fixed";

        const dateVal =
          String(data.INSPECTION_DATE || "").trim() ||
          formatDateDDMMYYYY(data.CREATED_AT);
        const dayVal =
          String(data.DAY || "").trim() || formatDayName(data.CREATED_AT);
        const routeVal =
          String(data.ROUTE || data.ROUTE_ID || "").trim() || "-";
        const vehicleVal = String(data.VEHICLE_NUMBER || "").trim() || "-";
        const staffNameVal =
          String(
            data.STAFF_NAME || data.STAFFNAME || data.DRIVER_NAME || ""
          ).trim() || "-";
        const submittedTimeVal = extractSubmittedTime(
          data,
          checkItems,
          isCompleted
        );
        const passedCount = parseInt(data.PASSED_COUNT ?? 0, 10) || 0;
        const failedCount = parseInt(data.FAILED_COUNT ?? 0, 10) || 0;

        const trailingValues = isExtraCommentsOnly
          ? [String(data.EXTRA_COMMENTS || "").trim() || "-"]
          : checklistColumns.map((col) =>
              resolveChecklistStatus(statusRaw, checkItems, col)
            );

        const rowValues = [
          rowIndex + 1,
          routeVal,
          rowRegion || "-",
          dateVal,
          dayVal,
          vehicleVal,
          staffNameVal,
          submittedTimeVal,
          passedCount,
          failedCount,
          statusRaw,
          ...trailingValues,
        ];

        const excelRow = sheet.addRow(rowValues);

        for (let col = 1; col <= rowValues.length; col++) {
          const cell = excelRow.getCell(col);

          if (col <= basicHeaders.length) {
            if (col === 11) {
              // Inspection Status
              cell.font = {
                name: "Arial",
                size: 10,
                bold: true,
                color: { argb: isCompleted ? "FF059669" : "FFD97706" },
              };
              cell.alignment = { vertical: "middle", horizontal: "center" };
            } else if (centerBasicCols.has(col)) {
              const isFailCount = col === 10 && failedCount > 0;
              cell.font = {
                name: "Arial",
                size: 10,
                bold: isFailCount,
                color: { argb: isFailCount ? "FFDC2626" : "FF333333" },
              };
              cell.alignment = { vertical: "middle", horizontal: "center" };
            } else {
              cell.font = {
                name: "Arial",
                size: 10,
                color: { argb: "FF333333" },
              };
              cell.alignment = { vertical: "middle", horizontal: "left" };
            }
          } else if (isExtraCommentsOnly) {
            cell.font = {
              name: "Arial",
              size: 10,
              color: { argb: "FF333333" },
            };
            cell.alignment = {
              vertical: "middle",
              horizontal: "left",
              wrapText: true,
            };
          } else {
            const valStr = String(rowValues[col - 1] || "").trim();
            const lowerVal = valStr.toLowerCase();
            let statusColor = "FF333333";
            let isBold = false;

            if (lowerVal === "pass") {
              statusColor = "FF059669";
              isBold = true;
            } else if (lowerVal === "fail") {
              statusColor = "FFDC2626";
              isBold = true;
            } else if (lowerVal === "pending") {
              statusColor = "FFD97706";
              isBold = true;
            } else if (lowerVal === "fixed") {
              statusColor = "FF2563EB";
              isBold = true;
            }

            cell.font = {
              name: "Arial",
              size: 10,
              bold: isBold,
              color: { argb: statusColor },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
          }
        }

        excelRow.commit();
        rowIndex++;
      }

      if (snapshot.docs.length < BATCH_SIZE) break;
    }

    await workbook.commit();
    console.log(
      `✅ [FLEET EXCEL] Streamed ${rowIndex} rows to ${fileName}`
    );
  } catch (error) {
    console.error("❌ [FLEET EXCEL] Error generating Excel:", error);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: error.message || "Failed to generate Route Checklist Excel",
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

module.exports = { generateRouteChecklistExcel };

