# SurveySystem — REST API Specification

Base URL: `/api/v1`

- Authenticated routes require `Authorization: Bearer <JWT>` (from login).
- Public respondent routes under `/api/v1/public/*` require no login and are rate-limited (90 requests / 60 s per client).
- JSON request/response bodies unless noted (raw binary for image/file uploads).
- Errors are JSON: `{ "error": "message" }`, validation failures may include `details` (Zod flatten) or `issues` arrays.
- Pagination parameters: `page` (default 1), `limit` (varies by route, capped at 100/200).

## 1. Health & Auth

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | `{ status: "ok", database: "ready" }` |
| `POST` | `/auth/login` | Public | Body `{ email, password }`; returns `{ token, user }`; records `AUTH_LOGIN`; inactive/wrong password → 401 |
| `GET` | `/auth/me` | Any authenticated | Returns `{ user }` (id, email, name, role, isActive) |

## 2. Users (SUPER_ADMIN only)

All `/users` routes require `SUPER_ADMIN`.

| Method | Path | Body / Query | Description |
| --- | --- | --- | --- |
| `GET` | `/users` | `page`, `limit`, `search` | Paginated users list `{ items, total, page, limit }` |
| `POST` | `/users` | `{ email, name, password, role }` | Create user (`SUPER_ADMIN`, `PROJECT_MANAGER`, `VIEWER`); records audit |
| `PATCH` | `/users/:id` | `{ name?, role?, isActive? }` | Update user; records audit |

## 3. Projects & Members

| Method | Path | Auth | Body / Query / Description |
| --- | --- | --- | --- |
| `GET` | `/projects` | Authenticated (filtered by role/membership) | `status`, `search`, `page`, `limit`; returns accessible projects with questionnaire/response counts |
| `POST` | `/projects` | `SUPER_ADMIN`, `PROJECT_MANAGER` | `{ name, description?, startDate?, endDate? }`; creates project owned by current user |
| `GET` | `/projects/:projectId` | Project member / SUPER_ADMIN | Project detail with members and questionnaires |
| `PATCH` | `/projects/:projectId` | Project manager / SUPER_ADMIN | `{ name?, description?, status?: ACTIVE|ARCHIVED, startDate?, endDate? }` |
| `DELETE` | `/projects/:projectId` | Project manager / SUPER_ADMIN | Cascades questionnaires, versions, links, responses, answers, files, logs; audit |
| `POST` | `/projects/:projectId/members` | Project manager / SUPER_ADMIN | `{ userId, role: PROJECT_MANAGER|VIEWER, canEditData? }`; assigns/updates member and data-edit flag |
| `DELETE` | `/projects/:projectId/members/:userId` | Project manager / SUPER_ADMIN | Remove member |
| `GET` | `/projects/:projectId/advanced-script` | Project member | Returns private script, declared functions, version history/context |
| `PUT` | `/projects/:projectId/advanced-script` | Project manager / SUPER_ADMIN | `{ script, changeNote? }`; syntax-validates, saves version snapshot, returns updated context |
| `POST` | `/projects/:projectId/advanced-script/test` | Project member | `{ script, testExpression, answers? }`; runs private function script test |

### Project metadata extras

Projects store `advanced_script` (private functions). Private functions take precedence over public
functions with the same name in script resolution.

## 4. Global Public Functions

Mount: `/public-functions`. All require authentication; write routes require `SUPER_ADMIN` or `PROJECT_MANAGER`.

| Method | Path | Body / Query | Description |
| --- | --- | --- | --- |
| `GET` | `/public-functions` | — | List all public functions (`name`, `params`, `description`, `code`, `currentVersion`, `isActive`, creator info) |
| `GET` | `/public-functions/:id` | — | Get a function with version history |
| `POST` | `/public-functions/test` | `{ name?, params?, code, args?, testExpression?, answers?, projectId? }` | Syntax check + run test; returns result/error |
| `POST` | `/public-functions` | `{ name, params?, description?, code, isActive?, changeNote? }` | Create function + v1 version; name validated identifier, not reserved; syntax validated |
| `PATCH` | `/public-functions/:id` | `{ name?, params?, description?, code?, isActive?, changeNote? }` | Update function; code/name changes create a new version snapshot |
| `POST` | `/public-functions/:id/restore/:versionId` | `{ changeNote? }` (optional) | Restore an older version as the new current version |
| `DELETE` | `/public-functions/:id` | — | Delete function and versions; audit |

