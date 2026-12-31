-- Managers app (31 Dec 2026): tasks set for managers, comments, and QC of final dishes.
-- Adds tables only; nothing existing changes.

-- A task set by an admin (or a manager) for a manager. Done tasks stay, so there is a history.
CREATE TABLE mgr_tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT    NOT NULL,
  details      TEXT,
  assigned_to  INTEGER NOT NULL REFERENCES users(id),
  created_by   INTEGER NOT NULL REFERENCES users(id),
  due_date     TEXT,                                -- YYYY-MM-DD, London day
  status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  done_at      TEXT,
  done_by      INTEGER REFERENCES users(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mgr_tasks_who ON mgr_tasks (assigned_to, status);

-- Comments on any managers-app record: a task, a QC check, or a Katana make order.
CREATE TABLE mgr_comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  entity      TEXT    NOT NULL CHECK (entity IN ('task', 'qc', 'mo')),
  entity_id   INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  body        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX mgr_comments_on ON mgr_comments (entity, entity_id);

-- One QC check per finished make order of a final dish. Locked once approved or rejected.
CREATE TABLE qc_checks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  katana_mo_id  INTEGER NOT NULL UNIQUE,
  order_no      TEXT,
  product_name  TEXT,
  taste_rating  INTEGER CHECK (taste_rating BETWEEN 1 AND 5),
  result        TEXT    NOT NULL DEFAULT 'draft' CHECK (result IN ('draft', 'approved', 'rejected')),
  checked_by    INTEGER REFERENCES users(id),
  checked_at    TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- QC photos, shrunk in the browser to about 1200 px JPEG before upload (kept in the database for now; R2 later).
CREATE TABLE qc_photos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  qc_id       INTEGER NOT NULL REFERENCES qc_checks(id),
  kind        TEXT    NOT NULL CHECK (kind IN ('product', 'scale', 'label')),
  mime        TEXT    NOT NULL DEFAULT 'image/jpeg',
  data_b64    TEXT    NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  uploaded_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX qc_photos_qc ON qc_photos (qc_id, kind);
