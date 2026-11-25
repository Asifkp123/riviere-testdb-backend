const admin = require('firebase-admin');
const db = admin.firestore();

const TYPE_SALES_EXEC = 'Sales Executive';
const DESIGNATION_SALES_EXEC = 'SALES EXECUTIVE';
const isTypeSalesExec = (val) => String(val || '').trim() === TYPE_SALES_EXEC;
const isDesignationSalesExec = (val) => String(val || '').trim().toUpperCase() === DESIGNATION_SALES_EXEC;

async function fetchDeliveryOrderReport({ regionId, startDate, endDate, selectedRoute, executiveIds, showAllRoutes = false, page = 1, limit = 10 }) {
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;

  const startOfDay = `${startDate} 00:00:00`;
  const endOfDay = `${endDate} 23:59:59`;

  const startOfDayTS = admin.firestore.Timestamp.fromDate(new Date(`${startDate}T00:00:00`));
  const endOfDayTS = admin.firestore.Timestamp.fromDate(new Date(`${endDate}T23:59:59`));

  // ---- Parse filters ----
  let executiveIdList = [];
  if (executiveIds) {
    executiveIdList = Array.isArray(executiveIds)
      ? executiveIds
      : String(executiveIds).split(',').map((s) => s.trim()).filter(Boolean);
  }
  const hasExecutiveFilter = executiveIdList.length > 0;
  const isRouteSelected =
    !!selectedRoute && selectedRoute.trim() !== '' && selectedRoute !== 'No assigned routes';

  // Show routes when: a specific route was chosen, OR nothing at all was filtered (default view).
  // Do NOT show routes when only an executive filter is active.
  const showRoutes = isRouteSelected || !hasExecutiveFilter || !!showAllRoutes;
  const showExecutives = hasExecutiveFilter;
  // Executives are an explicit, small, user-picked set — show them all on page 1, not paginated.
  const includeExecutiveRows = showExecutives && pageNum === 1;

  // ---- Executive display names ----
  let executiveNameMap = {};
  if (showExecutives) {
    const staffDocs = await Promise.all(
      executiveIdList.map((id) => db.collection('STAFF_DETAILS').doc(id).get())
    );
    staffDocs.forEach((doc, idx) => {
      const id = executiveIdList[idx];
      if (doc.exists) {
        const data = doc.data();
        executiveNameMap[id] = data.STAFF_NAME || data.NAME || id;
      } else {
        executiveNameMap[id] = id;
      }
    });
  }

  // ---- Routes: only fetched/paginated when showRoutes is true ----
  let filteredRouteDocs = [];
  let totalRouteCount = 0;
  let pagedRouteDocs = [];
  let hasMore = false;

  if (showRoutes) {
    let routesQuery = db.collection('ROUTES').where('REGION_ID', '==', regionId).orderBy('ROUTE_NO');
    if (isRouteSelected) {
      routesQuery = routesQuery.where('ROUTE_NO', '==', selectedRoute.trim());
    }
    const routesSnapshot = await routesQuery.get();
    filteredRouteDocs = routesSnapshot.docs;
    totalRouteCount = filteredRouteDocs.length;
    const startIndex = (pageNum - 1) * limitNum;
    pagedRouteDocs = filteredRouteDocs.slice(startIndex, startIndex + limitNum);
    hasMore = startIndex + limitNum < totalRouteCount;
  }

  const nothingToShow = pagedRouteDocs.length === 0 && !includeExecutiveRows;
  if (nothingToShow) {
    return {
      routeDataList: [],
      totalRowData: null,
      hasMore: false,
      page: pageNum,
      totalPages: Math.ceil(totalRouteCount / limitNum) || 1,
    };
  }

  // ---- Fetch transaction collections in parallel ----
  const [
    unloadedSnapshot,
    loadedSnapshot,
    damageSnapshot,
    billsSnapshot,
    shortageSnapshot,
    excessSnapshot,
    agreementsSnapshot,
  ] = await Promise.all([
    db.collection('STOCK_TRANSFER')
      .where('REGION_ID', '==', regionId)
      .where('TRANSFER_TYPE', '==', 'UNLOADED')
      .where('TRANSFER_STATUS', '==', 'Approved')
      .where('ADDED_DATE', '>=', startOfDay)
      .where('ADDED_DATE', '<=', endOfDay)
      .get(),
    db.collection('STOCK_TRANSFER')
      .where('REGION_ID', '==', regionId)
      .where('TRANSFER_TYPE', '==', 'LOADED')
      .where('TRANSFER_STATUS', '==', 'Approved')
      .where('ADDED_DATE', '>=', startOfDay)
      .where('ADDED_DATE', '<=', endOfDay)
      .get(),
    db.collection('MARK_DAMAGE')
      .where('REGION_ID', '==', regionId)
      .where('ADDED_DATE', '>=', startOfDay)
      .where('ADDED_DATE', '<=', endOfDay)
      .get(),
    db.collection('BILLS')
      .where('REGION_ID', '==', regionId)
      .where('STATUS', '==', 'COMPLETED')
      .where('ADDED_BY_DATE', '>=', startOfDay)
      .where('ADDED_BY_DATE', '<=', endOfDay)
      .get(),
    db.collection('SHORTAGE_OR_EXCESS')
      .where('REGION_ID', '==', regionId)
      .where('TYPE', '==', 'Shortage')
      .where('ADDED_DATE', '>=', startOfDayTS)
      .where('ADDED_DATE', '<=', endOfDayTS)
      .get(),
    db.collection('SHORTAGE_OR_EXCESS')
      .where('REGION_ID', '==', regionId)
      .where('TYPE', '==', 'Excess')
      .where('ADDED_DATE', '>=', startOfDayTS)
      .where('ADDED_DATE', '<=', endOfDayTS)
      .get(),
    db.collection('SERVICE_AGREEMENTS')
      .where('REGION_ID', '==', regionId)
      .where('ADDED_BY_DATE', '>=', startOfDay)
      .where('ADDED_BY_DATE', '<=', endOfDay)
      .get(),
  ]);

  // ---- Two independent data maps: routes vs executives ----
  const emptyMetrics = () => ({
    totalLoad: 0,
    balance: 0,
    damage: 0,
    totalSales: 0,
    totalSalesAmount: 0.0,
    empty: 0,
    emptyUnloaded: 0,
    newAgreements: 0,
    extraAgreements: 0,
    depositCount: 0,
    depositAmount: 0.0,
    returnAgreements: 0,
    depositReturnCount: 0,
    depositReturnAmount: 0.0,
    cancelAgreements: 0,
    lostAgreements: 0,
    missing: 0,
    excess: 0,
  });

  const routeMap = {};
  pagedRouteDocs.forEach((doc) => {
    const data = doc.data();
    const routeNumber = String(data.ROUTE_NO || '');
    if (!routeNumber) return;
    routeMap[routeNumber] = {
      rowType: 'route',
      routeId: doc.id,
      routeName: routeNumber,
      ...emptyMetrics(),
    };
  });

  const execMap = {};
  if (includeExecutiveRows) {
    executiveIdList.forEach((id) => {
      execMap[id] = {
        rowType: 'executive',
        entityId: id,
        routeName: executiveNameMap[id] || id, // frontend reads this as the row label
        executiveId: id,
        executiveName: executiveNameMap[id] || id,
        ...emptyMetrics(),
      };
    });
  }

  // ---- STOCK_TRANSFER - LOADED (totalLoad, empty) ----
  const loadedDocs = loadedSnapshot.docs.map((doc) => ({
    id: doc.id,
    data: doc.data(),
    filledBottles: Number(doc.data().FILLED_FIVE_GALLON_BOTTLE) || 0,
    emptyBottles: Number(doc.data().EMPTY_FIVE_GALLON_BOTTLE) || 0,
  }));

  // Apply deductions based on ROUTE_ID array and Sales Executive transfers
  loadedDocs.forEach((docA) => {
    const dataA = docA.data;
    if (String(dataA.TRANSFER_STATUS || '').trim() !== 'Approved') return;

    const deductQty = Number(dataA.FILLED_FIVE_GALLON_BOTTLE) || 0;
    if (deductQty <= 0) return;

    // 1. Route case: if fetched document has value in the array ROUTE_ID
    if (Array.isArray(dataA.ROUTE_ID) && dataA.ROUTE_ID.length > 0) {
      const routeIds = dataA.ROUTE_ID.map((id) => String(id || '').trim()).filter(Boolean);
      if (routeIds.length > 0) {
        for (const docB of loadedDocs) {
          if (docB.id === docA.id) continue;
          const dataB = docB.data;
          if (String(dataB.TRANSFER_STATUS || '').trim() !== 'Approved') continue;
          const transferToRouteId = String(dataB.TRANSFER_TO_ROUTE_ID || '').trim();
          if (transferToRouteId && routeIds.includes(transferToRouteId)) {
            docB.filledBottles -= deductQty;
            break;
          }
        }
      }
    }

    // 2. Executive case: if ADDED_BY_TYPE equal to "Sales Executive"
    if (String(dataA.ADDED_BY_TYPE || '').trim() === 'Sales Executive') {
      const addedBy = String(dataA.ADDED_BY || '').trim();
      if (addedBy) {
        for (const docB of loadedDocs) {
          if (docB.id === docA.id) continue;
          const dataB = docB.data;
          if (String(dataB.TRANSFER_STATUS || '').trim() !== 'Approved') continue;
          const transferToExecId = String(dataB.TRANSFER_TO_EXECUTIVE_ID || '').trim();
          if (transferToExecId && transferToExecId === addedBy) {
            docB.filledBottles -= deductQty;
            break;
          }
        }
      }
    }
  });

  loadedDocs.forEach((doc) => {
    const data = doc.data;
    const routeKey = String(data.TRANSFER_TO_ROUTE_NUMBER || '');
    const execKey = String(data.TRANSFER_TO_EXECUTIVE_ID || '');
    const load = Number(doc.filledBottles) || 0;
    const empty = Number(doc.emptyBottles) || 0;

    if (routeKey && routeMap[routeKey]) {
      routeMap[routeKey].totalLoad += load;
      routeMap[routeKey].empty += empty;
    }
    if (execKey && execMap[execKey]) {
      execMap[execKey].totalLoad += load;
      execMap[execKey].empty += empty;
    }
  });

  // ---- STOCK_TRANSFER - UNLOADED (balance, emptyUnloaded) ----
  unloadedSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const routeKey = String(data.TRANSFER_TO_ROUTE_NUMBER || '');
    const execKey = String(data.TRANSFER_TO_EXECUTIVE_ID || '');
    const balance = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    const isSalesman = String(data.ADDED_ADMIN_TYPE || '') === 'SALESMAN';
    const emptyUnloaded = isSalesman ? 0 : (Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0);

    if (routeKey && routeMap[routeKey]) {
      routeMap[routeKey].balance += balance;
      routeMap[routeKey].emptyUnloaded += emptyUnloaded;
    }
    if (execKey && execMap[execKey]) {
      execMap[execKey].balance += balance;
      execMap[execKey].emptyUnloaded += emptyUnloaded;
    }
  });

  // ---- MARK_DAMAGE (damage) — split by ADDED_BY_TYPE ----
  damageSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const totalDamage = (Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0) + (Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0);
    const routeKey = Array.isArray(data.ROUTE_NUMBER)
      ? String(data.ROUTE_NUMBER[0] || '')
      : String(data.ROUTE_NUMBER || '');
    const execKey = String(data.ADDED_BY || '');

    if (isTypeSalesExec(data.ADDED_BY_TYPE)) {
      if (execKey && execMap[execKey]) execMap[execKey].damage += totalDamage;
    } else {
      if (routeKey && routeMap[routeKey]) routeMap[routeKey].damage += totalDamage;
    }
  });

  // ---- BILLS (totalSales, totalSalesAmount, depositCount, depositAmount) — split by ADDED_BY_DESIGNATION ----
  billsSnapshot.docs.forEach((doc) => {
    const data = doc.data();

    const filled = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    const couponCount = Number(data.COUPON_COUNT) || 0;
    const foc = Number(data.FOC_BOTTLES) || 0;
    const mfoc = Number(data.M_FOC_BOTTLES) || 0;
    const waterPrice = Number(data.CUSTOMER_PRICE) || 0.0;
    const netFilled = filled - couponCount;

    const waterAmount = netFilled * waterPrice;
    let totalQty = netFilled + foc + mfoc;
    let couponAmount = 0.0;
    let couponRedeemedQty = 0;

    if (Array.isArray(data.PAYMENT_TYPE) && data.PAYMENT_TYPE.includes('COUPON')) {
      const couponDetails = data.COUPON_DETAILS || [];
      couponDetails.forEach((entry) => {
        couponRedeemedQty += Number(entry.redeemed_count) || 0;
        couponAmount += Number(entry.total_amount) || 0.0;
      });
    }

    totalQty += couponRedeemedQty;
    const totalWaterAmount = waterAmount + couponAmount;

    const routeKey = String(data.ROUTE_NUMBER || '');
    const execKey = String(data.ADDED_BY_ID || '');
    const target = isDesignationSalesExec(data.ADDED_BY_DESIGNATION)
      ? execMap[execKey]
      : routeMap[routeKey];

    if (target) {
      target.totalSales += totalQty;
      target.totalSalesAmount += totalWaterAmount;

      if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === 'object') {
        const agreementType = String(data.AGREEMENT_TYPE || '');
        if (agreementType === 'NEW' || agreementType === 'EXTRA') {
          const deposit = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT) || 0;
          const depositPrice = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT_PRICE) || 0.0;
          target.depositCount += deposit;
          target.depositAmount += deposit * depositPrice;
        }
      }
    }
  });

  // ---- SHORTAGE & EXCESS (missing, excess) — split by ADDED_BY_TYPE ----
  shortageSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const qty = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    const routeKey = Array.isArray(data.ROUTE_NUMBER)
      ? String(data.ROUTE_NUMBER[0] || '')
      : String(data.ROUTE_NUMBER || '');
    const execKey = String(data.ADDED_BY || '');

    if (isTypeSalesExec(data.ADDED_BY_TYPE)) {
      if (execKey && execMap[execKey]) execMap[execKey].missing += qty;
    } else {
      if (routeKey && routeMap[routeKey]) routeMap[routeKey].missing += qty;
    }
  });

  excessSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const qty = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    const routeKey = Array.isArray(data.ROUTE_NUMBER)
      ? String(data.ROUTE_NUMBER[0] || '')
      : String(data.ROUTE_NUMBER || '');
    const execKey = String(data.ADDED_BY || '');

    if (isTypeSalesExec(data.ADDED_BY_TYPE)) {
      if (execKey && execMap[execKey]) execMap[execKey].excess += qty;
    } else {
      if (routeKey && routeMap[routeKey]) routeMap[routeKey].excess += qty;
    }
  });

  // ---- SERVICE AGREEMENTS — split by ADDED_BY_DESIGNATION ----
  agreementsSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    const routeKey = String(data.ROUTE_NUMBER || '');
    const execKey = String(data.ADDED_BY_ID || '');
    const target = isDesignationSalesExec(data.ADDED_BY_DESIGNATION)
      ? execMap[execKey]
      : routeMap[routeKey];

    if (!target) return;

    const agreementType = String(data.AGREEMENT_TYPE || '');
    const bottleData = data.FIVE_GALLON_BOTTLE || {};
    const bottles = Number(bottleData.TOTAL_COUNT) || 0;

    switch (agreementType) {
      case 'NEW':
        target.newAgreements += bottles;
        break;
      case 'EXTRA':
        target.extraAgreements += bottles;
        break;
      case 'RETURN': {
        const facilityBottles = Number(bottleData.FACILITY) || 0;
        const deposit = Number(bottleData.DEPOSIT) || 0;
        const depositPrice = Number(bottleData.DEPOSIT_PRICE) || 0.0;
        target.returnAgreements += facilityBottles;
        target.depositReturnCount += deposit;
        target.depositReturnAmount += deposit * depositPrice;
        break;
      }
      case 'CANCEL':
        target.cancelAgreements += bottles;
        break;
      case 'LOST':
        target.lostAgreements += bottles;
        break;
    }
  });

  // ---- Combine: paged route rows (if any), then executive rows (if any) ----
  const routeDataList = pagedRouteDocs
    .map((doc) => routeMap[String(doc.data().ROUTE_NO || '')])
    .filter(Boolean);
  const executiveDataList = includeExecutiveRows
    ? executiveIdList.map((id) => execMap[id]).filter(Boolean)
    : [];
  const combinedList = [...routeDataList, ...executiveDataList];

  const sum = (field) => combinedList.reduce((acc, r) => acc + (r[field] || 0), 0);
  const totalRowData = {
    routeName: 'Total',
    totalLoad: sum('totalLoad'),
    balance: sum('balance'),
    damage: sum('damage'),
    totalSales: sum('totalSales'),
    emptyUnloaded: sum('emptyUnloaded'),
    newAgreements: sum('newAgreements'),
    extraAgreements: sum('extraAgreements'),
    depositCount: sum('depositCount'),
    depositAmount: sum('depositAmount'),
    returnAgreements: sum('returnAgreements'),
    depositReturnCount: sum('depositReturnCount'),
    depositReturnAmount: sum('depositReturnAmount'),
    cancelAgreements: sum('cancelAgreements'),
    lostAgreements: sum('lostAgreements'),
    missing: sum('missing'),
    excess: sum('excess'),
  };

  return {
    routeDataList: combinedList,
    totalRowData,
    hasMore, // false whenever routes aren't shown, so "Load More" won't appear in executive-only mode
    page: pageNum,
    totalPages: Math.ceil(totalRouteCount / limitNum) || 1,
  };
}

