const crypto = require("crypto");
const db = require("../config/db");
const { ensureLendingSchema } = require("./lendingSchema");

function calcEmi(principal, annualRate, months) {
  const r = Number(annualRate) / 12 / 100;
  const n = Math.max(1, Number(months) || 12);
  if (!r) return Math.round(principal / n);
  return Math.round((principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
}

function addMonthsIso(startDate, monthsToAdd) {
  const d = new Date(startDate);
  d.setUTCMonth(d.getUTCMonth() + monthsToAdd);
  return d.toISOString().slice(0, 10);
}

function mapApplication(r) {
  if (!r) return null;
  const approvedTerms = r.stage === "Approved" && r.sanctioned_amount ? {
    amount: Number(r.sanctioned_amount),
    rate: Number(r.sanctioned_rate || 12),
    tenureMonths: Number(r.sanctioned_tenure || r.tenure_months || 12),
    emi: calcEmi(Number(r.sanctioned_amount), Number(r.sanctioned_rate || 12), Number(r.sanctioned_tenure || r.tenure_months || 12)),
    totalRepayment: calcEmi(Number(r.sanctioned_amount), Number(r.sanctioned_rate || 12), Number(r.sanctioned_tenure || r.tenure_months || 12)) * Number(r.sanctioned_tenure || r.tenure_months || 12),
    decisionReason: r.decision_reason || ""
  } : null;
  return {
    id: r.id,
    borrowerId: r.borrower_id,
    applicant: r.borrower_name,
    borrowerName: r.borrower_name,
    email: r.borrower_email,
    borrowerEmail: r.borrower_email,
    mobile: r.mobile || "",
    city: r.city || "",
    loanType: r.loan_type,
    amount: Number(r.amount),
    tenureMonths: Number(r.tenure_months),
    purpose: r.purpose || "",
    employment: r.employment || "Salaried",
    monthlyIncome: Number(r.monthly_income || 45000),
    channel: r.channel || "ONLINE",
    lender: "Crescent Lending",
    stage: r.stage,
    kyc: "Verified",
    approvedTerms,
    rejectionReason: r.stage === "Rejected" ? (r.decision_reason || "") : "",
    requestedDocumentsNote: r.stage === "More Info" ? (r.decision_reason || "") : "",
    reviewerNotes: r.reviewer_notes || "",
    submittedAt: r.created_at
  };
}

function mapLoan(l) {
  if (!l) return null;
  const dueStr = l.next_due ? new Date(l.next_due).toISOString().slice(0, 10) : null;
  return {
    id: l.id,
    applicationId: l.application_id,
    borrowerId: l.borrower_id,
    customer: l.customer_name,
    customerName: l.customer_name,
    email: l.customer_email,
    type: l.loan_type,
    loanType: l.loan_type,
    principal: Number(l.principal),
    outstanding: Number(l.outstanding),
    rate: Number(l.interest_rate),
    tenureMonths: Number(l.tenure_months),
    emi: Number(l.emi),
    paidEmis: Number(l.paid_emis || 0),
    due: dueStr,
    nextDue: dueStr,
    status: l.status,
    assignedAgentId: l.assigned_agent_id || null,
    disbursedAt: l.disbursed_at
  };
}

function mapPayment(p) {
  if (!p) return null;
  const dt = p.payment_date ? new Date(p.payment_date).toISOString().slice(0, 10) : null;
  return {
    id: p.id,
    receipt: p.receipt_no,
    receiptNo: p.receipt_no,
    loanId: p.loan_id,
    borrowerId: p.borrower_id,
    customerName: p.customer_name,
    amount: Number(p.amount),
    date: dt,
    paidAt: dt,
    method: p.payment_mode,
    referenceNo: p.reference_no || "",
    status: "Paid"
  };
}

function mapSchedule(s) {
  if (!s) return null;
  return {
    id: s.id,
    loanId: s.loan_id,
    installmentNo: Number(s.installment_no),
    dueDate: s.due_date ? new Date(s.due_date).toISOString().slice(0, 10) : null,
    emiAmount: Number(s.emi_amount),
    principalPart: Number(s.principal_part),
    interestPart: Number(s.interest_part),
    status: s.status,
    paidAt: s.paid_at
  };
}

function mapRepaymentRequest(r) {
  if (!r) return null;
  return {
    id: r.id,
    loanId: r.loan_id,
    borrowerId: r.borrower_id,
    customer: r.customer_name,
    email: r.customer_email,
    requestType: r.request_type,
    requestedAmount: Number(r.requested_amount || 0),
    requestedDate: r.requested_date ? new Date(r.requested_date).toISOString().slice(0, 10) : null,
    reason: r.reason || "",
    status: r.status,
    lenderDecisionReason: r.decision_reason || "",
    decidedAt: r.decided_at
  };
}

async function generateNextId(conn, table, prefix, startNum) {
  const [rows] = await conn.execute(`SELECT id FROM ${table}`);
  let maxNum = startNum;
  const rx = new RegExp(`^${prefix}(\\d+)$`);
  for (const r of rows) {
    const m = String(r.id || "").match(rx);
    if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
  }
  return `${prefix}${String(maxNum + 1).padStart(3, "0")}`;
}

async function submitApplication(user, payload) {
  await ensureLendingSchema();
  const conn = await db.getConnection();
  try {
    const appId = await generateNextId(conn, "loan_applications", "CN-APP-", 1027);
    const amount = Number(payload.amount) || 50000;
    const tenure = Math.max(3, Number(payload.tenureMonths) || 12);
    await conn.execute(
      `INSERT INTO loan_applications
       (id, borrower_id, borrower_name, borrower_email, mobile, city, loan_type, amount, tenure_months, purpose, employment, monthly_income, channel, stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ONLINE', 'Submitted')`,
      [
        appId,
        user.id,
        String(payload.fullName || user.name).trim(),
        String(user.email).toLowerCase(),
        String(payload.mobile || "").trim() || null,
        String(payload.city || "").trim() || null,
        String(payload.loanType || "Personal Loan"),
        amount,
        tenure,
        String(payload.purpose || "Personal expenses").trim(),
        String(payload.employment || "Salaried").trim(),
        Number(payload.monthlyIncome) || 45000
      ]
    );
    const [rows] = await conn.execute("SELECT * FROM loan_applications WHERE id = ? LIMIT 1", [appId]);
    return { ok: true, application: mapApplication(rows[0]) };
  } finally {
    conn.release();
  }
}

async function reviewApplication(appId, decision, options = {}) {
  await ensureLendingSchema();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [appRows] = await conn.execute("SELECT * FROM loan_applications WHERE id = ? LIMIT 1", [appId]);
    if (appRows.length === 0) {
      await conn.rollback();
      return { ok: false, status: 404, error: "Application not found." };
    }
    const app = appRows[0];
    const reason = String(options.reason || "").trim();
    if (decision === "Rejected" && !reason) {
      await conn.rollback();
      return { ok: false, status: 400, error: "Rejection reason is required." };
    }

    const sAmt = Number(options.sanctionedAmount || app.amount) || Number(app.amount);
    const sRate = Number(options.sanctionedRate || 12) || 12;
    const sTen = Math.max(1, Number(options.sanctionedTenure || app.tenure_months) || 12);

    await conn.execute(
      `UPDATE loan_applications
       SET stage = ?, sanctioned_amount = ?, sanctioned_rate = ?, sanctioned_tenure = ?, decision_reason = ?, reviewer_notes = ?
       WHERE id = ?`,
      [decision, sAmt, sRate, sTen, reason || null, options.reviewerNotes || null, appId]
    );

    let createdLoan = null;
    if (decision === "Approved") {
      const loanId = await generateNextId(conn, "loans", "CLN-", 4);
      const emi = calcEmi(sAmt, sRate, sTen);
      const now = new Date();
      const firstDue = addMonthsIso(now, 1);

      await conn.execute(
        `INSERT INTO loans
         (id, application_id, borrower_id, customer_name, customer_email, loan_type, principal, outstanding, interest_rate, tenure_months, emi, paid_emis, next_due, status, disbursed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'Active', NOW())`,
        [
          loanId,
          appId,
          app.borrower_id,
          app.borrower_name,
          app.borrower_email,
          app.loan_type,
          sAmt,
          sAmt,
          sRate,
          sTen,
          emi,
          firstDue
        ]
      );

      // Generate repayment schedule
      let remaining = sAmt;
      const monthlyRate = sRate / 12 / 100;
      for (let i = 1; i <= sTen; i++) {
        const interestPart = Math.round(remaining * monthlyRate);
        const principalPart = i === sTen ? Math.round(remaining) : Math.max(0, emi - interestPart);
        const instEmi = i === sTen ? principalPart + interestPart : emi;
        remaining = Math.max(0, remaining - principalPart);
        const dueDate = addMonthsIso(now, i);
        await conn.execute(
          `INSERT INTO repayment_schedule (loan_id, installment_no, due_date, emi_amount, principal_part, interest_part, status)
           VALUES (?, ?, ?, ?, ?, ?, 'Pending')`,
          [loanId, i, dueDate, instEmi, principalPart, interestPart]
        );
      }

      const [loanRows] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [loanId]);
      createdLoan = loanRows[0];
    }

    await conn.commit();
    const [updatedApp] = await conn.execute("SELECT * FROM loan_applications WHERE id = ? LIMIT 1", [appId]);
    return { ok: true, application: mapApplication(updatedApp[0]), loan: mapLoan(createdLoan) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function recordPayment(actor, payload) {
  await ensureLendingSchema();
  const loanId = String(payload.loanId || "").trim();
  const amount = Number(payload.amount);
  const paymentDate = String(payload.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const paymentMode = String(payload.paymentMode || "UPI").trim();
  const referenceNo = String(payload.referenceNo || "").trim();

  if (!loanId || !amount || amount <= 0) {
    return { ok: false, status: 400, error: "Valid loan ID and positive payment amount are required." };
  }

  const idemRaw = payload.idempotencyKey || `${loanId}:${paymentDate}:${amount}:${referenceNo || "emi"}`;
  const idempotencyKey = crypto.createHash("sha256").update(idemRaw).digest("hex").slice(0, 48);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [dupRows] = await conn.execute("SELECT * FROM payments WHERE idempotency_key = ? LIMIT 1", [idempotencyKey]);
    if (dupRows.length > 0) {
      await conn.rollback();
      return { ok: false, status: 409, error: `Duplicate payment prevented. Receipt ${dupRows[0].receipt_no} already recorded.` };
    }

    const [loanRows] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [loanId]);
    if (loanRows.length === 0) {
      await conn.rollback();
      return { ok: false, status: 404, error: "Loan not found." };
    }
    const loan = loanRows[0];
    if (actor.role === "borrower" && loan.borrower_id !== actor.id && String(loan.customer_email).toLowerCase() !== String(actor.email).toLowerCase()) {
      await conn.rollback();
      return { ok: false, status: 403, error: "Unauthorized to pay this loan." };
    }
    if (loan.status === "Closed") {
      await conn.rollback();
      return { ok: false, status: 400, error: "Loan is already closed." };
    }

    const receiptNo = "RCP-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    await conn.execute(
      `INSERT INTO payments
       (receipt_no, loan_id, borrower_id, customer_name, amount, payment_date, payment_mode, reference_no, idempotency_key, recorded_by_user_id, recorded_by_role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [receiptNo, loanId, loan.borrower_id, loan.customer_name, amount, paymentDate, paymentMode, referenceNo || null, idempotencyKey, actor.id, actor.role]
    );

    const [nextSched] = await conn.execute(
      "SELECT * FROM repayment_schedule WHERE loan_id = ? AND status = 'Pending' ORDER BY installment_no ASC LIMIT 1",
      [loanId]
    );
    if (nextSched.length > 0) {
      await conn.execute("UPDATE repayment_schedule SET status = 'Paid', paid_at = NOW() WHERE id = ?", [nextSched[0].id]);
    }

    const [remSched] = await conn.execute(
      "SELECT due_date FROM repayment_schedule WHERE loan_id = ? AND status = 'Pending' ORDER BY installment_no ASC LIMIT 1",
      [loanId]
    );

    const newOutstanding = Math.max(0, Number(loan.outstanding) - amount);
    const newPaidEmis = Number(loan.paid_emis || 0) + 1;
    const newStatus = newOutstanding <= 0 ? "Closed" : "Active";
    const nextDue = remSched.length > 0 ? remSched[0].due_date : null;

    await conn.execute(
      "UPDATE loans SET outstanding = ?, paid_emis = ?, status = ?, next_due = ? WHERE id = ?",
      [newOutstanding, newPaidEmis, newStatus, nextDue, loanId]
    );

    await conn.commit();
    const [payRows] = await conn.execute("SELECT * FROM payments WHERE receipt_no = ? LIMIT 1", [receiptNo]);
    const [updLoan] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [loanId]);
    return { ok: true, payment: mapPayment(payRows[0]), loan: mapLoan(updLoan[0]) };
  } catch (err) {
    await conn.rollback();
    if (err && err.code === "ER_DUP_ENTRY") {
      return { ok: false, status: 409, error: "Duplicate payment prevented." };
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function createRepaymentRequest(user, payload) {
  await ensureLendingSchema();
  const conn = await db.getConnection();
  try {
    const [loanRows] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [payload.loanId]);
    if (loanRows.length === 0) return { ok: false, status: 404, error: "Loan not found." };
    const loan = loanRows[0];
    if (loan.borrower_id !== user.id && String(loan.customer_email).toLowerCase() !== String(user.email).toLowerCase()) {
      return { ok: false, status: 403, error: "Unauthorized loan." };
    }
    const reqId = await generateNextId(conn, "repayment_requests", "REQ-", 2);
    await conn.execute(
      `INSERT INTO repayment_requests
       (id, loan_id, borrower_id, customer_name, customer_email, request_type, requested_amount, requested_date, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`,
      [
        reqId,
        loan.id,
        user.id,
        user.name,
        user.email,
        String(payload.requestType || "EMI Reschedule"),
        Number(payload.requestedAmount) || 0,
        payload.requestedDate || null,
        String(payload.reason || "").trim()
      ]
    );
    const [rows] = await conn.execute("SELECT * FROM repayment_requests WHERE id = ? LIMIT 1", [reqId]);
    return { ok: true, request: mapRepaymentRequest(rows[0]) };
  } finally {
    conn.release();
  }
}

async function decideRepaymentRequest(reqId, decision, options = {}) {
  await ensureLendingSchema();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT * FROM repayment_requests WHERE id = ? LIMIT 1", [reqId]);
    if (rows.length === 0) {
      await conn.rollback();
      return { ok: false, status: 404, error: "Repayment request not found." };
    }
    const r = rows[0];
    const reason = String(options.reason || "").trim();
    if (decision === "Rejected" && !reason) {
      await conn.rollback();
      return { ok: false, status: 400, error: "Decision reason is required on reject." };
    }

    await conn.execute(
      "UPDATE repayment_requests SET status = ?, decision_reason = ?, decided_at = NOW() WHERE id = ?",
      [decision, reason || (decision === "Approved" ? "Approved by Lender" : ""), reqId]
    );

    if (decision === "Approved") {
      const [loanRows] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [r.loan_id]);
      if (loanRows.length > 0) {
        const loan = loanRows[0];
        if (r.request_type === "Part Prepayment" && Number(r.requested_amount) > 0) {
          const newOut = Math.max(0, Number(loan.outstanding) - Number(r.requested_amount));
          await conn.execute("UPDATE loans SET outstanding = ?, status = ? WHERE id = ?", [newOut, newOut <= 0 ? "Closed" : loan.status, loan.id]);
        } else if (r.request_type === "EMI Reschedule" && r.requested_date) {
          await conn.execute("UPDATE loans SET next_due = ? WHERE id = ?", [r.requested_date, loan.id]);
        } else if (r.request_type === "Foreclosure") {
          await conn.execute("UPDATE loans SET outstanding = 0, status = 'Closed', next_due = NULL WHERE id = ?", [loan.id]);
        }
      }
    }

    await conn.commit();
    const [updated] = await conn.execute("SELECT * FROM repayment_requests WHERE id = ? LIMIT 1", [reqId]);
    const [updLoan] = await conn.execute("SELECT * FROM loans WHERE id = ? LIMIT 1", [r.loan_id]);
    return { ok: true, request: mapRepaymentRequest(updated[0]), loan: mapLoan(updLoan[0]) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function getBorrowerDashboardData(user) {
  await ensureLendingSchema();
  const email = String(user.email || "").toLowerCase();
  const [applications] = await db.execute(
    "SELECT id, borrower_id, borrower_name, borrower_email, loan_type, amount, tenure_months, channel, stage, sanctioned_amount, sanctioned_rate, sanctioned_tenure, decision_reason, created_at FROM loan_applications WHERE borrower_id = ? OR LOWER(borrower_email) = ? ORDER BY created_at DESC",
    [user.id, email]
  );
  const [loans] = await db.execute(
    "SELECT * FROM loans WHERE borrower_id = ? OR LOWER(customer_email) = ? ORDER BY created_at DESC",
    [user.id, email]
  );
  const [payments] = await db.execute(
    "SELECT * FROM payments WHERE borrower_id = ? OR loan_id IN (SELECT id FROM loans WHERE borrower_id = ? OR LOWER(customer_email) = ?) ORDER BY created_at DESC",
    [user.id, user.id, email]
  );
  const [repaymentRequests] = await db.execute(
    "SELECT * FROM repayment_requests WHERE borrower_id = ? OR LOWER(customer_email) = ? ORDER BY created_at DESC",
    [user.id, email]
  );
  let schedules = [];
  if (loans.length > 0) {
    const [schedRows] = await db.execute(
      "SELECT * FROM repayment_schedule WHERE loan_id IN (SELECT id FROM loans WHERE borrower_id = ? OR LOWER(customer_email) = ?) ORDER BY loan_id, installment_no ASC",
      [user.id, email]
    );
    schedules = schedRows;
  }
  return {
    ok: true,
    user,
    applications: applications.map(mapApplication),
    loans: loans.map(mapLoan),
    payments: payments.map(mapPayment),
    repaymentRequests: repaymentRequests.map(mapRepaymentRequest),
    schedules: schedules.map(mapSchedule)
  };
}

async function getLenderDashboardData() {
  await ensureLendingSchema();
  const [borrowers] = await db.execute(
    "SELECT id, name, email, mobile, role, status, created_at FROM users WHERE role = 'borrower' AND status != 'pending' AND deleted_at IS NULL ORDER BY id DESC"
  );
  const [trashedUsers] = await db.execute(
    "SELECT id, name, email, mobile, role, status, deleted_at, deleted_by, deleted_from_screen, created_at FROM users WHERE role = 'borrower' AND deleted_at IS NOT NULL ORDER BY deleted_at DESC"
  );
  const [applications] = await db.execute("SELECT * FROM loan_applications WHERE deleted_at IS NULL ORDER BY created_at DESC");
  const [loans] = await db.execute("SELECT * FROM loans WHERE deleted_at IS NULL ORDER BY created_at DESC");
  const [payments] = await db.execute("SELECT * FROM payments ORDER BY created_at DESC");
  const [repaymentRequests] = await db.execute("SELECT * FROM repayment_requests ORDER BY created_at DESC");
  return {
    ok: true,
    borrowers,
    trash: trashedUsers.map((u) => ({
      itemType: "customer",
      id: "USR-" + u.id,
      backendId: u.id,
      name: u.name,
      email: u.email,
      subtitle: (u.email || "") + " · Online",
      deletedAt: u.deleted_at,
      deletedBy: u.deleted_by || "Lender",
      deletedFromScreen: u.deleted_from_screen || "KYC Verification",
      daysLeft: 30
    })),
    applications: applications.map(mapApplication),
    loans: loans.map(mapLoan),
    payments: payments.map(mapPayment),
    repaymentRequests: repaymentRequests.map(mapRepaymentRequest)
  };
}

async function getAgentDashboardData(user) {
  await ensureLendingSchema();
  const [loans] = await db.execute(
    "SELECT * FROM loans WHERE deleted_at IS NULL AND status IN ('Active', 'Overdue') AND (assigned_agent_id IS NULL OR assigned_agent_id = ?) ORDER BY created_at DESC",
    [user.id]
  );
  const [payments] = await db.execute("SELECT * FROM payments ORDER BY created_at DESC");
  const [schedules] = await db.execute("SELECT * FROM repayment_schedule ORDER BY due_date ASC");
  const [repaymentRequests] = await db.execute("SELECT * FROM repayment_requests ORDER BY created_at DESC");

  const mappedLoans = loans.map(mapLoan);
  const mappedPayments = payments.map(mapPayment);
  const mappedSchedules = schedules.map(mapSchedule);
  const mappedRequests = repaymentRequests.map(mapRepaymentRequest);

  // Only include borrowers who have at least one non-trashed Active/Overdue loan
  const borrowerSeen = {};
  const borrowers = [];
  mappedLoans.forEach((l) => {
    const key = String(l.email || l.customer || l.id).toLowerCase();
    if (borrowerSeen[key]) return;
    borrowerSeen[key] = true;
    borrowers.push({
      id: l.borrowerId ? ("USR-" + l.borrowerId) : l.id,
      loanId: l.id,
      name: l.customer,
      email: l.email,
      channel: "ONLINE",
      status: l.status
    });
  });

  const activeLoans = mappedLoans;
  const overdueLoans = activeLoans.filter((l) => l.status === "Overdue");
  const todayStr = new Date().toISOString().slice(0, 10);
  const pendingPayments = activeLoans.filter((l) => l.status === "Active" || l.status === "Overdue");
  const todayTarget = activeLoans.reduce((s, l) => s + (Number(l.emi) || 0), 0);
  const verifiedCollections = mappedPayments
    .filter((p) => String(p.date || "").slice(0, 10) === todayStr)
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const totalCollected = mappedPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);

  const weeklyOverview = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => ({
    day,
    verified: 0,
    expected: 0
  }));

  return {
    ok: true,
    authenticated: true,
    agent: user,
    department: user.name || "Collection Department",
    scope: "All Authorized Borrower Accounts",
    borrowers,
    loans: mappedLoans,
    payments: mappedPayments,
    schedules: mappedSchedules,
    pendingPayments,
    overdueLoans,
    repaymentRequests: mappedRequests,
    weeklyOverview,
    metrics: {
      assignedCount: borrowers.length,
      dueToday: activeLoans.length,
      todayTarget,
      verifiedCollections: verifiedCollections || totalCollected,
      pendingToday: Math.max(0, todayTarget - verifiedCollections),
      overdueCount: overdueLoans.length
    }
  };
}

async function softDeleteCustomerBackend(idParam, actorName = "Lender", screen = "KYC Verification") {
  await ensureLendingSchema();
  const numId = Number(String(idParam || "").replace(/^USR-/i, ""));
  if (!numId) return { ok: false, status: 400, error: "Invalid customer ID." };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT id, name, email, deleted_at FROM users WHERE id = ? LIMIT 1", [numId]);
    if (rows.length === 0) {
      await conn.rollback();
      return { ok: false, status: 404, error: "Customer not found." };
    }
    const u = rows[0];
    await conn.execute(
      "UPDATE users SET deleted_at = NOW(), deleted_by = ?, deleted_from_screen = ? WHERE id = ?",
      [actorName, screen, numId]
    );
    await conn.execute(
      "UPDATE loan_applications SET deleted_at = NOW(), deleted_by = ?, deleted_from_screen = ? WHERE (borrower_id = ? OR LOWER(borrower_email) = LOWER(?)) AND deleted_at IS NULL",
      [actorName, screen, numId, u.email]
    );
    await conn.execute(
      "UPDATE loans SET deleted_at = NOW(), deleted_by = ?, deleted_from_screen = ? WHERE (borrower_id = ? OR LOWER(customer_email) = LOWER(?)) AND deleted_at IS NULL",
      [actorName, screen, numId, u.email]
    );
    await conn.commit();
    return { ok: true, id: "USR-" + numId, name: u.name };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function restoreCustomerBackend(idParam) {
  await ensureLendingSchema();
  const numId = Number(String(idParam || "").replace(/^USR-/i, ""));
  if (!numId) return { ok: false, status: 400, error: "Invalid customer ID." };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute("SELECT id, name, email FROM users WHERE id = ? LIMIT 1", [numId]);
    if (rows.length === 0) {
      await conn.rollback();
      return { ok: false, status: 404, error: "Customer not found in Trash." };
    }
    const u = rows[0];
    await conn.execute("UPDATE users SET deleted_at = NULL, deleted_by = NULL, deleted_from_screen = NULL WHERE id = ?", [numId]);
    await conn.execute(
      "UPDATE loan_applications SET deleted_at = NULL, deleted_by = NULL, deleted_from_screen = NULL WHERE borrower_id = ? OR LOWER(borrower_email) = LOWER(?)",
      [numId, u.email]
    );
    await conn.execute(
      "UPDATE loans SET deleted_at = NULL, deleted_by = NULL, deleted_from_screen = NULL WHERE borrower_id = ? OR LOWER(customer_email) = LOWER(?)",
      [numId, u.email]
    );
    await conn.commit();
    return { ok: true, id: "USR-" + numId, name: u.name };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function sendPaymentReminder(actor, payload) {
  await ensureLendingSchema();
  const loanId = String(payload.loanId || "").trim();
  const customerName = String(payload.customerName || "Borrower").trim();
  const customerEmail = String(payload.email || "").trim();
  const amountDue = Number(payload.amountDue) || 0;
  if (!loanId) return { ok: false, status: 400, error: "Loan ID is required." };

  let resolvedEmail = customerEmail;
  if (!resolvedEmail || resolvedEmail === "-") {
    const [loanRows] = await db.execute("SELECT customer_email FROM loans WHERE id = ? LIMIT 1", [loanId]);
    if (loanRows.length > 0 && loanRows[0].customer_email) {
      resolvedEmail = loanRows[0].customer_email;
    }
  }

  await db.execute(
    `INSERT INTO payment_reminders (loan_id, customer_name, customer_email, amount_due, channel, status, sent_by_user_id)
     VALUES (?, ?, ?, ?, 'EMAIL', 'Sent', ?)`,
    [loanId, customerName, resolvedEmail || null, amountDue, actor.id || null]
  );

  return {
    ok: true,
    reminder: {
      loanId,
      customerName,
      email: resolvedEmail || "registered email",
      amountDue,
      channel: "EMAIL",
      status: "Sent",
      sentAt: new Date().toISOString()
    }
  };
}

async function getAdminReportsData() {
  await ensureLendingSchema();
  const [borrowers] = await db.execute(
    "SELECT id, name, email, role, status, created_at FROM users WHERE role = 'borrower' AND status != 'pending' AND deleted_at IS NULL ORDER BY id DESC"
  );
  const [staff] = await db.execute(
    "SELECT id, name, email, role, status, created_at FROM users WHERE role != 'borrower' AND deleted_at IS NULL ORDER BY id DESC"
  );
  const [applications] = await db.execute("SELECT * FROM loan_applications WHERE deleted_at IS NULL ORDER BY created_at DESC");
  const [loans] = await db.execute("SELECT * FROM loans WHERE deleted_at IS NULL ORDER BY created_at DESC");
  const [payments] = await db.execute("SELECT * FROM payments ORDER BY created_at DESC");
  const totalDisbursed = loans.reduce((s, l) => s + (Number(l.principal) || 0), 0);
  const totalOutstanding = loans.reduce((s, l) => s + (Number(l.outstanding) || 0), 0);
  const totalCollected = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  return {
    ok: true,
    borrowers,
    staff,
    applications: applications.map(mapApplication),
    loans: loans.map(mapLoan),
    payments: payments.map(mapPayment),
    summary: {
      totalBorrowers: borrowers.length,
      totalStaff: staff.length,
      totalApplications: applications.length,
      activeLoans: loans.filter((l) => l.status === "Active" || l.status === "Overdue").length,
      totalDisbursed,
      totalOutstanding,
      totalCollected
    }
  };
}

module.exports = {
  submitApplication,
  reviewApplication,
  recordPayment,
  createRepaymentRequest,
  decideRepaymentRequest,
  getBorrowerDashboardData,
  getLenderDashboardData,
  getAgentDashboardData,
  getAdminReportsData,
  softDeleteCustomerBackend,
  restoreCustomerBackend,
  sendPaymentReminder
};
