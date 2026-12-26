# Script Functions Guide

Complete reference and usage guide for every script function supported by the SurveySystem script engine
(`frontend/src/lib/surveyScript.ts` and `backend/src/utils/surveyScript.ts`).

> **Most common mistake:** `RandomAnswer` and `RandomGridChoice` must run **before a question is displayed**.
> Put them in a question **Control Script (Code Mode)**, a chapter **Editor Script: Start**, or a chapter
> **Show/Hide code**. They do **nothing** in Validation scripts, Section End scripts, or Loop source code,
> because those run after the choices have already been shown. The builder now shows an amber warning if
> you place them in one of those unsupported editors.

---

## 1. Where Scripts Run and What Works There

| Editor / script field | When it runs | Typical functions |
| --- | --- | --- |
| Question **Show / Hide & Control Logic → Code Mode** (`controlScript`) | Each time the question is evaluated for display | `show()`, `hide()`, `showOption()`, `hideOption()`, `hideRow()`, `hideColumn()`, `RandomAnswer()`, `RandomGridChoice()`, `skip()`, button overrides |
| Chapter **Show/Hide code** (`visibilityScript`) | When the chapter is evaluated for display | `show()`, `hide()`, `RandomAnswer()` / `RandomGridChoice()` for questions shown in that chapter |
| Chapter **Editor Script: Start** (`startScript`) | Each time the chapter opens | `hide()` to skip chapter, `hideQuestion()`, `showQuestion()`, `setAnswer()`, `setVar()`, `getVar()`, `RandomAnswer()`, `RandomGridChoice()`, flow control |
| Chapter **Editor Script: End** (`endScript`) | After the respondent finishes the chapter | `setAnswer()`, `setVar()`, `getVar()`, `error()` / `warn()`, flow control. **No display randomization.** |
| Chapter **Section Validation Script** / validation rules | On Next/Submit for the chapter | `error()`, `warn()`, `valid()`, `this`, answer checks. **No display effects.** |
| Question **Validation Code Editor** / rules | On Next/Submit for the question | `error()`, `warn()`, `valid()`, `this`, `return false`, answer checks. **No display effects.** |
| Chapter **Loop Source Code** (`loop.code`) | When building loop iterations | `return` an array or number; read answers (`Q2`, `selectedCodes(Q2)`). **No display randomization.** |
| **Public Functions** / **Project Private Functions** | Whenever called from another script | Pure helper functions; private overrides public on name conflict |

### `RandomAnswer` / `RandomGridChoice` — correct usage

**Question Control Script (recommended when randomizing that question):**

1. Open the questionnaire builder and select the question.
2. Go to **Logic · Validation · Script**.
3. In **Show / Hide & Control Logic**, click **Code Mode**.
4. Enter the call and click **Save**:

```js
// In a question Control Script, `this` means the current question.
// Shuffle SA/MA answer options; codes 97 and 99 keep their original positions.
RandomAnswer(this, [97, 99]);
return true;
```

```js
// Shuffle the current Grid SA / Grid MA question's columns;
// codes 2, 3 and 6 keep their original positions.
RandomGridChoice(this, [2, 3, 6]);
return true;
```

You can also target another question by code:

```js
RandomAnswer("Q1", [97, 99]);
RandomGridChoice("Q13", [2, 3, 6]);
```

**Chapter Editor Script: Start (for one or more questions in the chapter):**

1. Select the chapter (not a question).
2. Go to **Logic · Validation · Script → Editor Script: Start**.
3. Add one call per question:

```js
RandomAnswer("Q1", []);
RandomGridChoice("Q13", [2, 3, 6]);
```

Rules for both functions:

- `RandomAnswer(questionCode, excludeCodes?)` works for **Single Choice**, **Multiple Choice**, and **Dropdown**.
- `RandomGridChoice(questionCode, excludeCodes?)` works for **Grid Single** and **Grid Multi** (columns are shuffled; rows are not).
- `questionCode` can be a quoted code (`"Q13"`), a bare code identifier (`Q13`), or `this` / `"this"` for the
  current question. Codes are case-insensitive.
