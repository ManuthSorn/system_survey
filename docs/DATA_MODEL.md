# Data Model

Two migration directories exist:

- `migrations/sqlite/` — active local schema executed by `backend/src/db/database.ts` on startup (`node:sqlite`).
- `migrations/postgres/` — PostgreSQL reference schema with equivalent tables.

`database.ts` also applies idempotent column additions for older SQLite databases and rebuilds the
`responses` table when needed to allow the `TERMINATED` status. SQLite runs with WAL mode and foreign keys enabled.

## 1. Tables

### Identity and access

| Table | Key columns | Notes |
| --- | --- | --- |
| `users` | `id` PK, `email` UNIQUE, `name`, `password_hash`, `role` (`SUPER_ADMIN`, `PROJECT_MANAGER`, `VIEWER`), `is_active`, timestamps | Passwords hashed with Node `scrypt`. |
| `projects` | `id` PK, `name`, `description`, `status` (`ACTIVE`/`ARCHIVED`), `owner_id` → users, `start_date`, `end_date`, `advanced_script` (private functions), timestamps | Deletion cascades. |
| `project_members` | `id` PK, `project_id` → projects, `user_id` → users, `role` (`PROJECT_MANAGER`/`VIEWER`), `can_edit_data` (0/1), `created_at`, UNIQUE(`project_id`,`user_id`) | `can_edit_data` grants data-cleaning edits. |

### Questionnaires and versions

| Table | Key columns | Notes |
| --- | --- | --- |
| `questionnaires` | `id` PK, `project_id` → projects, `title`, `description`, `thank_you_message`, `redirect_url`, `created_by`, timestamps | |
| `questionnaire_versions` | `id` PK, `questionnaire_id` → questionnaires, `version_number`, `status` (`DRAFT`/`PUBLISHED`/`ARCHIVED`), `change_note`, `definition_json`, `created_by`, timestamps, `published_at`, UNIQUE(`questionnaire_id`,`version_number`) | `definition_json` is the authoritative definition: languages, scoring, sections/chapters (with `parentId`, loop config, scripts, logic), questions. |
| `questions` | `id` PK, `version_id` → versions, `stable_id`, `section_id`, `code`, `type`, `label`, `required`, `sort_order`, `config_json`, UNIQUE(`version_id`,`stable_id`) | Mirrors questions from the draft definition for indexing and foreign-key references from `answers`. |

### Distribution and responses

| Table | Key columns | Notes |
| --- | --- | --- |
| `links` | `id` PK, `questionnaire_id` → questionnaires, `slug` UNIQUE, `name`, `mode` (`DRAFT`/`TEST`/`PRODUCTION`), `is_active`, `open_at`, `close_at`, `max_responses`, `single_response_per_device`, `access_code_hash`, `collect_ip`, `quotas_json`, `created_by`, timestamps | `quotas_json` stores quota rule array. |
| `responses` | `id` PK, `project_id` → projects, `questionnaire_id` → questionnaires, `version_id` → versions, `link_id` → links (SET NULL), `status` (`COMPLETED`/`PARTIAL`/`TERMINATED`), `is_flagged`, `flag_reason`, `started_at`, `submitted_at`, `duration_seconds`, `metadata_json`, `is_test`, `termination_reason` | Indexed by questionnaire/version/status/submitted_at, project, and `is_test`. |
| `answers` | `id` PK, `response_id` → responses (CASCADE), `question_id` → questions, `question_stable_id`, `value_json`, `text_value`, `numeric_value` | Indexed by response and `question_stable_id`. Normalized per answer. |

### Edit log and audit

| Table | Key columns | Notes |
| --- | --- | --- |
| `answer_edit_logs` | `id` PK, `response_id` → responses, `question_stable_id`, `question_code`, `question_label`, `old_value_json`, `new_value_json`, `old_text`, `new_text`, `changed_by` → users, `changed_by_name`, `reason`, `changed_at`, `is_revert`, `reverted_log_id` | Migration 005. Supports per-response and questionnaire-wide logs and revert chain. |
| `audit_logs` | `id` PK, `actor_id` → users, `action`, `entity_type`, `entity_id`, `details_json`, `created_at` | Indexed by created_at desc. |
| `export_jobs` | `id` PK, `project_id`, `questionnaire_id`, `requested_by`, `format` (`XLSX`/`CSV`/`SPSS_CSV`), `status`, `options_json`, `file_path`, `error_message`, `created_at`, `completed_at` | Records export operations synchronously performed; schema supports future async worker. |

### Scripts, functions and media

