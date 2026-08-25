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
  console.error("Error initializing BigQuery client in fetchLocationsByRegionBigQuery:", err);
}

const BQ_PROJECT = process.env.BIGQUERY_PROJECT_ID || "riviere-a1ff4";

/**
 * Endpoint handler to fetch locations by region via BigQuery.
 * Avoids reading high volume of documents from Firestore LOCATIONS collection.
 */
async function fetchLocationsByRegionBigQuery(req, res) {
  try {
    const region = req.query.region || req.body?.region || "";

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

    const tableRef = `\`${BQ_PROJECT}.LOCATIONS.LOCATIONS_raw_changelog\``;

    const sqlQuery = `
      WITH latest_locations AS (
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
        JSON_VALUE(data, '$.LOCATION_ID') AS LOCATION_ID,
        JSON_VALUE(data, '$.LOCATION_NAME') AS LOCATION_NAME,
        JSON_VALUE(data, '$.LOCATION_REGION') AS LOCATION_REGION,
        JSON_VALUE(data, '$.LOCATION_REGION_ID') AS LOCATION_REGION_ID,
        JSON_VALUE(data, '$.LOCATION_ROUTE') AS LOCATION_ROUTE,
        JSON_VALUE(data, '$.LOCATION_ROUTE_ID') AS LOCATION_ROUTE_ID,
        JSON_VALUE(data, '$.ADDED_DATE') AS ADDED_DATE
      FROM latest_locations
      WHERE rn = 1 
        AND (operation IS NULL OR operation != 'DELETE')
        AND (@region = '' OR JSON_VALUE(data, '$.LOCATION_REGION') = @region)
    `;

    const options = {
      query: sqlQuery,
      params: {
        region: region,
      },
    };

    const [rows] = await bigquery.query(options);

    const locations = rows.map((row) => ({
      LOCATION_ID: row.LOCATION_ID || row.document_id,
      LOCATION_NAME: row.LOCATION_NAME || "",
      LOCATION_REGION: row.LOCATION_REGION || "",
      LOCATION_REGION_ID: row.LOCATION_REGION_ID || "",
      LOCATION_ROUTE: row.LOCATION_ROUTE || "",
      LOCATION_ROUTE_ID: row.LOCATION_ROUTE_ID || "",
      ADDED_DATE: row.ADDED_DATE || null,
    }));

    return res.status(200).json({
      success: true,
      data: locations,
    });
  } catch (error) {
    console.error("Error in fetchLocationsByRegionBigQuery:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch locations from BigQuery",
    });
  }
}

module.exports = { fetchLocationsByRegionBigQuery };
