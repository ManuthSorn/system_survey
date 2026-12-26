# Builder UI Guide

This guide describes the admin workspace and the questionnaire builder as currently implemented in
`frontend/src/components/QuestionnaireBuilder.tsx` and
`frontend/src/app/questionnaires/[questionnaireId]/page.tsx`.

## 1. Workspace Navigation

After login (`/login`), the app shell exposes:

- **Projects** (`/projects`): create/search/filter projects; each card shows questionnaire and response counts.
- **Project detail** (`/projects/[projectId]`): project settings, team members, and questionnaires list.
- **Questionnaire Studio** (`/questionnaires/[questionnaireId]`): the main authoring environment.
- **Public Functions** (`/public-functions`): global function library (Super Admin / Project Manager can edit).
- **Users** (`/admin/users`, Super Admin) and **Audit Logs** (`/admin/audit-logs`, Super Admin).
- Language selector (English, Khmer, Chinese, Korean, Japanese, French) in the app shell.

### Questionnaire Studio Tabs

From the studio header, tabs include:

- **Builder** — visual editor and preview.
- **Distribution** — create/edit links, QR codes, modes, quotas.
- **Quotas** — overall and per-question quota progress/management.
- **Responses & Export** — response list, analytics, export formats, test-response cleanup.
- **Sample & Pageviews** — respondent page-view tracking and analytics.
- **Data Cleaning** — jumps to the dedicated data-cleaning page.
- **Settings / Delete Questionnaire** — metadata and destructive actions.

## 2. Builder Layout

### 2.1 Top Toolbar

- **Validate** — runs syntax/definition validation without saving; reports issues with line numbers where available.
- **Preview** — opens a live preview using the same `SurveyRenderer` as the public survey; device switcher offers **Phone**, **Tablet**, and **Web** widths.
- **Settings** — questionnaire-level settings.
- **Save** — saves the current draft (`PUT /draft`); disabled while saving or when clean; `Ctrl/Cmd+S` also saves.
- **Publish** — opens the publish modal; requires a non-empty change note. Publishes server-side after validating.

### 2.2 Editing Language

The **Editing:** dropdown selects `Default` or any enabled translation language. Text fields that support
translations (question label, help text, placeholder, option labels, section title/description, survey
title/description/thank-you) write to `translations[editLang]`. Option-level and section-level editing follow
the same selected language.

### 2.3 Question Toolbar

Above the builder tree:

- **Add Question** dropdown (grouped by category, searchable) — inserts below the selected item or at the end of the selected section.
- **Add Section** — adds a chapter/sub-chapter relative to selection.
- **Copy / Paste** — copies selected nodes to an in-app clipboard; paste inserts them.
- **Delete** — deletes selected nodes (with confirmation for sections with sub-chapters).
- **Move Up / Move Down** — moves the active node within its level.
- **Duplicate** — duplicates the selected section or selected questions with new IDs and variable names.
- Undo / Redo controls and unsaved-changes indicator are available in the toolbar/header.

### 2.4 Tree Panel (Left)

The tree shows sections/chapters (with expandable sub-chapters) and question rows:

- Each row has a **checkbox** for bulk selection; a **type icon**; question rows show the variable `code`,
  truncated label, required `*`, and status icons.
- Status icons: hidden-by-logic chapter (gray/italic + icon), has logic (`Code2`), has validation
  (`ShieldCheck`), has script (`Braces`), out-of-order flow warning (`AlertTriangle`), inline validation issue (`ShieldAlert`).
- **Click** a row to select it and populate the properties panel.
- **Check checkboxes** or **Ctrl/Cmd-click / Shift-click** rows for multi-selection. Bulk actions appear
  when multiple nodes are selected (delete checked, move checked questions to a chapter).
- **Cascading selection:** checking a chapter/sub-chapter selects all sub-chapters and questions under it (recursively); unchecking it clears the whole subtree. When only some descendants are selected the parent checkbox shows an indeterminate/partial state, and clicking it selects the entire subtree. Bulk Delete and Move de-duplicate the selection so no node or question is processed twice (questions inside deleted chapters are not deleted a second time).
- **Drag and drop** reorders questions and sections; dropping on a question supports before/after positions;
  dropping on a section header places inside that section.
- **Right-click context menu**: add question, add section, duplicate, copy/paste, delete, move, rename variable (questions).
- **Expand all / Collapse all**, and a **search box** that filters and shows matching/total question counts.
- **Arrow keys** navigate rows; `Delete` deletes selected nodes; `Ctrl/Cmd+C/V` copy/paste; `Ctrl/Cmd+Z/Y` undo/redo.
- On small screens the tree becomes a collapsible drawer.

