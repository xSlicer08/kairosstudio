-- Kairos dashboard database (Cloudflare D1)

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  game_link TEXT NOT NULL,
  place_id TEXT,
  universe_id TEXT,
  game_name TEXT,
  game_icon TEXT,
  discord TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL,
  goals TEXT NOT NULL DEFAULT '[]',
  goal_other TEXT,
  message TEXT,
  shots TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT,
  updated_by TEXT,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_requests_created ON requests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_ip ON requests (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts ON login_attempts (ip_hash, at);
