ALTER TABLE products ADD COLUMN information TEXT
  CHECK (information IS NULL OR (json_valid(information) AND json_type(information) = 'array'));