module.exports = fetchDeliveryOrderReport;



// const admin = require('firebase-admin');
// const db = admin.firestore();

// async function fetchDeliveryOrderReport({ regionId, startDate, endDate, selectedRoute, executiveIds, page = 1, limit = 10 }) {
//   const pageNum = parseInt(page) || 1;
//   const limitNum = parseInt(limit) || 10;

//   const startOfDay = `${startDate} 00:00:00`;
//   const endOfDay = `${endDate} 23:59:59`;

//   const startOfDayTS = admin.firestore.Timestamp.fromDate(new Date(`${startDate}T00:00:00`));
//   const endOfDayTS = admin.firestore.Timestamp.fromDate(new Date(`${endDate}T23:59:59`));

//   // Parse Executive IDs
//   let executiveIdList = [];
//   if (executiveIds) {
//     executiveIdList = Array.isArray(executiveIds)
//       ? executiveIds
//       : String(executiveIds).split(',').map((s) => s.trim()).filter(Boolean);
//   }

//   const isExecutiveMode = executiveIdList.length > 0;

//   const isExecMatch = (addedById) => {
//     if (executiveIdList.length === 0) return true;
//     return executiveIdList.includes(String(addedById || ''));
//   };

//   // ---- 1. In executive mode, fetch executive names (for display) ----
//   let executiveNameMap = {};
//   if (isExecutiveMode) {
//     const staffDocs = await Promise.all(
//       executiveIdList.map((id) => db.collection('STAFF_DETAILS').doc(id).get())
//     );
//     staffDocs.forEach((doc, idx) => {
//       const id = executiveIdList[idx];
//       if (doc.exists) {
//         const data = doc.data();
//         executiveNameMap[id] = data.STAFF_NAME || data.NAME || id;
//       } else {
//         executiveNameMap[id] = id;
//       }
//     });
//   }

