-- foreign-key-rebuild
CREATE TABLE users_contact_identity (
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE COLLATE NOCASE,
  phone TEXT UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin','inventory','orders','finance','marketing')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  contact_verified_at INTEGER,
  CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CHECK (role = 'customer' OR email IS NOT NULL)
);

INSERT INTO users_contact_identity (id, email, name, password_hash, role, active, created_at)
SELECT id, email, name, password_hash, role, active, created_at FROM users;

DROP TABLE users;
ALTER TABLE users_contact_identity RENAME TO users;

CREATE TABLE contact_challenges (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('email', 'phone')),
  contact TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  origin TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  used_at INTEGER
);

CREATE INDEX contact_challenges_by_contact ON contact_challenges(kind, contact, created_at);
CREATE INDEX contact_challenges_by_origin ON contact_challenges(origin, kind, created_at);
CREATE INDEX contact_challenges_by_expiry ON contact_challenges(expires_at);

CREATE TABLE checkout_contact_proofs (
  token_hash TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('email', 'phone')),
  contact TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX checkout_contact_proofs_by_expiry ON checkout_contact_proofs(expires_at);
