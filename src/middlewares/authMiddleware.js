const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const { parseCookies } = require("../utils/cookies");

const COOKIE_NAME = "crednexa_token";
const CSRF_COOKIE_NAME = "crednexa_csrf";

function getCookieOptions(maxAgeMs) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    ...(typeof maxAgeMs === "number" ? { maxAge: maxAgeMs } : {})
  };
}

function getCsrfCookieOptions(maxAgeMs) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    ...(typeof maxAgeMs === "number" ? { maxAge: maxAgeMs } : {})
  };
}

function clearAuthCookies(res) {
  res.clearCookie(COOKIE_NAME, getCookieOptions());
  res.clearCookie(CSRF_COOKIE_NAME, getCsrfCookieOptions());
}

async function requireAuth(req, res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];

    if (!token) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      clearAuthCookies(res);
      return res.status(401).json({ ok: false, error: "Invalid or expired session." });
    }

    if (!decoded || !decoded.sid || !decoded.sub) {
      clearAuthCookies(res);
      return res.status(401).json({ ok: false, error: "Invalid session token." });
    }

    const [rows] = await db.execute(
      `SELECT
         s.id AS session_id,
         s.csrf_token,
         s.expires_at,
         s.revoked_at,
         u.id AS user_id,
         u.name,
         u.email,
         u.role,
         u.status
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.id = ?
       LIMIT 1`,
      [decoded.sid]
    );

    if (rows.length === 0) {
      clearAuthCookies(res);
      return res.status(401).json({ ok: false, error: "Session not found." });
    }

    const record = rows[0];
    if (record.revoked_at !== null || new Date(record.expires_at) <= new Date()) {
      clearAuthCookies(res);
      return res.status(401).json({ ok: false, error: "Session expired or logged out." });
    }

    if (record.status !== "active") {
      clearAuthCookies(res);
      return res.status(403).json({ ok: false, error: "Account is inactive or blocked." });
    }

    req.user = {
      id: record.user_id,
      name: record.name,
      email: record.email,
      role: record.role,
      status: record.status
    };
    req.session = {
      id: record.session_id,
      csrfToken: record.csrf_token,
      expiresAt: record.expires_at
    };

    return next();
  } catch (err) {
    console.error("Auth middleware error:", err.message);
    return res.status(500).json({ ok: false, error: "Authentication check failed." });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ ok: false, error: "Forbidden: insufficient role permissions." });
    }
    return next();
  };
}

function verifyCsrf(req, res, next) {
  const headerToken = String(req.headers["x-csrf-token"] || "");
  const expectedToken = req.session && req.session.csrfToken ? String(req.session.csrfToken) : "";

  if (!headerToken || !expectedToken) {
    return res.status(403).json({ ok: false, error: "CSRF token missing." });
  }

  const a = Buffer.from(headerToken);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ ok: false, error: "Invalid CSRF token." });
  }

  return next();
}

module.exports = {
  COOKIE_NAME,
  CSRF_COOKIE_NAME,
  getCookieOptions,
  getCsrfCookieOptions,
  clearAuthCookies,
  requireAuth,
  requireRole,
  verifyCsrf
};