//   // ---- 2. Build the paged "entity" list: routes OR executives ----
//   let filteredRouteDocs = [];
//   let pagedRouteDocs = [];
//   let pagedExecutiveIds = [];
//   let totalEntitiesCount = 0;

//   if (isExecutiveMode) {
//     // Executives are already an explicit, user-selected list — paginate over that.
//     totalEntitiesCount = executiveIdList.length;
//     const startIndex = (pageNum - 1) * limitNum;
//     pagedExecutiveIds = executiveIdList.slice(startIndex, startIndex + limitNum);
//   } else {
//     let routesQuery = db.collection('ROUTES').where('REGION_ID', '==', regionId).orderBy('ROUTE_NO');
//     if (selectedRoute && selectedRoute.trim() !== '' && selectedRoute !== 'No assigned routes') {
//       routesQuery = routesQuery.where('ROUTE_NO', '==', selectedRoute.trim());
//     }
//     const routesSnapshot = await routesQuery.get();
//     filteredRouteDocs = routesSnapshot.docs;
//     totalEntitiesCount = filteredRouteDocs.length;
//     const startIndex = (pageNum - 1) * limitNum;
//     pagedRouteDocs = filteredRouteDocs.slice(startIndex, startIndex + limitNum);
//   }

//   const startIndex = (pageNum - 1) * limitNum;
//   const hasMore = startIndex + limitNum < totalEntitiesCount;

