-- Teams & machines: what time each person or machine starts, and dated days off (holidays, sick days, a machine being serviced).
ALTER TABLE prod_resources ADD COLUMN start_time TEXT NOT NULL DEFAULT '07:00'; -- HH:MM, London time
CREATE TABLE IF NOT EXISTS resource_days_off (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES prod_resources(id),
  from_date   TEXT    NOT NULL,                 -- YYYY-MM-DD
  to_date     TEXT    NOT NULL,                 -- YYYY-MM-DD, same as from_date for one day
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS resource_days_off_dates ON resource_days_off(to_date, from_date);
