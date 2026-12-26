# SurveySystem Documentation

This folder is the review and reference set for the SurveySystem platform in this repository.
It describes the system as it currently exists in the working tree, including the SurveyToGo-style
builder, script engine, validation, chapter/loop logic, media question types, data cleaning, and
the 18 December 2026 update features.

## Document Index

| Document | What it covers |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System overview, component responsibilities, request flows, versioning, and ER diagram. |
| [BUILDER_UI_GUIDE.md](BUILDER_UI_GUIDE.md) | Admin workspace, questionnaire builder layout, tabs, tree panel, preview devices, keyboard shortcuts, and publishing flow. |
| [QUESTION_TYPES.md](QUESTION_TYPES.md) | All 15 supported question types, answer shapes, options, photos, special answers, dates, GPS, heatmap, file uploads, and grids. |
| [LOGIC_AND_SCRIPTS.md](LOGIC_AND_SCRIPTS.md) | Script language reference: conditions, loops, arrays, functions, piping, built-ins, flow control, button control, and validation tooling. |
| [SCRIPT_FUNCTIONS_GUIDE.md](SCRIPT_FUNCTIONS_GUIDE.md) | Complete script function reference, placement/scope guide, usage examples, and randomization troubleshooting. |
| [SECTIONS_LOOPS_AND_VISIBILITY.md](SECTIONS_LOOPS_AND_VISIBILITY.md) | Chapter tree, sub-chapters, chapter show/hide logic, repeating chapters (loops), and piping loop context. |
| [VALIDATION_AND_SCORING.md](VALIDATION_AND_SCORING.md) | Required/min/max/length/regex validation, request validation, soft/hard rules, custom scripts, and scoring. |
| [DATA_COLLECTION_AND_CLEANING.md](DATA_COLLECTION_AND_CLEANING.md) | Public survey runtime, distribution links, modes, quotas, uploads, responses, data cleaning views, answer edit log, revert, and exports. |
| [API_SPEC.md](API_SPEC.md) | Complete REST API reference for `/api/v1`, including auth rules and key payloads. |
| [DATA_MODEL.md](DATA_MODEL.md) | SQLite/PostgreSQL schema tables, relationships, and key columns. |
| [SETUP.md](SETUP.md) | Prerequisites, install, seed, run, build, test, and configuration. |
| [SECURITY.md](SECURITY.md) | Authentication, RBAC, data-edit permissions, rate limiting, uploads, sanitization, and operational notes. |
| [TESTING.md](TESTING.md) | Automated backend suites, browser smoke coverage, and manual verification checklist. |
| [REVIEW_GUIDE.md](REVIEW_GUIDE.md) | Suggested review path, feature status matrix against the update specifications, and known caveats. |

## System at a Glance

- **Frontend:** Next.js 14 App Router + React 18 + TypeScript + Tailwind CSS (`frontend/`).
- **Backend:** Node.js + TypeScript + Express + Zod + `node:sqlite` (`backend/`).
- **Database:** local SQLite file `data/survey.db` with parity migrations under `migrations/sqlite/`; PostgreSQL
  reference migrations under `migrations/postgres/`.
- **Media storage:** local filesystem under `data/uploads/` (option images, heatmap photos, respondent uploads).
- **Ports:** API `http://localhost:4000`, web app `http://localhost:3000`.
- **Demo admin:** `admin@surveysystem.local` / `Admin@12345` (after `npm run seed`).

## Main Capabilities

1. Project and questionnaire management with role-based access (`SUPER_ADMIN`, `PROJECT_MANAGER`, `VIEWER`).
2. Draft/published questionnaire versioning with copy-on-write drafts, required publish notes, version history, and restore.
3. Visual questionnaire builder: chapter tree with sub-chapters, drag-and-drop, multi-select, bulk actions, undo/redo, live preview with phone/tablet/web frames, translation editing.
4. 15 question types, including GPS map capture, photo heatmaps, file uploads, date/time modes, matrices, exclusive options, option photos, and special answers.
5. A JavaScript-like script engine shared between browser and server for show/hide rules, validation rules, start/end/validation scripts, flow control, button overrides, and loops.
6. Public (global) functions and per-project private functions with priority and version history.
7. Distribution links in `DRAFT`, `TEST`, and `PRODUCTION` modes with quotas, access codes, open/close windows, max responses, and QR codes.
8. Public survey runtime with progress, language selection, browser autosave/resume, validation feedback, uploads, and submission handling.
9. Data cleaning workspace: cross-table, breakdown, quota progress, heatmap view, answer edit log with filters, answer editing with reason, and revert.
10. Response export to CSV, XLSX, and SPSS syntax/data with labels or numeric codes, plus test-response cleanup.

## Where to Look First

- New to the codebase: [ARCHITECTURE.md](ARCHITECTURE.md) then [SETUP.md](SETUP.md).
- Reviewing the builder UI: [BUILDER_UI_GUIDE.md](BUILDER_UI_GUIDE.md).
- Reviewing scripts and logic: [LOGIC_AND_SCRIPTS.md](LOGIC_AND_SCRIPTS.md).
- Reviewing data cleaning and exports: [DATA_COLLECTION_AND_CLEANING.md](DATA_COLLECTION_AND_CLEANING.md).
- Reviewing update requirements: [REVIEW_GUIDE.md](REVIEW_GUIDE.md) and the source notes in `System_update/`.
