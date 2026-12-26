# Survey Templates — Design Proposal (for approval)

Status: **IMPLEMENTED.** Based on `update_23122026.md` and a review of the
current codebase (Express + `node:sqlite`, Next.js App Router, `SurveyRenderer`, `CodeEditor`,
versioned questionnaires with immutable published definitions).

## 1. Goals and Existing Constraints

- Published `questionnaire_versions` are immutable and responses retain their `version_id`.
  Template changes must not alter published surveys until republishing.
- `SurveyRenderer.tsx` currently uses hard-coded Tailwind classes. To support pixel-level
  styling, it needs stable semantic class names / data attributes and a default stylesheet
  that reproduces the current look, so existing surveys are unchanged when no template is set.
- `CodeEditor.tsx` already provides full-screen editing, highlighting, autocomplete and
  syntax validation against `surveyScript.ts`; the template Dev Mode can reuse its shell,
  with CSS/JS modes and template-specific completions.
- `AppShell` has global navigation; a "Survey Templates" link will be added.
- SQL migrations are mirrored in `migrations/sqlite/` and `migrations/postgres/`.

## 2. Data Model

### 2.1 New tables

**`survey_templates`** — template identity and latest pointer.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | |
| `name` TEXT NOT NULL | unique per owner? (see permissions) |
| `description` TEXT | |
| `current_version_id` TEXT | latest version used by drafts / preview |
| `created_by` → users | |
| `created_at`, `updated_at` | |

**`survey_template_versions`** — immutable full snapshots.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | |
| `template_id` → survey_templates (CASCADE) | |
| `version_number` INTEGER | UNIQUE(template_id, version_number) |
| `schema_version` INTEGER DEFAULT 1 | for future model migrations |
| `change_note` TEXT | |
| `model_json` TEXT | `TemplateModel` (GUI-source-of-truth JSON, see 2.2) |
| `css_json`/`code_json` TEXT | optional structured code state: `{ css, js, customCss, customJs }` |
| `created_by`, `created_at` | |

**`template_assets`** — uploaded logo / background images.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | |
| `template_id` → survey_templates (CASCADE) | |
| `original_name`, `stored_name`, `mime_type`, `size_bytes` | stored under `data/uploads/templates/` |
| `created_by`, `created_at` | |

Assets are referenced by URL in the template model; public URLs are served through a
read-only unauthenticated asset endpoint so respondents can load them.

**`projects`** additions: `default_template_id` (nullable, SET NULL) — new surveys inherit it.

**`questionnaires`** additions: `template_id` (nullable, SET NULL) — the template bound to
the survey's working draft.

**`questionnaire_versions`** addition: `template_snapshot_json` (nullable). On **publish**,
the currently resolved template (model + generated CSS + JS + custom code + asset URLs)
is copied into this column. Public/test/draft rendering uses:
- PUBLISHED version → `template_snapshot_json` (pinned forever).
- DRAFT / TEST preview → live template version referenced by the questionnaire.
- No template → built-in default template.

Draft bindings intentionally point at `template_id`, not a specific version: choosing
"Update all projects" for an in-use template creates a new template version and all
draft previews pick it up; published snapshots remain pinned until republished.
"Save as new copy" creates a new template (copy) and leaves the original and its
bindings untouched.

### 2.2 TemplateModel (shared GUI / code model)

```ts
interface TemplateModel {
  schemaVersion: 1;
  logo: {
    assetId?: string | null; url?: string | null;
    width: number; height: number;
    position: 'left' | 'center' | 'right';
    alignment: 'left' | 'center' | 'right';
    size: 'small' | 'medium' | 'large' | 'custom';
  };
  layout: {
    contentWidth: number;                // px
    spacing: { sectionGap: number; questionGap: number };
    alignment: 'left' | 'center';
    showHeader: boolean; showFooter: boolean;
    showProgressBar: boolean;
    progressStyle: 'bar' | 'text' | 'steps';
    showBackButton: boolean; showNextButton: boolean;
    buttonLabels: { back: string; next: string; submit: string };
    header: BoxStyle; footer: BoxStyle; content: BoxStyle;
  };
  colors: {
    primary: string; secondary: string; text: string; mutedText: string;
    background: string; surface: string; border: string;
    buttonPrimaryBg: string; buttonPrimaryText: string;
    buttonSecondaryBg: string; buttonSecondaryText: string;
    hover: string; focus: string; active: string; disabled: string;
    error: string; success: string; warning: string;
  };
  typography: {
    fontFamily: string;                  // includes Khmer stacks
    baseSize: number; scale: number;
    lineHeight: number;
    question: TypographyStyle;           // size, weight, lineHeight
    answerOption: TypographyStyle;
    button: TypographyStyle;
    heading: TypographyStyle;
    helpText: TypographyStyle;
  };
  background: {
    type: 'solid' | 'gradient' | 'image';
    color?: string;
    gradient?: { from: string; to: string; angle: number };
    imageAssetId?: string | null; imageUrl?: string | null;
    size: 'cover' | 'contain' | 'auto';
    position: string;
    repeat: 'no-repeat' | 'repeat' | 'repeat-x' | 'repeat-y';
  };
  animation: {
    pageTransition: 'none' | 'fade' | 'slide-left' | 'slide-right' | 'zoom';
    elementEffect: 'none' | 'fade-in' | 'fade-up' | 'scale-in';
    durationMs: number; delayMs: number; easing: string;
  };
  components: {
    question: ComponentStyle;            // width,height,margin,padding,border,radius,...
    answerOption: ComponentStyle;
    optionInput: ComponentStyle;
    grid: ComponentStyle;
    gridCell: ComponentStyle;
    textInput: ComponentStyle;
    buttonPrimary: ComponentStyle;
    buttonSecondary: ComponentStyle;
    progressBar: ComponentStyle;
    // each ComponentStyle carries explicit box properties:
    // width,height,minWidth,maxWidth,margin{top,right,bottom,left},
    // padding{...}, border{width,style,color,radius{...}}, font...
  };
  // Device overrides store only the fields that differ from base.
  devices: {
    tablet: DeepPartial<TemplateModelStyleSections>; // <= 1023px
    phone: DeepPartial<TemplateModelStyleSections>;  // <= 767px
  };
}
```

