CREATE INDEX orders_created_at_utc ON orders(datetime(created_at));
CREATE INDEX payment_events_created_at_utc ON payment_events(datetime(created_at));