//   const nothingToShow = isExecutiveMode ? pagedExecutiveIds.length === 0 : pagedRouteDocs.length === 0;
//   if (nothingToShow) {
//     return {
//       mode: isExecutiveMode ? 'executive' : 'route',
//       routeDataList: [],
//       totalRowData: null,
//       hasMore: false,
//       page: pageNum,
//       totalPages: Math.ceil(totalEntitiesCount / limitNum) || 1,
//     };
//   }

//   // ---- 3. Fetch transaction collections in parallel ----
//   const [
//     unloadedSnapshot,
//     loadedSnapshot,
//     damageSnapshot,
//     billsSnapshot,
//     shortageSnapshot,
//     excessSnapshot,
//     agreementsSnapshot,
//   ] = await Promise.all([
//     db.collection('STOCK_TRANSFER')
//       .where('REGION_ID', '==', regionId)
//       .where('TRANSFER_TYPE', '==', 'UNLOADED')
//       .where('TRANSFER_STATUS', '==', 'Approved')
//       .where('ADDED_DATE', '>=', startOfDay)
//       .where('ADDED_DATE', '<=', endOfDay)
//       .get(),
//     db.collection('STOCK_TRANSFER')
//       .where('REGION_ID', '==', regionId)
//       .where('TRANSFER_TYPE', '==', 'LOADED')
//       .where('TRANSFER_STATUS', '==', 'Approved')
//       .where('ADDED_DATE', '>=', startOfDay)
//       .where('ADDED_DATE', '<=', endOfDay)
//       .get(),
//     db.collection('MARK_DAMAGE')
//       .where('REGION_ID', '==', regionId)
//       .where('ADDED_DATE', '>=', startOfDay)
//       .where('ADDED_DATE', '<=', endOfDay)
//       .get(),
//     db.collection('BILLS')
//       .where('REGION_ID', '==', regionId)
//       .where('STATUS', '==', 'COMPLETED')
//       .where('ADDED_BY_DATE', '>=', startOfDay)
//       .where('ADDED_BY_DATE', '<=', endOfDay)
//       .get(),
//     db.collection('SHORTAGE_OR_EXCESS')
//       .where('REGION_ID', '==', regionId)
//       .where('TYPE', '==', 'Shortage')
//       .where('ADDED_DATE', '>=', startOfDayTS)
//       .where('ADDED_DATE', '<=', endOfDayTS)
//       .get(),
//     db.collection('SHORTAGE_OR_EXCESS')
//       .where('REGION_ID', '==', regionId)
//       .where('TYPE', '==', 'Excess')
//       .where('ADDED_DATE', '>=', startOfDayTS)
//       .where('ADDED_DATE', '<=', endOfDayTS)
//       .get(),
//     db.collection('SERVICE_AGREEMENTS')
//       .where('REGION_ID', '==', regionId)
//       .where('ADDED_BY_DATE', '>=', startOfDay)
//       .where('ADDED_BY_DATE', '<=', endOfDay)
//       .get(),
//   ]);

