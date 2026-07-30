const admin = require("../firebase");

/**
 * Sends FCM Multicast Push Notifications to target FCM tokens
 */
async function sendFcmNotification({ fcmTokens, title, body, notificationType, customDataMap }) {
  if (!fcmTokens || !Array.isArray(fcmTokens) || fcmTokens.length === 0) {
    console.log("⚠️ No FCM tokens provided.");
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

  // 4. Construct FCM Multicast Message Object
  const message = {
    tokens: fcmTokens,
    notification: {
      title: title || "New Notification",
      body: body || "",
    },
    data: fcmDataPayload,
    android: {
      priority: "high",
    },
    apns: {
      payload: {
        aps: {
          "content-available": 1,
        },
      },
    },
  };

  try {
    const response = await admin.messaging().sendEachForMulticast(message);
    console.log(`✅ FCM Push Sent (${notificationType}). Success: ${response.successCount}, Failures: ${response.failureCount}`);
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
 * Queries Customer and Staff details, writes to NOTIFICATIONS collection, and triggers FCM.
 */
async function sendPhoneOrderNotificationBackend(req, res) {
  try {
    const { customerId, routeId, routeNo } = req.body;

    if (!customerId || !routeNo) {
      return res.status(400).json({ success: false, message: "customerId and routeNo are required" });
    }

    const db = admin.firestore();

    // 1. Fetch Customer Name
    let customerName = "Customer";
    const customerDoc = await db.collection("CUSTOMER_DETAILS").doc(customerId).get();
    if (customerDoc.exists) {
      customerName = customerDoc.data().NAME || customerDoc.data().CUSTOMER_NAME || "Customer";
    }

    // 2. Query STAFF_DETAILS for Drivers and Salesmen on this Route
    const staffQuery = await db.collection("STAFF_DETAILS")
      .where("STAFF_JOB_ROLE", "in", ["Driver", "Salesman"])
      .where("STATUS", "==", "ACTIVE")
      .get();

    const targetStaffIds = [];
    const targetFcmTokens = [];

    staffQuery.docs.forEach((doc) => {
      const staff = doc.data();
      const routes = staff.STAFF_ROUTE || [];
      const routeIds = staff.STAFF_ROUTE_ID || [];

      if (routes.includes(routeNo) || routeIds.includes(routeId)) {
        targetStaffIds.push(doc.id);
        if (staff.FCM_ID && staff.FCM_ID.trim() !== "") {
          targetFcmTokens.push(staff.FCM_ID.trim());
        }
      }
    });

    // 3. Create NOTIFICATIONS Document in Firestore
    const notificationId = `NOTIF_${Date.now()}`;
    await db.collection("NOTIFICATIONS").doc(notificationId).set({
      NOTIFICATION_ID: notificationId,
      NOTIFICATION_TITLE: "New Phone Order Placed",
      NOTIFICATION_DESCRIPTION: `New phone order placed for customer ${customerName}`,
      NOTIFICATION_TYPE: "PHONE_ORDER",
      NOTIFICATION_DATA: {
        screen: "PHONE_ORDER_SCREEN",
        route_no: routeNo,
        customer_name: customerName,
        customer_id: customerId,
      },
      NOTIFICATION_CUSTOMER_ID: customerId,
      NOTIFICATION_CUSTOMER_NAME: customerName,
      NOTIFICATION_JOB_ROLE: ["Driver", "Salesman"],
      NOTIFICATION_ROUTES: [routeNo],
      NOTIFICATION_ROUTE_ID: [routeId],
      NOTIFICATION_ADDED_TIME: admin.firestore.FieldValue.serverTimestamp(),
      TARGET_STAFF_IDS: targetStaffIds,
      FCM_IDS: targetFcmTokens,
      STATUS: "ACTIVE",
      FCM_SENT: false,
      docId: notificationId,
    });

    console.log(`✅ Backend Notification created: ${notificationId} for customer ${customerName}`);

    return res.status(200).json({
      success: true,
      message: "Notification created successfully",
      notificationId: notificationId,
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
