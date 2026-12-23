const db = require("../config/db");

async function ensureLendingSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS loan_applications (
      id VARCHAR(32) PRIMARY KEY,
      borrower_id INT NULL,
      borrower_name VARCHAR(120) NOT NULL,
      borrower_email VARCHAR(255) NOT NULL,
      mobile VARCHAR(32) NULL,
      city VARCHAR(80) NULL,
      loan_type VARCHAR(64) NOT NULL DEFAULT 'Personal Loan',
      amount DECIMAL(14,2) NOT NULL,
      tenure_months INT NOT NULL DEFAULT 12,
      purpose VARCHAR(255) NULL,
      employment VARCHAR(64) NULL,
      monthly_income DECIMAL(14,2) NULL,
      channel VARCHAR(32) NOT NULL DEFAULT 'ONLINE',
      stage VARCHAR(32) NOT NULL DEFAULT 'Submitted',
      sanctioned_amount DECIMAL(14,2) NULL,
      sanctioned_rate DECIMAL(5,2) NULL,
      sanctioned_tenure INT NULL,
      decision_reason TEXT NULL,
      reviewer_notes TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_app_borrower (borrower_id),
      INDEX idx_app_email (borrower_email),
      INDEX idx_app_stage (stage)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS loans (
      id VARCHAR(32) PRIMARY KEY,
      application_id VARCHAR(32) NULL,
      borrower_id INT NULL,
      customer_name VARCHAR(120) NOT NULL,
      customer_email VARCHAR(255) NOT NULL,
      loan_type VARCHAR(64) NOT NULL DEFAULT 'Personal Loan',
      principal DECIMAL(14,2) NOT NULL,
      outstanding DECIMAL(14,2) NOT NULL,
      interest_rate DECIMAL(5,2) NOT NULL DEFAULT 12.00,
      tenure_months INT NOT NULL DEFAULT 12,
      emi DECIMAL(14,2) NOT NULL,
      paid_emis INT NOT NULL DEFAULT 0,
      next_due DATE NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'Active',
      disbursed_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_loans_borrower (borrower_id),
      INDEX idx_loans_email (customer_email),
      INDEX idx_loans_status (status)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS repayment_schedule (
      id INT AUTO_INCREMENT PRIMARY KEY,
      loan_id VARCHAR(32) NOT NULL,
      installment_no INT NOT NULL,
      due_date DATE NOT NULL,
      emi_amount DECIMAL(14,2) NOT NULL,
      principal_part DECIMAL(14,2) NOT NULL,
      interest_part DECIMAL(14,2) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'Pending',
      paid_at DATETIME NULL,
      UNIQUE KEY uk_loan_inst (loan_id, installment_no),
      INDEX idx_sched_due (due_date)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      receipt_no VARCHAR(40) NOT NULL UNIQUE,
      loan_id VARCHAR(32) NOT NULL,
      borrower_id INT NULL,
      customer_name VARCHAR(120) NOT NULL,
      amount DECIMAL(14,2) NOT NULL,
      payment_date DATE NOT NULL,
      payment_mode VARCHAR(32) NOT NULL DEFAULT 'UPI',
      reference_no VARCHAR(64) NULL,
      idempotency_key VARCHAR(96) NOT NULL UNIQUE,
      recorded_by_user_id INT NULL,
      recorded_by_role VARCHAR(32) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_pay_loan (loan_id),
      INDEX idx_pay_borrower (borrower_id)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS repayment_requests (
      id VARCHAR(32) PRIMARY KEY,
      loan_id VARCHAR(32) NOT NULL,
      borrower_id INT NULL,
      customer_name VARCHAR(120) NOT NULL,
      customer_email VARCHAR(255) NOT NULL,
      request_type VARCHAR(64) NOT NULL,
      requested_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      requested_date DATE NULL,
      reason TEXT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'Pending',
      decision_reason TEXT NULL,
      decided_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_req_loan (loan_id),
      INDEX idx_req_borrower (borrower_id)
    )
  `);

  async function ensureColumn(table, column, defSql) {
    const [cols] = await db.execute(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column]
    );
    if (cols.length === 0) {
      await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${defSql}`);
    }
  }

  await ensureColumn("users", "deleted_at", "DATETIME NULL DEFAULT NULL");
  await ensureColumn("users", "deleted_by", "VARCHAR(120) NULL DEFAULT NULL");
  await ensureColumn("users", "deleted_from_screen", "VARCHAR(80) NULL DEFAULT NULL");

  await ensureColumn("loan_applications", "deleted_at", "DATETIME NULL DEFAULT NULL");
  await ensureColumn("loan_applications", "deleted_by", "VARCHAR(120) NULL DEFAULT NULL");
  await ensureColumn("loan_applications", "deleted_from_screen", "VARCHAR(80) NULL DEFAULT NULL");

  await ensureColumn("loans", "deleted_at", "DATETIME NULL DEFAULT NULL");
  await ensureColumn("loans", "deleted_by", "VARCHAR(120) NULL DEFAULT NULL");
  await ensureColumn("loans", "deleted_from_screen", "VARCHAR(80) NULL DEFAULT NULL");
  await ensureColumn("loans", "assigned_agent_id", "INT NULL DEFAULT NULL");

  await db.query(`
    CREATE TABLE IF NOT EXISTS payment_reminders (
      id INT AUTO_INCREMENT PRIMARY KEY,
      loan_id VARCHAR(32) NOT NULL,
      customer_name VARCHAR(120) NOT NULL,
      customer_email VARCHAR(255) NULL,
      amount_due DECIMAL(14,2) NOT NULL DEFAULT 0,
      channel VARCHAR(24) NOT NULL DEFAULT 'EMAIL',
      status VARCHAR(24) NOT NULL DEFAULT 'Sent',
      sent_by_user_id INT NULL,
      sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_rem_loan (loan_id)
    )
  `);
}

module.exports = { ensureLendingSchema };
