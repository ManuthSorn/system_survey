# SurveySystem — Architecture Summary & ER Diagram

## 1. Architecture Overview

SurveySystem is a web-based survey platform inspired by SurveyToGo. It supports multi-project
questionnaire authoring, immutable versioned publishing, public link collection, script-driven
logic, and normalized response storage with online data-cleaning tools.

### High-Level Components

- **Frontend (`frontend/`)** — Next.js 14 App Router, React 18, TypeScript, Tailwind CSS.
  - **Admin workspace (`/login`, `/projects`, `/projects/[projectId]`)**: auth, projects, team members, questionnaire cards.
  - **Questionnaire Studio (`/questionnaires/[questionnaireId]`)**: builder, live preview, distribution links/QR, quotas, response list/analytics, versions, export, and questionnaire settings.
  - **Data Cleaning (`/questionnaires/[questionnaireId]/data-cleaning`)**: crosstab, breakdown, quota, photo heatmap, data log, answer edit/revert, and filtered exports.
  - **Public Functions (`/public-functions`)**: global function library with version history and test runner.
  - **Super Admin (`/admin/users`, `/admin/audit-logs`)**: user management and audit trail.
  - **Public Respondent App (`/s/[slug]`)**: mobile-responsive survey renderer with progress bar, language switch, autosave/resume, uploads, GPS, heatmaps, and validation feedback.
- **Backend (`backend/`)** — modular Node.js + TypeScript REST API (`Express`, `Zod`, `jsonwebtoken`,
  Node `crypto.scrypt`, `qrcode`, `express-rate-limit`, `helmet`).
  - Routes: `auth`, `users`, `projects`, `questionnaires`, `publicSurvey`, `responses`, `dataCleaning`, `functions`.
  - Utilities: `surveyScript` (shared script engine), `validation`, `scoring`, `quotas`, `exportBuilder`, `scriptLibrary`, `deletion`, `crypto`, `audit`.
  - Middleware: JWT authentication and project/role permission helpers.
- **Database Layer**
  - **Local default:** Node built-in `node:sqlite`, file `data/survey.db`, migrations in `migrations/sqlite/`.
  - **Production target:** PostgreSQL schema reference in `migrations/postgres/` with equivalent tables.
- **Media Storage** — local filesystem: `data/uploads/` holds uploaded files, option images, and heatmap photos; metadata lives in SQLite tables.

### Source Layout

```text
backend/
  src/
    app.ts, server.ts, config.ts, seed.ts
    routes/        auth, users, projects, questionnaires, publicSurvey, responses, dataCleaning, functions
    middleware/    auth.ts
    utils/         surveyScript.ts, validation.ts, scoring.ts, quotas.ts, exportBuilder.ts, scriptLibrary.ts, deletion.ts, audit.ts, crypto.ts
    db/            database.ts
    types/         survey.ts
  tests/           api.test.ts, surveyScript.test.ts, update18122026.test.ts
backend/dist/      compiled backend output (tracked in repo)
frontend/
  src/
    app/           login, projects, questionnaires/[id], data-cleaning, public-functions, admin, s/[slug]
    components/    QuestionnaireBuilder, SurveyRenderer, CodeEditor, editors, GPS/heatmap inputs, link/quota panels, AppShell
    lib/           api.ts, types.ts, surveyScript.ts, surveyLogic.ts, scoring.ts, i18n.tsx, offlineCache.ts, imageUtils.ts
data/              survey.db + uploads
docs/              documentation set
migrations/        sqlite/ and postgres/
System_update/     requirement notes and specs
noted.js           launcher for backend/frontend services
```

## 2. Role-Based Access Control (RBAC)

| Role | Scope | Capabilities |
| --- | --- | --- |
| `SUPER_ADMIN` | System-wide | Manage users, all projects and members, all questionnaires/links, response flag/delete, edit response data, audit logs, public functions. |
| `PROJECT_MANAGER` | Owner of projects they created + projects where assigned | Edit project, manage project members, author/publish questionnaires, links, quotas, edit response data, export, private functions. |
| `VIEWER` | Assigned projects | Read-only access to project, questionnaires, responses, analytics, and exports. May be granted `can_edit_data` per project to edit response data. |
| Respondent | Public link | No login; opens `/s/:slug` (optionally with access code), submits responses to the live/test/draft version selected by link mode. |

Permission helpers live in `backend/src/middleware/auth.ts`: `getUserProjectRole`,
`canEditProject`, `canEditResponseData`, `requireRole`, and `createAuthMiddleware`.

## 3. Request Flows

### 3.1 Authoring & Publishing

