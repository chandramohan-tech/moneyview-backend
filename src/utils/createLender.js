const db = require("../config/db");
const argon2 = require("argon2");
const crypto = require("crypto");

async function createLender() {
    try {
        const name = "CredNexa Lender";
        const email = "lender@crednexa.com";

        const [existing] = await db.execute(
            "SELECT id FROM users WHERE email = ?",
            [email]
        );

        if (existing.length > 0) {
            console.log("Lender account already exists");
            return;
        }

        const password = crypto.randomBytes(18)
            .toString("base64url");

        const passwordHash = await argon2.hash(password);

        await db.execute(
            `INSERT INTO users 
      (name, email, password_hash, role, status)
      VALUES (?, ?, ?, ?, ?)`,
            [
                name,
                email,
                passwordHash,
                "lender",
                "active"
            ]
        );

        console.log("Lender Account Created Successfully");
        console.log("Email:", email);
        console.log("Password:", password);

    } catch (error) {
        console.error("Error:", error.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
}

createLender();