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
            const title = docData.NOTIFICATION_TITLE || "New Phone Order Placed";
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
 * Path A: If selectedStaffIds array has items -> Sends to all selected Sales Executives / Sales Managers.
 * Path B: If selectedStaffIds is empty -> Sends to Driver & Salesman on routeNo.
 */
/**
 * Backend implementation of sendPhoneOrderNotificationToDriverAndSalesman
 */
async function sendPhoneOrderNotificationBackend(req, res) {
  try {
    const { customerId, routeId, routeNo, selectedStaffIds, assignedByName } = req.body;

    // 🔍 Debug Logs
    console.log("📩 [backend] Incoming send-phone-order payload:", {
      customerId,
      routeId,
      routeNo,
      selectedStaffIds,
      assignedByName,
    });

    if (!customerId) {
      return res.status(400).json({ success: false, message: "customerId is required" });
    }

    const db = admin.firestore();

    // 1. Fetch Customer Name
    let customerName = "Customer";
    const customerDoc = await db.collection("CUSTOMER_DETAILS").doc(customerId).get();
    if (customerDoc.exists) {
      customerName = customerDoc.data().NAME || customerDoc.data().CUSTOMER_NAME || "Customer";
    }

    const targetStaffIds = [];
    const targetFcmTokens = [];
    let notificationJobRoles = [];

    const staffIdList = Array.isArray(selectedStaffIds) ? selectedStaffIds.filter((id) => id && String(id).trim() !== "") : [];

    // 2. Branching: Multiple Selected Staff (Sales Executives / Sales Managers) VS. Route (Driver & Salesman)
    if (staffIdList.length > 0) {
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
    } else {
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

    const notificationTitle = "New Phone Order Placed";
    let notificationBody = `New phone order placed for customer ${customerName}`;

    if (assignedByName && String(assignedByName).trim() !== "") {
      notificationBody = `Sales Manager ${assignedByName} assigned this phone order task for customer ${customerName}`;
    }

    // 🔍 Print generated notification message body to terminal
    console.log(`📝 [backend] Generated Notification Body: "${notificationBody}"`);

    // 3. Send FCM Push Notification Directly ONCE
    let fcmResult = { successCount: 0, failureCount: 0 };
    if (uniqueFcmTokens.length > 0) {
      fcmResult = await sendFcmNotification({
        fcmTokens: uniqueFcmTokens,
        title: notificationTitle,
        body: notificationBody,
        notificationType: "PHONE_ORDER",
        customDataMap: {
          screen: "PHONE_ORDER_SCREEN",
          route_no: routeNo || "",
          customer_name: customerName,
          customer_id: customerId,
        },
      });
    }

    // 4. Save NOTIFICATIONS Document in Firestore
    const notificationId = `NOTIF_${Date.now()}`;
    await db.collection("NOTIFICATIONS").doc(notificationId).set({
      NOTIFICATION_ID: notificationId,
      NOTIFICATION_TITLE: notificationTitle,
      NOTIFICATION_DESCRIPTION: notificationBody,
      NOTIFICATION_TYPE: "PHONE_ORDER",
      NOTIFICATION_DATA: {
        screen: "PHONE_ORDER_SCREEN",
        route_no: routeNo || "",
        customer_name: customerName,
        customer_id: customerId,
      },
      NOTIFICATION_CUSTOMER_ID: customerId,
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
