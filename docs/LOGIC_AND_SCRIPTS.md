# Logic, Scripting, and Show/Hide Rules

SurveySystem uses a shared, JavaScript-like script engine for all code editors. It is implemented in:

- `frontend/src/lib/surveyScript.ts` (browser preview/public runtime)
- `backend/src/utils/surveyScript.ts` (server validation/submission/flow/rename/test)

Both copies are intentionally kept behaviorally identical. The backend `summarizeAnswer` additionally attaches
`stableId` and `code` to every answer summary; the frontend does the same, so question objects can be passed to
flow functions (e.g. `skip(Q_TARGET)`) consistently in preview and production.

## 1. Where Scripts Run

| Location | Fields | When it runs |
| --- | --- | --- |
| Question show/hide | `condition` (simple), `conditionGroup` (multi-condition simple), `conditionMode`, `controlScript`, `visibilityScript` | Before showing question; can call `show()`/`hide()`/`showOption`/`hideOption` etc. |
| Question validation | `validation.rules[]` and `validation.customScript` | On Next/Submit for visible questions |
| Section (chapter) | `condition` / `conditionGroup` / `conditionMode` / `visibilityScript` | Determines if chapter is visible |
| Section start script | `startScript` | When the chapter opens |
| Section end script | `endScript` | When the chapter is completed |
| Section validation script | `validationScript` and `validationRules[]` | On Next/Submit for the chapter |
| Loop config | `loop.enabled`, `source` (`fixed`/`question`/`maOptions`/`code`), `fixedCount`, `questionStableId`, `code`, `maxIterations` | To build repeated question instances/iterations |
| Project private functions | `projects.advanced_script` | Available to all questionnaires in the project |
| Public functions | `public_functions.code` | Available to all projects |

## 2. Language Basics

The interpreter supports:

- Comments: `// ...` and `/* ... */`
- Variables: `let`, `const`, `var`; assignment `=`, compound assignments `+=`, `-=`, etc.; increment/decrement `++`, `--`
- Literals: numbers, single/double-quoted strings, booleans (`true`/`false`), `null`/`undefined`, arrays `[1,2,4]`, nested arrays `[[1,2,3],[4,5,6],[112],[1234]]`, objects `{ key: value }`
- Operators: arithmetic, comparison (`==`, `!=`, `<`, `<=`, `>`, `>=`), logical (`&&`, `||`, `!`), word forms `and`, `or`, `not`, ternary `?:`, string concatenation `+`
- Statements: `if / else if / else`, `for (init; cond; step)`, `for (let v of arr)`, `while`, `foreach (v in arr)`, `break`, `continue`, `try { } catch (e) { } finally { }`, `return`, `throw`
- Functions: `function name(args) { ... }`, arrow functions `x => x * 2`, recursion, nested functions
- String methods such as `.format(...)` and array methods `.filter/.map/.find/.some/.every/.reduce/.includes/.join/.length`
- Text piping placeholder formatting: `format("Hello {0}, you are {1}", "Ana", 30)`, `"Hello {0}".format("Ana")`, and survey text piping such as `{Q1}`, `{Q1.text}`, `{Q1.code}`, `{varName}`

### Question / answer globals

- Question variables by `code` (e.g. `Q1`, `Q2`, `AGE`) are exposed directly, along with a `this` reference inside question-level scripts.
- Each question value is coerced to an answer summary object (`__summary`) with fields:
  `raw`, `primary`, `codes[]`, `ids[]`, `labels[]`, `text`, `count`, `isEmpty`, `stableId`, `code`.
  Helper accessors/properties include `.code`/`.value`, `.codes`, `.text`/`.label`, `.count`/`.length`.
- Operators and built-ins understand summaries: numeric/string comparisons, `contains`/`includes`, array iteration.
- `answers` map and loop context are available where applicable.

## 3. Built-in Functions

### Flow control (question/control/section scripts)

