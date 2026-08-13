const { db } = require("../firebase");

function toDouble(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0.0;
}

function toInt(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
    return n.toString().padStart(2, "0");
}

function toDateObj(input) {
    if (!input) return null;
    if (input instanceof Date) return input;
    if (typeof input.toDate === "function") return input.toDate();
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
}

/**
 * @param {Object} params
 * @param {string|Date} params.startDate
 * @param {string|Date} params.endDate
 * @param {string} params.regionId
 */
async function fetchDepositReturnsForBM({ startDate, endDate, regionId }) {
    console.log("========== fetchDepositReturnsForBM (Region-Wise) ==========");
    console.log({ startDate, endDate, regionId });

    if (!regionId) throw new Error("regionId is required");

    const start = toDateObj(startDate);
    const end   = toDateObj(endDate);

    if (!start || !end) {
        throw new Error("Invalid startDate or endDate");
    }

    const startOfDay = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} 00:00:00`;
    const endOfDay   = `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} 23:59:59`;

    const snapshot = await db
        .collection("SERVICE_AGREEMENTS")
        .where("ADDED_BY_DATE", ">=", startOfDay)
        .where("ADDED_BY_DATE", "<=", endOfDay)
        .where("REGION_ID", "==", regionId)
        .where("AGREEMENT_TYPE", "in", ["RETURN", "CANCEL"])
        .get();

    console.log(`Total docs fetched: ${snapshot.docs.length}`);

    const depositReturnList = [];
    let totalDepositReturnCount = 0;

    for (const doc of snapshot.docs) {
        const data = doc.data();
        let depositCount = 0;
        if (data["FIVE_GALLON_BOTTLE"] != null &&
            typeof data["FIVE_GALLON_BOTTLE"] === "object") {
          let depositValue = data["FIVE_GALLON_BOTTLE"]["DEPOSIT"];
          depositCount = Number.isInteger(depositValue)
              ? depositValue
              : (typeof depositValue === 'number'
                  ? Math.trunc(depositValue)
                  : parseInt(String(depositValue), 10) || 0);
        }

        if (depositCount <= 0) continue;
        totalDepositReturnCount += 1;
        const amount = -(toDouble(data["TOTAL_PRICE"] ?? 0));
        // totalDepositReturnAmount += amount;
        let bottleCount = 0;

        if (data["FIVE_GALLON_BOTTLE"] != null &&
            typeof data["FIVE_GALLON_BOTTLE"] === "object") {
          bottleCount = toInt(data["FIVE_GALLON_BOTTLE"]["DEPOSIT"] ?? 0);
        } else {
          bottleCount = toInt(data["DSR_BOTTLES"] ?? 0);
        }

        depositReturnList.push({
          'customer name': data["CUSTOMER_NAME"] ?? "",
          'route': data["ROUTE_NUMBER"] ?? "",
          'customer phone': data["CUSTOMER_PHONE"] ?? "",
          'customer id': data["CUSTOMER_ID"] ?? "",
          'totalAmount': amount,
          // 'time': (data["ADDED_BY_DATE"] as Timestamp).toDate(),
          'time': data["ADDED_BY_DATE"] ??'',
          'payment_type': data["PAYMENT_TYPE"] ?? [],
          'product_count': bottleCount,
        });
    }

    console.log(`Deposit returns list length: ${depositReturnList.length}, count: ${totalDepositReturnCount}`);

    return {
        depositReturnList,
        totalDepositReturnCount,
    };
}

module.exports = fetchDepositReturnsForBM;
