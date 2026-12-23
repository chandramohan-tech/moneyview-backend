const lendingService = require("../services/lendingService");

async function getDashboard(req, res) {
  try {
    const data = await lendingService.getLenderDashboardData();
    return res.status(200).json({
      ok: true,
      lender: req.user,
      ...data
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: "Unable to load lender dashboard." });
  }
}

module.exports = { getDashboard };
