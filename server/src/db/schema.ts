import { getDb } from './connection.js';

export function initSchema(): void {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS openings (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      eco TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('white', 'black')),
      family TEXT NOT NULL,
      description TEXT NOT NULL,
      difficulty TEXT NOT NULL DEFAULT 'Deep Theory',
      is_curated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_openings_user ON openings(user_id);
    CREATE INDEX IF NOT EXISTS idx_openings_curated ON openings(is_curated);

    CREATE TABLE IF NOT EXISTS move_nodes (
      id TEXT PRIMARY KEY,
      opening_id TEXT NOT NULL REFERENCES openings(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES move_nodes(id) ON DELETE CASCADE,
      ply INTEGER NOT NULL,
      san TEXT NOT NULL,
      uci TEXT NOT NULL,
      fen_before TEXT NOT NULL,
      fen_after TEXT NOT NULL,
      variation_name TEXT,
      comment TEXT NOT NULL DEFAULT '',
      nag TEXT,
      is_mainline INTEGER NOT NULL DEFAULT 0,
      is_trap INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_nodes_opening ON move_nodes(opening_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_parent ON move_nodes(parent_id);

    CREATE TABLE IF NOT EXISTS card_progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL REFERENCES move_nodes(id) ON DELETE CASCADE,
      opening_id TEXT NOT NULL REFERENCES openings(id) ON DELETE CASCADE,
      state TEXT NOT NULL DEFAULT 'new',
      stability_days REAL NOT NULL DEFAULT 0,
      ease_factor REAL NOT NULL DEFAULT 2.5,
      interval_days REAL NOT NULL DEFAULT 0,
      repetitions INTEGER NOT NULL DEFAULT 0,
      lapses INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      hint_count INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      last_rating INTEGER,
      last_reviewed_at TEXT,
      due_at TEXT NOT NULL,
      avg_response_ms INTEGER,
      PRIMARY KEY (user_id, node_id)
    );

    CREATE INDEX IF NOT EXISTS idx_progress_user_opening ON card_progress(user_id, opening_id);
    CREATE INDEX IF NOT EXISTS idx_progress_user_due ON card_progress(user_id, due_at);

    CREATE TABLE IF NOT EXISTS review_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      opening_id TEXT NOT NULL REFERENCES openings(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL REFERENCES move_nodes(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL,
      mistakes INTEGER NOT NULL DEFAULT 0,
      used_hint INTEGER NOT NULL DEFAULT 0,
      played_alternative INTEGER NOT NULL DEFAULT 0,
      response_ms INTEGER NOT NULL,
      mode TEXT NOT NULL,
      prev_snapshot_json TEXT,
      reviewed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_review_logs_user_date ON review_logs(user_id, reviewed_at);

    CREATE TABLE IF NOT EXISTS scenario_attempts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scenario_id TEXT NOT NULL,
      opening_id TEXT,
      played_uci TEXT NOT NULL,
      played_san TEXT NOT NULL,
      classification TEXT NOT NULL,
      cp_loss INTEGER,
      solved INTEGER NOT NULL DEFAULT 0,
      attempted_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scenario_attempts_user ON scenario_attempts(user_id, scenario_id);
  `);
}
