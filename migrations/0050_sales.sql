-- Sales dashboard (moved in from the KoMeals Sales Manager page). Adds tables only.
-- Numbered 0050 so it sorts after the other open branches' migrations (Kitchen 0020-0039, Managers 0040-0049).

-- One row per month: sales budgets by customer group, expense ceilings and the month's goal.
-- Locked once saved; an admin clicks Edit to unlock. Every save is in the audit log.
CREATE TABLE sales_budgets (
  month       TEXT    PRIMARY KEY,           -- 'YYYY-MM'
  menorah     REAL    NOT NULL DEFAULT 0,
  hkms        REAL    NOT NULL DEFAULT 0,
  rest        REAL    NOT NULL DEFAULT 0,
  labour      REAL    NOT NULL DEFAULT 0,
  overheads   REAL    NOT NULL DEFAULT 0,
  cogs        REAL    NOT NULL DEFAULT 0,
  other       REAL    NOT NULL DEFAULT 0,
  goal_text   TEXT,
  stretch     REAL    NOT NULL DEFAULT 0,
  set_by      TEXT,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Settings as JSON values: 'customer_words' (which Xero customers count as Menorah / HKMS)
-- and 'account_map' (which expense group each Xero account counts under).
CREATE TABLE sales_settings (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The one Xero organisation the app reads from (read-only scopes). An admin connects it once.
CREATE TABLE xero_connection (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  tenant_id      TEXT    NOT NULL,
  tenant_name    TEXT,
  refresh_token  TEXT    NOT NULL,
  access_token   TEXT,
  access_expires TEXT,
  connected_by   INTEGER REFERENCES users(id),
  connected_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Short-lived copies of Xero and Katana figures, so the page is quick and stays inside API limits.
CREATE TABLE sales_cache (
  key         TEXT    PRIMARY KEY,
  data        TEXT    NOT NULL,
  fetched_at  TEXT    NOT NULL
);
