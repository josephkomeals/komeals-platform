-- Kitchen app step clock: one row per stretch of work on a Katana make order step (operation row).
-- Start opens a row; Pause, Done or Done as recipe closes it. Time worked on a step = the sum of its rows.
-- Our own record of who worked when; Katana gets the total as the step's actual time.
CREATE TABLE op_step_time (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  katana_row_id  INTEGER NOT NULL,
  katana_mo_id   INTEGER NOT NULL,
  operation_name TEXT,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  operator_name  TEXT NOT NULL,
  started_at     TEXT NOT NULL,
  ended_at       TEXT,
  end_reason     TEXT CHECK (end_reason IN ('pause', 'done', 'close')),
  -- Katana's actual time on the step when our first stretch began (e.g. time entered in Katana itself), in seconds.
  base_seconds   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX op_step_time_row ON op_step_time (katana_row_id);
CREATE INDEX op_step_time_open ON op_step_time (user_id, ended_at);
