-- Default use-by for what the kitchen makes: number of days after the day it's made (e.g. 3).
-- The Kitchen app fills the expiry date from it on closing an order (operators can change it); it goes on the
-- Katana batch and on the date / batch label. NULL = no default.
ALTER TABLE items ADD COLUMN shelf_life_days INTEGER CHECK (shelf_life_days IS NULL OR shelf_life_days BETWEEN 0 AND 3650);
