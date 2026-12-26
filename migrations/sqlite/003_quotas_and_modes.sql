-- SQLite Migration 003: Distribution Modes (DRAFT / TEST / PRODUCTION) & Segment Quotas
-- Column additions on existing tables are applied idempotently in database.ts.
CREATE INDEX IF NOT EXISTS idx_responses_is_test ON responses(questionnaire_id, is_test);
