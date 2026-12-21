-- Pinned pages and records in each person's sidebar. Adds a table only.
-- Numbered 0016 so it sorts after the open Production PR's migrations (0003-0015).
CREATE TABLE favourites (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  href        TEXT    NOT NULL,
  label       TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, href)
);