Media queries: base = Web/desktop, `@media (max-width: 1023px)` = Tablet,
`@media (max-width: 767px)` = Phone. The preview forces a device by adding a
`data-sv-device="phone|tablet|web"` attribute to the preview root, with generated
overrides duplicated under `[data-sv-device="..."]` so the device switcher works
regardless of the actual browser window size.

## 3. CSS / JS Generation and Two-Way Sync

### 3.1 Code storage

Each template version stores:
- `model_json` — the GUI-representable source of truth.
- `custom_css` — verbatim CSS that cannot be mapped to GUI controls.
- `custom_js` — verbatim JS outside the configuration object.

The code editor displays a composed document:
```css
/* @sv:managed tokens */
:root { --sv-color-primary: #4f46e5; ... }
/* @sv:managed components */
.sv-question { margin: 12px 0; ... }
.sv-btn-next { background: var(--sv-color-button-bg); ... }
@media (max-width: 767px) { ... }

/* @sv:custom */
<user-written CSS that the GUI cannot represent>
```
and JS:
```js
/* @sv:managed config */
window.SurveyTemplateConfig = {
  animation: { pageTransition: "fade", durationMs: 300, delayMs: 0 },
  ...
};
/* @sv:custom */
<user-written JS>
```

Canonical style hooks added to `SurveyRenderer`:
`.sv-root`, `.sv-header`, `.sv-logo`, `.sv-content`, `.sv-progress`, `.sv-progress-bar`,
`.sv-section`, `.sv-question`, `.sv-question-label`, `.sv-help`, `.sv-options`,
`.sv-option`, `.sv-option-input`, `.sv-grid`, `.sv-grid-row`, `.sv-grid-cell`,
`.sv-input`, `.sv-textarea`, `.sv-select`, `.sv-btn`, `.sv-btn-next`, `.sv-btn-back`,
`.sv-footer`, plus states `:hover`, `:focus-visible`, `:active`, `:disabled`,
`[aria-invalid="true"]`. These names and the JS bridge API are documented in-app.

### 3.2 GUI → code
Any model change regenerates the managed CSS/JS blocks immediately (debounced for
typing in numeric inputs) and re-renders the preview. Custom blocks are emitted unchanged.

### 3.3 Code → GUI (parse back)
- **CSS:** parse with a CSS parser (e.g. `postcss`) to inspect declarations.
  - Known custom properties (`--sv-*`) and mapped selectors/properties are extracted
    into the model (including `@media` device blocks).
  - Everything not mapped stays verbatim in `custom_css` (rules and declarations).
  - Syntax errors are reported with line/column and block **Save**.
  - The editor keeps a local buffer while typing so the caret is not reset; the
    model/preview updates on a short debounce, and the full managed block is
    re-serialized on blur/mode switch/GUI change, preserving custom blocks byte-for-byte.
- **JS:** parse with a JS parser (e.g. `acorn` or equivalent) to locate exactly one
  `window.SurveyTemplateConfig = { ... }` object literal and sync its known fields to
  the model. Any other statements (or unsupported keys) stay in `custom_js`.
  Syntax errors block save; runtime errors are isolated (section 4).
- Unrepresentable settings appear in the GUI under a read-only **"Custom code"**
  marker with counts, so users know custom code exists and is preserved.

### 3.4 Undo / redo / reset
The editor keeps an undo/redo stack over `{ model, customCss, customJs }` snapshots
(including GUI and code edits). "Reset to default" creates an undoable state restoring
the built-in default model and empty custom blocks (confirmation required).

## 4. Runtime Safety

