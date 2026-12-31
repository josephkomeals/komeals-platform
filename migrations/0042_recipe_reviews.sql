-- Managers app: orders the Kitchen app closed with different ingredient amounts get checked by a manager.
-- One review per close (the audit log row that recorded it). Adds a table only.
CREATE TABLE recipe_reviews (
  audit_id     INTEGER PRIMARY KEY REFERENCES audit_log(id),
  katana_mo_id INTEGER NOT NULL,
  order_no     TEXT,
  outcome      TEXT    NOT NULL CHECK (outcome IN ('ok', 'change_recipe', 'adjust')),
  note         TEXT,
  task_id      INTEGER REFERENCES mgr_tasks(id),   -- follow-up task made for "change the recipe"
  reviewed_by  INTEGER NOT NULL REFERENCES users(id),
  reviewed_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
