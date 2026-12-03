-- Production capacity planner: what can we make next week, given staff, machines and dishes?
-- Weekly totals for now; day-by-day scheduling can come later.

-- Staff pools and machines. Capacity per day = units × hours per day.
CREATE TABLE plan_resources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL UNIQUE COLLATE NOCASE,   -- e.g. 'Kitchen staff', 'Combi oven'
  kind          TEXT    NOT NULL CHECK (kind IN ('staff', 'machine')),
  units         REAL    NOT NULL DEFAULT 1,               -- people on shift / number of machines
  hours_per_day REAL    NOT NULL DEFAULT 8,
  days          TEXT    NOT NULL DEFAULT '12345',         -- working days, 1 = Mon … 7 = Sun
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Dishes, as the kitchen makes them: in batches.
CREATE TABLE plan_dishes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  batch_size     REAL    NOT NULL DEFAULT 1,              -- portions per batch
  usual_per_week REAL    NOT NULL DEFAULT 0,              -- portions we usually need a week
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- How long one batch of a dish takes on each resource (staff minutes = person-minutes).
CREATE TABLE plan_dish_usage (
  dish_id           INTEGER NOT NULL REFERENCES plan_dishes(id),
  resource_id       INTEGER NOT NULL REFERENCES plan_resources(id),
  minutes_per_batch REAL    NOT NULL,
  PRIMARY KEY (dish_id, resource_id)
);

-- One plan per week. Draft while playing; locked when agreed ("click Edit to unlock").
CREATE TABLE plan_weeks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  week_start  TEXT    NOT NULL UNIQUE,                    -- Monday, YYYY-MM-DD
  status      TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked')),
  notes       TEXT,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  locked_by   INTEGER REFERENCES users(id),
  locked_at   TEXT
);

-- Hours available per resource per day for that week (copied from the defaults, then adjusted).
CREATE TABLE plan_week_capacity (
  week_id     INTEGER NOT NULL REFERENCES plan_weeks(id),
  resource_id INTEGER NOT NULL REFERENCES plan_resources(id),
  day         INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),
  hours       REAL    NOT NULL,
  PRIMARY KEY (week_id, resource_id, day)
);

-- Portions wanted per dish that week.
CREATE TABLE plan_week_dishes (
  week_id  INTEGER NOT NULL REFERENCES plan_weeks(id),
  dish_id  INTEGER NOT NULL REFERENCES plan_dishes(id),
  portions REAL    NOT NULL,
  PRIMARY KEY (week_id, dish_id)
);
