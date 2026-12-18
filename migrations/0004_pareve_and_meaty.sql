-- Kosher kitchen: every machine is either Pareve or Meaty, and each item can only go in machines of its own kind.
-- Adds columns only; existing rows keep NULL until someone sets them.

ALTER TABLE prod_resources ADD COLUMN kosher TEXT CHECK (kosher IN ('pareve', 'meaty')); -- machines only
ALTER TABLE item_production ADD COLUMN kosher TEXT CHECK (kosher IN ('pareve', 'meaty'));
