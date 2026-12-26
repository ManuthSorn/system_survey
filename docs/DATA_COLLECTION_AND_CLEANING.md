# Data Collection, Responses, and Data Cleaning

## 1. Distribution Links

A questionnaire can have multiple distribution links (`links` table) managed from the **Distribution** tab.

### Link properties

- `name`, unique `slug` (random 8-char, `/s/:slug`), auto-generated QR code data URL.
- `mode`:
  - `DRAFT` — created inactive by default; serves the latest draft definition for internal review/pilot.
  - `TEST` — serves the test version; responses are marked `is_test = 1` and excluded from production analytics/exports unless requested.
  - `PRODUCTION` — serves the live `PUBLISHED` version; production page views are tracked in `survey_views`.
- `isActive` (active toggle).
- `openAt`, `closeAt` — availability window checks.
- `maxResponses` — overall response cap.
- `singleResponsePerDevice` — localStorage/device-based one-response guard (enforced client-side and metadata-aware).
- `accessCode` — optional hashed access code; clients supply via `x-survey-access-code` header or `?code=`.
- `collectIp` — controls whether client IP metadata is stored on responses.
- **Quotas** (`quotas_json`): array of `{ id, name, questionStableId, operator: equals|not_equals|contains, value, maxResponses, isActive }`. Progress is computed in `utils/quotas.ts` and enforced on submission; `POST /check-quota` allows pre-check.

### Access checks (`checkLinkAvailability`)

Public GET/submit/upload request order: link exists → active → within open/close window → access code valid → max responses not reached. Failure returns a JSON error with `code` (e.g. access/inactive/closed/limit reached) and appropriate 4xx status. `DRAFT` links are unavailable unless created active through direct settings; `mode` selection determines which version is served.

## 2. Public Respondent Experience (`/s/[slug]`)

`frontend/src/app/s/[slug]/page.tsx` + `frontend/src/components/SurveyRenderer.tsx`:

- Fetches survey definition and script library (`GET /api/v1/public/surveys/:slug`), optionally showing access-code prompt on 401/403 access-code errors and retrying with header.
- Displays title, description, progress bar, active language selector for enabled languages, and thank-you screen after submission.
- Multi-chapter navigation with Previous/Next, chapter grouping, sub-chapters, chapter loops, and script-driven visibility.
- Runs the shared script engine for show/hide conditions, control scripts, button overrides, flow actions, validation rules.
- Question rendering for all 15 types, including option photos, exclusive options, special answer chips, date modes, GPS map, photo heatmap, and file uploads.
- Autosave/resume via browser `localStorage` (keyed by survey/slug) — including answered values and current position where applicable; resets on successful submission.
- Honeypot field `website` must remain empty.
- On Next/Submit, validates visible questions (soft warnings allow continue; hard errors block), calls `POST /check-quota` when needed, and submits answers (`COMPLETED`/`PARTIAL`/`TERMINATED` depending on flow).
- On completion: thank-you message (translated) or redirect URL; optional score display based on scoring config.
- Page views counted server-side on initial GET for `PRODUCTION` mode unless `?track=0`.

### Uploads

- File upload questions POST raw bytes to `POST /api/v1/public/surveys/:slug/upload` (endpoint body limit 55 MB) with headers identifying question and filename; server enforces question type/size categories and returns `UploadedFileRef`.
- Public media GETs (`/uploads/:fileId`, `/option-images/:imageId`, `/heatmap-images/:imageId`) validate request origin/link context and stream files from `data/uploads/`.

## 3. Response Storage

- Each submission inserts a `responses` row: `id`, `project_id`, `questionnaire_id`, `version_id`, `link_id`, `status` (`COMPLETED`/`PARTIAL`/`TERMINATED`), `is_flagged`, `flag_reason`, `started_at`, `submitted_at`, `duration_seconds`, `metadata_json`, `is_test`, `termination_reason`.
- Visible, non-empty answers are normalized and stored in `answers`: `response_id`, `question_id` (from questions snapshot), `question_stable_id`, `value_json`, `text_value`, `numeric_value`.
- `metadata_json` includes device/browser/user agent/language and IP when `collectIp` is enabled.
- `is_test` is derived from link mode (`TEST` or `DRAFT` consultations, test links); production = false.
- Test responses can be purged via `DELETE /api/v1/questionnaires/:id/test-responses`.

### Response statuses and display semantics

| Status | Meaning | Trigger |
| --- | --- | --- |
| `COMPLETED` | Finished survey submission | Normal Next/Submit at end, or `submit()` |
| `PARTIAL` | Saved/submitted before finishing | Autosave/partial submit flows (status passed by client/renderer) |
| `TERMINATED` | Deliberately ended early | `terminate(reason)` flow function; reason stored |

## 4. Studio Response Views

- **Responses & Export** tab lists responses with filters (status, versionId, flagged, mode production/test, date range), pagination, response detail inspection, flag/unflag, delete (Super Admin only via DELETE endpoint), and export choices.
- **Analytics**: `GET /api/v1/questionnaires/:id/analytics` reports page views, total/test/completed/partial/terminated/valid/flagged counts, average duration, conversion rate, version breakdown, per-link counts, and per-question sample counts. `GET /api/v1/questionnaires/:id/responses` paginated list.
- **Sample & Pageviews** tab shows analytics/page view stats.
- **Quotas** tab (`LinkQuotasPanel`) manages overall/per-question quota progress for links.
- **Version History**: view versions, publish status, change notes, restore an old version into a new draft (`POST /versions/:versionId/restore`).

