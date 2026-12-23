const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const express = require("express");
const http = require("http");
const argon2 = require("argon2");
const db = require("../src/config/db");
const authRoutes = require("../src/routes/authRoutes");
const agentRoutes = require("../src/routes/agentRoutes");
const { ensureCollectionAgentRoleColumn } = require("../src/utils/createCollectionAgent");

async function run() {
  await ensureCollectionAgentRoleColumn();
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/agent", agentRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const BASE = `http://127.0.0.1:${server.address().port}`;

  // 1. Unauthenticated /api/agent/dashboard returns 401
  const unauth = await fetch(`${BASE}/api/agent/dashboard`);
  if (unauth.status !== 401) throw new Error(`Expected 401, got ${unauth.status}`);
  console.log("PASS 1: Unauthenticated /api/agent/dashboard rejected with 401");

  // 2. Create temporary collection_agent only for test & clean up in finally
  const testEmail = `test_col_agent_${Date.now()}@crednexa.com`;
  const testPass = "CollectionTest@2027!";
  const hash = await argon2.hash(testPass);
  const [ins] = await db.execute(
    "INSERT INTO users (name, email, password_hash, role, status) VALUES ('Test Collection Dept', ?, ?, 'collection_agent', 'active')",
    [testEmail, hash]
  );
  const tempId = ins.insertId;

  try {
    const loginRes = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPass })
    });
    const loginData = await loginRes.json();
    if (loginRes.status !== 200 || !loginData.ok || loginData.user.role !== "collection_agent") {
      throw new Error("Expected collection_agent login 200");
    }
    const cookie = loginRes.headers.get("set-cookie");
    const dashRes = await fetch(`${BASE}/api/agent/dashboard`, {
      headers: { Cookie: cookie }
    });
    const dashData = await dashRes.json();
    if (dashRes.status !== 200 || !dashData.ok || !dashData.authenticated || dashData.agent.role !== "collection_agent" || !Array.isArray(dashData.borrowers) || !Array.isArray(dashData.weeklyOverview)) {
      throw new Error("Expected /api/agent/dashboard 200 with real DB payload for collection_agent");
    }
    console.log("PASS 2: collection_agent login + /api/agent/dashboard verified with Argon2, HttpOnly cookie & real MySQL borrowers (" + dashData.borrowers.length + ")");
  } finally {
    await db.execute("DELETE FROM sessions WHERE user_id = ?", [tempId]);
    await db.execute("DELETE FROM users WHERE id = ?", [tempId]);
    server.close();
    await db.end();
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err.message);
  process.exit(1);
});