//   // ---- 4. Initialize the data map, keyed by route OR by executive ----
//   const dataMap = {};

//   const emptyMetrics = () => ({
//     totalLoad: 0,
//     balance: 0,
//     damage: 0,
//     totalSales: 0,
//     totalSalesAmount: 0.0,
//     empty: 0,
//     emptyUnloaded: 0,
//     newAgreements: 0,
//     extraAgreements: 0,
//     depositCount: 0,
//     depositAmount: 0.0,
//     returnAgreements: 0,
//     depositReturnCount: 0,
//     depositReturnAmount: 0.0,
//     cancelAgreements: 0,
//     lostAgreements: 0,
//     missing: 0,
//     excess: 0,
//   });

//   if (isExecutiveMode) {
//     pagedExecutiveIds.forEach((id) => {
//       dataMap[id] = {
//         entityId: id,
//         routeName: executiveNameMap[id] || id, // frontend reads this as the row label
//         executiveId: id,
//         executiveName: executiveNameMap[id] || id,
//         ...emptyMetrics(),
//       };
//     });
//   } else {
//     pagedRouteDocs.forEach((doc) => {
//       const data = doc.data();
//       const routeNumber = String(data.ROUTE_NO || '');
//       if (!routeNumber) return;
//       dataMap[routeNumber] = {
//         routeId: doc.id,
//         routeName: routeNumber,
//         ...emptyMetrics(),
//       };
//     });
//   }

