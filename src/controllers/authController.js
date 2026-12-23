const crypto = require("crypto");
const argon2 = require("argon2");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const {
  COOKIE_NAME,
  CSRF_COOKIE_NAME,
  getCookieOptions,
  getCsrfCookieOptions,
  clearAuthCookies
} = require("../middlewares/authMiddleware");

const DEFAULT_SESSION_MS = 2 * 60 * 60 * 1000; // 2 hours
const REMEMBER_SESSION_MS = 24 * 60 * 60 * 1000; // 24 hours

async function login(req, res) {
  try {
    const email = String((req.body && req.body.email) || "").trim().toLowerCase();
    const password = String((req.body && req.body.password) || "");
    const remember = Boolean(req.body && req.body.remember);

    if (!email || !password) {
      return res.status(400).json({ ok: false, error: "Email and password are required." });
    }

    const [rows] = await db.execute(
      "SELECT id, name, email, password_hash, role, status FROM users WHERE email = ? LIMIT 1",
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({ ok: false, error: "Invalid email or password." });
    }

    const user = rows[0];

    if (user.status !== "active") {
      return res.status(403).json({
        ok: false,
        error: `Account is ${user.status}. Please contact your administrator.`
      });
    }

    const isPasswordValid = await argon2.verify(user.password_hash, password);
    if (!isPasswordValid) {
      return res.status(401).json({ ok: false, error: "Invalid email or password." });
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    const csrfToken = crypto.randomBytes(32).toString("hex");
    const ttlMs = remember ? REMEMBER_SESSION_MS : DEFAULT_SESSION_MS;
    const expiresAt = new Date(Date.now() + ttlMs);

    await db.execute(
      "INSERT INTO sessions (id, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)",
      [sessionId, user.id, csrfToken, expiresAt]
    );

    const token = jwt.sign(
      { sub: user.id, sid: sessionId, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: Math.floor(ttlMs / 1000) }
    );

    res.cookie(COOKIE_NAME, token, getCookieOptions(ttlMs));
    res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions(ttlMs));

    return res.status(200).json({
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status
      },
      csrfToken,
      expiresAt: expiresAt.toISOString()
    });
  } catch (err) {
    console.error("Login error:", err.message);
    return res.status(500).json({ ok: false, error: "Unable to complete login right now." });
  }
}

async function me(req, res) {
  return res.status(200).json({
    ok: true,
    user: req.user,
    csrfToken: req.session.csrfToken
  });
}

async function logout(req, res) {
  try {
    await db.execute(
      "UPDATE sessions SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL",
      [req.session.id]
    );
    clearAuthCookies(res);
    return res.status(200).json({ ok: true, message: "Logged out successfully." });
  } catch (err) {
    console.error("Logout error:", err.message);
    clearAuthCookies(res);
    return res.status(500).json({ ok: false, error: "Logout failed." });
  }
}

module.exports = { login, me, logout };
