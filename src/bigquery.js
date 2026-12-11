const fs = require("fs");
const path = require("path");
const { BigQuery } = require("@google-cloud/bigquery");

const BQ_PROJECT =
  process.env.BIGQUERY_PROJECT_ID ||
  process.env.BQ_PROJECT ||
  "riviere-a1ff4";

const BQ_DATASET_SUFFIX =
  process.env.BQ_DATASET_SUFFIX !== undefined
    ? process.env.BQ_DATASET_SUFFIX
    : process.env.NODE_ENV === "test"
      ? "_TEST"
      : "";

const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  ? path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
  : path.resolve(__dirname, "..", "serviceAccountKey.json");

const options = { projectId: BQ_PROJECT };
if (process.env.NODE_ENV !== "test" && fs.existsSync(keyPath)) {
  const serviceAccount = require(keyPath);
  options.credentials = {
    client_email: serviceAccount.client_email,
    private_key: serviceAccount.private_key,
  };
}

const bigquery = new BigQuery(options);

const bqDataset = (dataset) => `${dataset}${BQ_DATASET_SUFFIX}`;
const bqTable = (dataset, table) =>
  `\`${BQ_PROJECT}.${bqDataset(dataset)}.${table}\``;

module.exports = {
  bigquery,
  BQ_PROJECT,
  BQ_DATASET_SUFFIX,
  bqDataset,
  bqTable,
};
