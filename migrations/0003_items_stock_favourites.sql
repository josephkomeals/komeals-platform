-- Items (ingredients, sub-recipes, products), their stock levels, and per-user sidebar favourites.
-- Adds tables only; nothing existing changes.

CREATE TABLE items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  sku            TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  katana_id      TEXT    UNIQUE,                      -- set for items synced from Katana; their Katana fields are read-only here
  name           TEXT    NOT NULL,
  type           TEXT    NOT NULL CHECK (type IN ('ingredient', 'sub_recipe', 'product')),
  category       TEXT    NOT NULL DEFAULT '',
  base_unit      TEXT    NOT NULL DEFAULT 'kg',      -- kg, L, each, meals …
  cost_pence     INTEGER,                            -- cost per base unit, in pence
  reorder_at     REAL,                               -- in base units; NULL = no reorder point
  allergens      TEXT,                               -- comma list; '' = none; NULL = not recorded yet
  hechsher       TEXT    NOT NULL DEFAULT '',        -- comma list, e.g. 'KLBD, Badatz'
  batch_tracked  INTEGER NOT NULL DEFAULT 0,
  active         INTEGER NOT NULL DEFAULT 1,
  locked_at      TEXT,                               -- set when the record is locked (click Edit to unlock)
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX items_type ON items(type, active);

-- One row per item. Filled by the Katana sync while testing; later by make orders,
-- sales orders and purchase orders built here. Available = in_stock - committed + expected.
CREATE TABLE stock_levels (
  item_id     INTEGER PRIMARY KEY REFERENCES items(id),
  in_stock    REAL    NOT NULL DEFAULT 0,
  committed   REAL    NOT NULL DEFAULT 0,   -- needed by open make orders and sales orders
  expected    REAL    NOT NULL DEFAULT 0,   -- on open purchase orders and make orders
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Pinned pages and records in each person's sidebar.
CREATE TABLE favourites (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  href        TEXT    NOT NULL,
  label       TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, href)
);
