require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const db = require("./config/db");
const { ensureLendingSchema } = require("./services/lendingSchema");
const authRoutes = require("./routes/authRoutes");
const lenderRoutes = require("./routes/lenderRoutes");
const agentRoutes = require("./routes/agentRoutes");
const lendingRoutes = require("./routes/lendingRoutes");

const app = express();

app.use(helmet());

const configuredOrigins = String(process.env.FRONTEND_URL || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const defaultDevOrigins = [
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
];

const allowedOrigins = new Set([...configuredOrigins, ...defaultDevOrigins]);

app.use(
  cors({
    origin(origin, callback) {
      // Allow requests without Origin (curl/health checks) or configured frontend origins
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS: Origin not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"]
  })
);

app.use(express.json({ limit: "64kb" }));

app.get("/", (req, res) => {
  res.send("CredNexa Backend Running");
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/auth", authRoutes);
app.use("/api/lender", lenderRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/lending", lendingRoutes);

app.use((err, req, res, next) => {
  if (err && err.message && err.message.startsWith("CORS:")) {
    return res.status(403).json({ ok: false, error: err.message });
  }
  return next(err);
});

const PORT = process.env.PORT || 5000;

async function ensureUsersTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      mobile VARCHAR(32) NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'borrower',
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function ensureSessionsTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      id VARCHAR(64) PRIMARY KEY,
      user_id INT NOT NULL,
      csrf_token VARCHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      revoked_at DATETIME NULL DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sessions_user (user_id),
      INDEX idx_sessions_expires (expires_at),
      CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
}

async function startServer() {
  try {
    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is not configured in backend/.env");
    }

    await db.query("SELECT 1");
    await ensureUsersTable();
    await ensureSessionsTable();
    await ensureLendingSchema();
    console.log("MySQL Database Connected");

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`CredNexa Server Running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Database Connection Failed:", error.message);
    process.exit(1);
  }
}

startServer();
