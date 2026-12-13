-- Production info: the usual batch size of an item (in its stock unit). Task times are entered per batch.
ALTER TABLE item_production ADD COLUMN batch_qty REAL;