The footer hint reads: *Check row boxes for bulk delete / move. Ctrl/Shift-click also multi-selects. Drag to reorder. Right-click for actions. Arrow keys navigate.*

> Behaviour note: selecting a row with a plain click also sets its checkbox selected (showing e.g.
> "1 checked") so single-node delete/copy actions work through the same selection state. Use the checkbox
> or Ctrl/Shift-click for intentional multi-selection.

### 2.5 Properties Panel (Right) — Question Tabs

Every question row opens two consolidated tabs:

1. **General · Answers · Appearance**
   - Variable name (renaming prompts a confirmation modal listing affected code/piping references and rewrites them project-wide).
   - Question type/label, help text, placeholder, required toggle.
   - Type-specific settings:
     - **Choice**: option manager with label, numeric code, points, photo upload, **Other (specify)** (`allowSpecify` + placeholder), **Exclusive / None**; "Randomize option order"; "Other (specify)".
     - **GRID_SINGLE / GRID_MULTI**: rows and columns editors; grid columns expose both **Other (specify)** and **Exclusive** settings.
     - **RATING / NUMBER**: bounds, validation limits, scoring fields as applicable.
     - **DATE**: mode (date / time / datetime), min/max, default (`none` / `today` / `now`).
     - **GPS**: auto/manual mode, accuracy limit, require accuracy, default coordinates, zoom.
     - **PHOTO_HEATMAP**: upload photo, zones editor, min/max points, max points setting.
     - **FILE_UPLOAD**: accepted categories, max size, max files.
     - **NOTE**: read-only instruction block with no answer.
   - Special answers list for `NUMBER`, `SHORT_TEXT`, `LONG_TEXT` (e.g. Don't know, Refused).
   - Text/label/placeholder translation fields when a non-default editing language is selected.
2. **Logic · Validation · Script**
   - Show/Hide rule editor (Simple or Code mode), control script editor, validation rules, validation scripts.
   - Full-screen code editors with syntax checking, line numbers, highlighting/autocomplete helpers, Esc to close.
   - Validate button and inline issue display; save is blocked when code validation reports errors.

### 2.6 Properties Panel — Section Tabs

Selecting a section/chapter opens:

1. **General · Loop Settings**
   - Title, description, translations.
   - Chapter **loop** settings: enabled, source (`fixed`, `question`, `maOptions`, `code`), fixed count, source question, code expression, max iterations.
   - Start/end script editors and translation fields.
2. **Logic · Validation · Script**
   - Show/Hide rule (simple/code), visibility script.
   - Section validation rules (soft/hard) and validation script.
   - Start script (runs when section opens) and End script (runs when section finishes).

Chapter loops and show/hide rules apply to all questions inside a section. Hidden chapters show clearly in
the tree; questions inside are grayed.

## 3. Preview Mode

- Uses `SurveyRenderer` in `previewMode`, so logic/validation behavior matches the public runtime (including `RandomAnswer`/`RandomGridChoice`, exclusive options, and Other specify inputs).
- Script editors include `RandomAnswer` / `RandomGridChoice` snippets and show an amber placement warning if those calls are entered in a Validation, Section End, or Loop script (where they cannot affect display order).
- Device frame switcher: **Phone**, **Tablet**, **Web**.
- **Back to Editor** returns without affecting saved data.
- Preview allows exercising navigation, visibility, loops, uploads/GPS/heatmap inputs (depending on browser permissions).

## 4. Publishing Flow

1. Click **Publish**; the modal requires a **change note**.
2. The client may auto-save a dirty draft first and runs server validation.
3. Server blocks publishing if rule errors (e.g. no questions) are reported with `422` and issues list.
4. On success, a new `PUBLISHED` version is live, previous published version is `ARCHIVED`, and a primary link is ensured.
5. Version History in the studio allows viewing versions and restoring an older version into a new draft.

## 5. Keyboard Shortcuts Summary

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd+S` | Save draft |
| `Ctrl/Cmd+Z` | Undo |
| `Ctrl/Cmd+Y` or `Ctrl/Cmd+Shift+Z` | Redo |
| `Ctrl/Cmd+C` / `Ctrl/Cmd+V` | Copy / paste selected nodes |
| `Delete` | Delete selected nodes |
| `Arrow Up/Down` | Move active selection in tree |
| `Ctrl/Cmd+click` / `Shift+click` | Multi-select tree rows |
| `Esc` | Close full-screen editor / modals |

## 6. Responsive Behavior

- Desktop: three-pane builder (tree, canvas/selected content, properties).
- Small screens: tree toggles as a drawer; preview device switcher helps validate mobile layouts.
- Tailwind styling with light theme and indigo/slate palette, status colors for warnings/errors/success.
