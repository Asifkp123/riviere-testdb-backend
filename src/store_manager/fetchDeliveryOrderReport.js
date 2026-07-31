const admin = require('firebase-admin');
const db = admin.firestore();

/**
 * Fetches & calculates Delivery Order Report metrics with Date Range, Route, and Sales Executive filtering.
 */
async function fetchDeliveryOrderReport({ regionId, startDate, endDate, selectedRoute, executiveIds, page = 1, limit = 10 }) {
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;

  const startOfDay = `${startDate} 00:00:00`;
  const endOfDay = `${endDate} 23:59:59`;

  // Parse Executive IDs
  let executiveIdList = [];
  if (executiveIds) {
    executiveIdList = Array.isArray(executiveIds)
      ? executiveIds
      : String(executiveIds).split(',').map((s) => s.trim()).filter(Boolean);
  }

  // 1. Fetch Executive Assigned Routes from STAFF_DETAILS if Executive Filter is active
  let executiveAssignedRoutes = null;
  if (executiveIdList.length > 0) {
    executiveAssignedRoutes = new Set();
    const staffDocs = await Promise.all(
      executiveIdList.map((id) => db.collection('STAFF_DETAILS').doc(id).get())
    );
    staffDocs.forEach((doc) => {
      if (doc.exists) {
        const data = doc.data();
        if (Array.isArray(data.STAFF_ROUTE)) {
          data.STAFF_ROUTE.forEach((r) => executiveAssignedRoutes.add(String(r)));
        }
      }
    });
  }

  // 2. Build Base Route Query
  let routesQuery = db.collection('ROUTES').where('REGION_ID', '==', regionId).orderBy('ROUTE_NO');
  
  // Apply Route Filter if selected
  if (selectedRoute && selectedRoute.trim() !== '' && selectedRoute !== 'No assigned routes') {
    routesQuery = routesQuery.where('ROUTE_NO', '==', selectedRoute.trim());
  }

  // Fetch all matching routes
  const routesSnapshot = await routesQuery.get();
  let filteredRouteDocs = routesSnapshot.docs;

  // Apply Sales Executive Route Filter if active
  if (executiveAssignedRoutes !== null) {
    filteredRouteDocs = filteredRouteDocs.filter((doc) => {
      const routeNo = String(doc.data().ROUTE_NO || '');
      return executiveAssignedRoutes.has(routeNo);
    });
  }

  // Calculate 10-item pagination slice
  const startIndex = (pageNum - 1) * limitNum;
  const pagedRoutesDocs = filteredRouteDocs.slice(startIndex, startIndex + limitNum);
  const hasMore = startIndex + limitNum < filteredRouteDocs.length;

  if (pagedRoutesDocs.length === 0) {
    return {
      routeDataList: [],
      totalRowData: null,
      hasMore: false,
      page: pageNum,
      totalPages: Math.ceil(filteredRouteDocs.length / limitNum) || 1,
    };
  }

  // 3. Fetch transaction collections in parallel for the date range & region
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
      .where('ADDED_DATE', '>=', startOfDay)
      .where('ADDED_DATE', '<=', endOfDay)
      .get(),
    db.collection('SHORTAGE_OR_EXCESS')
      .where('REGION_ID', '==', regionId)
      .where('TYPE', '==', 'Excess')
      .where('ADDED_DATE', '>=', startOfDay)
      .where('ADDED_DATE', '<=', endOfDay)
      .get(),
    db.collection('SERVICE_AGREEMENTS')
      .where('REGION_ID', '==', regionId)
      .where('ADDED_BY_DATE', '>=', startOfDay)
      .where('ADDED_BY_DATE', '<=', endOfDay)
      .get(),
  ]);

  // 4. Initialize Route Data Map ONLY for current paged routes
  const routeDataMap = {};
  pagedRoutesDocs.forEach((doc) => {
    const data = doc.data();
    const routeNumber = String(data.ROUTE_NO || '');
    if (!routeNumber) return;

    routeDataMap[routeNumber] = {
      routeId: doc.id,
      routeName: routeNumber,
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
    };
  });

  const isExecMatch = (addedById) => {
    if (executiveIdList.length === 0) return true;
    return executiveIdList.includes(String(addedById || ''));
  };

  // 5. Process STOCK_TRANSFER - LOADED
  loadedSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY_ID)) return;

    const routeNumber = String(data.TRANSFER_TO_ROUTE_NUMBER || '');
    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].totalLoad += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
      routeDataMap[routeNumber].empty += Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
    }
  });

  // 6. Process STOCK_TRANSFER - UNLOADED
  unloadedSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    // if (!isExecMatch(data.ADDED_BY_ID)) return;

    const routeNumber = String(data.TRANSFER_TO_ROUTE_NUMBER || '');
    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].balance += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
      if (String(data.ADDED_ADMIN_TYPE || '') !== 'SALESMAN') {
        routeDataMap[routeNumber].emptyUnloaded += Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
      }
    }
  });

  // 7. Process MARK_DAMAGE
  damageSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY)) return;

    const damageFilled = Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    const damageEmpty = Number(data.EMPTY_FIVE_GALLON_BOTTLE) || 0;
    const totalDamage = damageFilled + damageEmpty;

    let routeNumber;
    if (Array.isArray(data.ROUTE_NUMBER) && data.ROUTE_NUMBER.length > 0) {
      routeNumber = String(data.ROUTE_NUMBER[0]);
    } else if (typeof data.ROUTE_NUMBER === 'string') {
      routeNumber = data.ROUTE_NUMBER;
    }

    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].damage += totalDamage;
    }
  });

  // 8. Process BILLS (Sales & Deposits)
  billsSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY_ID)) return;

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
    const routeNumber = String(data.ROUTE_NUMBER || '');

    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].totalSales += totalQty;
      routeDataMap[routeNumber].totalSalesAmount += totalWaterAmount;

      if (data.FIVE_GALLON_BOTTLE && typeof data.FIVE_GALLON_BOTTLE === 'object') {
        const agreementType = String(data.AGREEMENT_TYPE || '');
        if (agreementType === 'NEW' || agreementType === 'EXTRA') {
          const deposit = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT) || 0;
          const depositPrice = Number(data.FIVE_GALLON_BOTTLE.DEPOSIT_PRICE) || 0.0;
          routeDataMap[routeNumber].depositCount += deposit;
          routeDataMap[routeNumber].depositAmount += deposit * depositPrice;
        }
      }
    }
  });

  // 9. Process SHORTAGE & EXCESS
  shortageSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY)) return;
    const routeNumber = Array.isArray(data.ROUTE_NUMBER) ? String(data.ROUTE_NUMBER[0]) : String(data.ROUTE_NUMBER || '');
    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].missing += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    }
  });

  excessSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY)) return;
    const routeNumber = Array.isArray(data.ROUTE_NUMBER) ? String(data.ROUTE_NUMBER[0]) : String(data.ROUTE_NUMBER || '');
    if (routeNumber && routeDataMap[routeNumber]) {
      routeDataMap[routeNumber].excess += Number(data.FILLED_FIVE_GALLON_BOTTLE) || 0;
    }
  });

  // 10. Process SERVICE AGREEMENTS
  agreementsSnapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (!isExecMatch(data.ADDED_BY_ID)) return;

    const routeNumber = String(data.ROUTE_NUMBER || '');
    const agreementType = String(data.AGREEMENT_TYPE || '');
    const bottleData = data.FIVE_GALLON_BOTTLE || {};
    const bottles = Number(bottleData.TOTAL_COUNT) || 0;
    const returnAmount = -(Number(data.TOTAL_PRICE) || 0.0);

    if (routeNumber && routeDataMap[routeNumber]) {
      const target = routeDataMap[routeNumber];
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
          // target.depositReturnCount += bottles;
          // target.depositReturnAmount += returnAmount;
          break;
        case 'LOST':
          target.lostAgreements += bottles;
          break;
      }
    }
  });

  const routeDataList = Object.values(routeDataMap);

  // Compute Total Row for current page
  const totalRowData = {
    routeName: 'Total',
    totalLoad: routeDataList.reduce((acc, r) => acc + r.totalLoad, 0),
    balance: routeDataList.reduce((acc, r) => acc + r.balance, 0),
    damage: routeDataList.reduce((acc, r) => acc + r.damage, 0),
    totalSales: routeDataList.reduce((acc, r) => acc + r.totalSales, 0),
    emptyUnloaded: routeDataList.reduce((acc, r) => acc + r.emptyUnloaded, 0),
    newAgreements: routeDataList.reduce((acc, r) => acc + r.newAgreements, 0),
    extraAgreements: routeDataList.reduce((acc, r) => acc + r.extraAgreements, 0),
    depositCount: routeDataList.reduce((acc, r) => acc + r.depositCount, 0),
    depositAmount: routeDataList.reduce((acc, r) => acc + r.depositAmount, 0),
    returnAgreements: routeDataList.reduce((acc, r) => acc + r.returnAgreements, 0),
    depositReturnCount: routeDataList.reduce((acc, r) => acc + r.depositReturnCount, 0),
    depositReturnAmount: routeDataList.reduce((acc, r) => acc + r.depositReturnAmount, 0),
    cancelAgreements: routeDataList.reduce((acc, r) => acc + r.cancelAgreements, 0),
    lostAgreements: routeDataList.reduce((acc, r) => acc + r.lostAgreements, 0),
    missing: routeDataList.reduce((acc, r) => acc + r.missing, 0),
    excess: routeDataList.reduce((acc, r) => acc + r.excess, 0),
  };

  return {
    routeDataList,
    totalRowData,
    hasMore,
    page: pageNum,
    totalPages: Math.ceil(filteredRouteDocs.length / limitNum) || 1,
  };
}

module.exports = fetchDeliveryOrderReport;
