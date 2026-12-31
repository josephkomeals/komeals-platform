-- Items (copied from Katana) and our own production info for each item: who does what, which machine, how long.
-- Katana stays the source for the item itself; the production info lives only here for now.

-- Items copied from Katana by "Sync from Katana". Re-syncing updates these columns; nothing else.
CREATE TABLE items (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  katana_variant_id INTEGER NOT NULL UNIQUE,
  katana_product_id INTEGER,
  sku               TEXT,
  name              TEXT    NOT NULL,
  uom               TEXT,                           -- Katana unit, e.g. pcs, kg, L
  category          TEXT,
  is_producible     INTEGER NOT NULL DEFAULT 0,
  synced_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX items_name ON items(name);

-- Everyone and every machine by name (Teams & machines).
CREATE TABLE prod_resources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL UNIQUE COLLATE NOCASE, -- 'Jorgina', 'iCombi 110'
  kind          TEXT    NOT NULL CHECK (kind IN ('person', 'machine')),
  machine_type  TEXT,                                   -- machines only: 'iCombi', 'iVario', 'Blast chiller'
  hours_per_day REAL    NOT NULL DEFAULT 9,
  days          TEXT    NOT NULL DEFAULT '12345',       -- 1 = Mon … 7 = Sun
  auto_book     INTEGER NOT NULL DEFAULT 1,             -- people: book them on the calendar
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One production record per item. Locked once saved; "Edit" unlocks it.
CREATE TABLE item_production (
  item_id     INTEGER PRIMARY KEY REFERENCES items(id),
  notes       TEXT,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Hands-on tasks, in order. Time = setup minutes once + minutes per `per_qty` of the item's unit.
CREATE TABLE item_tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     INTEGER NOT NULL REFERENCES items(id),
  rank        INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  resource_id INTEGER REFERENCES prod_resources(id),  -- NULL = anyone free
  setup_min   REAL    NOT NULL DEFAULT 0,
  minutes     REAL    NOT NULL DEFAULT 0,
  per_qty     REAL    NOT NULL DEFAULT 1
);
CREATE INDEX item_tasks_item ON item_tasks(item_id, rank);

-- Machine steps, in order, after the tasks. Cycles = amount ÷ qty_per_cycle, rounded up.
CREATE TABLE item_steps (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id           INTEGER NOT NULL REFERENCES items(id),
  rank              INTEGER NOT NULL,
  machine_type      TEXT    NOT NULL,                  -- any free one of this type…
  resource_id       INTEGER REFERENCES prod_resources(id), -- …or this one
  qty_per_cycle     REAL    NOT NULL,                  -- in the item's unit
  minutes_per_cycle REAL    NOT NULL,
  load_note         TEXT                               -- e.g. '15 trays × 16 slices'
);
CREATE INDEX item_steps_item ON item_steps(item_id, rank);
