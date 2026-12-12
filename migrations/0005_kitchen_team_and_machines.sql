-- The kitchen team and machines, so Teams & machines starts filled in. Rename or change them on that page.
-- Each machine type has one Pareve and one Meaty unit. INSERT OR IGNORE keeps anything already added by hand.

INSERT OR IGNORE INTO prod_resources (name, kind, machine_type, kosher, hours_per_day, days, auto_book) VALUES
  ('Jorgina', 'person', NULL, NULL, 9, '12345', 1),
  ('Pind',    'person', NULL, NULL, 9, '12345', 1),
  ('Ali',     'person', NULL, NULL, 9, '12345', 1),
  ('Venacio', 'person', NULL, NULL, 9, '12345', 1),
  ('Yosef',   'person', NULL, NULL, 9, '12345', 1),
  ('Micky',   'person', NULL, NULL, 9, '12345', 0),
  ('iCombi Meaty',         'machine', 'iCombi',        'meaty',  9, '12345', 0),
  ('iCombi Pareve',        'machine', 'iCombi',        'pareve', 9, '12345', 0),
  ('iVario Meaty',         'machine', 'iVario',        'meaty',  9, '12345', 0),
  ('iVario Pareve',        'machine', 'iVario',        'pareve', 9, '12345', 0),
  ('Blast chiller Meaty',  'machine', 'Blast chiller', 'meaty',  9, '12345', 0),
  ('Blast chiller Pareve', 'machine', 'Blast chiller', 'pareve', 9, '12345', 0);
