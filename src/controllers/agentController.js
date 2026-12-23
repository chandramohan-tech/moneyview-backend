const lendingService = require("../services/lendingService");

async function getDashboard(req, res) {
  try {
    const data = await lendingService.getAgentDashboardData(req.user);
    return res.status(200).json(data);
  } catch (err) {
    console.error("Agent dashboard error:", err.message);
    return res.status(500).json({ ok: false, error: "Unable to load Collection Agent dashboard data." });
  }
}

module.exports = { getDashboard };
