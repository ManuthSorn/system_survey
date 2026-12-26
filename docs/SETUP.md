# SurveySystem — Setup & Running Guide

## 1. Prerequisites

- **Node.js 22+** (uses built-in `node:sqlite`; verified with newer Node releases)
- **npm**
- A modern browser for the app; Playwright browsers only needed for optional browser tests.

Local development needs no external database server: SQLite runs in-process with schema parity to PostgreSQL (`migrations/postgres/`).

## 2. Install

```bash
npm install --prefix backend
npm install --prefix frontend
```

Root convenience scripts exist in `package.json` for running/building/testing.

## 3. Environment Configuration

Copy example env files if you need overrides:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local   # optional
```

### Backend variables (`backend/.env`)

| Variable | Default (in `config.ts`) | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `JWT_SECRET` | dev fallback (`dev-system-survey-secret-change-in-prod`) | **Set a strong secret in production** |
| `JWT_EXPIRES_IN` | `12h` | Token expiry |
| `CORS_ORIGIN` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed origins |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | Base used to build public survey links/QR codes |
| `DB_PATH` | `data/survey.db` (absolute from project root) | SQLite database path |
| `UPLOADS_DIR` | `data/uploads` | Media upload directory |

### Frontend variable (`frontend/.env.local`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api/v1` | Backend API base URL |

## 4. Seed Sample Data

Either run the seed directly or let the launcher do it:

```bash
npm run seed
# or: node noted.js --seed
```

Seeded data:

- **Super Admin:** `admin@surveysystem.local` / `Admin@12345`
- **Project Manager:** `pm@surveysystem.local` / `Manager@12345`
- **Viewer:** `viewer@surveysystem.local` / `Viewer@12345`
- Sample project with a published questionnaire and sample response
- Public demo link: `http://localhost:3000/s/demo-feedback`

Seed is idempotent: if an admin already exists it returns the existing link slug without recreating data.

## 5. Run the Application

### Option A — Single launcher (both services)

```bash
node noted.js              # dev mode: backend tsx watch + frontend next dev
node noted.js --seed       # seed first, then start
node noted.js --no-wait    # start without waiting for health checks
node noted.js --prod       # build (if needed) and run production servers
node noted.js --help       # usage
```

Launcher behavior: builds backend/frontend in `--prod` mode if needed, clears stale `.next` cache when
switching from prod to dev, starts services, waits for `http://localhost:4000/api/v1/health` and
`http://localhost:3000/login`, prints demo accounts, and stops child services on exit signals.

### Option B — Separate terminals / npm scripts

Backend:

```bash
npm run dev:backend        # tsx watch src/server.ts on :4000
# or: npm run build:backend && npm run --prefix backend start
```

Frontend:

```bash
npm run dev:frontend       # next dev -p 3000
# or: npm run build:frontend && npm run --prefix frontend start
```

Open:

- Admin Studio: `http://localhost:3000/login`
- Public survey: `http://localhost:3000/s/<slug>` (seed: `/s/demo-feedback`)

## 6. Build

```bash
npm run build:backend      # tsc -p backend/tsconfig.json -> backend/dist
npm run build:frontend     # next build
```

- Use `npx tsc --noEmit` in `frontend/` for type checks without a full Next build.
- Avoid running a production `next build` against the same `frontend/.next` while `next dev` is running; stop dev or copy the frontend directory for isolated builds.
- If a dev server was interrupted, clear any leftovers on the ports before restarting (see Troubleshooting).
- `backend/dist/` is tracked in the repo and updated by `npm run build:backend`.

## 7. Tests

```bash
npm test                   # backend tsx --test tests/*.test.ts (27 tests across 3 files)
```

See [TESTING.md](TESTING.md) for suite details and browser/manual verification guidance.

## 8. Database and Media

- SQLite database: `data/survey.db` (plus `-wal`/`-shm` files while running).
- Migrations execute automatically on backend startup from `migrations/sqlite/`.
- Uploaded media stored under `data/uploads/<questionnaireId>/...` and referenced by metadata tables.
- Deleting a project/questionnaire cleans associated upload files and database rows via `utils/deletion.ts`.

## 9. Troubleshooting

| Symptom | Check |
| --- | --- |
| Backend exits immediately | Node version (need built-in `node:sqlite`, Node 22+), port 4000 free, valid `DB_PATH` directory |
| `Port 3000/4000 is already in use` | A previous dev/PROD server is still running. Stop it or free the port: `lsof -i :3000` / `lsof -i :4000` (or `ss -ltnp \| grep -E ':3000\|:4000'`), then retry `node noted.js`. |
| Login page loads at `127.0.0.1:3000` but API calls fail | Use `http://localhost:3000`, or include the exact browser origin in `backend/.env` `CORS_ORIGIN` (defaults allow both `http://localhost:3000` and `http://127.0.0.1:3000`). |
| Frontend cannot reach API | `NEXT_PUBLIC_API_URL`, backend health at `http://localhost:4000/api/v1/health`, CORS origin |
| Public link 404/403 | Link exists/active, within open-close window, under max responses, valid access code, mode/version published |
| Upload fails 413/415 | File exceeds per-question `maxFileSizeMb` or endpoint limits, or MIME not in `acceptTypes` |
| Publish blocked | Definition validation issues (syntax, duplicates, unknown refs), missing change note, or no questions |
| Login fails after seed | Confirm seed ran and `admin@surveysystem.local` / `Admin@12345`; check backend logs for DB errors |
