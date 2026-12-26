# Review Guide

This guide maps the requested SurveyToGo-style update features (see `System_update/update_16122026.md`,
`System_update/Update_18122026.md`, `Update_22122026.md`, and `System_update/survey_system_spec.md`) to where they are implemented,
and points reviewers to the most relevant code and documentation.

## 1. Suggested Review Path

1. Read [ARCHITECTURE.md](ARCHITECTURE.md) for the overall system and data flows.
2. Run `npm test` to confirm the backend suites pass; optionally start `node noted.js`.
3. Review the builder in the browser:
   - `/login` → seed admin account, open a questionnaire, test the consolidated tabs, chapter tree, preview device switcher, validation blocking, rename flow, all 15 question types.
4. Review logic/script features: [LOGIC_AND_SCRIPTS.md](LOGIC_AND_SCRIPTS.md), [SECTIONS_LOOPS_AND_VISIBILITY.md](SECTIONS_LOOPS_AND_VISIBILITY.md), [VALIDATION_AND_SCORING.md](VALIDATION_AND_SCORING.md).
5. Review data features: open Data Cleaning page and public link; see [DATA_COLLECTION_AND_CLEANING.md](DATA_COLLECTION_AND_CLEANING.md).
6. Check [REVIEW_GUIDE.md](REVIEW_GUIDE.md) status matrix and [TESTING.md](TESTING.md) checklist.

## 2. Feature Status Matrix

| Requirement | Status | Where |
| --- | --- | --- |
| Logic engine: if/else if/else, and/or/not, loops, try/catch, arrays/functions, `{0}` piping, multi-condition rules | Implemented | `frontend/src/lib/surveyScript.ts`, `backend/src/utils/surveyScript.ts`, tests in `surveyScript.test.ts` |
| Show/Hide rule per question: Simple mode (Question → Condition → Answer, AND/OR rows) and Code mode with switching | Implemented | `ShowHideRuleEditor.tsx`, `QuestionnaireBuilder.tsx`, `conditionGroup`/`conditionMode` |
| Section logic: validation rules, Start/End scripts, section show/hide, move sections with flow warnings | Implemented | Section tabs in builder, `surveyScript.ts`, `analyzeFlowOrder`, `SECTIONS_LOOPS_AND_VISIBILITY.md` |
| Full-screen code editor with line numbers/highlighting/autocomplete/errors/Esc | Implemented (basic autocomplete/highlighting) | `CodeEditor.tsx` |
| Public functions (global) with list/add/edit/delete/test + version history/restore | Implemented | `/public-functions`, `routes/functions.ts`, `public_functions*` tables |
| Private functions per project with priority over public | Implemented | Project `advanced_script`, `routes/projects.ts`, `scriptLibrary.ts`, script tests |
| Script syntax: loops, if/else, try/catch, filter/map, `{0}` piping, nested arrays | Implemented | Script engine tests |
| Photos in answer options | Implemented | Option editor, `/option-images`, `OptionImages`, compression in `imageUtils.ts` |
| Validation rules soft/hard with messages and per-language messages | Implemented | `ValidationRulesEditor.tsx`, `validateSurveySubmission` |
| Exclusive / None option for choice questions (clear others / clear exclusive) | Implemented | `QuestionOption.isExclusive`, validation/normalizer, builder option settings, tests |
| Special answers for Number / Short / Long text | Implemented | `specialAnswers` UI + `{ special }` storage, summary/edit handling |
| Date question: Date / Time / Both, min/max, default today/now, consistent format/export | Implemented | `dateMode`/`dateMin`/`dateMax`/`dateDefault`, `validateDateValue`, renderer/export |
| Flow control: `skip`, `skipCurrent`, `goToEnd`, `terminate`, `submit` with defined statuses | Implemented | Script builtins + public submission handling; `update18122026.test.ts` |
| Button control: `hideBack/showBack/hideNext/showNext`, reset per page | Implemented | Script builtins, `ButtonOverrides` in renderer |
| Edit response data + Data Log (case, variable, old/new, who, when, reason), filters, revert, role permissions | Implemented | Data Cleaning page, `routes/dataCleaning.ts`, `answer_edit_logs`, `can_edit_data` |
| GPS question (map; auto/manual; accuracy require/limit) | Implemented | `GpsMapInput.tsx`, `gps*` fields, validation |
| Photo heatmap question (upload photo, tap points, zones, heatmap results) | Implemented | `PhotoHeatmapInput.tsx`, `heatmap*` fields, heatmap routes/view |
| Loop chapters: fixed/question answer/MA options/code, index & item piping, export | Implemented | `loop` config, engine loop resolution/answer wrapping, builder loop settings, export loop columns |
| Chapter hide/show logic: simple/code; hidden chapter hides questions, skips validation, grayed UI with tooltip | Implemented | Section logic fields, builder muted rows + visibility text, engine section visibility |
| Online Data Cleaning: crosstab, breakdown, quota page, filters, export CSV/Excel, refresh | Implemented | `/questionnaires/:id/data-cleaning`, `routes/dataCleaning.ts` |
| Code validation before saving blocks with line-numbered errors | Implemented | `validate-definition`, save/publish validation, `CodeEditor` issues |
| Rename variable updates all references with confirmation modal + duplicate blocking | Implemented | `rename-variable` endpoint, `planVariableRename`, `renameModal` in builder |
| Chapter tree with sub-chapters | Implemented | `parentId`, `flattenChapterTree`, tree UI, tests |
| Layout redesign (tree + properties tabs, toolbar, multi-select, undo/redo, keyboard shortcuts) | Implemented (consolidated two-tab panels) | `QuestionnaireBuilder.tsx`, `BUILDER_UI_GUIDE.md` |
| Cascading tree selection: chapter selects all descendants, indeterminate partial state, deduped bulk delete/move | Implemented | `frontend/src/lib/treeSelection.ts`, `QuestionnaireBuilder.tsx`, `update22122026.test.ts` |
| Other (specify) + Exclusive for SA/MA/Grid SA/Grid MA options and grid columns; per-row grid rules | Implemented | `OptionListEditor`, `SurveyRenderer.tsx`, `validation.ts`, `surveyLogic.ts`, `update22122026.test.ts` |
| `RandomAnswer` / `RandomGridChoice` with optional `excludeCodes`, stable per respondent, code-based data | Implemented | `surveyScript.ts` (backend + frontend), `CodeEditor.tsx`, `SurveyRenderer.tsx`, `update22122026.test.ts` |

