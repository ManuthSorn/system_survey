-- PostgreSQL Migration 006: Survey Templates

CREATE TABLE IF NOT EXISTS survey_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    current_version_id TEXT,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS survey_template_versions (
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES survey_templates(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1,
    change_note TEXT NOT NULL DEFAULT '',
    model_json TEXT NOT NULL,
    custom_css TEXT NOT NULL DEFAULT '',
    custom_js TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS template_assets (
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES survey_templates(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS default_template_id TEXT REFERENCES survey_templates(id) ON DELETE SET NULL;
ALTER TABLE questionnaires ADD COLUMN IF NOT EXISTS template_id TEXT REFERENCES survey_templates(id) ON DELETE SET NULL;
ALTER TABLE questionnaire_versions ADD COLUMN IF NOT EXISTS template_snapshot_json TEXT;

CREATE INDEX IF NOT EXISTS idx_survey_templates_updated ON survey_templates(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_template_versions_template ON survey_template_versions(template_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_template_assets_template ON template_assets(template_id);
CREATE INDEX IF NOT EXISTS idx_questionnaires_template ON questionnaires(template_id);
CREATE INDEX IF NOT EXISTS idx_projects_default_template ON projects(default_template_id);
