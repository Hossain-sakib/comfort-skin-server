import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { migrate, openDatabase } from '../src/db.ts';

function legacyDatabase() {
  const db = openDatabase(':memory:');
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
  for (const name of ['001-core.sql', '002-backoffice.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
    db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
  }
  return db;
}

test('contact migration retains account ids, sessions and orders and accepts phone-only customers', () => {
  const db = legacyDatabase();
  try {
    db.exec(`INSERT INTO users (id, email, name, password_hash, role)
      VALUES (4, 'buyer@example.test', 'Buyer', 'customer-hash', 'customer'),
        (8, 'staff@example.test', 'Staff', 'staff-hash', 'admin');
      INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('staff-session', 8, 1700000000000);
      INSERT INTO orders (code, customer_id, customer_name, email, phone, address, channel,
        payment_method, subtotal, total, expires_at)
        VALUES ('CS-KEEP', 4, 'Buyer', 'buyer@example.test', '+8801712345678', '{}', 'retail', 'cod', 200, 200, 1700000000000);`);
    const before = db.prepare('SELECT id, email, name, password_hash, role, active, created_at FROM users ORDER BY id').all();

    migrate(db);
    migrate(db);
    assert.deepEqual(db.prepare('SELECT id, email, name, password_hash, role, active, created_at FROM users ORDER BY id').all(), before);
    assert.equal(db.prepare("SELECT user_id FROM sessions WHERE token_hash = 'staff-session'").get().user_id, 8);
    assert.equal(db.prepare("SELECT customer_id FROM orders WHERE code = 'CS-KEEP'").get().customer_id, 4);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);

    const add = db.prepare('INSERT INTO users (email, phone, name, password_hash, role) VALUES (?, ?, ?, ?, ?)');
    add.run(null, '+8801812345678', 'Phone buyer', 'unusable', 'customer');
    add.run(null, '+8801812345679', 'Second phone buyer', 'unusable', 'customer');
    assert.throws(() => add.run(null, '+8801812345678', 'Duplicate phone', 'unusable', 'customer'), /UNIQUE/);
    assert.throws(() => add.run('BUYER@EXAMPLE.TEST', null, 'Duplicate email', 'test-hash', 'customer'), /UNIQUE/);
    assert.throws(() => add.run(null, null, 'Missing contact', 'unusable', 'customer'), /CHECK/);
    assert.throws(() => add.run(null, '+8801812345680', 'Phone staff', 'unusable', 'orders'), /CHECK/);
    db.exec('DELETE FROM users WHERE id = 8');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
    assert.throws(() => db.exec('DELETE FROM users WHERE id = 4'), /FOREIGN KEY/);
  } finally {
    db.close();
  }
});

test('a failed foreign-key rebuild rolls back and re-enables foreign keys', () => {
  const db = legacyDatabase();
  try {
    db.exec(`PRAGMA foreign_keys = OFF;
      INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('dangling', 50, 1700000000000);
      PRAGMA foreign_keys = ON;`);
    assert.throws(() => migrate(db), /would break foreign-key references/);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'contact_challenges'").get(), undefined);
    assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE name = '003-contact-identity.sql'").get(), undefined);
    assert.throws(() => db.exec("INSERT INTO sessions VALUES ('another', 51, 1700000000000)"), /FOREIGN KEY/);
  } finally {
    db.close();
  }
});
