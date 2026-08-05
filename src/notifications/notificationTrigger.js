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
 * Backend implementation of sendPhoneOrderNotificationToDriverAndSalesman
 * Handles Phone Orders, Ticket Creation/Assignment, Location Shift, and Other Calls
 */
async function sendPhoneOrderNotificationBackend(req, res) {
  try {
    const {
      customerId,
      routeId,
      routeNo,
      selectedStaffIds,
      targetRole,
      assignedByName,
      notificationTitle: reqTitle,
      notificationType: reqType,
      mainIssue,
      subIssue,
      bottleCount,
      deliveryDate,
      callType,
    } = req.body;

    console.log("📩 [backend] Incoming notification payload:", {
      customerId,
      routeId,
      routeNo,
      selectedStaffIds,
      targetRole,
      assignedByName,
      reqTitle,
      reqType,
      callType,
    });

    if (!customerId && (!selectedStaffIds || selectedStaffIds.length === 0) && !routeNo) {
      return res.status(400).json({ success: false, message: "customerId or routeNo or selectedStaffIds is required" });
    }

    const db = admin.firestore();

    // 1. Fetch Customer Name
    let customerName = req.body.customerName || req.body.customer_name || "";
    if ((!customerName || customerName.trim() === "" || customerName.trim() === "Customer") && customerId) {
      const custDoc = await db.collection("CUSTOMERS").doc(customerId).get();
      if (custDoc.exists) {
        const cData = custDoc.data();
        customerName = cData.CUSTOMER_NAME || cData.NAME || cData.CUSTOMER_CARE_NAME || "Customer";
      } else {
        const detailDoc = await db.collection("CUSTOMER_DETAILS").doc(customerId).get();
        if (detailDoc.exists) {
          const dData = detailDoc.data();
          customerName = dData.NAME || dData.CUSTOMER_NAME || "Customer";
        }
      }
    }
    if (!customerName) customerName = "Customer";

    const targetStaffIds = [];
    const targetFcmTokens = [];
    let notificationJobRoles = [];

    const staffIdList = Array.isArray(selectedStaffIds) ? selectedStaffIds.filter((id) => id && String(id).trim() !== "") : [];

    // 2. Target Resolution Logic
    if (staffIdList.length > 0) {
      // 🎯 Selected Staff (Sales Managers / Sales Executives)
      notificationJobRoles = ["Sales Executive", "Sales Manager"];

      for (const staffId of staffIdList) {
        const cleanId = String(staffId).trim();
        const staffDoc = await db.collection("STAFF_DETAILS").doc(cleanId).get();
        if (staffDoc.exists) {
          const staff = staffDoc.data();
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
      // 🎯 Sales Executives assigned to Route
      notificationJobRoles = ["Sales Executive"];

      const staffQuery = await db.collection("STAFF_DETAILS")
        .where("STAFF_JOB_ROLE", "in", ["Sales Executive", "SalesExecutive", "SALES EXECUTIVE"])
        .where("STATUS", "==", "ACTIVE")
        .get();

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
        const routes = staff.STAFF_ROUTE || [];
        const routeIds = staff.STAFF_ROUTE_ID || [];

        const matchesRoute = routes.includes(routeNo) || routeIds.includes(routeId);
        if (matchesRoute) {
          if (!targetStaffIds.includes(doc.id)) {
            targetStaffIds.push(doc.id);
          }
          if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
            targetFcmTokens.push(String(staff.FCM_ID).trim());
          }
        }
      });
    } else if (targetRole === "Sales Manager" || targetRole === "SALES_MANAGER") {
      // 🎯 Sales Managers assigned to Region
      notificationJobRoles = ["Sales Manager"];

      const staffQuery = await db.collection("STAFF_DETAILS")
        .where("STAFF_JOB_ROLE", "in", ["Sales Manager", "SalesManager", "SALES MANAGER"])
        .where("STATUS", "==", "ACTIVE")
        .get();

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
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
      });
    } else {
      // 🚚 Drivers and Salesmen assigned to Route
      notificationJobRoles = ["Driver", "Salesman"];

      const staffQuery = await db.collection("STAFF_DETAILS")
        .where("STAFF_JOB_ROLE", "in", ["Driver", "Salesman"])
        .where("STATUS", "==", "ACTIVE")
        .get();

      staffQuery.docs.forEach((doc) => {
        const staff = doc.data();
        const routes = staff.STAFF_ROUTE || [];
        const routeIds = staff.STAFF_ROUTE_ID || [];

        const matchesRoute = routes.includes(routeNo) || routeIds.includes(routeId);
        if (matchesRoute) {
          if (!targetStaffIds.includes(doc.id)) {
            targetStaffIds.push(doc.id);
          }
          if (staff.FCM_ID && String(staff.FCM_ID).trim() !== "" && !targetFcmTokens.includes(String(staff.FCM_ID).trim())) {
            targetFcmTokens.push(String(staff.FCM_ID).trim());
          }
        }
      });
    }

    const uniqueFcmTokens = Array.from(new Set(targetFcmTokens.map((t) => t.trim())));

    // 3. Notification Title & Body Formatting
    const isComplaint =
      reqType === "COMPLAINT" ||
      (reqTitle && reqTitle.toLowerCase().includes("complaint")) ||
      (req.body.notificationTitle && req.body.notificationTitle.toLowerCase().includes("complaint"));

    const isNewConnection =
      reqType === "NEW_CONNECTION" ||
      reqType === "NEW CONNECTION" ||
      reqType === "NEW CUSTOMER" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("CONNECTION")) ||
      (reqTitle && reqTitle.toLowerCase().includes("connection")) ||
      (mainIssue && mainIssue.toLowerCase().includes("connection"));

    const isProductReturn =
      reqType === "PRODUCT RETURN" ||
      reqType === "PRODUCT_RETURN" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("RETURN")) ||
      (reqTitle && reqTitle.toLowerCase().includes("return")) ||
      (mainIssue && mainIssue.toLowerCase().includes("return"));

    const isServiceRequest =
      reqType === "SERVICE_REQUEST" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("SERVICE")) ||
      (reqTitle && reqTitle.toLowerCase().includes("service")) ||
      (mainIssue && mainIssue.toLowerCase().includes("service"));

    const isShiftLocation =
      reqType === "SHIFT_LOCATION" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("SHIFT")) ||
      (reqTitle && reqTitle.toLowerCase().includes("shift")) ||
      (mainIssue && mainIssue.toLowerCase().includes("shift"));

    const isOtherCall =
      reqType === "OTHERCALL" ||
      reqType === "OTHER_CALL" ||
      (req.body.callType && req.body.callType.toUpperCase().includes("OTHER")) ||
      (reqTitle && reqTitle.toLowerCase().includes("other"));

    const isTicket =
      reqType === "TICKET" ||
      (reqTitle && reqTitle.toLowerCase().includes("ticket")) ||
      isShiftLocation ||
      isServiceRequest ||
      isProductReturn ||
      isNewConnection ||
      isOtherCall ||
      isComplaint;

    const notificationTitle =
      reqTitle ||
      (isComplaint
        ? "New Complaint Registered"
        : isOtherCall
        ? "Other Call Request"
        : isNewConnection
        ? "New Connection Request"
        : isProductReturn
        ? "Product Return Request"
        : isServiceRequest
        ? (assignedByName ? "Service Request Assigned" : "New Service Request")
        : isShiftLocation
        ? "Location Shift Assigned"
        : isTicket
        ? "New Ticket Raised"
        : "New Phone Order Placed");

    const notifType = reqType || (isTicket ? "TICKET" : "PHONE_ORDER");

    let notificationBody = "";

    if (isComplaint) {
      const issueStr = mainIssue && mainIssue !== "COMPLAINT" && mainIssue !== "TICKET" ? ` (${mainIssue})` : "";
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} registered complaint for customer ${customerName}${issueStr}`;
      } else {
        notificationBody = `New complaint registered for customer ${customerName}${issueStr}`;
      }
    } else if (isOtherCall) {
      const issueStr = mainIssue && mainIssue !== "OTHERCALL" && mainIssue !== "OTHER_CALL" ? ` (${mainIssue})` : "";
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned Other Call task for customer ${customerName}${issueStr}`;
      } else {
        notificationBody = `New Other Call request created for customer ${customerName}${issueStr}`;
      }
    } else if (isNewConnection) {
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned New Connection task for customer ${customerName}`;
      } else {
        notificationBody = `New connection request created for customer ${customerName}`;
      }
    } else if (isProductReturn) {
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned Product Return task for customer ${customerName}`;
      } else {
        notificationBody = `Product return request submitted for customer ${customerName}`;
      }
    } else if (isServiceRequest) {
      const issueStr = mainIssue && mainIssue !== "SERVICE_REQUEST" && mainIssue !== "SERVICE REQUEST" ? ` (${mainIssue})` : "";
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned Service Request task for customer ${customerName}${issueStr}`;
      } else {
        notificationBody = `New service request created for customer ${customerName}${issueStr}`;
      }
    } else if (isShiftLocation) {
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned Location Shift task for customer ${customerName}`;
      } else {
        notificationBody = `New location shift request for customer ${customerName}`;
      }
    } else if (isTicket) {
      const issueStr = mainIssue && mainIssue !== "TICKET" ? ` (${mainIssue})` : "";
      if (assignedByName && String(assignedByName).trim() !== "") {
        notificationBody = `${assignedByName} assigned ticket for customer ${customerName}${issueStr}`;
      } else {
        notificationBody = `New ticket raised for customer ${customerName}${issueStr}`;
      }
    } else {
      if (assignedByName && String(assignedByName).trim() !== "") {
        const typeStr = req.body.callType ? ` ${req.body.callType}` : "";
        notificationBody = `${assignedByName} assigned${typeStr} task for customer ${customerName}`;
      } else {
        const detailsList = [];
        if (routeNo) detailsList.push(`Route: ${routeNo}`);
        if (bottleCount) detailsList.push(`Qty: ${bottleCount} Bottles`);
        if (deliveryDate) detailsList.push(`Date: ${deliveryDate}`);
        const detailsStr = detailsList.length > 0 ? ` (${detailsList.join(", ")})` : "";
        notificationBody = `New phone order placed for customer ${customerName}${detailsStr}`;
      }
    }

    console.log(`📝 [backend] Generated Notification Body: "${notificationBody}"`);

    // 4. Send FCM Push Notification Directly ONCE
    let fcmResult = { successCount: 0, failureCount: 0 };
    if (uniqueFcmTokens.length > 0) {
      fcmResult = await sendFcmNotification({
        fcmTokens: uniqueFcmTokens,
        title: notificationTitle,
        body: notificationBody,
        notificationType: notifType,
        customDataMap: {
          screen: "PHONE_ORDER_SCREEN",
          route_no: routeNo || "",
          customer_name: customerName,
          customer_id: customerId || "",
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
        screen: "PHONE_ORDER_SCREEN",
        route_no: routeNo || "",
        customer_name: customerName,
        customer_id: customerId || "",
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

    console.log(
      `✅ Backend Notification created: ${notificationId} for customer ${customerName} (Sent to ${fcmResult.successCount} tokens)`
    );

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
