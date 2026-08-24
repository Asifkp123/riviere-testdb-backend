const admin = require("firebase-admin");
const serviceAccount = require("../serviceAccountKey.json");

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId: "riviere-a1ff4",
    });
}

const db = admin.firestore();
try {
  db.settings({ preferRest: true, ignoreUndefinedProperties: true });
} catch (e) {
  // Settings already initialized
}

module.exports = admin;        // keeps all existing files working
module.exports.db = db;  