## 5. Questionnaires, Builder & Versions

Mounted at `/api/v1`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/projects/:projectId/questionnaires` | Project member / SUPER_ADMIN | List questionnaires with latest draft/published version metadata |
| `POST` | `/projects/:projectId/questionnaires` | Project manager / SUPER_ADMIN | `{ title, description? }`; creates questionnaire + `v1 DRAFT` with a default section |
| `GET` | `/questionnaires/:questionnaireId` | Project member / SUPER_ADMIN | Returns `{ questionnaire, myRole, versions, links, scriptLibrary, canEditData }` |
| `PATCH` | `/questionnaires/:questionnaireId` | Project manager / SUPER_ADMIN | `{ title?, description?, thankYouMessage?, redirectUrl? }` |
| `DELETE` | `/questionnaires/:questionnaireId` | Project manager / SUPER_ADMIN | Delete questionnaire cascade |
| `PUT` | `/questionnaires/:questionnaireId/draft` | Project manager / SUPER_ADMIN | Save definition JSON into current `DRAFT`; copy-on-write creates a new draft if only published exists; validates definition; returns saved draft/issue details |
| `POST` | `/questionnaires/:questionnaireId/publish` | Project manager / SUPER_ADMIN | `{ changeNote }` required; validates definition, archives previous published version, marks draft PUBLISHED, ensures primary link; returns published version + link |
| `POST` | `/questionnaires/:questionnaireId/versions/:versionId/restore` | Project manager / SUPER_ADMIN | Clone an older version into a new `DRAFT` |
| `POST` | `/questionnaires/:questionnaireId/validate-definition` | Project manager / SUPER_ADMIN | Validate definition (syntax, unknown references, duplicates, flow warnings); returns `{ valid, issues, warnings? }` without saving |
| `POST` | `/questionnaires/:questionnaireId/rename-variable` | Project manager / SUPER_ADMIN | `{ definition, stableId, newCode }`; plans and applies rename across definition and project private script; blocks duplicates/reserved; returns updated definition, old/new code, changes, scriptLibrary |

### Divergent save/publish errors

- Invalid definition → 422 with `issues` (scope, section/question info, field, message, line/column) when script validation fails.
- Publish with no questions → 400; missing change note → 400; no draft → 400; no permission → 403.

### Media uploads for builder

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/questionnaires/:questionnaireId/option-images` | Project manager / SUPER_ADMIN | Raw image bytes (`Content-Type` image/jpeg/png/webp/gif), optional `x-file-name`; max 2 MB; returns `{ imageId, originalName, mimeType, sizeBytes, url }` |
| `POST` | `/questionnaires/:questionnaireId/heatmap-image` | Project manager / SUPER_ADMIN | Raw image bytes; max 6 MB; same MIME set; returns `{ imageId, url, ... }` |

