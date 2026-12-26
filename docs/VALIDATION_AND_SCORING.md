# Validation and Scoring

Validation exists on both client (`SurveyRenderer` + `frontend/src/lib/surveyScript.ts`) and server
(`backend/src/utils/validation.ts`) so public submissions cannot bypass client checks.

## 1. Built-in Field Validation

`QuestionValidation` fields:

```ts
interface QuestionValidation {
  min?: number | null; max?: number | null;          // NUMBER / RATING bounds
  minLength?: number | null; maxLength?: number | null; // SHORT_TEXT / LONG_TEXT
  pattern?: string | null;                           // regex for text
  customScript?: string | null;                      // validation script (legacy/custom)
  customErrorMessage?: string | null;
  customErrorSeverity?: 'HARD' | 'SOFT';
  customErrorTranslations?: Record<string, string>;
  rules?: ValidationRule[];                          // named soft/hard rules
  acceptTypes?: FileAcceptCategory[];                // FILE_UPLOAD
  maxFileSizeMb?: number | null;                     // FILE_UPLOAD
  maxFiles?: number | null;                          // FILE_UPLOAD
}
```

Behavior by type:

- **SA / Dropdown**: selected option must exist and be currently visible.
- **MA**: selections must exist/visible; exclusive options cannot coexist with others.
- **NUMBER / RATING**: numeric bounds; RATING defaults to 1..5 when unset.
- **SHORT_TEXT / LONG_TEXT**: min/max length and regex pattern.
- **Special answers** (`{ special: ... }`) bypass normal value validation (NUMBER/SHORT/LONG).
- **DATE**: mode-specific format and `dateMin`/`dateMax` enforcement.
- **YES_NO**: only `YES`/`NO`.
- **GRID_SINGLE / GRID_MULTI**: row/column membership; required rows; hidden rows/columns excluded.
- **FILE_UPLOAD**: max files, allowed MIME categories, size limit.
- **GPS**: lat/lng ranges and optionally accuracy limit (`gpsRequireAccuracy`).
- **PHOTO_HEATMAP**: required at least one point; min/max points; zone normalization.
- **Required** applies to visible, non-NOTE questions. Hidden questions (by condition/script/section visibility) are skipped.

## 2. Validation Rules (Soft / Hard)

```ts
interface ValidationRule {
  id: string;
  name?: string;
  severity: 'HARD' | 'SOFT';
  script: string;
  message: string;
  messageTranslations?: Record<string, string>;
}
```

- **SOFT**: shows a warning message but allows the respondent to continue.
- **HARD**: shows an error and blocks Next/Submit until fixed.
- Each rule's `script` runs in the question/section context and calls `error("...")`/`warn("...")` or returns boolean; the rule's configured `message` (with translations) is used for display.
- Rules can be configured for individual questions or a whole chapter (`section.validationRules`).

### Editor

`ValidationRulesEditor.tsx` (used in `Logic · Validation · Script` tabs):

- List of rules with add/remove.
- For each rule: name, severity (HARD/SOFT), message, message translations, and full-screen code editor with samples/validate.

### Validation Scripts

- `question.validation.customScript` / validation script editor: full script language, supports `if/else`, loops, functions, `this`, question codes, `error()`/`warn()`/`valid()`.
- Section `validationScript`: chapter-level cross-field validation.
- Examples shown in the editor include `if Q3=1 { if isEmpty(this) { error("...") } } else {}` and numeric ranges.

## 3. Messages and Translations

- Rule `message` and optional `messageTranslations` (keyed by language code) are returned in validation errors/warnings.
- Question `customErrorMessage` and `customErrorTranslations` cover custom validation script errors.
- The renderer picks the active survey language with fallback to default message.

## 4. Syntax and Definition Validation Before Save

- Every code editor has a Validate action; the builder header Validate runs syntax/unknown-reference checks on the whole definition.
- `POST /questionnaires/:id/validate-definition` returns `{ valid, issues }` where each issue includes scope, section/question identifiers, field, message, and optional line/column.
- Save draft (`PUT /draft`) and publish run server-side validation; definitions with validation errors are rejected (`error` or `issues`), and the UI lists them with line numbers.
- Validation checks include:
  - Syntax errors in any script field.
  - Duplicate question variable names and reserved names.
  - Unknown question/function references in scripts.
  - Required change note on publish and at least one question.
  - Flow-order warnings (references to later questions) reported separately to the user.

## 5. Server-Side Submission Validation

`POST /api/v1/public/surveys/:slug/responses`:

1. Parses payload (`answers`, `startedAt`, `status`, `terminationReason`, `language`, honeypot `website`).
2. Resolves the live/test/draft version based on link mode, checks link availability (active, open/close dates, access code, max responses).
3. Evaluates section visibility, loops, question conditions/control scripts, flow actions, and validation rules/scripts using the shared engine with the submitted answers.
4. Validates each visible question with `validateSurveySubmission`; returns `422`/`400` with error details on failure (unless terminated/submitted early per flow logic).
5. Checks quotas (`quotas_json` segment rules and link max responses), calculates scoring, and stores normalized answers.
6. Handles statuses: `COMPLETED`, `PARTIAL`, `TERMINATED`; stores termination reason and metadata.

## 6. Scoring

`backend/src/utils/scoring.ts` (mirrored in `frontend/src/lib/scoring.ts`):

```ts
interface QuestionScoring {
  points?: number | null;
  correctAnswer?: string | null;
  yesPoints?: number | null;
  noPoints?: number | null;
}
interface SurveyScoringConfig {
  enabled: boolean;
  passingScore?: number | null;
  showScoreOnComplete?: boolean;
  passMessage?: string;
  failMessage?: string;
}
```

Per-type rules:

- **SA/Dropdown**: earned = selected option `points`; max = highest option points.
- **MA**: earned = sum of selected option points; max = sum of positive option points.
- **YES_NO**: earned = `yesPoints` for YES, `noPoints` for NO; max = max(0, yesPoints, noPoints).
- **NUMBER/RATING**: `points` when answer numerically matches `correctAnswer`, else 0.
- **SHORT_TEXT/LONG_TEXT/DATE**: case-insensitive trimmed match against `correctAnswer` for `points`.
- Other types earn 0/max 0.
- Survey score returns `{ enabled, score, maxScore, passingScore, passed }` when `definition.scoring.enabled`; passed = `score >= passingScore` when a passing score is set.
- Score is computed at submission and stored/returned; optional completion message uses pass/fail messages based on `showScoreOnComplete`.

## 7. Quotas vs. Validation

Quotas are separate from per-response validation:

- Quota rules (`quotas_json`) cap responses for segments matching a question answer (`equals`, `not_equals`, `contains`).
- `POST /api/v1/public/surveys/:slug/check-quota` allows the client to check before submit; submission also re-checks against actual stored counts and link `max_responses`.
- Exceeded quotas return `403` with code `SEGMENT_QUOTA_REACHED` and quota name; link-level limits return their availability error code.
