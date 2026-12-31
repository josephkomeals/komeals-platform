-- Final dishes (orders linked to a sales order) are closed by a manager's QC check, not by the operator.
-- The operator's "Done" saves what they entered here (ingredient batches, any amounts they typed) and the
-- managers app lists the open rows as "Ready for QC". Approving closes the order in Katana and sets closed_at.
CREATE TABLE IF NOT EXISTS op_pending_close (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  katana_mo_id INTEGER NOT NULL UNIQUE,
  row_id INTEGER NOT NULL,
  order_no TEXT,
  form_json TEXT NOT NULL,
  user_id INTEGER,
  operator_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT,
  closed_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_op_pending_open ON op_pending_close (closed_at);
