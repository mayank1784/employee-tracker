-- Jainco Work Tracker — D1 schema
-- Run: npx wrangler d1 execute jainco-work-tracker --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner','employee')),
  pin_hash      TEXT NOT NULL,
  pin_salt      TEXT NOT NULL,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  notes           TEXT,
  platform        TEXT,
  account         TEXT,
  category        TEXT,
  priority        TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
  start_date      TEXT NOT NULL,           -- YYYY-MM-DD (IST)
  due_date        TEXT NOT NULL,           -- YYYY-MM-DD (IST)
  status          TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','blocked','done')),
  blocked_reason  TEXT,
  assigned_to     INTEGER REFERENCES users(id),
  created_by      INTEGER NOT NULL REFERENCES users(id),
  created_by_role TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);

-- Daily status updates on a task ("Din band karo")
CREATE TABLE IF NOT EXISTS task_updates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  status      TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_updates_task ON task_updates(task_id);

-- Work log entries (timer, manual or AI-parsed)
CREATE TABLE IF NOT EXISTS work_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  task_id      INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  platform     TEXT NOT NULL,
  account      TEXT NOT NULL,
  category     TEXT NOT NULL,
  description  TEXT NOT NULL,
  proof        TEXT,
  started_at   TEXT NOT NULL,              -- ISO UTC
  ended_at     TEXT,                       -- NULL = timer running
  minutes      INTEGER,
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','timer','ai')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_logs_started ON work_logs(started_at);
CREATE INDEX IF NOT EXISTS idx_logs_user ON work_logs(user_id);
-- per-task time/count lookups (without this, the task list scans every log for every open task)
CREATE INDEX IF NOT EXISTS idx_logs_task ON work_logs(task_id);
-- running timers only (tiny partial index)
CREATE INDEX IF NOT EXISTS idx_logs_running ON work_logs(user_id) WHERE ended_at IS NULL;

-- AI summaries
CREATE TABLE IF NOT EXISTS summaries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL CHECK (kind IN ('daily','weekly')),
  period      TEXT NOT NULL,               -- date (daily) or start date (weekly)
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(kind, period)
);

-- ---------- notifications ----------
CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  task_id     INTEGER,
  link        TEXT,                        -- app tab to open: today | tasks | dash | logs
  dedupe_key  TEXT UNIQUE,                 -- same key is never sent twice
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id);
CREATE INDEX IF NOT EXISTS idx_notif_unread ON notifications(user_id) WHERE read_at IS NULL;

-- Web Push subscriptions (one per browser / phone)
CREATE TABLE IF NOT EXISTS push_subs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT,
  auth        TEXT,
  ua          TEXT,
  fail_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subs(user_id);

-- per-user: notification types muted on phone (JSON array); in-app list always keeps them
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id   INTEGER PRIMARY KEY REFERENCES users(id),
  push_off  TEXT NOT NULL DEFAULT '[]'
);

-- owner settings (notification timings, work days)
CREATE TABLE IF NOT EXISTS app_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- which daily scheduled checks already ran ("2026-12-15:digest")
CREATE TABLE IF NOT EXISTS job_runs (
  key         TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- emergency alerts: must be acknowledged; re-sent if ignored
CREATE TABLE IF NOT EXISTS emergencies (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user     INTEGER NOT NULL REFERENCES users(id),
  to_user       INTEGER NOT NULL REFERENCES users(id),
  task_id       INTEGER,
  note          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_push_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  repushes      INTEGER NOT NULL DEFAULT 0,
  ack_at        TEXT,
  ack_reply     TEXT
);
CREATE INDEX IF NOT EXISTS idx_emerg_open ON emergencies(to_user) WHERE ack_at IS NULL;