### Response export (`GET /api/v1/questionnaires/:id/export`)

Query parameters:

- `format`: `xlsx` (default), `csv`, `spss_csv`, `spss_sps`.
- `valueMode`: `labels` (default) or `codes` (forced `codes` for `spss_csv`; `spss_sps` generates SPSS syntax codebook).
- `status`: optional status filter.
- `versionId`: optional version filter.
- `flagged`: `true`/`false`.
- `mode`: `TEST` for test responses; otherwise production (`is_test = 0`) unless `ALL`.
- Exports include metadata columns (response ID, version, link slug, status, timestamps, duration), question columns (one per option/row for multi-select/grid, loop columns expanded), and codebook/headers behavior. Each export is logged in `export_jobs` and `audit_logs`.

## 5. Data Cleaning Page (`/questionnaires/:questionnaireId/data-cleaning`)

Accessible to project members (read) and users with data-edit permission. Layout: filters bar plus tabs.

### Filters

- Status, Version, Mode (`PRODUCTION`/`TEST`/`ALL`), Flagged, Date From/To.
- Per-question filters (`questionFilters` JSON or single `filterQuestion`/`filterOperator`/`filterValue`): operators `equals`, `not_equals`, `contains`, `not_contains`, `greater_than`, `less_than`, `greater_or_equal`, `less_or_equal`, `is_empty`, `is_not_empty`.
- Refresh and Export buttons (CSV/XLSX) for the active view.

### Tabs / Views

| Tab | Endpoint | Description |
| --- | --- | --- |
| **Cross-table** | `GET /data/crosstab?row=&col=&measure=` | Choose a row question and column question; counts/percentages matrix (`measure`: `count`, `row`, `col`, `total`). |
| **Breakdown** | `GET /data/breakdown?question=&by=` | Distribution of a question, optionally split by another question (`by`) to show sub-distributions. |
| **Quota** | `GET /data/quota?question=&by=` | Quota progress (target vs achieved), segment quotas, and optionally question distribution/crosstab for quota questions. |
| **Photo Heatmap** | `GET /data/heatmap?question=` | For `PHOTO_HEATMAP` questions: aggregated points, zone list, response count, total points; rendered over the photo with overlays. |
| **Data Log** | `GET /questionnaires/:id/edit-logs` | Edit history across responses, filterable by user, question, date from/to, paginated. |

### Exporting cleaning views

`GET /api/v1/questionnaires/:id/data/export?view=<crosstab|breakdown|quota|heatmap>&format=<csv|xlsx>` plus the view parameters and shared filters:

- `crosstab` requires `row`, `col`.
- `breakdown` requires `question`, optional `by`.
- `quota` optionally accepts `question`, `by`.
- `heatmap` requires `question` (heatmap points/zone summary rows included).

Responses are returned as CSV (UTF-8 BOM) or generated XLSX (using the lightweight internal XLSX builder in `exportBuilder.ts`).

## 6. Editing Collected Answers & Revert

Permissions (`canEditResponseData`):

- `SUPER_ADMIN` always.
- `PROJECT_MANAGER` owning the project or assigned as project manager.
- A project member with explicit `can_edit_data = 1` (set when adding/updating a project member via `POST /projects/:id/members` with `canEditData: true`).

### Edit flow

1. UI shows a response's answers with Edit action for permitted users.
2. Save calls `PATCH /api/v1/responses/:responseId/answers/:questionStableId` with `{ value, reason }`.
3. Server validates/normalizes value against the response's version question definition (`normalizeAnswerForEdit`, same rules as submission), updates/inserts/deletes the `answers` row, and records:
   - `answer_edit_logs` row: response id, question stable id/code/label, old/new value JSON and text, changed by/name, reason, timestamp, `is_revert = 0`.
   - `audit_logs` entry `ANSWER_EDITED`.
4. Soft/hard validation errors for invalid values return `422`.
5. Old/new values shown in Data Log with a readable format (including special answer labels, objects).

### Log viewing

- `GET /api/v1/responses/:responseId/edit-logs` — per-response history, paginated, with filters (`userId`, `questionStableId`, `dateFrom`, `dateTo`, `responseId`).
- `GET /api/v1/questionnaires/:id/edit-logs` — questionnaire-wide log with filter metadata (`actors`, `questions`) for filter dropdowns.

### Revert

- `POST /api/v1/responses/:responseId/edit-logs/:logId/revert` restores the `old_value_json` of the chosen change (requires edit permission).
- Applies value normalization and writes a new answer row state, appends a new edit-log entry with `is_revert = 1` and `reverted_log_id = original log id`, and records an audit log. Reverting a revert restores that log's old value (which can effectively redo).
- Errors if log not found for the response (`404`) or value invalid (`422`).

## 7. Response Flagging & Deletion

- `PATCH /api/v1/responses/:responseId/flag` `{ isFlagged, flagReason? }` — Project Manager/Super Admin; writes `audit_logs`.
- `DELETE /api/v1/responses/:responseId` — Super Admin only; cascades answers and edit logs; writes audit log.
- `DELETE /api/v1/questionnaires/:id/test-responses` — Project Manager/Super Admin; removes only `is_test = 1` responses and their answers.

## 8. Audit Trail

Administrative actions record entries in `audit_logs` via `recordAuditLog`: logins, user changes, project create/update/delete/members, questionnaire create/update/delete, draft saves, publish, link create/update/delete, function changes, response flag/delete, answer edit/revert, uploads-related admin actions. `GET /api/v1/audit-logs` (Super Admin) supports pagination/filtering in the admin page.
