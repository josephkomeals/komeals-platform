-- Units of measure per item, beyond Katana's two (stock unit + purchase unit).
-- Each unit converts to the item's Katana stock unit: 1 unit = factor × stock unit.

ALTER TABLE items ADD COLUMN kind TEXT NOT NULL DEFAULT 'product';   -- 'product' or 'material' (ingredient/packaging)
ALTER TABLE items ADD COLUMN purchase_uom TEXT;                      -- Katana purchase unit, e.g. 'case'
ALTER TABLE items ADD COLUMN purchase_uom_rate REAL;                 -- 1 purchase unit = this many stock units

CREATE TABLE item_units (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id        INTEGER NOT NULL REFERENCES items(id),
  rank           INTEGER NOT NULL,
  name           TEXT    NOT NULL COLLATE NOCASE,   -- 'cup', 'scoop', 'tray'
  source         TEXT    NOT NULL CHECK (source IN ('katana', 'standard', 'custom')),
  eq_qty         REAL    NOT NULL,                  -- as entered: 1 unit equals eq_qty …
  eq_unit        TEXT    NOT NULL,                  -- … of this unit
  factor         REAL    NOT NULL,                  -- worked out: 1 unit = factor × stock unit
  show_operators INTEGER NOT NULL DEFAULT 1,
  is_default     INTEGER NOT NULL DEFAULT 0,        -- the unit operators see first
  UNIQUE (item_id, name)
);
CREATE INDEX item_units_item ON item_units(item_id, rank);
