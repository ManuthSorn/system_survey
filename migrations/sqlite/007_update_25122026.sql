-- SQLite Migration 007: Multi-dimensional Cross-tables / Breakdowns & Multi-question Quota Configs
-- Column addition links.quota_config_json is applied idempotently in database.ts.

CREATE TABLE IF NOT EXISTS analysis_tables (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'CROSSTAB' CHECK (kind IN ('CROSSTAB', 'BREAKDOWN')),
    name TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analysis_tables_questionnaire ON analysis_tables(questionnaire_id, kind, created_at ASC);
