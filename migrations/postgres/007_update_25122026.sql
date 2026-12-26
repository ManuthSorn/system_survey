-- PostgreSQL Migration 007: Multi-dimensional Cross-tables / Breakdowns & Multi-question Quota Configs

ALTER TABLE links ADD COLUMN IF NOT EXISTS quota_config_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS analysis_tables (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'CROSSTAB' CHECK (kind IN ('CROSSTAB', 'BREAKDOWN')),
    name TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analysis_tables_questionnaire ON analysis_tables(questionnaire_id, kind, created_at ASC);
