CREATE TABLE provider_connections (
  provider TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'production')),
  encrypted_credentials TEXT NOT NULL
);
