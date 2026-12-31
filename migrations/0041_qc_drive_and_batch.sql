-- Managers app: QC photos go to Google Drive (named by batch code), and QC records the batch code, use-by date and quantity made.
-- Adds columns and one table only.

-- The one Google Drive connection the app saves QC photos with (an admin connects it once in Managers → QC → Google Drive).
CREATE TABLE google_drive (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_token TEXT    NOT NULL,
  email         TEXT,
  folder_id     TEXT,
  connected_by  INTEGER REFERENCES users(id),
  connected_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

ALTER TABLE qc_photos ADD COLUMN drive_file_id TEXT;
ALTER TABLE qc_photos ADD COLUMN file_name TEXT;

ALTER TABLE qc_checks ADD COLUMN batch_code TEXT;
ALTER TABLE qc_checks ADD COLUMN expiry_date TEXT;   -- YYYY-MM-DD
ALTER TABLE qc_checks ADD COLUMN made_qty REAL;
