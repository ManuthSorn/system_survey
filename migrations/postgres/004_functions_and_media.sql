-- PostgreSQL Migration 004: Public Functions, Project Private Functions (Advanced Script), and Option Images

ALTER TABLE projects ADD COLUMN IF NOT EXISTS advanced_script TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public_functions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    params_json TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL DEFAULT '',
    code TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public_function_versions (
    id TEXT PRIMARY KEY,
    function_id TEXT NOT NULL REFERENCES public_functions(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    params_json TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL DEFAULT '',
    code TEXT NOT NULL,
    change_note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (function_id, version_number)
);

CREATE TABLE IF NOT EXISTS project_script_versions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    script TEXT NOT NULL DEFAULT '',
    change_note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, version_number)
);

CREATE TABLE IF NOT EXISTS option_images (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_public_functions_name ON public_functions(name);
CREATE INDEX IF NOT EXISTS idx_public_fn_versions_fn ON public_function_versions(function_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_project_script_versions_proj ON project_script_versions(project_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_option_images_q ON option_images(questionnaire_id);
