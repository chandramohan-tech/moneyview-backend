const express = require("express");
const { getDashboard } = require("../controllers/agentController");
const { requireAuth, requireRole } = require("../middlewares/authMiddleware");

const router = express.Router();

router.get("/dashboard", requireAuth, requireRole("collection_agent"), getDashboard);

module.exports = router;