- `this` only exists inside a **question-level script** (Control Script, Validation script, Validation rule).
  Chapter Start / End / Show-Hide / Loop scripts have no current question, so use an explicit question code there.
- `excludeCodes` is optional. Use `[]` or omit it to shuffle everything. Excluded codes keep their exact
  original display slots; all remaining options/columns are shuffled among the remaining slots.
  Values can be numbers or strings (`[2, 3, 6]` or `["2", "3", "6"]`).
- The order is deterministic from the respondent's saved session seed + the question's stable id, so it stays
  the same across Back/Next, page reload, and resuming a draft on the same device.
- Saved answers, validation, logic, quota checks, and exports always use option/column **ids and codes**, never
  the display position.
- If `RandomAnswer` is called for a grid question (or `RandomGridChoice` for an option question), it returns
  `false` and does nothing. Check the question type.
- The script-driven order takes precedence over the legacy **Randomize answer options** checkbox.

---

## 2. Flow Control and Navigation

| Function | Description | Example |
| --- | --- | --- |
| `skip(target)` | Skip directly to a question. `target` accepts a question code, `Q_CODE` variable, or stable id. | `skip("Q5");` / `skip(Q5);` / `skip(Q_TARGET);` |
| `skipCurrent()` | Skip the current question and continue with the next one. | `if (isEmpty(this)) { skipCurrent(); }` |
| `goToEnd()` | Jump to the end of the questionnaire. | `if (Q1 == 99) { goToEnd(); }` |
| `terminate(reason?, message?)` | End the interview with status `TERMINATED`. | `terminate("SCREENED_OUT", "Not eligible");` |
| `submit()` | Finish and submit the response now with status `COMPLETED`. | `if (Q1 == 1) { submit(); }` |

Flow actions are honored from question Control Scripts and chapter Start/End scripts.

## 3. Button Overrides

Overrides apply to the current page and reset on the next page unless set again.

| Function | Description |
| --- | --- |
| `hideBack()` / `showBack()` | Hide or show the **Back** button. |
| `hideNext()` / `showNext()` | Hide or show the **Next / Submit** button. |

```js
if (Q2 == 1) {
  hideNext();
} else {
  showNext();
}
```

## 4. Visibility, Options, Rows, and Columns

| Function | Description |
| --- | --- |
| `show()` | Show the current question or chapter (overrides hiding in that script). |
| `hide()` | Hide the current question or chapter. |
| `showQuestion(q)` / `hideQuestion(q)` | Chapter scripts: force another question visible/hidden. Accepts code, list, or question object. `hideQuestion("Q3", "Q4")`. |
| `showOption(code, ...)` / `hideOption(code, ...)` | Show/hide answer options on the current question by code, id, label, or array. |
| `showAllOptions()` / `hideAllOptions()` | Clear/show or hide all options on the current question. |
| `showRow(code, ...)` / `hideRow(code, ...)` | Show/hide grid rows on the current question. |
| `showColumn(code, ...)` / `hideColumn(code, ...)` | Show/hide grid columns on the current question. Aliases: `showCol`, `hideCol`. |

```js
// Filter options on the current question based on a previous answer
foreach (opt in options) {
  if (Q1 contains opt.code) {
    showOption(opt.code);
  } else {
    hideOption(opt.code);
  }
}
```

## 5. Answer and State Helpers