//   // ---- 5. Process STOCK_TRANSFER - LOADED ----
//   // Executive mode groups by TRANSFER_TO_EXECUTIVE_ID, not by route.
//   loadedSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     // if (!isExecMatch(data.ADDED_BY_ID)) return;

//     const key = isExecutiveMode
//       ? String(data.TRANSFER_TO_EXECUTIVE_ID || '')
//       : String(data.TRANSFER_TO_ROUTE_NUMBER || '');

//     if (key && dataMap[key]) {
//       dataMap[key].totalLoad += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//       dataMap[key].empty += Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
//     }
//   });

//   // ---- 6. Process STOCK_TRANSFER - UNLOADED ----
//   unloadedSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     // if (!isExecMatch(data.ADDED_BY_ID)) return;

//     const key = isExecutiveMode
//       ? String(data.TRANSFER_TO_EXECUTIVE_ID || '')
//       : String(data.TRANSFER_TO_ROUTE_NUMBER || '');

//     if (key && dataMap[key]) {
//       dataMap[key].balance += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//       if (String(data.ADDED_ADMIN_TYPE || '') !== 'SALESMAN') {
//         dataMap[key].emptyUnloaded += Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
//       }
//     }
//   });

//   // ---- 7. Process MARK_DAMAGE ----
//   damageSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     if (!isExecMatch(data.ADDED_BY)) return;

