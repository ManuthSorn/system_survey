You are a senior full-stack engineer and product architect. Build a web-based survey platform similar to SurveyToGo, but web-only. Respondents complete surveys through a shareable link in the browser. Work in phases and confirm the plan before writing code.

## 1. Goal
A system where admins create projects, design questionnaires per project, publish them as web links, collect responses, and export the data. Questionnaires must be versioned so changes never corrupt already-collected data.

## 2. Users and roles
- Super Admin: manages users, projects, and system settings.
- Project Manager: creates and edits questionnaires, publishes versions, views and exports data for their projects.
- Viewer/Analyst: read-only access to responses and exports.
- Respondent: no login; opens a public (or token-protected) link and completes the survey.

## 3. Core features

### 3.1 Project management
- Create, edit, archive projects (name, description, owner, status, dates).
- Each project has many questionnaires, and each questionnaire has many versions.
- Assign team members to projects with roles.

### 3.2 Questionnaire builder (editable per project)
- Drag-and-drop editor with sections/pages.
- Question types: single choice, multiple choice, dropdown, short text, long text, number, decimal, date, time, rating scale, Likert/matrix grid, ranking, yes/no, file upload (optional), and a read-only note/instruction block.
- Per-question settings: required, validation (min/max, regex, length), help text, "Other (specify)" option, option randomization, and numeric codes for each option (needed for export).
- Skip logic / branching and show/hide conditions (e.g. show Q5 if Q3 = "Yes").
- Piping (reuse a previous answer in later question text).
- Multi-language question text (optional, phase 2).
- Live preview mode that behaves like the real respondent view.

### 3.3 Version control
- Every questionnaire has Draft and Published versions (v1, v2, v3...).
- Only one version is "Live" at a time; older versions are read-only.
- Editing a published version creates a new draft version (copy-on-write). Published versions are never modified.
- Each response stores the version ID it was collected under.
- Features: version history list, change log (who changed what and when, with a diff view of added/removed/modified questions), restore/clone an old version as a new draft, and publish with a required change note.
- Stable question IDs across versions so the same question can be compared across versions during export and analysis.
- Warn the user before publishing if changes will affect existing data (e.g. removed question, changed options).

### 3.4 Distribution and respondent experience
- Each published questionnaire gets a unique link (and QR code).
- Link settings: open/close dates, response quota, single-response-per-device option, optional access code/password, and optional unique tokens per respondent.
- Mobile-responsive UI with progress bar, previous/next navigation, and validation messages.
- Auto-save progress in the browser so respondents can resume with the same link on the same device.
- Thank-you page and optional redirect URL.
- Metadata captured per response: start/end time, duration, device/browser, IP (configurable), language, and link/token ID.

### 3.5 Data collection and management
- Response list per project and per version, with status (Completed / Partial).
- View a single response, edit or delete (admin only, with audit log), and flag invalid responses.
- Filter by date, version, status, and answer values.

### 3.6 Export options
- Formats: Excel (.xlsx), CSV, and optionally SPSS-ready CSV with a variable/value-label codebook.
- Options on export: choose version(s) or all versions merged; labels vs numeric codes; completed only or include partial; date range; select columns/questions.
- Handle multi-select questions (one column per option or a single delimited column) and matrix questions (one column per row).
- Include a Codebook/Data Dictionary sheet (question ID, text, type, options and codes, version).
- Async export for large datasets, with a download link when ready.
- Basic dashboard: response count, completion rate, average duration, and per-question summary charts.

## 4. Non-functional requirements
- Authentication with secure password hashing and optional SSO; role-based access control.
- Audit log for all admin actions.
- Input validation and sanitization (XSS, SQL injection), CSRF protection, rate limiting and spam/bot protection on public links.
- Responsive design, good performance for 100k+ responses, and pagination on all lists.
- Privacy: configurable IP/PII collection, data retention settings.

## 5. Suggested tech stack (change if you prefer)
- Frontend: React/Next.js + TypeScript + Tailwind
- Backend: Node.js (NestJS) or Python (FastAPI)
- Database: PostgreSQL (store the questionnaire definition per version as JSON; store answers in a normalized table)
- Background jobs for exports (e.g. BullMQ/Celery), plus file storage for export files

## 6. Data model (propose and refine)
Users, Projects, ProjectMembers, Questionnaires, QuestionnaireVersions (status, change_note, definition JSON), Questions (stable ID), Responses (version_id, status, metadata), Answers, Links/Tokens, ExportJobs, AuditLogs.

## 7. Deliverables
1. Short architecture summary and ER diagram.
2. Database schema/migrations.
3. API specification (REST endpoints).
4. Working code, built in phases:
   - Phase 1: auth, projects, basic builder, publish link, respondent form, response list
   - Phase 2: versioning and change log, skip logic, export (xlsx/csv + codebook)
   - Phase 3: dashboard, quotas, tokens, multi-language, SPSS export
5. README with setup instructions and sample seed data.

Before coding, ask me up to 5 clarifying questions about anything ambiguous, then present the Phase 1 plan for my approval.