## 6. Distribution Links

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/questionnaires/:questionnaireId/links` | Project member / SUPER_ADMIN | List links with public URL, QR data URL, quota progress, production response count |
| `POST` | `/questionnaires/:questionnaireId/links` | Project manager / SUPER_ADMIN | `{ name?='Web Link', mode?: DRAFT|TEST|PRODUCTION }`; creates slug/link (DRAFT inactive by default); returns `{ link }` |
| `PATCH` | `/links/:linkId` | Project manager / SUPER_ADMIN | Any of `{ name?, mode?, isActive?, openAt?, closeAt?, maxResponses?, singleResponsePerDevice?, accessCode?, collectIp?, quotas? }`; accessCode hashed, quotas array validated |
| `DELETE` | `/links/:linkId` | Project manager / SUPER_ADMIN | Delete link |

`formatLink` response fields include: `id`, `questionnaireId`, `slug`, `name`, `mode`, `isActive`, `openAt`, `closeAt`, `maxResponses`, `productionCount`, `singleResponsePerDevice`, `hasAccessCode`/access-code presence, `collectIp`, `quotas` with progress, `publicUrl`, `qrDataUrl`, timestamps.

Quota rule schema: `{ id, name, questionStableId, operator: equals|not_equals|contains, value, maxResponses (1..1,000,000), isActive }`.

## 7. Public Survey Routes (`/api/v1/public`)

Rate limit: 90 requests / minute per client. No authentication; optional `x-survey-access-code` header (or `?code=` on GET survey).

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/surveys/:slug` | Check link availability; serve version definition + `scriptLibrary` + metadata (`mode`, `singleResponsePerDevice`, `versionId`, `versionNumber`); tracks `survey_views` in PRODUCTION unless `?track=0`. Errors: 404 link, 4xx availability with `code` |
| `POST` | `/surveys/:slug/check-quota` | Body `{ answers }`; checks segment quotas in PRODUCTION mode; returns `{ ok: true }` or `403 { error, code: 'SEGMENT_QUOTA_REACHED', quotaName }` |
| `POST` | `/surveys/:slug/upload` | Raw file body (limit 55 MB); headers include question stable id/kind/filename; validates link + question accept types/size; returns 201 `{ fileId, originalName, mimeType, sizeBytes, url }` |
| `POST` | `/surveys/:slug/responses` | Submit response: body `{ answers, startedAt?, status?: COMPLETED|PARTIAL|TERMINATED, terminationReason?, language?, website? (honeypot) }`; validates payload/link/honeypot/quotas/answers via shared script engine; stores response + normalized answers + optional score; returns `{ responseId, status, score?, termination? }` style result |
| `GET` | `/uploads/:fileId` | Serve uploaded respondent file after link availability check |
| `GET` | `/option-images/:imageId` | Serve option image |
| `GET` | `/heatmap-images/:imageId` | Serve heatmap photo |

Upload availability checks mirror the survey GET: link must exist/active/within window/valid access code/under limits.

## 8. Responses, Analytics & Exports

Mounted at `/api/v1`, all require authentication and project access.

| Method | Path | Query / Body | Description |
| --- | --- | --- | --- |
| `GET` | `/questionnaires/:questionnaireId/analytics` | — | Summary stats: pageViews, totalResponses, testResponses, completed/partial/terminated/valid/flagged, avgDurationSeconds, conversionRatePct, version breakdown, link stats, question sample counts |
| `GET` | `/questionnaires/:questionnaireId/export` | `format` (`xlsx` default, `csv`, `spss_csv`, `spss_sps`), `valueMode` (`labels` default, `codes`; forced codes for spss_csv), `status?`, `versionId?`, `flagged?`, `mode?` (`TEST` or `ALL`, else production) | Download export file; logs to `export_jobs` + audit |
| `GET` | `/questionnaires/:questionnaireId/responses` | `page`, `limit`, `status?`, `versionId?`, `flagged?` (`true`/`false`), `mode?` (`PRODUCTION`/`TEST`), `dateFrom?`, `dateTo?` | Paginated response rows with versionNumber, linkSlug, status, terminationReason, isTest, isFlagged, flagReason, timestamps, duration, metadata |
| `GET` | `/responses/:responseId` | — | Response detail with answers resolved to question codes/labels/types |
| `PATCH` | `/responses/:responseId/flag` | `{ isFlagged: boolean, flagReason?: string\|null }` | Project manager / SUPER_ADMIN flags/unflags; audit |
| `DELETE` | `/responses/:responseId` | — | SUPER_ADMIN only; delete response cascade; audit |
| `DELETE` | `/questionnaires/:questionnaireId/test-responses` | — | Project manager / SUPER_ADMIN; delete responses with `is_test = 1`; audit |
| `GET` | `/audit-logs` | `page`, `limit`, optional filters | SUPER_ADMIN only; paginated audit trail |

## 9. Data Cleaning Routes

Mounted at `/api/v1`; authentication required. All data endpoints enforce project membership (`403` otherwise).
Answer editing/revert requires `canEditResponseData`.

### 9.1 Answer editing and edit log

