const { BigQuery } = require('@google-cloud/bigquery');
const serviceAccount = require('../serviceAccountKey.json');

// Using the same project ID as Firebase
const bigquery = new BigQuery({
  projectId: "riviere-a1ff4",
  credentials: {
    client_email: serviceAccount.client_email,
    private_key: serviceAccount.private_key,
  }
});

module.exports = { bigquery };
