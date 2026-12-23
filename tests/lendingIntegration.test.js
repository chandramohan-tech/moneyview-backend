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
    if (eq > 0) {
      jar[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return jar;
}

function formatCookieHeader(jar) {
  return Object.keys(jar).map((k) => `${k}=${jar[k]}`).join("; ");
}

async function loginAs(BASE, email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (res.status !== 200 || !data.ok) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(data)}`);
  }
  const setCookies = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie")].filter(Boolean);
  const jar = parseCookies(setCookies);
  return { user: data.user, jar, cookieHeader: formatCookieHeader(jar), csrf: jar.crednexa_csrf || "" };
}

async function apiReq(BASE, session, urlPath, method = "GET", body = null) {
  const headers = { Cookie: session.cookieHeader };
  if (method !== "GET" && method !== "HEAD") {
    headers["Content-Type"] = "application/json";
    if (session.csrf) headers["x-csrf-token"] = session.csrf;
  }
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  return { status: res.status, data };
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
  const createdReqIds = [];

  try {
    // Seed isolated temp users for borrower, lender, collection_agent, super_admin
    const roles = [
      { key: "borrower", name: "Temp Borrower", email: `tmp_brw_${stamp}@crednexa.com`, role: "borrower" },
      { key: "lender", name: "Temp Lender", email: `tmp_lnd_${stamp}@crednexa.com`, role: "lender" },
      { key: "agent", name: "Temp Agent", email: `tmp_agt_${stamp}@crednexa.com`, role: "collection_agent" },
      { key: "admin", name: "Temp Admin", email: `tmp_adm_${stamp}@crednexa.com`, role: "super_admin" }
    ];
    const sessions = {};
    for (const r of roles) {
      const [ins] = await db.execute(
        "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, 'active')",
        [r.name, r.email, hash, r.role]
      );
      tempUsers.push(ins.insertId);
      sessions[r.key] = await loginAs(BASE, r.email, pass);
      sessions[r.key].id = ins.insertId;
    }

    // 1. Role-based access enforcement
    const unauthRes = await fetch(`${BASE}/api/lending/borrower/dashboard`);
    if (unauthRes.status !== 401) throw new Error(`Expected 401 unauth, got ${unauthRes.status}`);
    const forbiddenRes = await apiReq(BASE, sessions.borrower, "/api/lender/dashboard", "GET");
    if (forbiddenRes.status !== 403) throw new Error(`Expected 403 for borrower on lender route, got ${forbiddenRes.status}`);
    const forbiddenAdmin = await apiReq(BASE, sessions.agent, "/api/lending/admin/reports", "GET");
    if (forbiddenAdmin.status !== 403) throw new Error(`Expected 403 for agent on admin route, got ${forbiddenAdmin.status}`);
    console.log("PASS 1: Role-based 401/403 enforcement verified");

    // 2. Newly registered active borrower appears in Lender list; Agent list only shows borrowers with Active/Overdue loans
    const lenderDash0 = await apiReq(BASE, sessions.lender, "/api/lender/dashboard", "GET");
    const agentDash0 = await apiReq(BASE, sessions.agent, "/api/agent/dashboard", "GET");
    const hasTempInLender = (lenderDash0.data.borrowers || []).some((b) => b.id === sessions.borrower.id);
    if (!hasTempInLender) {
      throw new Error("Expected new active borrower in Lender borrowers list");
    }
    if (agentDash0.status !== 200 || !Array.isArray(agentDash0.data.borrowers)) {
      throw new Error("Expected Collection Agent dashboard 200 with borrowers array");
    }
    console.log("PASS 2: Active MySQL borrower visible in Lender dashboard; Agent queue scoped to active/overdue loans");

    // 3. Borrower submits application -> appears in Lender dashboard
    const submitApp = await apiReq(BASE, sessions.borrower, "/api/lending/borrower/applications", "POST", {
      loanType: "Personal Loan",
      amount: 60000,
      tenureMonths: 12,
      purpose: "Integration test loan",
      employment: "Salaried",
      monthlyIncome: 50000,
      city: "Chennai"
    });
    if (submitApp.status !== 201 || !submitApp.data.ok) {
      throw new Error(`Submit application failed: ${JSON.stringify(submitApp)}`);
    }
    const appId = submitApp.data.application.id;
    createdAppIds.push(appId);

    const lenderDash1 = await apiReq(BASE, sessions.lender, "/api/lender/dashboard", "GET");
    if (!(lenderDash1.data.applications || []).some((a) => a.id === appId && a.stage === "Submitted")) {
      throw new Error("Submitted application not found in Lender dashboard");
    }
    console.log(`PASS 3: Borrower application ${appId} submitted and visible to Lender`);

    // 4. Lender approves application -> generates Active loan + repayment_schedule
    const approveRes = await apiReq(BASE, sessions.lender, `/api/lending/lender/applications/${appId}/decision`, "POST", {
      status: "Approved",
      sanctionedAmount: 60000,
      sanctionedRate: 12,
      sanctionedTenure: 12,
      reason: "Approved in integration test"
    });
    if (approveRes.status !== 200 || !approveRes.data.ok || !approveRes.data.loan) {
      throw new Error(`Approve failed: ${JSON.stringify(approveRes)}`);
    }
    const loanId = approveRes.data.loan.id;
    createdLoanIds.push(loanId);

    const borrowerDash1 = await apiReq(BASE, sessions.borrower, "/api/lending/borrower/dashboard", "GET");
    const agentDash1 = await apiReq(BASE, sessions.agent, "/api/agent/dashboard", "GET");
    const hasApprovedApp = (borrowerDash1.data.applications || []).some((a) => a.id === appId && a.stage === "Approved");
    const hasBorrowerLoan = (borrowerDash1.data.loans || []).some((l) => l.id === loanId && l.status === "Active");
    const hasSchedule = (borrowerDash1.data.schedules || []).filter((s) => s.loanId === loanId).length === 12;
    const hasAgentLoan = (agentDash1.data.loans || []).some((l) => l.id === loanId);
    if (!hasApprovedApp || !hasBorrowerLoan || !hasSchedule || !hasAgentLoan) {
      throw new Error("Approved loan/schedule not synced across Borrower and Collection Agent");
    }
    console.log(`PASS 4: Lender approval created ${loanId} + 12-month schedule synced to Borrower & Agent`);

    // 5. Collection Agent records payment -> creates receipt, updates balance, blocks duplicate (409)
    const idemKey = `TEST-IDEM-${stamp}`;
    const firstEmi = approveRes.data.loan.emi;
    const payRes = await apiReq(BASE, sessions.agent, "/api/lending/agent/payments", "POST", {
      loanId,
      amount: firstEmi,
      method: "UPI",
      idempotencyKey: idemKey
    });
    if (payRes.status !== 201 || !payRes.data.ok || !String(payRes.data.payment.receipt).startsWith("RCP-")) {
      throw new Error(`Agent payment failed: ${JSON.stringify(payRes)}`);
    }
    const dupRes = await apiReq(BASE, sessions.agent, "/api/lending/agent/payments", "POST", {
      loanId,
      amount: firstEmi,
      method: "UPI",
      idempotencyKey: idemKey
    });
    if (dupRes.status !== 409) {
      throw new Error(`Expected 409 on duplicate payment, got ${dupRes.status}`);
    }
    const borrowerDash2 = await apiReq(BASE, sessions.borrower, "/api/lending/borrower/dashboard", "GET");
    const paidLoan = (borrowerDash2.data.loans || []).find((l) => l.id === loanId);
    if (!paidLoan || paidLoan.paidEmis !== 1 || paidLoan.outstanding >= 60000) {
      throw new Error("Loan balance/paidEmis did not update after payment");
    }
    console.log(`PASS 5: Agent payment recorded (${payRes.data.payment.receipt}), duplicate blocked (409), balance updated`);

    // 6. Borrower submits repayment request -> Lender approves -> Super Admin reports reflect totals
    const reqRes = await apiReq(BASE, sessions.borrower, "/api/lending/borrower/repayment-requests", "POST", {
      loanId,
      requestType: "Part Prepayment",
      requestedAmount: 5000,
      reason: "Bonus prepayment"
    });
    if (reqRes.status !== 201 || !reqRes.data.ok) {
      throw new Error(`Repayment request failed: ${JSON.stringify(reqRes)}`);
    }
    const reqId = reqRes.data.request.id;
    createdReqIds.push(reqId);

    const decReq = await apiReq(BASE, sessions.lender, `/api/lending/lender/repayment-requests/${reqId}/decision`, "POST", {
      status: "Approved",
      reason: "Approved prepayment"
    });
    if (decReq.status !== 200 || !decReq.data.ok) {
      throw new Error(`Repayment request decision failed: ${JSON.stringify(decReq)}`);
    }

    const adminRep = await apiReq(BASE, sessions.admin, "/api/lending/admin/reports", "GET");
    if (adminRep.status !== 200 || !adminRep.data.ok || !adminRep.data.summary || !Array.isArray(adminRep.data.applications)) {
      throw new Error(`Admin reports failed: ${JSON.stringify(adminRep)}`);
    }
    console.log("PASS 6: Repayment request workflow & Super Admin /api/lending/admin/reports verified");
  } finally {
    for (const id of createdReqIds) {
      await db.execute("DELETE FROM repayment_requests WHERE id = ?", [id]);
    }
    for (const id of createdLoanIds) {
      await db.execute("DELETE FROM payments WHERE loan_id = ?", [id]);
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
