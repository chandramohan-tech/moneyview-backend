require("dotenv").config();
const argon2 = require("argon2");
const crypto = require("crypto");
const db = require("../src/config/db");

const BASE = `http://127.0.0.1:${process.env.PORT || 5000}`;

async function runTests() {
  const testEmail = `test_lender_${Date.now()}@crednexa.com`;
  const blockedEmail = `test_blocked_${Date.now()}@crednexa.com`;
  const testPassword = crypto.randomBytes(16).toString("base64url");
  const passwordHash = await argon2.hash(testPassword);

  try {
    await db.execute(
      "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'lender', 'active')",
      ["Test Lender", testEmail, passwordHash]
    );
    await db.execute(
      "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'lender', 'blocked')",
      ["Blocked Lender", blockedEmail, passwordHash]
    );

    // 1. Unauthorized access
    const unauthMe = await fetch(`${BASE}/api/auth/me`);
    const unauthDash = await fetch(`${BASE}/api/lender/dashboard`);
    if (unauthMe.status !== 401 || unauthDash.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated requests, got ${unauthMe.status} and ${unauthDash.status}`);
    }
    console.log("PASS 1: Unauthorized /api/auth/me and /api/lender/dashboard rejected with 401");

    // 2. Incorrect password against real lender@crednexa.com
    const badLogin = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "lender@crednexa.com", password: "WrongPassword123!" })
    });
    if (badLogin.status !== 401) {
      throw new Error(`Expected 401 for wrong password, got ${badLogin.status}`);
    }
    console.log("PASS 2: Incorrect password for lender@crednexa.com rejected with 401");

    // 3. Blocked account rejected
    const blockedLogin = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: blockedEmail, password: testPassword })
    });
    if (blockedLogin.status !== 403) {
      throw new Error(`Expected 403 for blocked account, got ${blockedLogin.status}`);
    }
    console.log("PASS 3: Blocked account rejected with 403");

    // 4. Valid login -> HttpOnly cookie + /api/auth/me + /api/lender/dashboard
    const okLogin = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword })
    });
    const loginData = await okLogin.json();
    const setCookieHeader = okLogin.headers.get("set-cookie") || "";
    if (okLogin.status !== 200 || !loginData.ok || loginData.user.role !== "lender" || !setCookieHeader.includes("HttpOnly")) {
      throw new Error(`Valid login failed: status=${okLogin.status}, body=${JSON.stringify(loginData)}`);
    }
    const tokenCookie = setCookieHeader.split(",").map((c) => c.trim().split(";")[0]).find((c) => c.startsWith("crednexa_token="));
    if (!tokenCookie) {
      throw new Error("Missing crednexa_token HttpOnly cookie");
    }

    const meRes = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: tokenCookie } });
    const meData = await meRes.json();
    if (meRes.status !== 200 || meData.user.email !== testEmail) {
      throw new Error(`/api/auth/me failed: ${meRes.status}`);
    }

    const dashRes = await fetch(`${BASE}/api/lender/dashboard`, { headers: { Cookie: tokenCookie } });
    const dashData = await dashRes.json();
    if (dashRes.status !== 200 || !dashData.ok) {
      throw new Error(`/api/lender/dashboard failed: ${dashRes.status}`);
    }
    console.log("PASS 4: Valid login sets HttpOnly cookie, /api/auth/me and /api/lender/dashboard succeed");

    // 5. CSRF protection on logout + server-side session invalidation
    const csrfFail = await fetch(`${BASE}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: tokenCookie }
    });
    if (csrfFail.status !== 403) {
      throw new Error(`Expected 403 when CSRF header missing, got ${csrfFail.status}`);
    }

    const logoutRes = await fetch(`${BASE}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: tokenCookie,
        "X-CSRF-Token": loginData.csrfToken
      }
    });
    if (logoutRes.status !== 200) {
      throw new Error(`Logout failed: ${logoutRes.status}`);
    }

    const afterLogoutMe = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: tokenCookie } });
    if (afterLogoutMe.status !== 401) {
      throw new Error(`Expected 401 after server-side session invalidation, got ${afterLogoutMe.status}`);
    }
    console.log("PASS 5: CSRF check enforced & server-side session invalidated on logout");
  } finally {
    await db.execute("DELETE FROM users WHERE email IN (?, ?)", [testEmail, blockedEmail]);
    await db.end();
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err.message);
  process.exit(1);
});
