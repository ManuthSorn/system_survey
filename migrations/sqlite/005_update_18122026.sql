-- SQLite Migration 005: Answer Edit Data Log, Data Editor Permissions, Response Termination

CREATE TABLE IF NOT EXISTS answer_edit_logs (
    id TEXT PRIMARY KEY,
    response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
    question_stable_id TEXT NOT NULL,
    question_code TEXT,
    question_label TEXT,
    old_value_json TEXT,
    new_value_json TEXT,
    old_text TEXT,
    new_text TEXT,
    changed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    changed_by_name TEXT,
    reason TEXT NOT NULL DEFAULT '',
    changed_at TEXT NOT NULL,
    is_revert INTEGER NOT NULL DEFAULT 0,
    reverted_log_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_answer_edit_logs_response ON answer_edit_logs(response_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_answer_edit_logs_question ON answer_edit_logs(question_stable_id);
CREATE INDEX IF NOT EXISTS idx_answer_edit_logs_actor ON answer_edit_logs(changed_by);
CREATE INDEX IF NOT EXISTS idx_answer_edit_logs_time ON answer_edit_logs(changed_at DESC);

CREATE TABLE IF NOT EXISTS question_heatmap_images (
    id TEXT PRIMARY KEY,
    questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_question_heatmap_images_q ON question_heatmap_images(questionnaire_id);
