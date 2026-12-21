-- Example items and stock for a LOCAL or TEST database only. Never run against live.
--   npm run db:example:local
INSERT OR IGNORE INTO items (sku, name, type, category, base_unit, cost_pence, reorder_at, allergens, hechsher, batch_tracked) VALUES
 ('ING-0012', 'Chicken thigh, boneless', 'ingredient', 'Meat & poultry', 'kg', 680, 50, '', 'KLBD, Badatz', 1),
 ('ING-0031', 'Beef chuck, diced', 'ingredient', 'Meat & poultry', 'kg', 1120, 15, '', 'KLBD', 1),
 ('ING-0104', 'Basmati rice', 'ingredient', 'Dry goods', 'kg', 145, 40, '', 'KLBD', 0),
 ('ING-0110', 'Brown onions', 'ingredient', 'Veg & fruit', 'kg', 62, 20, '', '', 0),
 ('ING-0142', 'Extra virgin olive oil', 'ingredient', 'Oils & sauces', 'L', 590, 10, '', 'Badatz', 0),
 ('ING-0156', 'Potato starch', 'ingredient', 'Dry goods', 'kg', 230, 5, NULL, 'KLBD', 0),
 ('ING-0161', 'Breadcrumbs', 'ingredient', 'Dry goods', 'kg', 190, 10, 'Gluten', 'KLBD', 0),
 ('SUB-0007', 'Chicken stock', 'sub_recipe', 'Bases', 'L', 85, 10, 'Celery', 'KLBD', 1),
 ('PRD-0201', 'Chicken schnitzel, rice and veg', 'product', 'Main meals', 'meals', 395, 40, 'Gluten, Egg', 'KLBD', 1),
 ('PRD-0214', 'Beef stew with mash', 'product', 'Main meals', 'meals', 460, 20, NULL, 'KLBD', 1);
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 42.5, 38, 60 FROM items WHERE sku = 'ING-0012';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 18, 26, 0 FROM items WHERE sku = 'ING-0031';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 120, 35, 0 FROM items WHERE sku = 'ING-0104';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 35, 22, 50 FROM items WHERE sku = 'ING-0110';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 9, 6, 0 FROM items WHERE sku = 'ING-0142';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 0, 4, 0 FROM items WHERE sku = 'ING-0156';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 22, 8, 0 FROM items WHERE sku = 'ING-0161';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 24, 10, 0 FROM items WHERE sku = 'SUB-0007';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 64, 24, 0 FROM items WHERE sku = 'PRD-0201';
INSERT OR IGNORE INTO stock_levels (item_id, in_stock, committed, expected) SELECT id, 12, 40, 0 FROM items WHERE sku = 'PRD-0214';
