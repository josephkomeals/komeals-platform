-- Quality check per item (Joseph, 31 Dec 2026): switch QC on for an item and set its own questions.
-- Only items with QC on go to the managers app's QC list. Adds tables only.

CREATE TABLE item_qc (
  item_id     INTEGER PRIMARY KEY REFERENCES items(id),
  enabled     INTEGER NOT NULL DEFAULT 0,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The questions asked in that item's QC check, in order. Old questions are switched off, never deleted,
-- so past answers keep their question.
CREATE TABLE item_qc_questions (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id   INTEGER NOT NULL REFERENCES items(id),
  rank      INTEGER NOT NULL,
  label     TEXT    NOT NULL,
  type      TEXT    NOT NULL CHECK (type IN ('photo', 'rating', 'yesno', 'number', 'text', 'choice')),
  options   TEXT,                              -- choice: one option per line
  required  INTEGER NOT NULL DEFAULT 1,
  active    INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX item_qc_questions_item ON item_qc_questions (item_id, active, rank);

-- Answers to those questions on one QC check. A photo answer keeps the photo here or in Google Drive.
CREATE TABLE qc_answers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  qc_id         INTEGER NOT NULL REFERENCES qc_checks(id),
  question_id   INTEGER NOT NULL REFERENCES item_qc_questions(id),
  value         TEXT,
  mime          TEXT,
  photo_b64     TEXT,
  drive_file_id TEXT,
  file_name     TEXT,
  answered_by   INTEGER NOT NULL REFERENCES users(id),
  answered_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX qc_answers_qc ON qc_answers (qc_id, question_id);

-- Which item a QC check was for (to list results on the item page).
ALTER TABLE qc_checks ADD COLUMN item_id INTEGER REFERENCES items(id);