//     const damageFilled = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//     const damageEmpty = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
//     const totalDamage = damageFilled + damageEmpty;

//     let key;
//     if (isExecutiveMode) {
//       key = String(data.ADDED_BY || '');
//     } else if (Array.isArray(data.ROUTE_NUMBER) && data.ROUTE_NUMBER.length > 0) {
//       key = String(data.ROUTE_NUMBER[0]);
//     } else if (typeof data.ROUTE_NUMBER === 'string') {
//       key = data.ROUTE_NUMBER;
//     }

//     if (key && dataMap[key]) {
//       dataMap[key].damage += totalDamage;
//     }
//   });

//   // ---- 8. Process BILLS (Sales & Deposits) ----
//   billsSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     if (!isExecMatch(data.ADDED_BY_ID)) return;

//     const filled = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//     const couponCount = Number(data.COUPON_COUNT) || 0;
//     const foc = Number(data.FOC_BOTTLES) || 0;
//     const mfoc = Number(data.M_FOC_BOTTLES) || 0;
//     const waterPrice = Number(data.CUSTOMER_PRICE) || 0.0;
//     const netFilled = filled - couponCount;

//     const waterAmount = netFilled * waterPrice;
//     let totalQty = netFilled + foc + mfoc;
//     let couponAmount = 0.0;
//     let couponRedeemedQty = 0;

//     if (Array.isArray(data.PAYMENT_TYPE) && data.PAYMENT_TYPE.includes('COUPON')) {
//       const couponDetails = data.COUPON_DETAILS || [];
//       couponDetails.forEach((entry) => {
//         couponRedeemedQty += Number(entry.redeemed_count) || 0;
//         couponAmount += Number(entry.total_amount) || 0.0;
//       });
//     }

//     totalQty += couponRedeemedQty;
//     const totalWaterAmount = waterAmount + couponAmount;

//     const key = isExecutiveMode ? String(data.ADDED_BY_ID || '') : String(data.ROUTE_NUMBER || '');

//     if (key && dataMap[key]) {
//       dataMap[key].totalSales += totalQty;
//       dataMap[key].totalSalesAmount += totalWaterAmount;

//       if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === 'object') {
//         const agreementType = String(data.AGREEMENT_TYPE || '');
//         if (agreementType === 'NEW' || agreementType === 'EXTRA') {
//           const deposit = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT) || 0;
//           const depositPrice = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT_PRICE) || 0.0;
//           dataMap[key].depositCount += deposit;
//           dataMap[key].depositAmount += deposit * depositPrice;
//         }
//       }
//     }
//   });

//   // ---- 9. Process SHORTAGE & EXCESS ----
//   let missingSum = 0;
//   let excessSum = 0;

//   shortageSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     if (!isExecMatch(data.ADDED_BY)) return;
//     missingSum += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;

