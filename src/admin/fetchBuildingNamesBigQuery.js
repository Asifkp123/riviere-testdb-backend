const { BigQuery } = require("@google-cloud/bigquery");
const path = require("path");
const fs = require("fs");

let bigquery;
try {
  const keyFilePath = path.join(__dirname, "../../serviceAccountKey.json");
  const options = {
    projectId: process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4",
  };
  if (fs.existsSync(keyFilePath)) {
    options.keyFilename = keyFilePath;
  }
  bigquery = new BigQuery(options);
} catch (err) {
  console.error("Error initializing BigQuery client in fetchBuildingNamesBigQuery:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";

function parseDouble(value) {
  if (value === null || value === undefined) return 0.0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0.0;
}

/**
 * Endpoint handler to fetch building names via BigQuery.
 * Avoids reading high volume of documents from Firestore BUILDINGS collection.
 */
async function fetchBuildingNamesBigQuery(req, res) {
  try {
    const region = (req.query.region || req.body?.region || "").trim();
    const route = (req.query.route || req.body?.route || "").trim();
    const location = (req.query.location || req.body?.location || "").trim();

    let filterByRoute = true;
    if (req.query.filterByRoute !== undefined) {
      filterByRoute = req.query.filterByRoute === "true" || req.query.filterByRoute === true;
    } else if (req.body?.filterByRoute !== undefined) {
      filterByRoute = req.body.filterByRoute === "true" || req.body.filterByRoute === true;
    }

    if (!bigquery) {
      try {
        const { bigquery: sharedBigQuery } = require("../bigquery");
        bigquery = sharedBigQuery;
      } catch (err) {
        console.error("Failed to load shared bigquery:", err);
      }
    }

    if (!bigquery) {
      return res.status(500).json({
        success: false,
        message: "BigQuery client not initialized",
      });
    }

    const tableRef = `\`${BQ_PROJECT}.BUILDINGS.BUILDINGS_raw_changelog\``;

    const sqlQuery = `
      WITH latest_buildings AS (
        SELECT
          document_id,
          data,
          operation,
          timestamp,
          ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY timestamp DESC) as rn
        FROM ${tableRef}
      )
      SELECT
        document_id,
        JSON_VALUE(data, '$.BUILDING_ID') AS BUILDING_ID,
        JSON_VALUE(data, '$.BUILDING_NAME') AS BUILDING_NAME,
        JSON_VALUE(data, '$.BUILDING_NUMBER') AS BUILDING_NUMBER,
        JSON_VALUE(data, '$.ROUTE_NUMBER') AS ROUTE_NUMBER,
        JSON_VALUE(data, '$.BUILDING_LOCATION') AS BUILDING_LOCATION,
        JSON_VALUE(data, '$.LOCATION') AS LOCATION,
        JSON_QUERY(data, '$.DELIVERY_DAY') AS DELIVERY_DAY_JSON,
        JSON_VALUE(data, '$.DELIVERY_DAY') AS DELIVERY_DAY_VAL,
        JSON_VALUE(data, '$.REGION') AS REGION,
        JSON_VALUE(data, '$.REGION_ID') AS REGION_ID,
        JSON_VALUE(data, '$.LATITUDE') AS LATITUDE,
        JSON_VALUE(data, '$.LONGITUDE') AS LONGITUDE,
        JSON_VALUE(data, '$.SECTION') AS SECTION
      FROM latest_buildings
      WHERE rn = 1 
        AND (operation IS NULL OR operation != 'DELETE')
        AND (@region = '' OR LOWER(TRIM(JSON_VALUE(data, '$.REGION'))) = LOWER(TRIM(@region)) OR JSON_VALUE(data, '$.REGION_ID') = @region)
        AND (@location = '' OR LOWER(TRIM(JSON_VALUE(data, '$.LOCATION'))) = LOWER(TRIM(@location)))
        AND (@filterByRoute = FALSE OR @route = '' OR TRIM(JSON_VALUE(data, '$.ROUTE_NUMBER')) = TRIM(@route))
    `;

    const options = {
      query: sqlQuery,
      params: {
        region: region,
        route: route,
        location: location,
        filterByRoute: filterByRoute,
      },
    };

    const [rows] = await bigquery.query(options);

    const buildings = rows.map((row) => {
      let deliveryDay = [];
      if (row.DELIVERY_DAY_JSON) {
        try {
          const parsed = JSON.parse(row.DELIVERY_DAY_JSON);
          deliveryDay = Array.isArray(parsed) ? parsed : [parsed];
        } catch (e) {
          deliveryDay = [row.DELIVERY_DAY_JSON];
        }
      } else if (row.DELIVERY_DAY_VAL) {
        deliveryDay = [row.DELIVERY_DAY_VAL];
      }

      return {
        BUILDING_ID: row.BUILDING_ID || row.document_id,
        BUILDING_NAME: row.BUILDING_NAME || "",
        BUILDING_NUMBER: row.BUILDING_NUMBER || "",
        ROUTE_NUMBER: row.ROUTE_NUMBER || "",
        BUILDING_LOCATION: row.BUILDING_LOCATION || "",
        LOCATION: row.LOCATION || "",
        DELIVERY_DAY: deliveryDay,
        REGION: row.REGION || "",
        REGION_ID: row.REGION_ID || "",
        LATITUDE: parseDouble(row.LATITUDE),
        LONGITUDE: parseDouble(row.LONGITUDE),
        SECTION: row.SECTION || "",
      };
    });

    return res.status(200).json({
      success: true,
      data: buildings,
    });
  } catch (error) {
    console.error("Error in fetchBuildingNamesBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch building names from BigQuery",
    });
  }
}

module.exports = { fetchBuildingNamesBigQuery };
