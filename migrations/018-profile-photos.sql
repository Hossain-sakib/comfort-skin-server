CREATE TABLE user_profile_photos (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  image BLOB NOT NULL CHECK(length(image) BETWEEN 5 AND 262144)
);
