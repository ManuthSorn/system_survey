# Testing and Verification

## 1. Automated Backend Tests

Run:

```bash
npm test
# equivalent: npm --prefix backend test  -> tsx --test tests/*.test.ts
```

Current result: **31 tests passing across 5 suites**.

### `backend/tests/api.test.ts`

End-to-end REST API checks using an in-memory SQLite database and an ephemeral HTTP server:

- Health endpoint.
- Auth/RBAC enforcement across users and projects (viewer restrictions, login).
- Project manager creates project → designs questionnaire → publishes v1 → collects public responses.
- Validation scripts, loop control scripts, allow-specify, exclusive options, grids, file uploads, analytics, Excel and SPSS exports.
- Multilingual definitions, questionnaire deletion, project deletion with responses cascade.
- Question scoring (pass/fail), distribution modes (`DRAFT`/`TEST`/`PRODUCTION`), segment quotas.

### `backend/tests/surveyScript.test.ts`

Unit tests for the script engine:

- `if / else if / else`, and/or/not, assignment vs equality.
- `for`, `while`, `foreach`, `break`, `continue`, infinite-loop guard.
- `try / catch / finally`.
- `filter`, `map`, `length`, `contains` on simple and nested arrays.
- `{0}`, `{1}` piping/format.
- Custom functions, recursion, arrow functions, private-over-public priority.
- Simple-mode rules and auto-converted code agreement.
- Stale scripts ignored in simple mode; no false out-of-order warnings.
- Section Start `showQuestion()` override, section Start `hide()` skipping validation, section Start `setAnswer()`.

### `backend/tests/update18122026.test.ts`

Integration coverage for the 18 Dec 2026 update feature set:

- Exclusive options, special answers, date modes, hidden chapters.
- Flow-control functions (`skip`, `skipCurrent`, `goToEnd`, `terminate`, `submit`), statuses, button overrides.
- Loops from previous answer, MA options, code, and piping; loop data/export.
- Code validation blocking save, unknown-function reporting, duplicate name blocking; variable rename updating rules/scripts/piping/private script.
- GPS, photo heatmap, data cleaning outputs (crosstab/breakdown/quota/heatmap/export), edit logs, revert, permissions.
- Chapter tree with multiple sub-chapters persisted and rendered as pages.

### `backend/tests/update22122026.test.ts`

Coverage for the 22 Dec 2026 update feature set:

- Cascading chapter/sub-chapter/question selection, partial/indeterminate state, subtree toggle, and deduplicated bulk selection summaries (recursive helpers in `frontend/src/lib/treeSelection.ts`).
- Other (specify) and exclusive settings for SA, MA, Grid SA, and Grid MA options/grid columns; client + server validation and saved `specifyTexts` shapes; per-row grid exclusivity.
- `RandomAnswer` and `RandomGridChoice` script builtins: deterministic order per seed, optional excluded codes keeping original positions (including middle slots), SA/MA and Grid SA/Grid MA handling, section Start and chapter Show/Hide script support, code validation recognition, draft/publish acceptance, and answers stored as option data rather than display positions.

## 2. Type Checking and Builds

```bash
cd frontend && npx tsc --noEmit         # frontend type check
npm run build:backend                   # backend tsc build -> backend/dist
npm run build:frontend                  # next production build (stop dev server / isolated dir preferred)
```

Earlier verification in this working tree: backend tests passing; frontend `tsc --noEmit` passing; isolated production Next build passing.

## 3. Browser Smoke Tests (Playwright)

A Playwright Chromium setup was installed in `/tmp/opencode/browser` and used for manual/automation smoke checks against running dev servers (API `:4000`, web `:3000`). Observed results:

- No page errors, console errors, failed requests, or HTTP >=400 responses on: `/login`, `/projects`, project detail, questionnaire builder, data-cleaning page, `/public-functions`, `/admin/users`, `/admin/audit-logs`, and `/s/obT0rNgt`.
- Builder interaction checks: tree selection and both tab sets, Settings modal, adding all 15 question types, Validate/Save/Publish modal, preview Phone/Tablet/Web switching, data-cleaning tab switching, crosstab selections.
- Public survey load and Next-click validation behavior worked without errors.
- Temporary Playwright-created projects/questionnaires were deleted after tests.

### Recommended manual browser checklist for review

**Auth & projects**
- [ ] Login as admin, PM, viewer; verify role-limited navigation and actions.
- [ ] Create/edit/archive/delete project; add/remove members; grant `canEditData` to a viewer and verify data editing.

**Builder**
- [ ] Create sections and sub-chapters, reorder via drag and Move Up/Down; confirm flow-order warnings update.
- [ ] Add all 15 question types; test option photos, exclusive options, allow specify, special answers.
- [ ] Switch language, edit translations, confirm public language selector shows enabled languages.
- [ ] Validate definition; introduce a syntax error and confirm save/publish are blocked with line info.
- [ ] Rename variable and confirm modal lists all updated references (rules, scripts, piping, private script).
- [ ] Preview with Phone/Tablet/Web; exercise show/hide, loops, GPS, heatmap, uploads.

**Functions**
- [ ] Create public function, update it (version history), restore old version, run test.
- [ ] Add private function in project; verify same-name private function overrides public in a script test.

**Publishing & public runtime**
- [ ] Publish with change note; verify version archived/listed; create DRAFT/TEST/PRODUCTION links and test each mode.
- [ ] Submit public survey: required/soft/hard validation, skip/goToEnd/terminate/submit flow functions, button overrides.
- [ ] Test access code, open/close dates, max responses, query quota check, segment quotas, autosave/resume, language switch.

**Data cleaning & exports**
- [ ] View crosstab, breakdown, quota, heatmap with filters; export CSV/XLSX for each.
- [ ] Edit an answer with reason; verify Data Log entry and audit log; revert and verify revert log entry.
- [ ] Export responses as XLSX/CSV/SPSS; check labels vs codes, test/production mode filters.
- [ ] Clear test responses; flag/unflag response; Super Admin delete response.

## 4. Running Services for Manual Testing

```bash
node noted.js --no-wait   # starts backend :4000 + frontend :3000
# or separately: npm run dev:backend / npm run dev:frontend
```

Check health: `curl http://localhost:4000/api/v1/health`.

## 5. Notes

- Use an isolated copy of `frontend/` (or stop dev server) before running `next build` to avoid `.next` conflicts with dev mode.
- Backend tests use in-memory SQLite; they do not modify `data/survey.db`.
- Playwright scripts under `/tmp/opencode/browser` are local test helpers, not part of the repository.