| Function | Effect |
| --- | --- |
| `skip(Q_TARGET)` | Skip directly to a chosen question (accepts question object, code, or stable id) |
| `skipCurrent()` | Skip the current question |
| `goToEnd()` | Jump to the end of the questionnaire |
| `terminate(reason?, message?)` | End interview with status `TERMINATED` and reason |
| `submit()` | Finish and submit the response now (status `COMPLETED`) |

Flow results are returned to the renderer/server as `FlowAction` (`action`, `targetStableId`, `targetCode`, `reason`, `message`).
Data saving semantics:

- `COMPLETED`: normal submit or `submit()`.
- `TERMINATED`: `terminate()` — stored with `status = 'TERMINATED'` and `termination_reason`.
- `PARTIAL`: saved-in-progress/autosave or unfinished submission marked partial.

### Button overrides

| Function | Effect |
| --- | --- |
| `hideBack()`, `showBack()` | Hide/show Back button for the current page |
| `hideNext()`, `showNext()` | Hide/show Next/Submit button for the current page |

Overrides reset on the next page unless set again (stored in `ButtonOverrides`).

### Visibility and option/row/column control

- `show()`, `hide()` — section/question visibility.
- `hideQuestion(q)`, `showQuestion(q)` — target another question.
- `hideOption(code, ...)`, `showOption(code, ...)`, `hideAllOptions()`, `showAllOptions()`.
- `hideRow(code, ...)`, `showRow(code, ...)`, `hideColumn(code, ...)`/`hideCol`, `showColumn`/`showCol`.

### Answer and grid randomization

| Function | Effect |
| --- | --- |
| `RandomAnswer(questionCode, excludeCodes?)` | Shuffles answer options of an SA/MA (or Dropdown) question |
| `RandomGridChoice(questionCode, excludeCodes?)` | Shuffles grid columns of a Grid SA / Grid MA question |

- `excludeCodes` is optional; excluded option/column codes keep their original display positions and only the remaining items are shuffled. Example: `RandomAnswer("Q1", [97, 99])`, `RandomGridChoice("Q13", [2, 3, 6])`.
- **Where to call them:** question **Control Script (Code Mode)**, chapter **Editor Script: Start**, or chapter **Show/Hide code**. They must run before the question is displayed.
- **Current question shorthand:** inside a question-level script use `this` instead of the question code, e.g. `RandomAnswer(this, [97, 99])` or `RandomGridChoice(this, [2, 3, 6])`. In chapter scripts use an explicit code because there is no current question.
- **They do not work in:** Validation Code Editor, Section Validation Script, Editor Script: End, or Loop source code — those run after display (or never affect rendering). The builder shows an amber warning when these calls are found in an unsupported editor.
- If a question has simple show/hide rules it must be switched to **Code Mode** for its `controlScript` to run; alternatively use the chapter Start script.
- Shuffling is deterministic from the respondent session seed + question identity. The seed is stored in the local draft, so the order stays stable across Back/Next and when resuming an interview.
- Only display order changes: answers, validation, logic, and exports continue to use option/column ids and numeric codes, never display positions.
- Both functions are recognized by syntax/highlighting/autocomplete and definition validation (unknown-function check).
- See [SCRIPT_FUNCTIONS_GUIDE.md](SCRIPT_FUNCTIONS_GUIDE.md) for a complete usage guide and all other script functions.

### Answer/state helpers

- `setAnswer(q, value)`, `setVar(key, value)`, `getVar(key)`.
- `isEmpty(v)`/`empty`, `isAnswered(v)`, `count(v)`/`length(v)`/`len`, `selectedCodes(v)`, `contains(container, item)`/`includes`.
- Validation helpers: `error(msg)` / `fail` / `invalid` (hard error), `warn(msg)` / `warning` / `softwarn` (soft warning), `valid()` / `ok` / `pass`.

### Array, string, number, date, regex

