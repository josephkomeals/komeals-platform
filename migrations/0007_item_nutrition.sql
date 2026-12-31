-- Nutrition and allergens for each item (Nutrition tab). Values are per 100 g (or 100 ml).
-- Locked once saved; "Edit" unlocks it. Every save goes in the audit log.
CREATE TABLE item_nutrition (
  item_id      INTEGER PRIMARY KEY REFERENCES items(id),
  per          TEXT    NOT NULL DEFAULT '100g' CHECK (per IN ('100g', '100ml')),
  energy_kj    REAL,
  energy_kcal  REAL,
  fat          REAL,
  saturates    REAL,
  carbs        REAL,
  sugars       REAL,
  fibre        REAL,
  protein      REAL,
  salt         REAL,
  allergens    TEXT,                 -- comma list of the 14 UK allergens it contains
  may_contain  TEXT,                 -- comma list: may contain (cross-contact)
  notes        TEXT,
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