1. Admin logs in via `POST /api/v1/auth/login` and receives a JWT.
2. The builder fetches `GET /api/v1/questionnaires/:id` (questionnaire metadata, versions, links, script library, edit permissions).
3. Edits update the in-browser definition. **Save Draft** calls `PUT /questionnaires/:id/draft`; the server validates the definition (including scripts) and writes it to the current `DRAFT` version, or copy-on-writes from the published version when needed.
4. **Validate** calls `POST /questionnaires/:id/validate-definition` to check scripts and flow ordering without saving.
5. **Publish** requires a change note; `POST /questionnaires/:id/publish` archives the previous published version, marks the draft `PUBLISHED`, and ensures a primary distribution link exists.
6. Renaming a question variable calls `POST /questionnaires/:id/rename-variable`, which rewrites references in the definition and project private functions server-side.

### 3.2 Respondent Submission

1. Browser loads `GET /api/v1/public/surveys/:slug`. The server checks link state/mode/access code, selects the right version (`DRAFT`/`TEST`/`PRODUCTION`), tracks a production page view, and returns the survey definition plus script library.
2. `SurveyRenderer` runs the shared script engine client-side for question visibility, section visibility, loops, control scripts, flow actions, button overrides, and validation.
3. File questions upload to `POST /api/v1/public/surveys/:slug/upload` first; the returned file references are placed in answers.
4. On submit, `POST /api/v1/public/surveys/:slug/responses` re-runs validation server-side, checks quotas and honeypot, computes score, and stores a `responses` row plus normalized `answers` rows.
5. Responses retain the exact `version_id` used, protecting historical data from later edits.

### 3.3 Data Cleaning & Export

1. The data-cleaning page pulls questionnaire definition/versions, then queries `/data/crosstab`, `/data/breakdown`, `/data/quota`, `/data/heatmap`, and `/edit-logs`.
2. Authorized users edit answers via `PATCH /responses/:responseId/answers/:questionStableId`, supplying a reason. Each edit records an `answer_edit_logs` row and an audit log.
3. A change can be reverted with `POST /responses/:responseId/edit-logs/:logId/revert`.
4. Exports are generated on demand by `GET /questionnaires/:id/data/export` (data-cleaning views) and `GET /questionnaires/:id/export` (response export in CSV/XLSX/SPSS, labels or codes, optional partials/test respondents).

## 4. Script Engine

The script engine exists in two synchronized copies:

- `frontend/src/lib/surveyScript.ts` — used for preview, public runtime rendering, and client validation.
- `backend/src/utils/surveyScript.ts` — used for server-side submission validation, definition validation, rename planning, function tests, and flow evaluation.

Both implement the same interpreter and built-ins; the backend copy additionally exposes `stableId`/`code` on
answer summaries so flow functions such as `skip(Q_TARGET)` resolve question references consistently on both sides.
Any change to script behavior must be applied to both files.

## 5. Versioning & Data Integrity Model

- Each questionnaire owns numbered `questionnaire_versions` (`v1`, `v2`, …).
- At most one version is `PUBLISHED` (live) at a time. Publishing archives the previous one (`ARCHIVED`).
- Editing a published questionnaire without a draft causes the server to create a new `DRAFT` copy (copy-on-write).
- Every `response` stores the `version_id` it was collected under.
- Stable question IDs (`stableId`) persist across versions for cross-version comparison and export.
- The `questions` table mirrors each version's questions for indexing/reference; the full editable definition lives in `definition_json`.
- Deleting a questionnaire/project cascades through versions, links, responses, answers, media files, and related edit logs via `utils/deletion.ts`.

