const fs = require("fs");
const path = require("path");
const admin = require("firebase-admin");

const projectId = process.env.FIREBASE_PROJECT_ID || "riviere-a1ff4";
const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
    ? path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
    : path.resolve(__dirname, "..", "serviceAccountKey.json");

if (!admin.apps.length) {
    const credential = fs.existsSync(keyPath)
        ? admin.credential.cert(require(keyPath))
        : admin.credential.applicationDefault();

    admin.initializeApp({
        credential,
        projectId,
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
