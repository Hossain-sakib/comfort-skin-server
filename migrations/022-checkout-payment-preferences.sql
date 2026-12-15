CREATE TABLE checkout_payment_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cod_enabled INTEGER NOT NULL CHECK (cod_enabled IN (0, 1))
);

INSERT INTO checkout_payment_preferences (id, cod_enabled) VALUES (1, 1);