| Method | Path | Body / Query | Description |
| --- | --- | --- | --- |
| `PATCH` | `/responses/:responseId/answers/:questionStableId` | `{ value, reason? }` | Normalize/update answer; record `answer_edit_logs` + audit; returns updated answer row/log info; 422 invalid value, 403 permission |
| `GET` | `/responses/:responseId/edit-logs` | `page`, `limit`, `userId?`, `questionStableId?`, `dateFrom?`, `dateTo?` | Per-response edit history `{ items, total, page, limit }` |
| `POST` | `/responses/:responseId/edit-logs/:logId/revert` | optional `{ reason? }` | Revert a log entry to its old value; writes revert log (`is_revert=1`, `reverted_log_id`), returns updated response/answer + log |
| `GET` | `/questionnaires/:questionnaireId/edit-logs` | `page`, `limit`, `userId?`, `questionStableId?`, `dateFrom?`, `dateTo?`, `responseId?` | Questionnaire-wide edit log with `actors` and `questions` filter metadata |

### 9.2 Online views

Shared query filters (all views): `status?`, `versionId?` (questionnaire version to use; default latest), `mode?` (`PRODUCTION` default / `TEST` / `ALL`), `flagged?`, `dateFrom?`, `dateTo?`, and question filters via `questionFilters` JSON array `[{ questionStableId, operator, value }]` or single `filterQuestion`/`filterOperator`/`filterValue`.
Operators: `equals`, `not_equals`, `contains`, `not_contains`, `greater_than`, `less_than`, `greater_or_equal`, `less_or_equal`, `is_empty`, `is_not_empty`.

| Method | Path | Required query | Description |
| --- | --- | --- | --- |
| `GET` | `/questionnaires/:questionnaireId/data/crosstab` | `row`, `col` | Counts/percentages matrix between two questions; optional `measure` (`count` default, `row`, `col`, `total`) |
| `GET` | `/questionnaires/:questionnaireId/data/breakdown` | `question` | Distribution of a question; optional `by` produces splits by another question |
| `GET` | `/questionnaires/:questionnaireId/data/quota` | — | Quota progress and per-rule achieved/target; optional `question` (+ optional `by`) adds distribution/crosstab |
| `GET` | `/questionnaires/:questionnaireId/data/heatmap` | `question` (must be PHOTO_HEATMAP) | Aggregated heatmap points, zones, totalPoints, responseCount |
| `GET` | `/questionnaires/:questionnaireId/data/export` | `view` (`crosstab`/`breakdown`/`quota`/`heatmap`), plus view params; `format` (`csv` default/xlsx) | Download CSV or XLSX of the current cleaning view |

## 10. Survey Templates

Mounted at `/api/v1`; all template routes require authentication. `SUPER_ADMIN` and the
template creator (when a `PROJECT_MANAGER`) can edit/delete; all authenticated users can
list, view, duplicate and apply templates to projects they can edit. `VIEWER` is read-only.
Template versions are immutable; `current_version_id` points to the live version used by
drafts, previews and test links.