| Function | Description |
| --- | --- |
| `setAnswer(q, value)` | Programmatically set an answer (best used in chapter Start/End scripts; uses the same storage format as a respondent answer). Example: `setAnswer("Q4", 1);` |
| `setVar(name, value)` / `getVar(name)` | Store/read a chapter/survey script variable; variables set in a chapter Start script are available to later scripts and text piping (`{varName}`). |
| `isEmpty(v)` / `empty(v)` | True when unanswered/empty (works on question objects, arrays, strings, null). |
| `isAnswered(v)` | Opposite of `isEmpty`. |
| `count(v)` / `length(v)` / `len(v)` | Number of selected answers, array length, or string length. |
| `selectedCodes(q)` | Array of selected numeric codes (multi-choice/grid friendly). |
| `contains(container, item)` / `includes(container, item)` | Membership check for summaries, arrays, or substring checks on text. Also available as infix: `Q1 contains 2`. |

## 6. Validation Functions

| Function | Description |
| --- | --- |
| `error(msg)` / `fail(msg)` / `invalid(msg)` | Hard validation error; blocks Next/Submit until fixed. |
| `warn(msg)` / `warning(msg)` / `softwarn(msg)` | Soft warning; respondent can acknowledge and continue. |
| `valid()` / `ok()` / `pass()` | Marks validation as passed. |

In a validation script you can also `return false;` (uses the configured default error message) or
`return "Custom error message";`.

```js
if (Q7 < 18) {
  error("Age must be at least 18.");
} else {
  valid();
}
```

## 7. Text Formatting, Strings, Regex, JSON

| Function | Description | Example |
| --- | --- | --- |
| `format(tpl, ...args)` / `textFormat` / `stringFormat` / `sprintf` | Replace `{0}`, `{1}`, ... placeholders. | `format("Hello {0}, age {1}", Q3, Q7)` |
| `.format(...)` | Same on a string. | `"Hello {0}".format(Q3)` |
| `trim(s)` / `.trim()` | Trim whitespace. | `trim(Q3)` |
| `lower(s)` / `toLowerCase(s)` / `.toLowerCase()` | Lowercase text. | `lower(Q3) == "abc"` |
| `upper(s)` / `toUpperCase(s)` / `.toUpperCase()` | Uppercase text. | `upper(Q3)` |
| `regex(text, pattern)` / `regexMatch(text, pattern)` | Regex test; **arguments are (text, pattern)**. | `regex(Q3, "^[0-9]{4}$")` |
| `jsonParse(text)` / `JSON.parse(text)` | Parse JSON string. | `jsonParse(Q5)` |
| `jsonStringify(value)` / `JSON.stringify(value)` | Stringify a value. | `jsonStringify(ans)` |

Other string methods: `.split(sep)`, `.replace(old, new)`, `.replaceAll(old, new)`,
`.substring(start, end)` / `.slice(start, end)`, `.startsWith(text)`, `.endsWith(text)`,
`.contains(text)`, `.indexOf(text)`, `.length`.

## 8. Arrays and Callbacks

| Function | Description |
| --- | --- |
| `filter(arr, fn)` | Keep items where callback returns truthy. `filter(options, o => o.code > 2)` |
| `map(arr, fn)` | Transform items. `map(selectedCodes(Q2), c => c * 10)` |
| `find(arr, fn)` | First matching item or `undefined`. |
| `some(arr, fn)` / `every(arr, fn)` | True if any/all items match. |
| `reduce(arr, fn, initial?)` | Accumulate left to right. |
| `flat(arr, depth?)` / `flatten(arr, depth?)` | Flatten nested arrays. |
| `join(arr, sep?)` | Join formatted values (default `,`). |
| `push(arr, ...items)` | Append and return new length. |
| `slice(arr, start?, end?)` | Slice array or string. |
| `unique(arr)` | Remove duplicates using loose equality. |

Array methods: `.filter()`, `.map()`, `.find()`, `.some()`, `.every()`, `.forEach()`,
`.reduce()`, `.contains()`, `.includes()`, `.indexOf()`, `.push()`, `.pop()`, `.slice()`,
`.concat()`, `.flat()`, `.join()`, `.reverse()`, `.sort()`, `.unique()`, `.length`.

## 9. Numbers, Booleans, Dates, Math