- `filter`, `map`, `find`, `some`, `every`, `reduce`, `flat`/`flatten`, `join`, `push`, `slice`, `unique`
- `number`/`num`/`parseFloat`, `parseInt`, `string`/`str`, `boolean`/`bool`, `isArray`, `typeof`
- `abs`, `round`, `floor`, `ceil`, `min`, `max`, `sum`, `avg`
- `regex`/`regexMatch`, `JSON.parse`/`jsonParse`, `JSON.stringify`/`jsonStringify`
- `now()`, `today()`, `trim`, `lower`/`toLowerCase`, `upper`/`toUpperCase`
- `format`/`textFormat`/`stringFormat`/`sprintf` for `{0}`, `{1}` positional formatting

## 4. Public and Private Functions

- **Public functions** (`/public-functions` page, `public_functions` + `public_function_versions` tables): shared across the whole system. Created/edited via `/api/v1/public-functions`; each change increments `current_version` and records a version snapshot; versions can be restored. There is a basic test runner (`POST /api/v1/public-functions/test`).
- **Private functions** (`Advanced Script` per project, `project_script_versions` table): stored in `projects.advanced_script`, scoped to that project, editable from project detail, with version history.
- **Name resolution priority:** a private function takes precedence over a public function with the same name; both are injected into the script library (`loadScriptLibrary(db, projectId)` → `ScriptLibraryContext { publicFunctions, privateScript }`).
- Both public and private function code are syntax-validated before save and when used in questionnaire validation.

## 5. Show/Hide Rule Editor (Question & Section)

Implemented by `frontend/src/components/ShowHideRuleEditor.tsx`.

- **Simple mode**: pick Question → Operator (`equals`, `not_equals`, `contains`, `not_contains`, `greater_than`, `less_than`, `greater_or_equal`, `less_or_equal`, `is_empty`, `is_not_empty`) → value, with multiple rows joined by AND/OR (`conditionGroup`).
- **Code mode**: full script editor (`conditionMode = 'code'`), supporting full language features and functions.
- Switching modes converts simple conditions to equivalent code; switching back parses simple forms when possible.
- Flow-order validation warns when a show/hide rule or script references a question that appears later in the survey (after chapter moves or edits).

## 6. Code Editor Features

`frontend/src/components/CodeEditor.tsx` is used for all code fields. Features include:

- **Full Screen** toggle with Escape to exit.
- Line numbers, syntax highlighting, basic autocomplete/snippet support for question codes/functions, error/line highlighting.
- **Validate** button inside the editor / panel; server-side validation available via `POST /questionnaires/:id/validate-definition` and `POST /public-functions/test`.
- Save is blocked when syntax/definition validation reports errors; issue list shows scope, question/chapter, message, and line/column when known.

## 7. Rename Variable

When a question's **Variable** (`code`) is changed in the builder:

1. Client checks reserved names, identifier regex (`^[A-Za-z_][A-Za-z0-9_]*$`), and duplicate codes; duplicates are blocked server-side too.
2. `POST /api/v1/questionnaires/:id/rename-variable` plans changes via `planVariableRename`.
3. References updated: question code itself; show/hide conditions/groups/scripts; validation rules/scripts; section scripts/visibility; loop configs; piping in labels/help/options/section text; and the project's private functions (`advanced_script`) when changed.
4. The client shows a confirmation modal listing every affected scope and reference count before applying.
5. Project private script changes are saved and versioned server-side; the response returns the updated definition and script library.

## 8. Flow-Order Warnings

`analyzeFlowOrder` / `collectFlowWarnings` in the script utility inspect references between questions/sections. Warnings
appear as an amber banner and per-row `AlertTriangle` icons; they do not always block save, but highlight rules that
point to questions later in the flow after reordering chapters.

## 9. Safety Limits

- Interpreter step/time limits prevent infinite loops in scripts (exceeded loops/recursion throw runtime errors).
- Syntax validation rejects unterminated strings/blocks, invalid tokens, duplicate variable names, and unknown variable references in definitions (reported as issues).
- Script sizes are bounded by schema limits (e.g. validation script max 20,000 chars; project private script 100,000 chars).
