const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
const readline = require("readline");
const argon2 = require("argon2");
const db = require("../config/db");

function askText(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (ans) => {
      rl.close();
      resolve(String(ans || "").trim());
    });
  });
}

function askHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      return askText(question).then(resolve);
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let value = "";
    function onData(ch) {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        stdin.setRawMode(Boolean(wasRaw));
        process.stdout.write("\n");
        process.exit(1);
      } else if (ch === "\u007f" || ch === "\b") {
        if (value.length > 0) value = value.slice(0, -1);
      } else {
        value += ch;
      }
    }
    stdin.on("data", onData);
  });
}

async function ensureCollectionAgentRoleColumn() {
  try {
    await db.query("ALTER TABLE users MODIFY COLUMN role VARCHAR(32) NOT NULL DEFAULT 'borrower'");
  } catch (e) {
    // Ignore if already compatible
  }
}

async function upsertCollectionAgent(options = {}) {
  const interactive = !options.nonInteractive;
  await ensureCollectionAgentRoleColumn();

  const [existingAgentRows] = await db.execute(
    "SELECT id, name, email, status FROM users WHERE role = 'collection_agent' LIMIT 1"
  );

  if (existingAgentRows.length > 0) {
    const existing = existingAgentRows[0];
    console.log(`Collection Agent account already exists (${existing.email}).`);
    const answer = interactive
      ? await askText("Do you want to reset its password instead? (y/N): ")
      : (options.resetIfExists ? "y" : "n");

    if (answer.toLowerCase() !== "y" && answer.toLowerCase() !== "yes") {
      console.log("No changes made. Maintaining the single shared Collection Department account.");
      return { ok: true, action: "skipped", email: existing.email };
    }

    const newPwd = interactive ? await askHidden("Enter new password (min 12 chars): ") : String(options.password || "");
    const confirmPwd = interactive ? await askHidden("Confirm new password: ") : String(options.confirmPassword || "");

    if (newPwd.length < 12) {
      throw new Error("Password must contain at least 12 characters.");
    }
    if (newPwd !== confirmPwd) {
      throw new Error("Passwords do not match.");
    }

    const passwordHash = await argon2.hash(newPwd);
    await db.execute(
      "UPDATE users SET password_hash = ?, status = 'active' WHERE id = ?",
      [passwordHash, existing.id]
    );
    console.log("Collection Agent Password Reset Successfully");
    console.log("Email:", existing.email);
    return { ok: true, action: "reset", email: existing.email };
  }

  const rawEmail = interactive ? await askText("Enter Collection Agent email: ") : String(options.email || "");
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Please enter a valid email address.");
  }

  const [conflict] = await db.execute("SELECT id, role FROM users WHERE email = ? LIMIT 1", [email]);
  if (conflict.length > 0) {
    throw new Error(`Email ${email} is already used by another account (role: ${conflict[0].role}).`);
  }

  const pwd = interactive ? await askHidden("Enter password (min 12 chars): ") : String(options.password || "");
  const confirmPwd = interactive ? await askHidden("Confirm password: ") : String(options.confirmPassword || "");
  if (pwd.length < 12) {
    throw new Error("Password must contain at least 12 characters.");
  }
  if (pwd !== confirmPwd) {
    throw new Error("Passwords do not match.");
  }

  const passwordHash = await argon2.hash(pwd);
  await db.execute(
    "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'collection_agent', 'active')",
    ["Collection Department", email, passwordHash]
  );

  console.log("Collection Agent Account Created Successfully");
  console.log("Name: Collection Department");
  console.log("Email:", email);
  console.log("Role: collection_agent");
  return { ok: true, action: "created", email };
}

if (require.main === module) {
  upsertCollectionAgent()
    .catch((err) => {
      console.error("Error:", err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await db.end();
    });
}

module.exports = { upsertCollectionAgent, ensureCollectionAgentRoleColumn };