- **Never execute template JS in the main application window.**
- Template JS runs in a hidden sandboxed iframe (`sandbox="allow-scripts"`, `srcdoc`,
  no `allow-same-origin`, restrictive CSP), separate for preview and public survey.
  It has an opaque origin: no access to parent DOM, `localStorage`/JWT, cookies, admin
  routes, or other projects.
- Parent communicates through a narrow `postMessage` bridge with a fixed message schema
  and allowlist: send events (`init`, `section-change`, `answer-change`) and accept
  visual effects/commands (`setClass`, `animate`, `setCssVar`) only. No survey
  answers or tokens are exposed beyond the sanitized event payload.
- Script errors, unhandled rejections and timeouts are caught inside the sandbox and
  reported to the builder preview; they never block navigation/submission. The base
  `SurveyRenderer` does not depend on custom JS. If the sandbox fails to start, the
  survey renders normally with static template styles.
- Uploaded assets constrained by MIME/size; template model and code validated and
  length-limited on the server; save rejected on syntax errors.

## 5. Permissions and Template Lifecycle

- All authenticated users can list/view/apply templates; `SUPER_ADMIN` and the template
  creator can edit/delete; `VIEWER` is read-only. (Open question below.)
- `GET /api/v1/templates` returns usage (`projects`, `questionnaires`, published count).
- On save of a template used by >1 project (or any project other than the editing one):
  - Server returns `409 TEMPLATE_IN_USE` with usage details if `mode` is not specified.
  - UI prompts: **Update all projects** (`mode=update_all`, creates new version,
    updates `current_version_id`) or **Save as a new copy** (creates new template + v1).
  - Published questionnaire versions are never modified.
- Delete: reject with `409` if bound to questionnaires, unless user confirms detach
  (`?detach=true`) which sets bindings to NULL but leaves published snapshots intact.

## 6. API Surface (new)

- `GET /templates` (search, pagination, usage summary)
- `POST /templates` (create; supports import payload)
- `GET /templates/:id` (latest model + versions + usage)
- `PUT /templates/:id` (`mode: update_all | save_copy | undefined`; validates model & syntax)
- `POST /templates/:id/duplicate`
- `DELETE /templates/:id`
- `GET /templates/:id/export` (JSON with model, code and base64-embedded assets)
- `POST /templates/import` (creates new template, validates)
- `POST /templates/:id/assets` (multipart/binary upload, image limits)
- `GET /public/template-assets/:assetId`
- `PUT /questionnaires/:id/template` (apply / clear template)
- `PUT /projects/:id/default-template`
- Extend `GET /questionnaires/:id` with template binding; extend
  `GET /public/surveys/:slug` with resolved `template` (snapshot for production,
  live for draft/test).
- Audit log actions for template create/update/duplicate/delete/apply/import/export.

## 7. Build Phases (sequential, each testable)

1. **Phase 1 — Persistence & rendering foundation**
   - SQLite + Postgres migration 006, database ensure-column hooks.
   - Template Zod schemas + CSS generator + default template.
   - Refactor `SurveyRenderer` to canonical `.sv-*` markup and inject generated CSS;
     default template reproduces current UI, existing surveys unaffected.
   - Template snapshot on publish; public payload carries resolved template.
2. **Phase 2 — Template management API + UI**
   - CRUD, duplicate, import/export, asset upload, usage tracking, permissions, audit.
   - `/templates` list and template editor shell; apply-to-project/questionnaire;
     in-use prompt (update all / save copy); AppShell nav item.
3. **Phase 3 — Simple Mode GUI + preview**
   - Controls for logo, layout, colors, typography (Khmer fonts), background,
     animation, components, exact box values, per-device overrides.
   - Live preview with Phone / Tablet / Web switcher, undo/redo, reset.
4. **Phase 4 — Dev Mode + two-way sync**
   - Full-screen CSS/JS editor, syntax highlighting/autocomplete/error checks,
     save blocking, in-app class/function documentation.
   - CSS parser → model, JS config-object parser → model, custom code preservation,
     "Custom code" markers in GUI.
5. **Phase 5 — Sandbox runtime + acceptance tests**
   - Sandboxed iframe JS bridge and error/timeout isolation on public survey + preview.
   - Tests: button color GUI→CSS and CSS→GUI; custom code survives mode switch/save/
     reopen; one template on two projects and all three devices; publish pinning;
     update-all vs save-copy; import/export round-trip; existing survey regression.

## 8. Open Decisions (confirm or accept defaults)

1. **Template ownership:** default = workspace-wide shared library; creator +
   `SUPER_ADMIN` can edit, everyone authenticated can view/apply/duplicate.
2. **Import/export format:** default = single JSON file with base64-embedded assets.
3. **"Update all projects" scope:** default = all draft bindings immediately use the new
   version; published surveys stay pinned until republished.
4. **Device model:** default = Web base with Tablet (≤1023px) and Phone (≤767px) overrides.
5. **Custom JS capability:** default = sandboxed visual-effect API only (no arbitrary
   DOM access to the host page), for safety.
