

const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

// ================================================================
// SECTION 1: CONFIG  (ഇവിടെ മാത്രം മാറ്റിയാൽ മതി)
// ================================================================
const CONFIG = {
  // Collection name
  COLLECTION_NAME: process.env.COLLECTION_NAME || 'CUSTOMERS',

  // 🔹 ഒരു പ്രത്യേക Region മാത്രം ചെയ്യണമെങ്കിൽ പേര് ഇവിടെ കൊടുക്കുക:
  // ഉദാഹരണത്തിന്: 'Test Region'
  // എല്ലാ Region-ഉം ഒരുമിച്ച് ചെയ്യണമെങ്കിൽ null കൊടുക്കുക: null
  TARGET_REGION: 
"SHARJAH - AJMAN",

  // true  = ഒന്നും write ചെയ്യില്ല, എന്ത് മാറും എന്ന് log മാത്രം
  // false = real update
  DRY_RUN: false,

  // Firestore batch limit 500 ആണ്, അതുകൊണ്ട് 500 വെച്ചു
  PAGE_SIZE: 500,

  // commit fail ആയാൽ എത്ര തവണ retry
  MAX_RETRIES: 3,

  // service account key file
  SERVICE_ACCOUNT_PATH:
    process.env.SERVICE_ACCOUNT_PATH || path.join(__dirname, 'serviceAccountKey.json'),

  // മാറ്റേണ്ട fields
  FIELDS: [
    'CUSTOMER_PHONE',
    'CUSTOMER_PHONE_NUMBERS',
    'WHATSAPP_NUMBER',
    'CUSTOMER_WHATSAPP_NUMBERS'
  ],
};

const MODE = CONFIG.DRY_RUN ? 'DRYRUN' : 'LIVE';
const REGION_TAG = CONFIG.TARGET_REGION
  ? `_${CONFIG.TARGET_REGION.replace(/[^a-zA-Z0-9]/g, '_')}`
  : '_ALL';

const CHECKPOINT_FILE = path.join(__dirname, `phoneloop_checkpoint_${MODE}${REGION_TAG}.json`);
const BACKUP_FILE = path.join(__dirname, `phoneloop_backup_${MODE}${REGION_TAG}.jsonl`);
const FAILED_FILE = path.join(__dirname, `phoneloop_failed_docs_${MODE}${REGION_TAG}.jsonl`);

