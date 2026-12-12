-- Short-lived copies of Katana answers (for example the Kitchen app's job list), so many tablets
-- opening at once don't go over Katana's limit of requests per minute. Safe to empty at any time.
CREATE TABLE katana_cache (
  key        TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
