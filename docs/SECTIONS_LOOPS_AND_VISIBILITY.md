# Sections, Chapters, Loops, and Visibility

## 1. Chapter Tree Structure

Sections (`SectionDef`) represent chapters/pages. They support one level of nesting through `parentId`:

```ts
interface SectionDef {
  id: string;
  title: string;
  description?: string;
  parentId?: string | null; // nested sub-chapter
  questions: QuestionDef[];
  startScript?: string | null;
  endScript?: string | null;
  validationScript?: string | null;
  validationRules?: ValidationRule[];
  condition?: QuestionCondition | null;
  conditionMode?: 'simple' | 'code';
  conditionGroup?: ConditionGroup | null;
  visibilityScript?: string | null;
  loop?: LoopConfig | null;
  translations?: Record<string, { title?: string; description?: string }>;
}
```

- Top-level sections are root chapters; `parentId` points to a root chapter for sub-chapters.
- `flattenChapterTree` linearizes the tree into an ordered array; `parentId` retains nesting.
- Builder interactions: Add Section, Add sub-chapter, drag-drop reorder, move up/down, duplicate, delete (root with children confirms), collapse/expand, search.
- The public renderer treats each top-level chapter (and its sub-chapters) as pages with navigation, progress, and validation grouping.
- Moving a chapter updates order; flow-order warnings flag scripts/rules that now reference later questions.
- Backward compatibility: definitions without `parentId` are treated as flat sections.

## 2. Chapter Show/Hide Logic

Each section has its own visibility rule:

- **Simple mode:** `condition` or `conditionGroup` evaluated against earlier answers (same operator set as question rules).
- **Code mode:** `visibilityScript` / code condition with full scripting features.
- A hidden chapter implies:
  - All questions inside it are hidden.
  - They are not validated and not required.
  - Their answers are absent/empty and treated as not asked ("not applicable" in data).
- Nesting: if a root chapter is hidden, its sub-chapters and their questions are treated hidden as well (`hiddenAncestor` flag in the builder).
- Builder visualization:
  - Hidden section rows are grayed/italic with a hidden icon and tooltip showing the rule (`getVisibilityText`).
  - Questions inside hidden chapters are rendered muted.
- Server-side submission evaluation applies section visibility before validating answers and computing stored results.

## 3. Repeating Chapters (Loops)

A chapter can repeat its questions using `loop?: LoopConfig`:

```ts
interface LoopConfig {
  enabled: boolean;
  source: 'fixed' | 'question' | 'maOptions' | 'code';
  fixedCount?: number | null;
  questionStableId?: string | null;
  code?: string | null;
  maxIterations?: number | null;
}
```

### Loop sources

| Source | Meaning |
| --- | --- |
| `fixed` | Repeat a fixed number of times (`fixedCount`) |
| `question` | Repeat based on a numeric answer of a previous question (e.g., number of household members) |
| `maOptions` | Repeat once per selected option of a Multiple Answer question |
| `code` | Compute the items/count with an expression/function in `loop.code` |

`maxIterations` caps iterations for safety.

### Loop context and piping

For each iteration, the engine exposes a `LoopContext`:

```ts
interface LoopContext {
  index: number;  // 1-based
  index0: number; // 0-based
  item: unknown;  // current item/value
  total: number;  // number of iterations
  items: unknown[];
}
```

- In question/section text, piping placeholders like `{0}`, `{1}` and loop variables can reference the current item/index.
- In scripts inside the loop, `loop.index`, `loop.index0`, `loop.item`, `loop.total`, and aliases are available (see renderer/engine `surveyScript` helpers).
- Loop answers are distinguished per iteration (answer keys for each iteration) and exports include loop iteration columns/boundaries (see `exportBuilder.ts` loop bounds/columns behavior).
- Loop sections with sub-chapters repeat their nested structure consistently.

### Builder UI

In section properties → `General · Loop Settings`:

- Toggle "Repeat this chapter" (`loop.enabled`).
- Select source; depending on source show fixed count, source question dropdown, or code editor.
- Optional max iterations.
- Start/End script editors remain available alongside loop settings.

## 4. Section Scripts

| Field | Timing | Typical use |
| --- | --- | --- |
| `startScript` | Runs when the chapter opens | Initialize variables, prefill answers (`setAnswer`, `setVar`), compute loop data |
| `endScript` | Runs when the chapter is finished | Compute totals, set variables for later chapters/piping |
| `validationScript` | Runs at chapter validation | Cross-question checks, `error()`/`warn()` |
| `validationRules[]` | Soft/Hard rules | Named checks with messages (per-language messages supported) |

All section scripts have access to earlier answers, previous chapter variables, and (for loops) loop context.
Section scripts are validated for unknown references and flow order like question scripts.

## 5. Multi-Language Chapters

`SectionDef.translations` maps language code (e.g. `km`, `zh`, `ko`, `ja`, `fr`) to translated `title` and
`description`. The builder's **Editing** language selector switches which translation fields are edited. The public
renderer chooses the active language and falls back to default text when a translation is missing.

## 6. Rendering and Persistence Notes

- The backend stores the complete section tree inside `questionnaire_versions.definition_json`; `questions` table rows mirror questions for indexing and stable IDs.
- Definitions saved without newer fields (`parentId`, `loop`, `conditionMode`, etc.) continue to load with defaults (`conditionMode` defaults to simple/code detection heuristics).
- Hidden questions/chapters are represented in response metadata/validation as not asked, and analytics exclude their unasked answers.
- Data Cleaning breakdown/crosstab views operate on the same chapter/question flattening and include loop-aware answer cells.
