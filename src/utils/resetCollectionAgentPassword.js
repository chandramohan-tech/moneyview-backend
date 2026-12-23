const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
const { upsertCollectionAgent } = require("./createCollectionAgent");
const db = require("../config/db");

async function main() {
  const envPwd = process.env.NEW_COLLECTION_AGENT_PASSWORD;
  if (envPwd) {
    await upsertCollectionAgent({
      nonInteractive: true,
      resetIfExists: true,
      password: envPwd,
      confirmPassword: envPwd
    });
  } else {
    await upsertCollectionAgent();
  }
}

main()
  .catch((err) => {
    console.error("Error:", err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