## 3. Fixes Made During Review

- **Frontend/backend script engine drift fixed:** `frontend/src/lib/surveyScript.ts` `summarizeAnswer` now attaches `stableId` and `code` to every answer summary, matching `backend/src/utils/surveyScript.ts`. This ensures summary-based question references (e.g. `skip(Q_TARGET)`) resolve identically in preview/public runtime and server validation.
- **Documentation refreshed:** `docs/` now includes a detailed index and feature reference set covering the current working tree (previous docs were stale summaries).

## 4. Testing Summary

- Backend: `npm test` — 30/30 passing (`api.test.ts`, `surveyScript.test.ts`, `update18122026.test.ts`, `update22122026.test.ts`).
- Frontend: `npx tsc --noEmit` passing; isolated production build passed previously.
- Browser smoke tests (Playwright, headless Chromium) across all main pages and interactions: no console/page/network errors observed; temporary test data cleaned up.

## 5. Known Observations / Caveats for Reviewer

1. **Builder row click selection behavior:** clicking a tree row sets its checkbox selected (`1 checked` visible) so single-node Delete/Copy use unified selection state. The tree footer explains checkboxes and Ctrl/Shift multi-select; checkboxes remain the explicit way to build bulk selections. This is UI behavior, not an error; adjust if a stricter "click ≠ checked" split is desired.
2. **Admin Studio "Export CSV" when on Data Log tab:** Data Log is not an exportable table view (exports apply to crosstab/breakdown/quota/heatmap); the button may be disabled or non-applicable depending on tab state. Use the per-tab export controls for cleaning views and the Responses & Export tab for full response exports.
3. **No concrete system error was reproducible:** If a specific error is still seen, provide the page/route, steps, console/network output, or screenshot so it can be fixed precisely.
4. **Synchronous exports:** Response and cleaning exports are generated in the request; `export_jobs` records them but there is no background worker queue yet. Large datasets may benefit from async processing in production.
5. **Dev/prod build artifacts:** `backend/dist/` and `frontend/.next/` contain modified/generated files in the working tree from builds and dev runs; rebuild as needed. Running `next build` concurrently with `next dev` on the same `.next` can conflict.
6. **Script engine duplication:** Keep `frontend/src/lib/surveyScript.ts` and `backend/src/utils/surveyScript.ts` synchronized for any future engine changes. They are currently aligned after the `summarizeAnswer` fix.
7. **Source control state:** The working tree contains pre-existing uncommitted changes (including DB files and generated build artifacts); do not discard them. Documentation files were added under `docs/`.