| Method | Path | Body / Query | Description |
| --- | --- | --- | --- |
| `GET` | `/templates` | `search?`, `page?`, `limit?` | Paginated template list with usage `{ projects, questionnaires, projectNames }` and current version number |
| `POST` | `/templates` | `{ name, description?, model, customCss?, customJs?, changeNote? }` | Create template + version 1 (manager/admin). Validates model size and CSS/JS syntax (`422 TEMPLATE_INVALID`) |
| `GET` | `/templates/:templateId` | — | Template metadata, `canManage`, current version `{ model, customCss, customJs }`, version history, usage |
| `PATCH` | `/templates/:templateId` | `{ name?, description? }` | Rename/update metadata |
| `PUT` | `/templates/:templateId` | `{ name?, description?, model?, customCss?, customJs?, changeNote?, mode?: 'update_all' \| 'save_copy' }` | Update template. If used by more than one project and `mode` is omitted returns `409 { code: 'TEMPLATE_IN_USE', usage }`. `update_all` creates a new version and points `current_version_id` to it; `save_copy` creates a new template (201, `{ copied: true }`) and leaves the original untouched. `customCss`/`customJs` hold only unmanaged custom code. |
| `POST` | `/templates/:templateId/duplicate` | `{ name? }` | Create a new template from the current version |
| `DELETE` | `/templates/:templateId` | `?detach=true` | Delete template (204). Returns `409 TEMPLATE_IN_USE` when bound unless `detach=true`; detach sets project/questionnaire bindings to NULL while published snapshots remain intact |
| `GET` | `/templates/:templateId/export` | — | Download portable JSON `{ format: 'survey-template', formatVersion, name, description, model, customCss, customJs, assets: [{ id, originalName, mimeType, dataBase64 }] }` |
| `POST` | `/templates/import` | Export JSON | Validate + create a new template (manager/admin); asset references in the model are remapped to new asset IDs; returns 201 |
| `POST` | `/templates/:templateId/assets` | `{ dataUrl, originalName? }` | Upload base64 image (PNG/JPEG/WebP/GIF, ≤ 4 MB); returns `{ asset: { id, url: '/api/v1/public/template-assets/:id', ... } }` |
| `POST` | `/templates/:templateId/apply` | `{ projectId, applyToExisting?: boolean }` | Set project default template; when `applyToExisting` updates all questionnaires in that project to bind the live template version |
| `PUT` | `/projects/:projectId/default-template` | `{ templateId: string \| null }` | Set/clear a project's default template for new questionnaires |
| `PUT` | `/questionnaires/:questionnaireId/template` | `{ templateId: string \| null }` | Bind/clear the template for a questionnaire's drafts/test preview; returns `{ templateId, template }` |
| `GET` | `/public/template-assets/:assetId` | — | Public read-only served template asset (unauthenticated) |

Integration details:
- `POST /projects/:projectId/questionnaires` inherits `projects.default_template_id`.
- `GET /questionnaires/:questionnaireId` includes `questionnaire.templateId` and resolved live `template`.
- `POST /questionnaires/:questionnaireId/publish` freezes the resolved template snapshot into `questionnaire_versions.template_snapshot_json`.
- `GET /public/surveys/:slug` includes `survey.template`: PRODUCTION returns the published snapshot (never changed by later template edits); TEST/DRAFT returns the live bound template (falling back to the version snapshot).
- Template JS is never executed on the server or in the main application window; runtime execution happens in an isolated sandboxed iframe on the public survey/preview, and script errors never block survey completion.

## 11. Audit Logged Actions (examples)

`AUTH_LOGIN`, `SYSTEM_SEEDED`, `USER_CREATED`, `USER_UPDATED`, `PROJECT_CREATED`, `PROJECT_UPDATED`, `PROJECT_DELETED`, `PROJECT_MEMBER_ASSIGNED`, `PROJECT_MEMBER_REMOVED`, `PROJECT_ADVANCED_SCRIPT_UPDATED`, `QUESTIONNAIRE_CREATED`, `QUESTIONNAIRE_PUBLISHED`, `QUESTIONNAIRE_DELETED`, `VERSION_RESTORED`, `QUESTION_VARIABLE_RENAMED`, `LINK_UPDATED`, `LINK_DELETED`, `PUBLIC_FUNCTION_CREATED`, `PUBLIC_FUNCTION_UPDATED`, `PUBLIC_FUNCTION_RESTORED`, `PUBLIC_FUNCTION_DELETED`, `RESPONSE_DELETED`, `TEST_RESPONSES_CLEARED`, `ANSWER_EDITED`, `ANSWER_EDIT_REVERTED`, `DATA_EXPORTED`, `TEMPLATE_CREATED`, `TEMPLATE_UPDATED`, `TEMPLATE_RENAMED`, `TEMPLATE_DUPLICATED`, `TEMPLATE_DELETED`, `TEMPLATE_IMPORTED`, `TEMPLATE_EXPORTED`, `TEMPLATE_ASSET_UPLOADED`, `TEMPLATE_APPLIED_TO_PROJECT`, `PROJECT_DEFAULT_TEMPLATE_UPDATED`, `QUESTIONNAIRE_TEMPLATE_UPDATED`.
