-- PostgreSQL Migration 003: Distribution Modes (DRAFT / TEST / PRODUCTION) & Segment Quotas
ALTER TABLE links ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'PRODUCTION';
ALTER TABLE links ADD COLUMN IF NOT EXISTS quotas_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE responses ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_responses_is_test ON responses(questionnaire_id, is_test);
