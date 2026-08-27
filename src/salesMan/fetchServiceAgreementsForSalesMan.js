const admin = require("../firebase");
const db = admin.firestore();

module.exports = async function fetchServiceAgreementsForSalesMan(req, res) {
  const { userId, agreementType, startDate, endDate } = req.body;

  console.log(`scsdjcsdjcsjdcbjsdbcj${userId}`);
  console.log(`scsdjcsdjcsjdcbjsdbcj${agreementType}`);

  let serviceAgreementsBySalesMan = [];
  serviceAgreementsBySalesMan = [];

  let start;
  if (startDate instanceof Date) {
    const y = startDate.getFullYear();
    const m = String(startDate.getMonth() + 1).padStart(2, "0");
    const d = String(startDate.getDate()).padStart(2, "0");
    start = `${y}-${m}-${d} 00:00:00`;
  } else {
    start = String(startDate);
  }

  let end;
  if (endDate instanceof Date) {
    const y = endDate.getFullYear();
    const m = String(endDate.getMonth() + 1).padStart(2, "0");
    const d = String(endDate.getDate()).padStart(2, "0");
    end = `${y}-${m}-${d} 23:59:59`;
  } else {
    end = String(endDate);
  }

  const billQuerySnapshot = await db.collection("SERVICE_AGREEMENTS")
    .where("ADDED_BY_ID", "==", userId)
    .where("AGREEMENT_TYPE", "==", agreementType)
    .where("ADDED_BY_DATE", ">=", start)
    .where("ADDED_BY_DATE", "<=", end)
    .orderBy("ADDED_BY_DATE", "desc")
    .get();

  if (!billQuerySnapshot.empty) {
    serviceAgreementsBySalesMan = [];
    for (const element of billQuerySnapshot.docs) {
      console.log(element.id);
      console.log("element.id");
      const map = element.data();
      serviceAgreementsBySalesMan.push(map);
    }
  } else {
    console.log(` else djjsnjvnsn : ${userId}`);
    serviceAgreementsBySalesMan = [];
  }

  return res.status(200).json({ serviceAgreementsBySalesMan });
};