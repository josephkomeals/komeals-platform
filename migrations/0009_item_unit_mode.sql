-- How the Kitchen app shows an item's amounts: 'auto' picks the best-fitting unit for each amount
-- (10 kg → 1 case when a case is 10 kg; 0.1 kg → 100 g); 'fixed' always uses the item's default unit.
ALTER TABLE items ADD COLUMN unit_mode TEXT NOT NULL DEFAULT 'auto' CHECK (unit_mode IN ('auto', 'fixed'));
