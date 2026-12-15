CREATE TABLE manual_payment_settings (
  provider TEXT PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('personal', 'merchant')),
  recipient TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
