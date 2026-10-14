const admin = require("../firebase");

/**
 * Sends FCM Multicast Push Notifications to target FCM tokens (with automatic token deduplication)
 */
async function sendFcmNotification({ fcmTokens, title, body, notificationType, customDataMap }) {
  if (!fcmTokens || !Array.isArray(fcmTokens) || fcmTokens.length === 0) {
    console.log("⚠️ No FCM tokens provided.");
    return { successCount: 0, failureCount: 0 };
  }

  // 0. Deduplicate FCM tokens so no device receives duplicate notifications
  const uniqueTokens = Array.from(
    new Set(fcmTokens.map((t) => (t ? String(t).trim() : "")).filter((t) => t.length > 0))
  );

  if (uniqueTokens.length === 0) {
    console.log("⚠️ No valid unique FCM tokens found.");
    return { successCount: 0, failureCount: 0 };
  }

  // 1. Base FCM Data Payload required for Flutter app navigation
  const fcmDataPayload = {
    click_action: "FLUTTER_NOTIFICATION_CLICK",
    notification_type: String(notificationType || "GENERAL"),
  };

  // 2. Default screen fallback if 'screen' wasn't explicitly provided
  const dataMap = customDataMap || {};
  if (!dataMap.screen) {
    switch (notificationType) {
      case "TICKET":
      case "PHONE_ORDER":
        fcmDataPayload.screen = "PHONE_ORDER_SCREEN";
        break;
      case "COMPLAINT":
        fcmDataPayload.screen = "COMPLAINT_DETAILS_SCREEN";
        break;
      case "CALLBACK":
        fcmDataPayload.screen = "CALLBACK_LIST_SCREEN";
        break;
      default:
        fcmDataPayload.screen = "HOME_SCREEN";
    }
  }

  // 3. Dynamically convert and copy all key-value pairs into fcmDataPayload as Strings
  for (const [key, value] of Object.entries(dataMap)) {
    if (value !== null && value !== undefined) {
      fcmDataPayload[key] = String(value);
    }
  }

  // 4. Construct FCM Multicast Message Object with High Importance Android Channel & Priority
  const message = {
    tokens: uniqueTokens,
    notification: {
      title: title || "New Notification",
      body: body || "",
    },
    data: fcmDataPayload,
    android: {
      priority: "high",
      notification: {
        channelId: "high_importance_channel",
        sound: "default",
        priority: "high",
        visibility: "public",
      },
    },
    apns: {
      payload: {
        aps: {
          alert: {
            title: title || "New Notification",
            body: body || "",
          },
          sound: "default",
          "content-available": 1,
        },
      },
    },
  };

  try {
    const response = await admin.messaging().sendEachForMulticast(message);
    console.log(
      `✅ FCM Push Sent (${notificationType}). Unique Tokens: ${uniqueTokens.length}, Success: ${response.successCount}, Failures: ${response.failureCount}`
    );
    return response;
  } catch (error) {
    console.error("❌ Error sending FCM push notification:", error);
    throw error;
  }
}

/**
 * Real-time Firestore Listener for new documents added to NOTIFICATIONS collection
 */
function startNotificationListener() {
  const db = admin.firestore();
  console.log("🔔 Starting real-time Firestore NOTIFICATIONS listener...");

  db.collection("NOTIFICATIONS")
    .where("FCM_SENT", "==", false)
    .onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach(async (change) => {
          if (change.type === "added") {
            const docData = change.doc.data();
            const docId = change.doc.id;
            const fcmTokens = docData.FCM_IDS || [];
            const title = docData.NOTIFICATION_TITLE || "New Notification";
            const body = docData.NOTIFICATION_DESCRIPTION || "";
            const notificationType = docData.NOTIFICATION_TYPE || "PHONE_ORDER";
            const customDataMap = docData.NOTIFICATION_DATA || {};

            if (fcmTokens.length > 0) {
              try {
                await sendFcmNotification({
                  fcmTokens,
                  title,
                  body,
                  notificationType,
                  customDataMap,
                });

                // Mark FCM_SENT = true in Firestore so it is never re-processed
                await db.collection("NOTIFICATIONS").doc(docId).update({
                  FCM_SENT: true,
                  FCM_SENT_AT: admin.firestore.FieldValue.serverTimestamp(),
                });
              } catch (err) {
                console.error(`❌ Failed to send FCM for notification ${docId}:`, err);
              }
            }
          }
        });
      },
      (error) => {
        console.error("❌ Notification snapshot error:", error);
      }
    );
}