// ================================================================
// SECTION 2: LOG HELPERS (console-ൽ live ആയി കാണാൻ)
// ================================================================
const ts = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (msg) => console.log(`[${ts()}] ${msg}`);
const warn = (msg) => console.warn(`[${ts()}] ⚠️  ${msg}`);
const errlog = (msg) => console.error(`[${ts()}] ❌ ${msg}`);

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${m}m ${s % 60}s`;
}

// ================================================================
// SECTION 3: FIREBASE INIT
// ================================================================
function initFirebase() {
  if (admin.apps.length) return admin.firestore();

  if (fs.existsSync(CONFIG.SERVICE_ACCOUNT_PATH)) {
    const serviceAccount = require(CONFIG.SERVICE_ACCOUNT_PATH);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    log(`Firebase connected using service account file`);
  } else {
    admin.initializeApp({ credential: admin.credential.applicationDefault() });
    log(`Firebase connected using default credentials (server environment)`);
  }
  return admin.firestore();
}

// ================================================================
// SECTION 4: CORE LOGIC - ആദ്യത്തെ "0" മാത്രം remove
// ================================================================

function stripLeadingZero(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 1 && trimmed.startsWith('0')) {
      return trimmed.slice(1); // 078878 -> 78878
    }
  }
  return value;
}

function processFieldValue(fieldValue) {
  if (Array.isArray(fieldValue)) {
    let changed = false;
    const newArr = fieldValue.map((item) => {
      const updated = stripLeadingZero(item);
      if (updated !== item) changed = true;
      return updated;
    });
    return { changed, newValue: newArr };
  }

  if (typeof fieldValue === 'string') {
    const updated = stripLeadingZero(fieldValue);
    return { changed: updated !== fieldValue, newValue: updated };
  }

  return { changed: false, newValue: fieldValue };
}

function buildUpdateForDoc(data) {
  const payload = {};
  const before = {};

  for (const field of CONFIG.FIELDS) {
    if (!(field in data)) continue;
    const { changed, newValue } = processFieldValue(data[field]);
    if (changed) {
      payload[field] = newValue;
      before[field] = data[field];
    }
  }

  const hasChange = Object.keys(payload).length > 0;
  return { hasChange, payload, before };
}

// ================================================================
// SECTION 5: CHECKPOINT (നിന്നുപോയാൽ resume ചെയ്യാൻ)
// ================================================================
function loadCheckpoint() {
  try {
    if (fs.existsSync(CHECKPOINT_FILE)) {
      const cp = JSON.parse(fs.readFileSync(CHECKPOINT_FILE, 'utf8'));
      log(`Checkpoint found -> resuming after doc "${cp.lastDocId}" (scanned so far: ${cp.scanned})`);
      return cp;
    }
  } catch (e) {
    warn(`Checkpoint read failed, starting from beginning: ${e.message}`);
  }
  return { lastDocId: null, scanned: 0, changedDocs: 0, written: 0, failed: 0 };
}

function saveCheckpoint(cp) {
  try {
    fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
  } catch (e) {
    warn(`Checkpoint save failed: ${e.message}`);
  }
}

// ================================================================
// SECTION 6: BATCH COMMIT (retry സഹിതം)
// ================================================================
async function commitWithRetry(db, updates) {
  for (let attempt = 1; attempt <= CONFIG.MAX_RETRIES; attempt++) {
    try {
      const batch = db.batch();
      for (const u of updates) {
        batch.set(u.ref, u.payload, { merge: true });
      }
      await batch.commit();
      return true;
    } catch (e) {
      warn(`Batch commit failed (attempt ${attempt}/${CONFIG.MAX_RETRIES}): ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  return false;
}

