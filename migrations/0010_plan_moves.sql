-- Production calendar: blocks moved by hand on a week's plan (the plan itself is worked out from Katana each time).
-- Sandboxed: nothing here changes Katana. One row per moved block; "Undo hand moves" deletes that week's rows.
CREATE TABLE IF NOT EXISTS plan_moves (
  week       TEXT    NOT NULL,                 -- Monday of the week, YYYY-MM-DD
  block_key  TEXT    NOT NULL,                 -- e.g. '20478586|t0|0' (Katana MO id, task, part)
  row_name   TEXT    NOT NULL,                 -- person or machine it was moved to
  start_min  REAL    NOT NULL,                 -- minutes from Monday 07:00 on the calendar's working-day scale
  moved_by   INTEGER REFERENCES users(id),
  moved_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (week, block_key)
);
