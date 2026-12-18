-- Production calendar: per-dish planning controls. One row per dish (the Katana make order of the finished dish).
-- Sandboxed: nothing here changes Katana.
--   locked:        1 = the dish's blocks are frozen where they were when it was locked; other dishes are planned around them
--   locked_blocks: JSON copy of its blocks at lock time: [{k: block key, r: person / machine, s: start, e: end}] (minutes on lock_week's scale)
--   locked_qty:    the order quantity when it was locked, to spot changes in Katana afterwards
--   make_on / not_before: YYYY-MM-DD days the planner follows
CREATE TABLE IF NOT EXISTS plan_dishes (
  mo_id         INTEGER PRIMARY KEY,
  dish_name     TEXT,
  locked        INTEGER NOT NULL DEFAULT 0,
  lock_week     TEXT,
  locked_qty    REAL,
  locked_blocks TEXT,
  locked_by     INTEGER REFERENCES users(id),
  locked_at     TEXT,
  make_on       TEXT,
  not_before    TEXT,
  updated_by    INTEGER REFERENCES users(id),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
