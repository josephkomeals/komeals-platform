-- Teams & machines: the order people and machines are listed in (and shown on the production calendar). Set by drag and drop.
ALTER TABLE prod_resources ADD COLUMN sort_order INTEGER;