/**
 * Handles sending phone order, ticket, and request push notifications to target staff.
 * Endpoint: POST /api/notifications/send-phone-order
 */
async function sendPhoneOrderNotificationBackend(req, res) {
  try {
    let {
      customerId,
      routeId,
      routeNo,
      selectedStaffIds,
      targetRole,
      assignedByName,
      addedById, // 👈 Received from updated app versions
      notificationTitle: reqTitle,
      notificationType: reqType,
      mainIssue,
      subIssue,
      bottleCount,
      deliveryDate,
      callType,
      paymentType: reqPaymentType,
      payment_type,
    } = req.body;

    const paymentType = reqPaymentType || payment_type || "";
    const startTime = Date.now();

    // 🛡️ Safe extraction of initiator staff ID (Guaranteed null for older apps without runtime errors)
    const rawInitiatorId = addedById || req.body.initiatorStaffId || req.body.senderStaffId;
    const initiatorStaffId = (rawInitiatorId && typeof rawInitiatorId === "string")
      ? rawInitiatorId.trim()
      : (rawInitiatorId ? String(rawInitiatorId).trim() : null);

    const hasInitiatorId = Boolean(
      initiatorStaffId &&
      initiatorStaffId.length > 0 &&
      initiatorStaffId !== "null" &&
      initiatorStaffId !== "undefined"
    );

    console.log("\n=======================================================");
    console.log("🔔 [sendPhoneOrderNotificationBackend] INCOMING NOTIFICATION REQUEST");
    console.log("📥 Payload (req.body):", JSON.stringify(req.body, null, 2));
    console.log(`👤 Initiator Staff ID detected: ${hasInitiatorId ? initiatorStaffId : "(None - Old App Version)"}`);
    console.log("=======================================================");

    // 🛡️ SKIP MONTHLY_FOC_REQUEST TO PREVENT DUPLICATE NOTIFICATIONS
    if (callType === "MONTHLY_FOC_REQUEST" || reqType === "MONTHLY_FOC_REQUEST") {
      console.log("ℹ️ [backend] Skipping MONTHLY_FOC_REQUEST notification to prevent duplicate FOC notification.");
      return res.status(200).json({
        success: true,
        message: "MONTHLY_FOC_REQUEST skipped (merged into FOC_REQUEST)",
      });
    }

    if (!customerId && (!selectedStaffIds || selectedStaffIds.length === 0) && !routeNo) {
      return res.status(400).json({
        success: false,
        message: "customerId or routeNo or selectedStaffIds is required",
      });
    }

    const db = admin.firestore();

    // 1. Resolve Customer Name and fallback Route Information if missing
    let customerName = req.body.customerName || req.body.customer_name || "";
    let customerDocData = null;

    if (customerId) {
      const custDoc = await db.collection("CUSTOMERS").doc(customerId).get();
      if (custDoc.exists) {
        customerDocData = custDoc.data();
      } else {
        const detailDoc = await db.collection("CUSTOMER_DETAILS").doc(customerId).get();
        if (detailDoc.exists) {
          customerDocData = detailDoc.data();
        }
      }
    }

    if (customerDocData) {
      if (!customerName || customerName.trim() === "" || customerName.trim() === "Customer") {
        customerName = customerDocData.CUSTOMER_NAME || customerDocData.NAME || customerDocData.CUSTOMER_CARE_NAME || "Customer";
      }

      // Safeguard: If routeNo is missing or is accidentally the route doc ID, recover real routeNo from customer data
      const custRouteNo = customerDocData.ROUTE_NUMBER || customerDocData.ROUTE || "";
      const custRouteId = customerDocData.ROUTE_ID || customerDocData.ROUTE_NUMBER || "";

      if (!routeNo || routeNo.trim() === "" || (routeId && routeNo === routeId && custRouteNo && routeNo !== custRouteNo)) {
        console.log(`ℹ️ [backend] Recovered routeNo "${custRouteNo}" from customer doc`);
        routeNo = custRouteNo;
      }
      if (!routeId || routeId.trim() === "") {
        routeId = custRouteId;
      }
    }

    if (!customerName) customerName = "Customer";

    const targetStaffIds = [];
    const targetFcmTokens = [];
    let notificationJobRoles = [];

    const staffIdList = Array.isArray(selectedStaffIds)
      ? selectedStaffIds.filter((id) => id && String(id).trim() !== "")
      : [];

    // 2. Target Resolution Logic
    if (staffIdList.length > 0) {
      console.log("=======================================================");
      console.log(`👉 [sendPhoneOrderNotificationBackend] BRANCH 1: Explicit Staff IDs`);
      console.log(`🎯 [sendPhoneOrderNotificationBackend] Target role: "${targetRole}", Selected IDs: [${staffIdList.join(", ")}]`);
      notificationJobRoles = targetRole === "Sales Manager" ? ["Sales Manager"] : ["Sales Executive"];

      for (const staffId of staffIdList) {
        const cleanId = String(staffId).trim();

        // 🛡️ Skip initiator if explicitly provided
        if (hasInitiatorId && cleanId === initiatorStaffId) {
          console.log(`ℹ️ [backend] Skipping initiator staff from explicit staff list: ${cleanId}`);
          continue;
        }

        const staffDoc = await db.collection("STAFF_DETAILS").doc(cleanId).get();
        if (staffDoc.exists) {
          const staff = staffDoc.data();
          console.log(`📖 [sendPhoneOrderNotificationBackend] Fetched staff: ${staffDoc.id} (${staff.STAFF_NAME || "No Name"})`);
          if (!targetStaffIds.includes(staffDoc.id)) {
            targetStaffIds.push(staffDoc.id);
          }
          if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
            targetFcmTokens.push(String(staff.FCM_ID).trim());
          }
        } else {
          const staffSearch = await db.collection("STAFF_DETAILS")
            .where("STAFF_ID", "==", cleanId)
            .limit(1)
            .get();
          if (!staffSearch.empty) {
            const doc = staffSearch.docs[0];
            const staff = doc.data();
            console.log(`📖 [sendPhoneOrderNotificationBackend] Fetched staff via STAFF_ID: ${doc.id} (${staff.STAFF_NAME || "No Name"})`);
            if (!targetStaffIds.includes(doc.id)) {
              targetStaffIds.push(doc.id);
            }
            if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
              targetFcmTokens.push(String(staff.FCM_ID).trim());
            }
          }
        }
      }
    } else if (targetRole === "Sales Executive" || targetRole === "SALES_EXECUTIVE") {
      console.log("=======================================================");
      console.log(`👉 [sendPhoneOrderNotificationBackend] BRANCH 2: Sales Executive`);
      console.log(`🎯 [sendPhoneOrderNotificationBackend] Target role: "${targetRole}", RouteNo: "${routeNo}", RouteId: "${routeId}"`);
      notificationJobRoles = ["Sales Executive"];

      const cleanRouteNo = String(routeNo || "").trim().toLowerCase();
      const cleanRouteId = String(routeId || "").trim().toLowerCase();
      const routeDigits = cleanRouteNo.replace(/\D/g, "");

      // ⚡ Filter by route in Firestore first
      const routeSearchTerms = Array.from(
        new Set([cleanRouteNo, routeDigits, cleanRouteId, routeNo ? String(routeNo).trim() : ""].filter(Boolean))
      );

      let staffQuery;
      if (routeSearchTerms.length > 0) {
        staffQuery = await db.collection("STAFF_DETAILS")
          .where("STAFF_ROUTE", "array-contains-any", routeSearchTerms)
          .where("STATUS", "==", "ACTIVE")
          .get();
        console.log(`📖 [sendPhoneOrderNotificationBackend] Queried STAFF_ROUTE for [${routeSearchTerms.join(", ")}] -> Fetched ${staffQuery.docs.length} docs`);
  console.log(
    `📖 [sendPhoneOrderNotificationBackend] Queried STAFF_ROUTE for [${routeSearchTerms.join(", ")}] -> Fetched ${staffQuery.docs.length} docs`
  );
        if (staffQuery.empty && cleanRouteId) {
          staffQuery = await db.collection("STAFF_DETAILS")
            .where("STAFF_ROUTE_ID", "array-contains-any", [cleanRouteId])
            .where("STATUS", "==", "ACTIVE")
            .get();
          console.log(`📖 [sendPhoneOrderNotificationBackend] Queried STAFF_ROUTE_ID for "${cleanRouteId}" -> Fetched ${staffQuery.docs.length} docs`);
        }
      }

      if (!staffQuery || staffQuery.empty) {
        staffQuery = await db.collection("STAFF_DETAILS")
          .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "sales executive", "Executive"])
          .where("STATUS", "==", "ACTIVE")
          .get();
        console.log(`⚠️ [sendPhoneOrderNotificationBackend] Fallback: Queried active Sales Executives -> Fetched ${staffQuery.docs.length} docs`);
      }

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
        const status = String(staff.STATUS || "").trim().toUpperCase();
        if (status !== "ACTIVE") return;

        // 🛡️ Skip the staff member who initiated this order (New App Versions)
        if (hasInitiatorId) {
          const isDocIdMatch = doc.id === initiatorStaffId;
          const staffFieldId = staff.STAFF_ID ? String(staff.STAFF_ID).trim() : "";
          const isStaffFieldMatch = staffFieldId && staffFieldId === initiatorStaffId;

          if (isDocIdMatch || isStaffFieldMatch) {
            console.log(`ℹ️ [backend] Skipping initiator Sales Executive (${doc.id})`);
            return;
          }
        }

        const rawRole = String(staff.STAFF_JOB_ROLE || "").trim().toLowerCase();

        if (rawRole.includes("executive")) {
          const routes = Array.isArray(staff.STAFF_ROUTE) ? staff.STAFF_ROUTE : [];
          const routeIds = Array.isArray(staff.STAFF_ROUTE_ID) ? staff.STAFF_ROUTE_ID : [];

          const routesStr = routes.map((r) => String(r).trim().toLowerCase());
          const routeIdsStr = routeIds.map((r) => String(r).trim().toLowerCase());

          const matchesRoute =
            (cleanRouteNo && routesStr.includes(cleanRouteNo)) ||
            (cleanRouteId && routeIdsStr.includes(cleanRouteId)) ||
            (routeDigits && routesStr.some((r) => r.replace(/\D/g, "") === routeDigits));

          if (matchesRoute) {
            if (!targetStaffIds.includes(doc.id)) {
              targetStaffIds.push(doc.id);
            }
            if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
              targetFcmTokens.push(String(staff.FCM_ID).trim());
            }
          }
        }
      });
    } else if (targetRole === "Sales Manager" || targetRole === "SALES_MANAGER") {
      console.log("=======================================================");
      console.log(`👉 [sendPhoneOrderNotificationBackend] BRANCH 3: Sales Manager`);
      console.log(`🎯 [sendPhoneOrderNotificationBackend] Target role: "${targetRole}", RegionId: "${req.body.regionId || req.body.region_id || "ALL"}"`);
      notificationJobRoles = ["Sales Manager"];

      const staffQuery = await db.collection("STAFF_DETAILS")
        .where("STAFF_JOB_ROLE", "in", ["Sales Manager", "sales manager", "Manager", "manager"])
        .where("STATUS", "==", "ACTIVE")
        .get();
      console.log(`📖 [sendPhoneOrderNotificationBackend] Queried active Sales Managers -> Fetched ${staffQuery.docs.length} docs (out of 1,824)`);

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
        const status = String(staff.STATUS || "").trim().toUpperCase();
        if (status !== "ACTIVE") return;

        // 🛡️ Skip the staff member who initiated this order (New App Versions)
        if (hasInitiatorId) {
          const isDocIdMatch = doc.id === initiatorStaffId;
          const staffFieldId = staff.STAFF_ID ? String(staff.STAFF_ID).trim() : "";
          const isStaffFieldMatch = staffFieldId && staffFieldId === initiatorStaffId;

          if (isDocIdMatch || isStaffFieldMatch) {
            console.log(`ℹ️ [backend] Skipping initiator Sales Manager (${doc.id})`);
            return;
          }
        }

        const rawRole = String(staff.STAFF_JOB_ROLE || "").trim().toLowerCase();

        if (rawRole.includes("manager")) {
          const staffRegionId = staff.REGION_ID || staff.STAFF_REGION_ID || "";
          const reqRegionId = req.body.regionId || req.body.region_id || "";

          const matchesRegion = !reqRegionId || staffRegionId === reqRegionId;

          if (matchesRegion) {
            if (!targetStaffIds.includes(doc.id)) {
              targetStaffIds.push(doc.id);
            }
            if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
              targetFcmTokens.push(String(staff.FCM_ID).trim());
            }
          }
        }
      });
    } else {
      console.log("=======================================================");
      console.log(`👉 [sendPhoneOrderNotificationBackend] BRANCH 4: Default Driver & Salesman`);
      console.log(`🎯 [sendPhoneOrderNotificationBackend] RouteNo: "${routeNo}", RouteId: "${routeId}"`);
      notificationJobRoles = ["Driver", "Salesman"];

      const cleanRouteNo = String(routeNo || "").trim().toLowerCase();
      const cleanRouteId = String(routeId || "").trim().toLowerCase();
      const routeDigits = cleanRouteNo.replace(/\D/g, "");

      const routeSearchTerms = Array.from(
        new Set([cleanRouteNo, routeDigits, cleanRouteId, routeNo ? String(routeNo).trim() : ""].filter(Boolean))
      );

      let staffQuery;
      if (routeSearchTerms.length > 0) {
        staffQuery = await db.collection("STAFF_DETAILS")
          .where("STAFF_ROUTE", "array-contains-any", routeSearchTerms)
          .where("STATUS", "==", "ACTIVE")
          .get();
        console.log(`📖 [sendPhoneOrderNotificationBackend] Queried STAFF_ROUTE for [${routeSearchTerms.join(", ")}] -> Fetched ${staffQuery.docs.length} docs`);

        if (staffQuery.empty && cleanRouteId) {
          staffQuery = await db.collection("STAFF_DETAILS")
            .where("STAFF_ROUTE_ID", "array-contains-any", [cleanRouteId])
            .where("STATUS", "==", "ACTIVE")
            .get();
          console.log(`📖 [sendPhoneOrderNotificationBackend] Queried STAFF_ROUTE_ID for "${cleanRouteId}" -> Fetched ${staffQuery.docs.length} docs`);
        }
      }

      if (!staffQuery || staffQuery.empty) {
        staffQuery = await db.collection("STAFF_DETAILS")
          .where("STAFF_JOB_ROLE", "in", ["Salesman", "Driver", "salesman", "driver", "Sales Man", "sales man"])
          .where("STATUS", "==", "ACTIVE")
          .get();
        console.log(`⚠️ [sendPhoneOrderNotificationBackend] Fallback: Queried active Drivers & Salesmen -> Fetched ${staffQuery.docs.length} docs`);
      }

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
        const status = String(staff.STATUS || "").trim().toUpperCase();
        if (status !== "ACTIVE") return;

        // 🛡️ Skip the staff member who initiated this order (New App Versions)
        if (hasInitiatorId) {
          const isDocIdMatch = doc.id === initiatorStaffId;
          const staffFieldId = staff.STAFF_ID ? String(staff.STAFF_ID).trim() : "";
          const isStaffFieldMatch = staffFieldId && staffFieldId === initiatorStaffId;

          if (isDocIdMatch || isStaffFieldMatch) {
            console.log(`ℹ️ [backend] Skipping initiator Driver/Salesman (${doc.id})`);
            return;
          }
        }

        const rawRole = String(staff.STAFF_JOB_ROLE || "").trim().toLowerCase();
        const isDriverOrSalesman =
          rawRole.includes("driver") || rawRole.includes("salesman") || rawRole.includes("sales man");

        if (isDriverOrSalesman) {
          const routes = Array.isArray(staff.STAFF_ROUTE) ? staff.STAFF_ROUTE : [];
          const routeIds = Array.isArray(staff.STAFF_ROUTE_ID) ? staff.STAFF_ROUTE_ID : [];

          const routesStr = routes.map((r) => String(r).trim().toLowerCase());
          const routeIdsStr = routeIds.map((r) => String(r).trim().toLowerCase());

          const matchesRoute =
            (cleanRouteNo && routesStr.includes(cleanRouteNo)) ||
            (cleanRouteId && routeIdsStr.includes(cleanRouteId)) ||
            (routeDigits && routesStr.some((r) => r.replace(/\D/g, "") === routeDigits));

          if (matchesRoute) {
            if (!targetStaffIds.includes(doc.id)) {
              targetStaffIds.push(doc.id);
            }
            if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
              targetFcmTokens.push(String(staff.FCM_ID).trim());
            }
          }
        }
      });
    }

    const uniqueFcmTokens = Array.from(new Set(targetFcmTokens.map((t) => t.trim())));

    console.log(`🎯 [backend] Matched ${targetStaffIds.length} staff members, ${uniqueFcmTokens.length} active FCM tokens for route: "${routeNo}"`);

    // 3. Notification Classification & Title Formatting
    const isWaterPriceDiscount =
      reqType === "DISCOUNT_WATER_PRICE" ||
      callType === "DISCOUNT_WATER_PRICE" ||
      (reqTitle && reqTitle.toLowerCase().includes("water price"));

    const isFocRequest =
      reqType === "FOC_REQUEST" ||
      callType === "FOC_REQUEST" ||
      (reqTitle && reqTitle.toLowerCase().includes("foc")) ||
      (mainIssue && mainIssue.toLowerCase().includes("foc"));

    const isExistingCustomer =
      reqType === "EXISTING_CUSTOMER" ||
      reqType === "EXISTING CUSTOMER" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("EXISTING")) ||
      (reqTitle && reqTitle.toLowerCase().includes("existing customer")) ||
      (mainIssue && mainIssue.toLowerCase().includes("existing customer"));

    const isNewConnection =
      reqType === "NEW_CONNECTION" ||
      reqType === "NEW CONNECTION" ||
      (req.body.callType && (req.body.callType.toUpperCase().includes("NEW_CONNECTION") || req.body.callType.toUpperCase().includes("CONNECTION"))) ||
      (reqTitle && (reqTitle.toLowerCase().includes("new connection") || reqTitle.toLowerCase().includes("connection"))) ||
      (mainIssue && (mainIssue.toLowerCase().includes("new connection") || mainIssue.toLowerCase().includes("connection")));

    const isNewCustomer =
      !isExistingCustomer &&
      !isNewConnection &&
      (reqType === "NEW_CUSTOMER" ||
        reqType === "NEW CUSTOMER" ||
        (req.body.callType && req.body.callType.toUpperCase().includes("NEW_CUSTOMER")) ||
        (reqTitle && reqTitle.toLowerCase().includes("new customer")) ||
        (mainIssue && mainIssue.toLowerCase().includes("new customer")));

    const isComplaint =
      reqType === "COMPLAINT" ||
      (reqTitle && reqTitle.toLowerCase().includes("complaint")) ||
      (req.body.notificationTitle && req.body.notificationTitle.toLowerCase().includes("complaint"));

    const isServiceAgreement =
      reqType === "SERVICE_AGREEMENT" ||
      (reqTitle && reqTitle.toLowerCase().includes("service agreement")) ||
      (mainIssue && mainIssue.toLowerCase().includes("service agreement"));

    const isProductReturn =
      reqType === "PRODUCT RETURN" ||
      reqType === "PRODUCT_RETURN" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("RETURN")) ||
      (reqTitle && reqTitle.toLowerCase().includes("return")) ||
      (mainIssue && mainIssue.toLowerCase().includes("return"));

    const isServiceRequest =
      reqType === "SERVICE_REQUEST" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("SERVICE") && !isServiceAgreement) ||
      (reqTitle && reqTitle.toLowerCase().includes("service") && !isServiceAgreement) ||
      (mainIssue && mainIssue.toLowerCase().includes("service") && !isServiceAgreement);

    const isShiftLocation =
      reqType === "SHIFT_LOCATION" ||
      reqType === "LOCATION_SHIFT" ||
      (req.body.callType && (req.body.callType.toUpperCase().includes("SHIFT") || req.body.callType.toUpperCase().includes("LOCATION"))) ||
      (reqTitle && (reqTitle.toLowerCase().includes("shift") || reqTitle.toLowerCase().includes("location"))) ||
      (mainIssue && (mainIssue.toLowerCase().includes("shift") || mainIssue.toLowerCase().includes("location")));

    const isOtherCall =
      reqType === "OTHERCALL" ||
      reqType === "OTHER_CALL" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("OTHER")) ||
      (reqTitle && reqTitle.toLowerCase().includes("other"));

    const isTicket =
      reqType === "TICKET" ||
      (reqTitle && reqTitle.toLowerCase().includes("ticket")) ||
      isWaterPriceDiscount ||
      isFocRequest ||
      isExistingCustomer ||
      isNewConnection ||
      isNewCustomer ||
      isShiftLocation ||
      isServiceRequest ||
      isProductReturn ||
      isOtherCall ||
      isComplaint ||
      isServiceAgreement;

    const notificationTitle =
      isWaterPriceDiscount
        ? "Water Price Change Requested"
        : isFocRequest
        ? "New FOC Requested"
        : isExistingCustomer
        ? "Existing Customer Request"
        : isNewConnection
        ? "New Connection Request"
        : isNewCustomer
        ? "New Customer Request"
        : isComplaint
        ? "New Complaint"
        : isServiceAgreement
        ? "Service Agreement Request"
        : isOtherCall
        ? "Other Call Request"
        : isProductReturn
        ? "Product Return Request"
        : isServiceRequest
        ? "Service Request"
        : isShiftLocation
        ? "Location Shift Request"
        : isTicket
        ? "New Ticket"
        : "New Phone Order Placed";

    const notifType = (isTicket || reqType === "TICKET")
      ? "TICKET"
      : (reqType || "PHONE_ORDER");

    let notificationBody = "";
    if (isWaterPriceDiscount) {
      notificationBody = `Water Price Change Requested for "${customerName}"`;
    } else if (isFocRequest) {
      notificationBody = `New FOC Requested for "${customerName}"`;
    } else if (isExistingCustomer) {
      notificationBody = `Existing Customer Requested for "${customerName}"`;
    } else if (isNewConnection) {
      notificationBody = `New Connection Requested for "${customerName}"`;
    } else if (isNewCustomer) {
      notificationBody = `New Customer Requested for "${customerName}"`;
    } else if (isComplaint) {
      notificationBody = `Complaint Registered for "${customerName}"`;
    } else if (isServiceAgreement) {
      notificationBody = `Service Agreement Requested for "${customerName}"`;
    } else if (isOtherCall) {
      notificationBody = `Other Call Requested for "${customerName}"`;
    } else if (isProductReturn) {
      notificationBody = `Product Return Requested for "${customerName}"`;
    } else if (isServiceRequest) {
      notificationBody = `Service Requested for "${customerName}"`;
    } else if (isShiftLocation) {
      notificationBody = `Location Shift Requested for "${customerName}"`;
    } else if (isTicket) {
      notificationBody = `Ticket Raised for "${customerName}"`;
    } else {
      const bottleDetails = bottleCount ? ` (${bottleCount} Five Gallon Bottles)` : "";
      const paymentDetails = (paymentType && String(paymentType).trim() !== "") ? ` [${String(paymentType).trim()}]` : "";
      notificationBody = `New Phone Order placed for "${customerName}"${bottleDetails}${paymentDetails} (Route: ${routeNo || "Assigned"}).`;
    }

    console.log("=======================================================");
    console.log(`🎯 [sendPhoneOrderNotificationBackend] TARGET MATCH SUMMARY:`);
    console.log(`👥 Staff matched: ${targetStaffIds.length} -> [${targetStaffIds.join(", ")}]`);
    console.log(`📱 Active FCM tokens: ${uniqueFcmTokens.length}`);
    console.log(`📝 Generated Title: "${notificationTitle}"`);
    console.log(`💬 Generated Body: "${notificationBody}"`);
    console.log("=======================================================");

    // 4. Send FCM Push Notification Directly ONCE
    let fcmResult = { successCount: 0, failureCount: 0 };
    if (uniqueFcmTokens.length > 0) {
      fcmResult = await sendFcmNotification({
        fcmTokens: uniqueFcmTokens,
        title: notificationTitle,
        body: notificationBody,
        notificationType: notifType,
        customDataMap: {
          screen: notifType === "TICKET" ? "PENDING_TASK_SCREEN" : "PHONE_ORDER_SCREEN",
          route_no: routeNo || "",
          customer_name: customerName,
          customer_id: customerId || "",
          callType: callType || (notifType === "PHONE_ORDER" ? "PHONE_ORDER" : ""),
          paymentType: paymentType || "",
        },
      });
    }

    // 5. Save NOTIFICATIONS Document in Firestore
    const notificationId = `NOTIF_${Date.now()}`;
    await db.collection("NOTIFICATIONS").doc(notificationId).set({
      NOTIFICATION_ID: notificationId,
      NOTIFICATION_TITLE: notificationTitle,
      NOTIFICATION_DESCRIPTION: notificationBody,
      NOTIFICATION_TYPE: notifType,
      NOTIFICATION_DATA: {
        screen: notifType === "TICKET" ? "PENDING_TASK_SCREEN" : "PHONE_ORDER_SCREEN",
        route_no: routeNo || "",
        customer_name: customerName,
        customer_id: customerId || "",
        callType: callType || (notifType === "PHONE_ORDER" ? "PHONE_ORDER" : ""),
        paymentType: paymentType || "",
      },
      NOTIFICATION_CUSTOMER_ID: customerId || "",
      NOTIFICATION_CUSTOMER_NAME: customerName,
      NOTIFICATION_JOB_ROLE: notificationJobRoles,
      NOTIFICATION_ROUTES: routeNo ? [routeNo] : [],
      NOTIFICATION_ROUTE_ID: routeId ? [routeId] : [],
      NOTIFICATION_ADDED_TIME: admin.firestore.FieldValue.serverTimestamp(),
      TARGET_STAFF_IDS: targetStaffIds,
      FCM_IDS: uniqueFcmTokens,
      STATUS: "ACTIVE",
      FCM_SENT: true,
      FCM_SENT_AT: admin.firestore.FieldValue.serverTimestamp(),
      docId: notificationId,
    });

    const durationMs = Date.now() - startTime;
    console.log("=======================================================");
    console.log(`✅ [sendPhoneOrderNotificationBackend] COMPLETED in ${durationMs}ms`);
    console.log(`🆔 Notification ID: ${notificationId}`);
    console.log(`🚀 FCM Sent: Success=${fcmResult.successCount}, Failures=${fcmResult.failureCount}`);
    console.log("=======================================================\n");

    return res.status(200).json({
      success: true,
      message: "Notification sent successfully",
      notificationId: notificationId,
      targetCount: uniqueFcmTokens.length,
      successCount: fcmResult.successCount,
    });
  } catch (error) {
    console.error("❌ Error in sendPhoneOrderNotificationBackend:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
}

module.exports = {
  sendFcmNotification,
  startNotificationListener,
  sendPhoneOrderNotificationBackend,
};