## 6. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    USERS ||--o{ PROJECTS : "owns"
    USERS ||--o{ PROJECT_MEMBERS : "assigned_to"
    PROJECTS ||--o{ PROJECT_MEMBERS : "has"
    PROJECTS ||--o{ QUESTIONNAIRES : "contains"
    QUESTIONNAIRES ||--o{ QUESTIONNAIRE_VERSIONS : "has_versions"
    QUESTIONNAIRE_VERSIONS ||--o{ QUESTIONS : "snapshots"
    QUESTIONNAIRE_VERSIONS ||--o{ RESPONSES : "collected_under"
    QUESTIONNAIRES ||--o{ LINKS : "distributed_via"
    LINKS ||--o{ RESPONSES : "originates"
    RESPONSES ||--o{ ANSWERS : "contains"
    RESPONSES ||--o{ ANSWER_EDIT_LOGS : "edited_in"
    USERS ||--o{ ANSWER_EDIT_LOGS : "changed_by"
    QUESTIONNAIRES ||--o{ SURVEY_VIEWS : "tracks"
    QUESTIONNAIRES ||--o{ OPTION_IMAGES : "stores"
    QUESTIONNAIRES ||--o{ QUESTION_HEATMAP_IMAGES : "stores"
    QUESTIONNAIRES ||--o{ UPLOADED_FILES : "stores"
    LINKS ||--o{ UPLOADED_FILES : "receives"
    USERS ||--o{ PUBLIC_FUNCTIONS : "creates"
    PUBLIC_FUNCTIONS ||--o{ PUBLIC_FUNCTION_VERSIONS : "history"
    PROJECTS ||--o{ PROJECT_SCRIPT_VERSIONS : "private_script_history"
    PROJECTS ||--o{ EXPORT_JOBS : "scoped_to"
    USERS ||--o{ AUDIT_LOGS : "performs"

    USERS {
        text id PK
        text email UK
        text name
        text password_hash
        text role
        boolean is_active
        datetime created_at
    }

    PROJECTS {
        text id PK
        text name
        text description
        text status
        text owner_id FK
        text advanced_script
        datetime start_date
        datetime end_date
        datetime created_at
    }

    PROJECT_MEMBERS {
        text id PK
        text project_id FK
        text user_id FK
        text role
        boolean can_edit_data
        datetime created_at
    }

    QUESTIONNAIRES {
        text id PK
        text project_id FK
        text title
        text description
        text thank_you_message
        text redirect_url
        datetime created_at
    }

    QUESTIONNAIRE_VERSIONS {
        text id PK
        text questionnaire_id FK
        int version_number
        text status
        text change_note
        json definition_json
        text created_by FK
        datetime published_at
    }

    QUESTIONS {
        text id PK
        text version_id FK
        text stable_id
        text section_id
        text code
        text type
        text label
        boolean required
        int sort_order
        json config_json
    }

    LINKS {
        text id PK
        text questionnaire_id FK
        text slug UK
        text name
        text mode
        boolean is_active
        datetime open_at
        datetime close_at
        int max_responses
        boolean single_response_per_device
        text access_code_hash
        boolean collect_ip
        json quotas_json
    }

    RESPONSES {
        text id PK
        text project_id FK
        text questionnaire_id FK
        text version_id FK
        text link_id FK
        text status
        boolean is_flagged
        text flag_reason
        datetime started_at
        datetime submitted_at
        int duration_seconds
        json metadata_json
        boolean is_test
        text termination_reason
    }

    ANSWERS {
        text id PK
        text response_id FK
        text question_id FK
        text question_stable_id
        json value_json
        text text_value
        real numeric_value
    }

    ANSWER_EDIT_LOGS {
        text id PK
        text response_id FK
        text question_stable_id
        text question_code
        json old_value_json
        json new_value_json
        text reason
        text changed_by FK
        datetime changed_at
        text reverted_from_log_id
    }

    PUBLIC_FUNCTIONS {
        text id PK
        text name UK
        json params_json
        text description
        text code
        int current_version
        boolean is_active
    }

    PUBLIC_FUNCTION_VERSIONS {
        text id PK
        text function_id FK
        int version_number
        text name
        json params_json
        text code
        datetime created_at
    }

    PROJECT_SCRIPT_VERSIONS {
        text id PK
        text project_id FK
        int version_number
        text script
        text change_note
        datetime created_at
    }

    SURVEY_VIEWS {
        text id PK
        text questionnaire_id FK
        text link_id FK
        datetime viewed_at
        text user_agent
    }

    UPLOADED_FILES {
        text id PK
        text questionnaire_id FK
        text link_id FK
        text question_stable_id
        text original_name
        text stored_name
        text mime_type
        int size_bytes
        datetime created_at
    }

    OPTION_IMAGES {
        text id PK
        text questionnaire_id FK
        text original_name
        text stored_name
        text mime_type
        int size_bytes
    }

    QUESTION_HEATMAP_IMAGES {
        text id PK
        text questionnaire_id FK
        text original_name
        text stored_name
        text mime_type
        int size_bytes
    }

    EXPORT_JOBS {
        text id PK
        text project_id FK
        text questionnaire_id FK
        text requested_by FK
        text format
        text status
        json options_json
        text file_path
        datetime created_at
    }

    AUDIT_LOGS {
        text id PK
        text actor_id FK
        text action
        text entity_type
        text entity_id
        json details_json
        datetime created_at
    }
```

> Note: The generated ER diagram covers the main active tables. Some legacy columns/tables from the
> initial phase (e.g. `export_jobs`, `questions`) remain in the schema for forward compatibility even
> where a feature uses another persistence mechanism.
