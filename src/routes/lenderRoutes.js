const express = require("express");
const { getDashboard } = require("../controllers/lenderController");
const { requireAuth, requireRole } = require("../middlewares/authMiddleware");

const router = express.Router();

router.get("/dashboard", requireAuth, requireRole("lender"), getDashboard);

module.exports = router;
