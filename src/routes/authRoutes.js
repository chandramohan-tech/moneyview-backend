const express = require("express");
const rateLimit = require("express-rate-limit");
const { login, me, logout } = require("../controllers/authController");
const { requireAuth, verifyCsrf } = require("../middlewares/authMiddleware");

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "Too many login attempts. Please try again later." }
});

router.post("/login", loginLimiter, login);
router.get("/me", requireAuth, me);
router.post("/logout", requireAuth, verifyCsrf, logout);

module.exports = router;
