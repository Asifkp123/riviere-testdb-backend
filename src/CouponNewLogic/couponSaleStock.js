const admin = require("firebase-admin");
if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
const FieldPath = admin.firestore.FieldPath;

const n = (v) => (typeof v === "number" ? Math.trunc(v) : parseInt(v, 10) || 0);
const TAG = "[COUPON-SALE]";

module.exports = async function couponSaleStock(req, res) {
  try {
    const { staffId, billId, coupons } = req.body || {};

    // ---- 1) request from bill ----
    console.log(`${TAG} ===== REQUEST =====`);
    console.log(`${TAG} staffId=${staffId} billId=${billId}`);
    console.log(`${TAG} bill coupons (raw)=${JSON.stringify(coupons)}`);

    if (!staffId || !billId || !Array.isArray(coupons) || coupons.length === 0) {
      console.log(`${TAG} REJECT 400: staffId, billId, coupons required`);
      return res
        .status(400)
        .json({ success: false, message: "staffId, billId, coupons required" });
    }

    // same coupon twice -> sum quantity
    const qtyMap = {};
    for (const c of coupons) {
      const id = String(c.couponId || "");
      const q = n(c.quantity);
      if (!id || q <= 0) {
        console.log(`${TAG} skip invalid bill row=${JSON.stringify(c)}`);
        continue;
      }
      qtyMap[id] = (qtyMap[id] || 0) + q;
    }
    console.log(`${TAG} sold now (qtyMap)=${JSON.stringify(qtyMap)}`);

    if (Object.keys(qtyMap).length === 0) {
      console.log(`${TAG} nothing to update`);
      return res.json({ success: true, message: "nothing to update" });
    }

    // ---- 2) latest doc of this staff ----
    const prefix = `${staffId}_`;
    const snap = await db
      .collection("COUPON_STOCKS")
      .where(FieldPath.documentId(), ">=", prefix)
      .where(FieldPath.documentId(), "<", prefix + "\uf8ff")
      .orderBy(FieldPath.documentId(), "desc")
      .limit(1)
      .get();

    if (snap.empty) {
      console.log(`${TAG} NO COUPON_STOCKS doc for staffId=${staffId}`);
      return res.json({ success: false, message: "no COUPON_STOCKS doc for staff" });
    }
    const stockRef = snap.docs[0].ref;
    console.log(`${TAG} latest doc=${stockRef.id}`);

    // same bill twice (retry) -> no double count
    const logRef = db.collection("COUPON_SALE_LOGS").doc(String(billId));

    const result = await db.runTransaction(async (tx) => {
      const stockSnap = await tx.get(stockRef);
      const logSnap = await tx.get(logRef);

      if (logSnap.exists) {
        console.log(`${TAG} SKIP: billId=${billId} already counted before`);
        return { skipped: true };
      }

      const data = stockSnap.data() || {};
      const stockCoupons = data.COUPONS || {};
      const pending = data.PENDING_COUPONS || {};

      const updates = {};
      const updated = [];

      for (const [id, q] of Object.entries(qtyMap)) {
        const c = stockCoupons[id];
        if (!c || typeof c !== "object") {
          console.log(`${TAG} [${id}] SKIP: coupon not in doc ${stockRef.id}`);
          continue;
        }

        // ---- 3) before values ----
        const loaded = n(c.loaded);
        const unloaded = n(c.unloaded);
        const oldSale = n(c.sale);
        const oldCurrent = n(c.current);
        const p = pending[id];
        const oldStock = p && typeof p === "object" ? n(p.stock) : null;
        const pStatus = p && typeof p === "object" ? p.status : null;

        console.log(
          `${TAG} [${id}] BEFORE loaded=${loaded} unloaded=${unloaded} ` +
          `sale=${oldSale} current=${oldCurrent} pendingStock=${oldStock} pendingStatus=${pStatus}`
        );

        // ---- 4) calculation ----
        const sale = oldSale + q; // add just-sold count (field created if missing)
        const current = loaded - unloaded - sale; // loaded - unloaded - sale

        console.log(`${TAG} [${id}] SOLD NOW=${q}  sale = ${oldSale} + ${q} = ${sale}`);
        console.log(
          `${TAG} [${id}] current = loaded(${loaded}) - unloaded(${unloaded}) - sale(${sale}) = ${current}`
        );

        updates[`COUPONS.${id}.sale`] = sale;
        updates[`COUPONS.${id}.current`] = current;

        // approved pending entry -> stock follows current
        if (p && typeof p === "object" && p.status === "Approved") {
          updates[`PENDING_COUPONS.${id}.stock`] = current;
          console.log(`${TAG} [${id}] pending stock ${oldStock} -> ${current}`);
        } else {
          console.log(`${TAG} [${id}] pending stock NOT changed (status=${pStatus})`);
        }

        // ---- 5) final ----
        console.log(
          `${TAG} [${id}] FINAL sale=${sale} current=${current} ` +
          `(was sale=${oldSale} current=${oldCurrent})`
        );
        updated.push({ couponId: id, sold: q, sale, current });
      }

      console.log(`${TAG} WRITE doc=${stockRef.id} updates=${JSON.stringify(updates)}`);

      if (Object.keys(updates).length > 0) tx.update(stockRef, updates);
      tx.set(logRef, {
        BILL_ID: String(billId),
        STAFF_ID: String(staffId),
        DOC_ID: stockRef.id,
        COUPONS: updated,
        CREATED_AT: admin.firestore.FieldValue.serverTimestamp(),
      });
      return { skipped: false, updated };
    });

    console.log(`${TAG} DONE doc=${stockRef.id} result=${JSON.stringify(result)}`);
    return res.json({ success: true, doc: stockRef.id, ...result });
  } catch (e) {
    console.error(`${TAG} ERROR:`, e);
    return res.status(500).json({ success: false, message: e.message });
  }
};