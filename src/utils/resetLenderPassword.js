const db = require("../config/db");
const argon2 = require("argon2");

async function resetPassword() {
    try {
        const email = "lender@crednexa.com";
        const newPassword = process.env.NEW_LENDER_PASSWORD;

        if (!newPassword || newPassword.length < 12) {
            throw new Error("Password must contain at least 12 characters");
        }

        const passwordHash = await argon2.hash(newPassword);

        const [result] = await db.execute(
            `UPDATE users SET password_hash = ?
       WHERE email = ? AND role = 'lender'`,
            [passwordHash, email]
        );

        if (result.affectedRows === 0) {
            console.log("Lender account not found");
            return;
        }

        console.log("Password Changed Successfully");
        console.log("Email:", email);

    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
}

resetPassword();