| Function | Description |
| --- | --- |
| `number(v)` / `num(v)` / `parseFloat(v)` | Convert to number. |
| `parseInt(v, radix?)` | Parse integer (default radix 10). |
| `string(v)` / `str(v)` | Convert to display string. |
| `boolean(v)` / `bool(v)` | Convert to boolean. |
| `isArray(v)` | True for arrays. |
| `typeof(v)` | Returns `"array"`, `"null"`, or JS type name. |
| `abs(v)`, `round(v)`, `floor(v)`, `ceil(v)` | Rounding / absolute value. |
| `min(...)`, `max(...)`, `sum(...)`, `avg(...)` | Aggregate numbers; accept an array or multiple arguments. |
| `Math.floor(...)`, `Math.round(...)`, `Math.abs(...)`, etc. | Standard `Math` methods via the `Math` namespace. |
| `now()` | Current ISO timestamp string. |
| `today()` | Current date (`YYYY-MM-DD`). |

## 10. Question Values and Answer Summary Objects

Reference a question by its **code** (`Q1`, `AGE`, case-insensitive) or stable id. In question scripts,
`this`, `value`, `answer`, or `current` refer to the current question. In grid/option scripts,
`options`, `rows`, `columns`/`cols` expose items as `{ id, code, label, index }` (1-based index).

Every question reference resolves to an answer summary object with:

| Field/property | Meaning |
| --- | --- |
| `.raw` | Original stored answer object/value. |
| `.primary` / `.code` / `.value` | Primary selected code/value (for multi-choice: selected codes or ids). |
| `.codes` | Array of selected numeric codes. |
| `.ids` | Array of selected option/column/row ids. |
| `.labels` / `.text` / `.label` | Selected labels; `.text` is the joined display text. |
| `.count` / `.length` | Number of selected answers. |
| `.isEmpty` / `.empty` | True when unanswered. |
| Question identity | Use bare `this` (current question) or a question code reference (`Q13`) when passing a question to `RandomAnswer`, `RandomGridChoice`, `skip`, etc. |

Examples:

```js
if (Q6 == 2) { error("Please select the correct option."); }
if (Q1 contains 3) { showQuestion("Q4"); }
let total = sum(selectedCodes(Q2));
if (selectedCodes(Q2) contains 97) { error("Other cannot be combined."); }
```

## 11. Language Basics

- Comments: `// line` and `/* block */`
- Variables: `let`, `const`, `var`; assignment `=`, `+=`, `-=`, `*=`, `/=`, `%=`; `++`, `--`
- Literals: numbers, `'single'` / `"double"` strings, `true`, `false`, `null`, `undefined`,
  arrays `[...]`, objects `{ key: value }`
- Operators: `+ - * / %`, `== != < <= > >=`, `&& || !`, word forms `and`, `or`, `not`,
  `contains`, `in`, ternary `? :`
- Statements: `if / else if / else`, `for (init; cond; step)`, `for (let v of arr)`,
  `foreach (v in arr)`, `while`, `loop`, `break`, `continue`, `try { } catch (e) { } finally { }`,
  `return`, `throw`
- Functions: `function name(a, b) { ... }`, arrow functions `x => x * 2`,
  `(a, b) => { ... }`, recursion, nested functions
- Text piping in labels/help/section text: `{Q1}`, `{Q1.text}`, `{Q1.code}`, `{Q1.codes}`,
  `{Q1.count}`, `{varName}`; inside loops `{0}` for current item, `{1}`, ... for loop items,
  `{index}` / `{loopIndex}` for 1-based index, `{loopIndex0}` for 0-based.
- Loop variables: `loopItem`/`item`, `loopIndex`/`index`, `loopIndex0`, `loopItems`,
  `loopTotal`/`loopCount`.

## 12. Public and Private Functions

- **Public Functions** (`/public-functions` page / `/api/v1/public-functions`): shared across all projects,
  versioned, with a test runner.