//     let key;
//     if (isExecutiveMode) {
//       key = String(data.ADDED_BY || '');
//     } else {
//       key = Array.isArray(data.ROUTE_NUMBER) ? String(data.ROUTE_NUMBER[0]) : String(data.ROUTE_NUMBER || '');
//     }
//     if (key && dataMap[key]) {
//       dataMap[key].missing += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//     }
//   });

//   excessSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     if (!isExecMatch(data.ADDED_BY)) return;
//     excessSum += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;

//     let key;
//     if (isExecutiveMode) {
//       key = String(data.ADDED_BY || '');
//     } else {
//       key = Array.isArray(data.ROUTE_NUMBER) ? String(data.ROUTE_NUMBER[0]) : String(data.ROUTE_NUMBER || '');
//     }
//     if (key && dataMap[key]) {
//       dataMap[key].excess += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
//     }
//   });

//   // ---- 10. Process SERVICE AGREEMENTS ----
//   agreementsSnapshot.docs.forEach((doc) => {
//     const data = doc.data();
//     if (!isExecMatch(data.ADDED_BY_ID)) return;

//     const key = isExecutiveMode ? String(data.ADDED_BY_ID || '') : String(data.ROUTE_NUMBER || '');
//     const agreementType = String(data.AGREEMENT_TYPE || '');
//     const bottleData = data.FIVE_GALLON_BOTTLE || {};
//     const bottles = Number(bottleData.TOTAL_COUNT) || 0;

//     if (key && dataMap[key]) {
//       const target = dataMap[key];
//       switch (agreementType) {
//         case 'NEW':
//           target.newAgreements += bottles;
//           break;
//         case 'EXTRA':
//           target.extraAgreements += bottles;
//           break;
//         case 'RETURN': {
//           const facilityBottles = Number(bottleData.FACILITY) || 0;
//           const deposit = Number(bottleData.DEPOSIT) || 0;
//           const depositPrice = Number(bottleData.DEPOSIT_PRICE) || 0.0;
//           target.returnAgreements += facilityBottles;
//           target.depositReturnCount += deposit;
//           target.depositReturnAmount += deposit * depositPrice;
//           break;
//         }
//         case 'CANCEL':
//           target.cancelAgreements += bottles;
//           break;
//         case 'LOST':
//           target.lostAgreements += bottles;
//           break;
//       }
//     }
//   });

//   const routeDataList = Object.values(dataMap);

//   const totalRowData = {
//     routeName: 'Total',
//     totalLoad: routeDataList.reduce((acc, r) => acc + r.totalLoad, 0),
//     balance: routeDataList.reduce((acc, r) => acc + r.balance, 0),
//     damage: routeDataList.reduce((acc, r) => acc + r.damage, 0),
//     totalSales: routeDataList.reduce((acc, r) => acc + r.totalSales, 0),
//     emptyUnloaded: routeDataList.reduce((acc, r) => acc + r.emptyUnloaded, 0),
//     newAgreements: routeDataList.reduce((acc, r) => acc + r.newAgreements, 0),
//     extraAgreements: routeDataList.reduce((acc, r) => acc + r.extraAgreements, 0),
//     depositCount: routeDataList.reduce((acc, r) => acc + r.depositCount, 0),
//     depositAmount: routeDataList.reduce((acc, r) => acc + r.depositAmount, 0),
//     returnAgreements: routeDataList.reduce((acc, r) => acc + r.returnAgreements, 0),
//     depositReturnCount: routeDataList.reduce((acc, r) => acc + r.depositReturnCount, 0),
//     depositReturnAmount: routeDataList.reduce((acc, r) => acc + r.depositReturnAmount, 0),
//     cancelAgreements: routeDataList.reduce((acc, r) => acc + r.cancelAgreements, 0),
//     lostAgreements: routeDataList.reduce((acc, r) => acc + r.lostAgreements, 0),
//     missing: missingSum,
//     excess: excessSum,
//   };

//   return {
//     mode: isExecutiveMode ? 'executive' : 'route',
//     routeDataList,
//     totalRowData,
//     hasMore,
//     page: pageNum,
//     totalPages: Math.ceil(totalEntitiesCount / limitNum) || 1,
//   };
// }

// module.exports = fetchDeliveryOrderReport;