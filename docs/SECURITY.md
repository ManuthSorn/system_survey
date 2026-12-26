# Security and Operations

## 1. Authentication

- Email/password login (`POST /api/v1/auth/login`); emails normalized to lowercase.
- Passwords hashed with Node `crypto.scrypt` using per-user salts (`backend/src/utils/crypto.ts`, `hashPassword`/`verifyPassword`).
- JWT bearer tokens signed with `JWT_SECRET` (default expiry 12h), verified by `createAuthMiddleware`, which also reloads the user and checks `is_active`.
- Failed logins return generic 401 (`Invalid email or password`); inactive users rejected.
- Login events recorded in `audit_logs` (`AUTH_LOGIN`).

## 2. Authorization / RBAC

Global roles (`users.role`):

- `SUPER_ADMIN`: users, all projects, all questionnaires, public functions, response deletion, audit logs, data editing.
- `PROJECT_MANAGER`: can create projects (becomes owner/manager), manage own/assigned projects, author/publish, links/quotas, private functions, flag responses, data editing in managed projects.
- `VIEWER`: read-only access to assigned projects/questionnaires/responses/exports; data editing only when `project_members.can_edit_data = 1`.

Project-level resolution (`getUserProjectRole`): SUPER_ADMIN if project exists; owner with global PROJECT_MANAGER role → `PROJECT_MANAGER`; otherwise `project_members.role`. `canEditProject` = manager or super admin. `canEditResponseData` as described in [DATA_COLLECTION_AND_CLEANING.md](DATA_COLLECTION_AND_CLEANING.md).

Public routes require no auth but enforce link availability (active, mode/version, dates, max responses, access code) and rate limiting.

## 3. Public Endpoint Protections

- **Rate limiting:** all `/api/v1/public/*` routes share `express-rate-limit` (90 requests/minute per client, standard headers).
- **Honeypot:** `website` field must be empty; non-empty submissions rejected with 400.
- **Access code:** optional per link, stored as hash; supplied via `x-survey-access-code` header (or `?code=` on survey GET); verified server-side.
- **One response per device:** optional `single_response_per_device`; client/server metadata checks.
- **Quotas:** segment quota rules and `maxResponses` re-checked on submission, not just client-side.
- **Uploads:** size and MIME validation for public uploads via question `acceptTypes`/`maxFileSizeMb`; media GET endpoints check link availability; stored filenames use generated IDs; original names sanitized for metadata.
- **Headers/CORS:** Helmet enabled (`crossOriginResourcePolicy: cross-origin` for media); CORS restricted to configured origins with credentials.
- **Request size limits:** JSON `10mb`; option image `3mb` endpoint with 2 MB app limit; heatmap image `8mb` endpoint with 6 MB app limit; public upload `55mb` endpoint with per-question limits.

## 4. Input Validation & Injection Safety

- Every route validates bodies/params with Zod schemas (role enums, string length limits, numbers/ranges).
- All SQL statements use parameter placeholders (`?`) through the DB wrapper; no string interpolation of user values.
- Definition JSON is parsed/validated against `QuestionnaireDefinition` schema before saving (`validation.ts`), including nested sections/questions/options/conditions/rules/loops/scripts.
- Scripts are executed by a custom interpreted engine, not `eval`/`Function`, with parsing, step/time limits, recursion/loop guards, and syntax validation before save/publish.
- React escapes rendered text; survey text piping produces strings rendered as text nodes.
- Rename-variable endpoint validates identifier rules and blocks duplicates/reserved words.

## 5. Upload and File Storage

- Storage root: `config.uploadsDir` (`data/uploads/` by default), organized by questionnaire ID and media type.
- Option images: JPEG/PNG/WebP/GIF, max 2 MB compressed, client compression before upload.
- Heatmap photos: JPEG/PNG/WebP/GIF, max 6 MB.
- Respondent uploads: allowed categories mapped to MIME prefixes/extensions (`image/*`, `video/*`, `audio/*`, document extensions from `validation.ts`), max files default 5, per-question `maxFileSizeMb`.
- Media served from public routes `/uploads/:fileId`, `/option-images/:imageId`, `/heatmap-images/:imageId` with link availability checks; `cross-origin` resource policy permits the frontend origin to load images.
- Deletion routines remove stored media when questionnaires/projects are deleted.

## 6. Data Editing Audit Trail

- Answer edits require `canEditResponseData` and record both `answer_edit_logs` (old/new values, reason, actor, timestamp, revert linkage) and `audit_logs` (`ANSWER_EDITED`).
- Reverts create a new log entry (`is_revert = 1`, `reverted_log_id`) rather than deleting history, preserving full provenance.
- Admin actions (project/user/questionnaire/link/function/flag/delete/export) write audit entries (`audit_logs`).
- Super Admin audit viewer: `/admin/audit-logs` + `GET /api/v1/audit-logs`.

## 7. Privacy and Metadata

- IP collection is opt-in per link (`collect_ip`); metadata stores device/browser/user-agent/language as provided.
- Test responses (`is_test = 1`) are separated from production analytics/exports and can be cleared.
- `is_flagged`/`flag_reason` allow marking invalid responses without deleting raw data.
- Public page views recorded in `survey_views` for production mode only (unless `?track=0`).

## 8. Known Operational Notes / Hardening Suggestions

These are current behaviors/caveats rather than implemented features:

- Default `JWT_SECRET` fallback is intended for local dev only; set a strong secret in production.
- No refresh-token/SSO flow; tokens expire and users sign in again.
- Access codes and link restrictions are rate-limited but not CAPTCHA-protected.
- SQLite WAL mode fits local/small deployments; for 100k+ responses use the PostgreSQL parity migrations and add async export workers (`export_jobs` schema exists, current exports run synchronously).
- `backend/dist/` and `frontend/.next/` are tracked/modified in this repository; rebuild after source changes when serving production build.
- Local media files are persisted on disk; backups should include both `data/survey.db` and `data/uploads/`.