| Table | Key columns | Notes |
| --- | --- | --- |
| `public_functions` | `id` PK, `name` UNIQUE, `params_json`, `description`, `code`, `current_version`, `is_active`, `created_by`, timestamps | Global function library. |
| `public_function_versions` | `id` PK, `function_id` → public_functions, `version_number`, `params_json`, `description`, `code`, `change_note`, `created_by`, `created_at`, UNIQUE(`function_id`,`version_number`) | Version snapshots/restore. |
| `project_script_versions` | `id` PK, `project_id` → projects, `version_number`, `script`, `change_note`, `created_by`, `created_at`, UNIQUE(`project_id`,`version_number`) | Private `advanced_script` history. |
| `option_images` | `id` PK, `questionnaire_id` → questionnaires, `original_name`, `stored_name`, `mime_type`, `size_bytes`, `created_by`, `created_at` | Answer-option photos (≤2 MB compressed). |
| `question_heatmap_images` | `id` PK, `questionnaire_id` → questionnaires, `original_name`, `stored_name`, `mime_type`, `size_bytes`, `created_by`, `created_at` | Heatmap photos (≤6 MB). |
| `uploaded_files` | `id` PK, `questionnaire_id` → questionnaires, `link_id` → links, `question_stable_id`, `original_name`, `stored_name`, `mime_type`, `size_bytes`, `created_at` | Respondent file uploads. |
| `survey_views` | `id` PK, `questionnaire_id` → questionnaires, `link_id` → links, `viewed_at`, `user_agent` | Production page-view tracking. |

## 2. Definition JSON Structure

`questionnaire_versions.definition_json` follows `QuestionnaireDefinition`:

```ts
{
  defaultLanguage?: string;
  supportedLanguages?: string[];
  titleTranslations?: Record<string, string>;
  descriptionTranslations?: Record<string, string>;
  thankYouTranslations?: Record<string, string>;
  scoring?: {
    enabled: boolean;
    passingScore?: number | null;
    showScoreOnComplete?: boolean;
    passMessage?: string;
    failMessage?: string;
  };
  sections: Array<{
    id: string;
    title: string;
    description?: string;
    parentId?: string | null;      // sub-chapter nesting
    questions: QuestionDef[];
    startScript?: string | null;
    endScript?: string | null;
    validationScript?: string | null;
    validationRules?: ValidationRule[];
    condition?: QuestionCondition | null;
    conditionMode?: 'simple' | 'code';
    conditionGroup?: ConditionGroup | null;
    visibilityScript?: string | null;
    loop?: {
      enabled: boolean;
      source: 'fixed' | 'question' | 'maOptions' | 'code';
      fixedCount?: number | null;
      questionStableId?: string | null;
      code?: string | null;
      maxIterations?: number | null;
    } | null;
    translations?: Record<string, { title?: string; description?: string }>;
  }>;
}
```

`QuestionDef` fields: `stableId`, `code` (variable name), `type` (15 supported types), `label`,
`helpText`, `placeholder`, `required`, `allowOther`, `randomizeOptions`, `options`, `gridRows`,
`gridColumns`, `validation`, `scoring`, `specialAnswers`, date fields (`dateMode`, `dateMin`,
`dateMax`, `dateDefault`), GPS fields (`gpsMode`, `gpsAccuracyLimit`, `gpsRequireAccuracy`,
`gpsDefaultLat`, `gpsDefaultLng`, `gpsZoom`), heatmap fields (`heatmapImageUrl`, `heatmapImageName`,
`heatmapZones`, `heatmapMaxPoints`, `heatmapMinPoints`), logic fields (`condition`,
`conditionMode`, `conditionGroup`, `controlScript`), and `translations`.

## 3. Relationships

- `projects` 1—N `questionnaires` 1—N `questionnaire_versions` 1—N `questions`.
- `questionnaires` 1—N `links`.
- `responses` belongs to `project`, `questionnaire`, `version`, and optionally `link`.
- `responses` 1—N `answers` (each answer references `questions` snapshot and stable ID).
- `responses` 1—N `answer_edit_logs`.
- `users` 1—N `public_functions`, `audit_logs`, and `answer_edit_logs` (changed_by).
- `projects` 1—N `project_members` and `project_script_versions`.
- `questionnaires` 1—N `survey_views`, `option_images`, `question_heatmap_images`, `uploaded_files`.

## 4. Indexing and Performance

Existing indexes cover:

- version status lookup per questionnaire,
- question order per version,
- response listing by questionnaire/version/status/date, by project/date, and `is_test`,
- answers by response and `question_stable_id`,
- edit logs by response/question/actor/time,
- audit log by creation time,
- public function name, function/project version history,
- survey views and uploads by questionnaire/link,
- option/heatmap images by questionnaire.

Pagination is enforced on list endpoints (users, projects, responses, logs) with bounded limits.
SQL is parameterized throughout. For 100k+ production responses, PostgreSQL migrations and indexes mirror
the SQLite model; export endpoints currently build files in-process and are recorded in `export_jobs`.

## 5. Backward Compatibility and Migrations

- Migration files run in lexical order on startup; `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` keep existing databases intact.
- `003_quotas_and_modes.sql` adds columns idempotently: `links.mode` (default `PRODUCTION`), `links.quotas_json`, `responses.is_test`.
- `004_functions_and_media.sql` adds `projects.advanced_script` and function/media tables.
- `005_update_18122026.sql` adds `project_members.can_edit_data`, `responses.termination_reason`, rebuilds responses status check to include `TERMINATED`, and adds edit-log/heatmap-image tables.
- Older definitions lacking new fields still load: optional fields default in UI/engine (simple conditions, flat sections, disabled loops, no special answers).