// ================================================================
// SECTION 7: MAIN LOOP
// ================================================================
async function runCustomerPhoneLoop() {
  const startTime = Date.now();
  const db = initFirebase();
  const colRef = db.collection(CONFIG.COLLECTION_NAME);

  log('==================================================');
  log(`CustomerPhoneLoop START | mode = ${MODE}`);
  log(`Collection = ${CONFIG.COLLECTION_NAME}`);
  if (CONFIG.TARGET_REGION) {
    log(`🎯 Target Region Filter = "${CONFIG.TARGET_REGION}"`);
  } else {
    log(`🌐 Target = ALL REGIONS`);
  }
  log(`Fields = ${CONFIG.FIELDS.join(', ')}`);
  if (CONFIG.DRY_RUN) {
    log('DRY_RUN = true -> ഒന്നും database-ൽ write ചെയ്യില്ല.');
  } else {
    warn('LIVE MODE -> database-ൽ real ആയി update ചെയ്യും!');
  }
  log('==================================================');

  // ആകെ എത്ര docs എന്ന് അറിയാൻ
  let totalDocs = null;
  try {
    let countQuery = colRef;
    if (CONFIG.TARGET_REGION) {
      countQuery = countQuery.where('REGION', '==', CONFIG.TARGET_REGION);
    }
    const snap = await countQuery.count().get();
    totalDocs = snap.data().count;
    log(`Total documents ${CONFIG.TARGET_REGION ? `in "${CONFIG.TARGET_REGION}"` : 'in collection'}: ${totalDocs}`);
  } catch (e) {
    warn(`Total count കിട്ടിയില്ല (progress % കാണിക്കില്ല): ${e.message}`);
  }

  const cp = loadCheckpoint();
  let pageNo = 0;

  while (true) {
    pageNo++;

    // Query build ചെയ്യുക
    let query = colRef;
    if (CONFIG.TARGET_REGION) {
      query = query.where('REGION', '==', CONFIG.TARGET_REGION);
    }
    query = query.orderBy(admin.firestore.FieldPath.documentId()).limit(CONFIG.PAGE_SIZE);

    if (cp.lastDocId) query = query.startAfter(cp.lastDocId);

    let snapshot;
    try {
      snapshot = await query.get();
    } catch (e) {
      errlog(`Page ${pageNo} read failed: ${e.message}. 5 sec കഴിഞ്ഞ് retry...`);
      await new Promise((r) => setTimeout(r, 5000));
      pageNo--;
      continue;
    }

    if (snapshot.empty) {
      log('എല്ലാ documents-ഉം വായിച്ചു കഴിഞ്ഞു. Loop finished.');
      break;
    }

    const updates = [];
    const backupLines = [];

    for (const doc of snapshot.docs) {
      const { hasChange, payload, before } = buildUpdateForDoc(doc.data());
      if (hasChange) {
        updates.push({ ref: doc.ref, payload });
        backupLines.push(JSON.stringify({ id: doc.id, before, after: payload }));
      }
    }

    // Sample log
    if (pageNo === 1 && updates.length > 0) {
      log('--- SAMPLE (first page-ലെ ആദ്യ 3 changes) ---');
      updates.slice(0, 3).forEach((u, i) => {
        log(`  ${i + 1}) doc ${u.ref.id} -> ${JSON.stringify(JSON.parse(backupLines[i]).before)}  =>  ${JSON.stringify(u.payload)}`);
      });
      log('------------------------------------------------');
    }

    // Write (DRY_RUN അല്ലെങ്കിൽ മാത്രം)
    if (updates.length > 0 && !CONFIG.DRY_RUN) {
      fs.appendFileSync(BACKUP_FILE, backupLines.join('\n') + '\n');

      const ok = await commitWithRetry(db, updates);
      if (ok) {
        cp.written += updates.length;
      } else {
        cp.failed += updates.length;
        errlog(`Page ${pageNo}: ${updates.length} docs write ചെയ്യാൻ പറ്റിയില്ല -> ${FAILED_FILE}`);
        fs.appendFileSync(FAILED_FILE, updates.map((u) => JSON.stringify({ id: u.ref.id })).join('\n') + '\n');
      }
    }

    // Counters + checkpoint
    cp.scanned += snapshot.size;
    cp.changedDocs += updates.length;
    cp.lastDocId = snapshot.docs[snapshot.docs.length - 1].id;
    saveCheckpoint(cp);

    // Live progress log
    const elapsed = Date.now() - startTime;
    const speed = cp.scanned / Math.max(elapsed / 1000, 1);
    let progressText = `scanned=${cp.scanned}`;
    if (totalDocs) {
      const pct = ((cp.scanned / totalDocs) * 100).toFixed(2);
      const remaining = Math.max(totalDocs - cp.scanned, 0);
      const etaMs = (remaining / Math.max(speed, 1)) * 1000;
      progressText += `/${totalDocs} (${pct}%) | ETA ${fmtDuration(etaMs)}`;
    }
    log(
      `Page ${pageNo} done | ${progressText} | ഈ page-ൽ മാറ്റം=${updates.length} | ` +
        `ആകെ മാറ്റം=${cp.changedDocs} | written=${cp.written} | failed=${cp.failed} | ${speed.toFixed(0)} docs/sec`
    );

    await new Promise((r) => setTimeout(r, 0));
  }

  // FINAL SUMMARY
  log('==================================================');
  log(`FINISHED | mode = ${MODE}`);
  if (CONFIG.TARGET_REGION) log(`Region                 : ${CONFIG.TARGET_REGION}`);
  log(`Total scanned          : ${cp.scanned}`);
  log(`Docs needing change    : ${cp.changedDocs}`);
  log(`Docs actually written  : ${cp.written}`);
  log(`Docs failed            : ${cp.failed}`);
  log(`Time taken             : ${fmtDuration(Date.now() - startTime)}`);
  if (!CONFIG.DRY_RUN) log(`Backup of old values   : ${BACKUP_FILE}`);
  if (cp.failed > 0) warn(`Failed doc ids: ${FAILED_FILE}`);
  log('==================================================');

  return cp;
}

// ================================================================
// SECTION 8: START
// ================================================================
module.exports = { runCustomerPhoneLoop, stripLeadingZero, processFieldValue };

if (require.main === module) {
  runCustomerPhoneLoop()
    .then(() => process.exit(0))
    .catch((e) => {
      errlog(`FATAL ERROR: ${e.stack || e.message}`);
      process.exit(1);
    });
}