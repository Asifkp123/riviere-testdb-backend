# Rivière Cloud Functions Backend

Production-ready Node.js REST API backend for the **Rivière Mineral Water** distribution management system. Deployed on **Google Cloud Run** and connected to a **Cloud Firestore** database (`riviere-a1ff4`).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20 |
| Framework | Express.js v5 |
| Database | Google Cloud Firestore (Firebase Admin SDK) |
| Deployment | Google Cloud Run (Docker container) |
| Auth | Service Account Key (`serviceAccountKey.json`) |

---

## Project Structure

```
riviere-cloud-functions-backend/
├── src/
│   ├── index.js                    # Express app entry point — registers all routes
│   ├── firebase.js                 # Firebase Admin SDK initialisation (singleton)
│   ├── stock-update.js             # POST /api/update-five-gallon-stock
│   └── today_delivery_overview.js  # GET  /api/today-delivery-overview
├── Dockerfile                      # Cloud Run container definition
├── package.json
└── serviceAccountKey.json          # ⚠️ NOT committed — required locally / via Secret Manager
```

---

## API Endpoints

### `GET /api/today-delivery-overview`

Returns a real-time delivery overview for a region on a given date range. Used by the admin dashboard to track completed, cancelled, and pending deliveries.

**Query Parameters**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `regionId` | `string` | ✅ | The Firestore region ID to filter data for |
| `startDate` | `string` | ✅ | Start of date range (ISO 8601, e.g. `2025-01-01`) |
| `endDate` | `string` | ✅ | End of date range (ISO 8601, e.g. `2025-01-01`) |

**Example Request**
```
GET /api/today-delivery-overview?regionId=REGION_001&startDate=2025-01-15&endDate=2025-01-15
```

**Response**
```json
{
  "success": true,
  "data": {
    "totalCustomersCount": 120,
    "completedCustomersCount": 95,
    "cancelledCustomersCount": 5,
    "totalBottlesCount": 240,
    "totalCompletedBottlesCount": 190,
    "totalCancelledBottlesCount": 10,
    "totalPhoneOrders": 18,
    "completedPhoneOrders": 15,
    "cancelledPhoneOrders": 2,
    "smCurrentPercent": 83.33,
    "buildingOverView": {
      "delivered": 40,
      "pending": 10,
      "cancelled": 2
    },
    "totalProgressItems": [120, 240, 18, 6],
    "cancelledProgressItems": [5, 10, 2, 0],
    "deliveredProgressItems": [95, 190, 15, 0],
    "pendingProgressItems": [20, 40, 1, 0]
  }
}
```

---

### `POST /api/update-five-gallon-stock`

Recalculates and updates the stock for a Sales Executive or Driver/Salesman route after a bill is created. Handles both 5-gallon bottle stock and all other product stocks. Also updates coupon stock and records a last-bill snapshot.

**Request Body (JSON)**

| Field | Type | Required | Description |
|---|---|---|---|
| `loginUserId` | `string` | ✅ | ID of the logged-in staff member |
| `billId` | `string` | ✅ | ID of the bill that triggered the update |
| `routeIdList` | `string[]` | ✅ (Salesman/Driver) | List of route document IDs; first element used as `docId` |
| `route` | `string` | ✅ (Salesman/Driver) | Route name/number used as query filter |
| `loginJobRole` | `string` | ✅ | Job role — `"Salesman"`, `"Driver"`, or any Sales Executive role |
| `regionId` | `string` | ✅ | Region ID to scope all Firestore queries |
| `freshCoolerProductId` | `string` | ✅ | Product ID for the fresh cooler (used in coupon-cooler logic) |

**Example Request**
```json
{
  "loginUserId": "STAFF_XYZ",
  "billId": "BILL_20250115_001",
  "routeIdList": ["ROUTE_DOC_001"],
  "route": "Route A",
  "loginJobRole": "Salesman",
  "regionId": "REGION_001",
  "freshCoolerProductId": "PRODUCT_COOLER_01"
}
```

**Response**
```json
{
  "success": true,
  "message": "Stock updated successfully."
}
```

**Internal Logic Overview**

1. Determines user type (`isSalesman` = `Salesman` or `Driver`) to resolve query filters.
2. Executes **13 Firestore reads in parallel** (via `Promise.all`):
   - Stock document, loaded/unloaded/sent transfers, bill docs, coupon transfers, coupon bills, filled damage docs, empty damage docs, and 4 aggregate sum reads for bill quantities.
3. Processes all transfer docs to compute actual stock on hand.
4. Extracts aggregate sums for: `FILLED_FIVE_GALLON_BOTTLE`, `RETURN_BOTTLES`, `FOC_BOTTLES`, `M_FOC_BOTTLES`, filled damage, and empty damage.
5. Runs final stock formulas.
6. Processes bill products and coupon-cooler logic.
7. Commits a **Firestore batch write** updating:
   - Filled 5-gallon bottle stock
   - Empty 5-gallon bottle stock
   - All other product stocks
   - Coupon stocks
8. Runs `lastBillStockUpdate` (writes to `BILLS/{billId}`) in parallel with the batch commit.

---

## Firestore Collections Used

| Collection | Purpose |
|---|---|
| `STOCKS` | Per-staff or per-route stock document and sub-collection `/PRODUCTS` |
| `STOCK_TRANSFER` | Records of loaded, unloaded, sent, and coupon transfers |
| `MARK_DAMAGE` | Damage records for filled and empty 5-gallon bottles |
| `BILLS` | Customer bill records (products, coupon data, status) |
| `CUSTOMERS` | Customer master list with delivery schedule and products |
| `PHONE_ORDERS` | Phone order records with status tracking |
| `LAST_BILL_STOCK` | Snapshot of stock at time of last bill (sub-collection `/PRODUCTS_STOCK`) |

---

## Local Development

### Prerequisites

- Node.js 20+
- A valid `serviceAccountKey.json` placed at the project root (Firestore project: `riviere-a1ff4`)

### Setup

```bash
# Install dependencies
npm install

# Start the development server (with nodemon auto-reload)
npx nodemon src/index.js

# Or start normally
npm start
```

The server will start on `http://localhost:8080`.

---

## Docker / Cloud Run Deployment

### Build and run locally with Docker

```bash
docker build -t riviere-backend .
docker run -p 8080:8080 riviere-backend
```

### Deploy to Google Cloud Run

```bash
# Authenticate
gcloud auth login

# Set the project
gcloud config set project <YOUR_GCP_PROJECT_ID>

# Build and push image via Cloud Build, then deploy
gcloud run deploy riviere-cloud-functions-backend `
  --source . `
  --region us-central1 `
  --platform managed `
  --allow-unauthenticated `
  --project nepoliclub-9b81f
```

> ⚠️ **Important:** Do not commit `serviceAccountKey.json` to version control. Use [Google Secret Manager](https://cloud.google.com/secret-manager) or mount it as a Cloud Run secret.

---

## Environment

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | Port the Express server listens on |

---

## Author

**Spinecodes** — Built for Rivière Mineral Water distribution operations.
