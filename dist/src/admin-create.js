import { z } from 'zod';
import { hashPassword } from "./auth/auth.js";
import { getConfig } from "./config.js";
import { audit, migrate, one, openDatabase, run, transaction } from "./db.js";
const credentials = z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: z.string().min(12).max(128),
}).safeParse({
    name: process.env.COMFORT_SKIN_ADMIN_NAME,
    email: process.env.COMFORT_SKIN_ADMIN_EMAIL,
    password: process.env.COMFORT_SKIN_ADMIN_PASSWORD,
});
if (!credentials.success) {
    throw new Error('Set COMFORT_SKIN_ADMIN_NAME, COMFORT_SKIN_ADMIN_EMAIL and a 12 to 128 character COMFORT_SKIN_ADMIN_PASSWORD.');
}
const db = openDatabase(getConfig().databasePath);
try {
    migrate(db);
    const { name, email, password } = credentials.data;
    const passwordHash = hashPassword(password);
    transaction(db, () => {
        if (one(db, "SELECT id FROM users WHERE role = 'admin' LIMIT 1")) {
            throw new Error('An administrator already exists. Manage account roles from the staff workspace.');
        }
        const result = run(db, "INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,'admin')", name, email, passwordHash);
        audit(db, { action: 'bootstrap_admin', entity: 'user', entityId: Number(result.lastInsertRowid) });
    });
    console.log('Initial administrator created.');
}
finally {
    db.close();
}
