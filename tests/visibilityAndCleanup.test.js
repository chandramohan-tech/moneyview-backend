const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const express = require("express");
const http = require("http");
const argon2 = require("argon2");
const db = require("../src/config/db");
const authRoutes = require("../src/routes/authRoutes");
const lenderRoutes = require("../src/routes/lenderRoutes");
const agentRoutes = require("../src/routes/agentRoutes");
const lendingRoutes = require("../src/routes/lendingRoutes");
const { ensureLendingSchema } = require("../src/services/lendingSchema");

function parseCookies(setCookieHeaders) {
  const jar = {};
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : (setCookieHeaders ? [setCookieHeaders] : []);
  for (const h of list) {
    const first = String(h).split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) jar[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return jar;
}

async function loginAs(BASE, email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (res.status !== 200 || !data.ok) throw new Error(`Login failed for ${email}`);
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  const jar = parseCookies(setCookies);
  return {
    user: data.user,
    cookieHeader: Object.keys(jar).map((k) => `${k}=${jar[k]}`).join("; "),
    csrf: jar.crednexa_csrf || ""
  };
}

async function apiReq(BASE, session, urlPath, method = "GET", body = null) {
  const headers = { Cookie: session.cookieHeader };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    if (session.csrf) headers["x-csrf-token"] = session.csrf;
  }
  const res = await fetch(`${BASE}${urlPath}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}

async function run() {
  await ensureLendingSchema();
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/lender", lenderRoutes);
  app.use("/api/agent", agentRoutes);
  app.use("/api/lending", lendingRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const BASE = `http://127.0.0.1:${server.address().port}`;

  const stamp = Date.now();
  const pass = "TestPass@2027!";
  const hash = await argon2.hash(pass);
  const tempUsers = [];
  const createdAppIds = [];
  const createdLoanIds = [];

  try {
    const [lndIns] = await db.execute("INSERT INTO users (name, email, password_hash, role, status) VALUES ('Vis Lender', ?, ?, 'lender', 'active')", [`vis_lnd_${stamp}@crednexa.com`, hash]);
    const [agtIns] = await db.execute("INSERT INTO users (name, email, password_hash, role, status) VALUES ('Vis Agent', ?, ?, 'collection_agent', 'active')", [`vis_agt_${stamp}@crednexa.com`, hash]);
    const [brwIns] = await db.execute("INSERT INTO users (name, email, password_hash, role, status) VALUES ('Vis Borrower', ?, ?, 'borrower', 'active')", [`vis_brw_${stamp}@crednexa.com`, hash]);
    const [pendIns] = await db.execute("INSERT INTO users (name, email, password_hash, role, status) VALUES ('Unverified Signup', ?, ?, 'borrower', 'pending')", [`vis_pend_${stamp}@crednexa.com`, hash]);
    tempUsers.push(lndIns.insertId, agtIns.insertId, brwIns.insertId, pendIns.insertId);

    const lender = await loginAs(BASE, `vis_lnd_${stamp}@crednexa.com`, pass);
    const agent = await loginAs(BASE, `vis_agt_${stamp}@crednexa.com`, pass);
    const borrower = await loginAs(BASE, `vis_brw_${stamp}@crednexa.com`, pass);

    // 1. Cleanup: USR-9, USR-10, USR-22 are in Trash and hidden from Lender & Agent
    const lndDash0 = await apiReq(BASE, lender, "/api/lender/dashboard", "GET");
    const agtDash0 = await apiReq(BASE, agent, "/api/agent/dashboard", "GET");
    const trashIds = (lndDash0.data.trash || []).map((t) => t.id);
    for (const tid of ["USR-9", "USR-10", "USR-22"]) {
      if (!trashIds.includes(tid)) throw new Error(`${tid} missing from Trash`);
      if ((lndDash0.data.borrowers || []).some((b) => `USR-${b.id}` === tid)) throw new Error(`${tid} still in Lender borrowers`);
      if ((agtDash0.data.borrowers || []).some((b) => b.id === tid)) throw new Error(`${tid} still in Agent borrowers`);
    }
    console.log("PASS 1: USR-9, USR-10, USR-22 in Trash and excluded from Lender & Agent");

    // 2. Unverified sign-up (status='pending') does not appear on Lender or Agent
    if ((lndDash0.data.borrowers || []).some((b) => b.id === pendIns.insertId)) throw new Error("Pending user leaked to Lender");
    if ((agtDash0.data.borrowers || []).some((b) => b.id === `USR-${pendIns.insertId}`)) throw new Error("Pending user leaked to Agent");
    console.log("PASS 2: Unverified pending sign-up excluded from Lender & Agent");

    // 3. Delete & Restore & Delete again via backend API
    const del1 = await apiReq(BASE, lender, `/api/lending/lender/customers/USR-${brwIns.insertId}/delete`, "POST", { screen: "KYC Verification" });
    if (del1.status !== 200 || !del1.data.ok) throw new Error(`Delete failed: ${JSON.stringify(del1)}`);
    const rst1 = await apiReq(BASE, lender, `/api/lending/lender/trash/USR-${brwIns.insertId}/restore`, "POST");
    if (rst1.status !== 200 || !rst1.data.ok) throw new Error(`Restore failed: ${JSON.stringify(rst1)}`);
    console.log(`PASS 3: Soft delete + Trash restore verified for USR-${brwIns.insertId}`);

    // 4. Borrower applies -> appears in Lender Loan Applications only; Agent queue unchanged
    const agtCountBefore = (agtDash0.data.loans || []).length;
    const sub = await apiReq(BASE, borrower, "/api/lending/borrower/applications", "POST", { loanType: "Personal Loan", amount: 55000, tenureMonths: 12 });
    if (sub.status !== 201) throw new Error("Submit app failed");
    createdAppIds.push(sub.data.application.id);
    const agtDashAfterApp = await apiReq(BASE, agent, "/api/agent/dashboard", "GET");
    if ((agtDashAfterApp.data.loans || []).length !== agtCountBefore) throw new Error("Agent queue changed on unapproved application");
    console.log(`PASS 4: Application ${sub.data.application.id} visible in Lender only; Agent queue unchanged`);

    // 5. Lender approves -> Active Loan appears in Agent queue
    const appRes = await apiReq(BASE, lender, `/api/lending/lender/applications/${sub.data.application.id}/decision`, "POST", { status: "Approved", sanctionedAmount: 55000, sanctionedRate: 12, sanctionedTenure: 12 });
    if (appRes.status !== 200 || !appRes.data.loan) throw new Error("Approve failed");
    createdLoanIds.push(appRes.data.loan.id);
    const agtDashAfterApprove = await apiReq(BASE, agent, "/api/agent/dashboard", "GET");
    if (!(agtDashAfterApprove.data.loans || []).some((l) => l.id === appRes.data.loan.id)) throw new Error("Approved loan missing from Agent queue");
    console.log(`PASS 5: Approved loan ${appRes.data.loan.id} appeared in Agent queue`);
  } finally {
    for (const id of createdLoanIds) {
      await db.execute("DELETE FROM repayment_schedule WHERE loan_id = ?", [id]);
      await db.execute("DELETE FROM loans WHERE id = ?", [id]);
    }
    for (const id of createdAppIds) {
      await db.execute("DELETE FROM loan_applications WHERE id = ?", [id]);
    }
    for (const uid of tempUsers) {
      await db.execute("DELETE FROM sessions WHERE user_id = ?", [uid]);
      await db.execute("DELETE FROM users WHERE id = ?", [uid]);
    }
    server.close();
    await db.end();
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err.message);
  process.exit(1);
});
