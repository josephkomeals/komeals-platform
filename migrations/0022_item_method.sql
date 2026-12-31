-- Method (cooking / prep steps) for each item, shown to the kitchen on the job screen under the recipe.
-- One step per line. Edited by the office from the job screen; every change is in the audit log.
CREATE TABLE item_method (
  item_id     INTEGER PRIMARY KEY REFERENCES items(id),
  method      TEXT    NOT NULL,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
