-- PostgreSQL Extensions: Page View tracking and Uploaded Files metadata

CREATE TABLE IF NOT EXISTS survey_views (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    link_id TEXT REFERENCES links(id) ON DELETE SET NULL,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_agent TEXT
);

CREATE TABLE IF NOT EXISTS uploaded_files (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    link_id TEXT REFERENCES links(id) ON DELETE SET NULL,
    question_stable_id TEXT NOT NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_survey_views_q ON survey_views(questionnaire_id, viewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_survey_views_link ON survey_views(link_id);
CREATE INDEX IF NOT EXISTS idx_uploaded_files_q ON uploaded_files(questionnaire_id);
