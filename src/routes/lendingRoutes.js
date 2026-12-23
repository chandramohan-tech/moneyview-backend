const express = require("express");
const { requireAuth, requireRole, verifyCsrf } = require("../middlewares/authMiddleware");
const lendingService = require("../services/lendingService");

const router = express.Router();

// Borrower endpoints
router.get("/borrower/dashboard", requireAuth, requireRole("borrower"), async (req, res) => {
  try {
    return res.status(200).json(await lendingService.getBorrowerDashboardData(req.user));
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/borrower/applications", requireAuth, requireRole("borrower"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.submitApplication(req.user, req.body || {});
    return res.status(201).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/borrower/repayment-requests", requireAuth, requireRole("borrower"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.createRepaymentRequest(req.user, req.body || {});
    return res.status(out.ok ? 201 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/borrower/payments", requireAuth, requireRole("borrower"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.recordPayment(req.user, req.body || {});
    return res.status(out.ok ? 201 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Lender endpoints
router.get("/lender/overview", requireAuth, requireRole("lender"), async (req, res) => {
  try {
    return res.status(200).json(await lendingService.getLenderDashboardData());
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/lender/applications/:id/decision", requireAuth, requireRole("lender"), verifyCsrf, async (req, res) => {
  try {
    const { decision, status, ...options } = req.body || {};
    const out = await lendingService.reviewApplication(req.params.id, decision || status, options);
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/lender/repayment-requests/:id/decision", requireAuth, requireRole("lender"), verifyCsrf, async (req, res) => {
  try {
    const { decision, status, ...options } = req.body || {};
    const out = await lendingService.decideRepaymentRequest(req.params.id, decision || status, options);
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/lender/customers/:id/delete", requireAuth, requireRole("lender"), verifyCsrf, async (req, res) => {
  try {
    const screen = (req.body && req.body.screen) || "KYC Verification";
    const out = await lendingService.softDeleteCustomerBackend(req.params.id, req.user.name || "Lender", screen);
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/lender/trash/:id/restore", requireAuth, requireRole("lender"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.restoreCustomerBackend(req.params.id);
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Collection Agent endpoints
router.post("/agent/payments", requireAuth, requireRole("collection_agent"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.recordPayment(req.user, req.body || {});
    return res.status(out.ok ? 201 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/agent/reminders", requireAuth, requireRole("collection_agent"), verifyCsrf, async (req, res) => {
  try {
    const out = await lendingService.sendPaymentReminder(req.user, req.body || {});
    return res.status(out.ok ? 201 : (out.status || 400)).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Super Admin endpoints
router.get("/admin/reports", requireAuth, requireRole("super_admin"), async (req, res) => {
  try {
    return res.status(200).json(await lendingService.getAdminReportsData());
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