- **Private Functions** (Project detail → **Advanced Script**): scoped to one project, versioned.
- Resolution priority: a **private** function with the same name overrides a **public** function.
- Both are loaded into every script editor runtime and can be called like built-in functions.

```js
// Example public function: scoreBand(score)
function scoreBand(score) {
  if (score >= 8) { return "High"; }
  if (score >= 5) { return "Medium"; }
  return "Low";
}
```

## 13. Editor and Validation Behavior

- Code editors provide line numbers, syntax highlighting, autocomplete (`Ctrl/Cmd + Space`), sample snippets,
  fullscreen (`Esc` to leave), and a **Validate** button.
- Both engine copies recognize all functions above; unknown function names and syntax errors are reported by
  definition validation and block draft save.
- Reserved words cannot be used as question codes; duplicate question codes are blocked.
- Script runtime is step-limited (10,000 steps per evaluation) to prevent infinite loops.
- Runtime errors in non-validation scripts are caught and the script falls back to the default visible state;
  use the builder **Validate** button and test in Preview to catch mistakes.

## 14. Copy-paste script format with comments

Comments in the script engine use `//` for a single line or `/* ... */` for a block. A line starting with
`//` is **only a note** and does not run. To make the code run, keep the comment on its own line and put
the actual call below it **without** `//`.

### Commented reference (does not run)

```js
// RandomAnswer(this, [97, 99]);
// return true;

// RandomGridChoice(this, [2, 3, 6]);
// return true;
```

### Runnable format — Question Control Script (recommended, using `this`)

```js
// `this` = the question whose Control Script you are editing.
// Shuffle options; codes 97 and 99 stay in their original slots.
RandomAnswer(this, [97, 99]);
return true;
```

```js
// Shuffle grid columns; codes 2, 3 and 6 stay in their original slots.
RandomGridChoice(this, [2, 3, 6]);
return true;
```

### Runnable format — targeting a specific question code

```js
// Use an explicit code when calling from another question or a chapter script.
RandomAnswer("Q1", [97, 99]);
RandomGridChoice("Q13", [2, 3, 6]);
```

### Runnable format — Chapter Editor Script: Start

```js
// Runs once when the chapter opens, before its questions are shown.
RandomAnswer("Q1", []);
RandomGridChoice("Q13", [2, 3, 6]);
```

### Runnable format — Validation script (comments are fine; Random functions are not)

```js
// Valid age check: blocks Next/Submit when false.
if (Q7 < 18) {
  error("Age must be at least 18.");
} else {
  valid();
}
```

> Reminder: in a Validation editor, `// RandomGridChoice("Q13", [2, 3, 6]);` is only a comment, and even
> without `//` it runs too late to change the grid display. Use the Control Script or Start script instead.

---

## 15. Quick Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `RandomAnswer` / `RandomGridChoice` does nothing | Placed in Validation script, Section Validation, End script, or Loop source code | Move to question **Control Script (Code Mode)**, chapter **Editor Script: Start**, or chapter **Show/Hide code** |
| Randomization does nothing on a question with simple show/hide rules | Question control script only runs in **Code Mode**; simple mode ignores `controlScript` | Switch that question to **Code Mode** or use chapter Start script |
| `RandomAnswer` called on a Grid question | Wrong function/type | Use `RandomGridChoice` (and vice versa) |
| Order changes after reload | Session seed lost (for example a custom client cleared localStorage) or a new draft/version key | Keep the browser draft; public surveys persist `{answers, sectionIdx, seed}` under the survey draft key |
| `hideOption`/`hideColumn` has no effect | Used in a validation, Start, or End script instead of the question Control Script | Use the question's Control Script (Code Mode) |
| `setAnswer`/`hideQuestion` has no effect | Used in a question Control Script; these are chapter-script actions | Use them in a chapter Start/End script where supported |
| `regex(...)` returns wrong result | Pattern/text arguments reversed | Use `regex(text, pattern)` |
| Unknown function error | Typo or private/public function not active/saved | Check spelling, save the function, click Validate |
