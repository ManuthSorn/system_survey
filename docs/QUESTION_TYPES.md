# Supported Question Types

All question types live in `QuestionType` (`backend/src/types/survey.ts`, `frontend/src/lib/types.ts`) and are
rendered by `frontend/src/components/SurveyRenderer.tsx`. Validation and normalization live in
`backend/src/utils/validation.ts`. The builder exposes them in five groups.

> Only the 15 types listed here are supported. No additional/unsupported types are added by this documentation.

## 1. Type Summary

| Group | Type | UI label | Answer shape (stored `value`) | Key settings |
| --- | --- | --- | --- | --- |
| Choice | `SINGLE_CHOICE` | Single Answer (SA) | Option `id` (string) | Options with code/points/photo, exclusive, allow specify, other, randomize, special answers |
| Choice | `MULTIPLE_CHOICE` | Multiple Answer (MA) | Array of option `id`s, optionally `{ value: [...], otherText, specifyTexts }` | Same as SA plus exclusive clearing behavior |
| Choice | `DROPDOWN` | Dropdown | Option `id` (string) | Options list, randomize |
| Choice | `RATING` | Rating / Scale | Number | Min/max (`validation.min/max`, defaults 1..5), scoring points/correct answer |
| Choice | `YES_NO` | Yes / No | `"YES"` or `"NO"` | Optional yes/no images, scoring `yesPoints`/`noPoints` |
| Text | `SHORT_TEXT` | Short text | String | Min/max length, regex pattern, placeholder, special answers, scoring |
| Text | `LONG_TEXT` | Long text | String | Min/max length, regex, placeholder, special answers, scoring |
| Text | `NUMBER` | Number | Number | Min/max, special answers, scoring points/correct answer |
| Date | `DATE` | Date / Time | ISO/local formatted string per mode | `dateMode`: `date` / `time` / `datetime`; `dateMin`, `dateMax`, `dateDefault`: `none` / `today` / `now`; scoring |
| Media | `FILE_UPLOAD` | Photo / Audio / File upload | Array of `UploadedFileRef` | `acceptTypes` (`image`, `video`, `audio`, `document`), `maxFileSizeMb`, `maxFiles` |
| Media | `GPS` | GPS (map) | `{ latitude, longitude, accuracy?, capturedAt?, mode? }` | `gpsMode` auto/manual, `gpsAccuracyLimit`, `gpsRequireAccuracy`, default lat/lng, zoom |
| Media | `PHOTO_HEATMAP` | Photo heatmap | `{ points: [{ x, y, zoneId?, zoneLabel? }] }` | Heatmap image upload, `heatmapZones`, `heatmapMinPoints`, `heatmapMaxPoints` |
| Other | `NOTE` | Label / Instruction | No answer stored | Read-only note/instruction block; not required, not validated |
| Other | `GRID_SINGLE` | Matrix / Grid (single) | `{ values: { [rowId]: columnId }, specifyTexts? }` | `gridRows`, `gridColumns`; one choice per row |
| Other | `GRID_MULTI` | Matrix / Grid (multiple) | `{ values: { [rowId]: columnId[] }, specifyTexts? }` | `gridRows`, `gridColumns`; multiple choices per row |

## 2. Choice Questions (SA / MA / Dropdown)

### Options

Each option (`QuestionOption`) has:

- `id` — stable identifier stored as answer value.
- `label` — display text (translatable via `translations`).
- `code` — numeric code used in exports, `codes`, and code comparisons.
- `points` — optional scoring points.
- `allowSpecify`, `specifyPlaceholder` — free-text clarification for an option.
- `isExclusive` — **Exclusive / None** flag.
- `imageUrl`, `imageName` — optional photo shown with the option.

### Exclusive / None behavior

- In **Multiple Answer**, selecting an exclusive option clears all other selections. Selecting any non-exclusive option clears the exclusive selection.
- **Single Answer** naturally selects only one option; the exclusive flag is available for consistent modeling.
- Typical uses: "None of the above", "Don't know", "Refused".

### Option photos

- Uploaded from the builder option editor, compressed client-side (see `frontend/src/lib/imageUtils.ts`), sent to `POST /api/v1/questionnaires/:id/option-images` as raw image bytes.
- Server limits: max **2 MB** compressed, MIME `image/jpeg|png|webp|gif`, stored under `data/uploads/<questionnaireId>/option_images/`, metadata in `option_images`.
- Served publicly at `GET /api/v1/public/option-images/:imageId`. Public survey access requires the link to be accessible (same link availability checks apply to media GETs).

### Other (specify) and allow specify

- `allowOther` adds an "Other" option with free text (`otherText`).
- Per-option `allowSpecify` accepts `specifyTexts` keyed by option id and stores them with the answer.
- Validation enforces exclusivity, visibility, and that selected options belong to the question.

### Randomization

`randomizeOptions` shuffles display order deterministically per question/response seed without changing stored IDs.
For respondent-stable shuffling from the code editor use `RandomAnswer(questionCode, excludeCodes?)` for SA/MA (also works for Dropdown) and `RandomGridChoice(questionCode, excludeCodes?)` for Grid SA/Grid MA (see [LOGIC_AND_SCRIPTS.md](LOGIC_AND_SCRIPTS.md) and [SCRIPT_FUNCTIONS_GUIDE.md](SCRIPT_FUNCTIONS_GUIDE.md)). Place these calls in the question Control Script (Code Mode), chapter Editor Script: Start, or chapter Show/Hide code — they have no effect in validation/end/loop scripts. Inside a question script you can pass `this` for the current question (for example `RandomGridChoice(this, [2, 3, 6])`); otherwise pass the question code. Excluded codes remain in their original positions.

## 3. Special Answers (Number / Short text / Long text)

`specialAnswers?: SpecialAnswer[]` with `{ id, label, code, translations? }`.

- When selected, the stored answer is an object `{ special: <code-or-id>, specialLabel?: <label> }`.
- The normal input field is disabled/cleared.
- Validation of normal input values is skipped for special answers.
- Scripts and data cleaning see the special code/label through `summarizeAnswer` and the answer edit log.
- In exports, special answers are shown as text/decoded label or code depending on labels/codes mode.

## 4. Date / Time

- `dateMode`: `date` (date only), `time` (time only), `datetime` (both).
- `dateMin` / `dateMax`: bounds enforced by `validateDateValue` in `validation.ts`.
- `dateDefault`: `none`, `today`, or `now` prefilled by the renderer.
- Stored as a normalized string in `value_json`; exported consistently.

## 5. Media Questions

### 5.1 File Upload

- Renderer accepts categories from `validation.acceptTypes` (defaults to `image` + `video`).
- Client uploads each file to `POST /api/v1/public/surveys/:slug/upload` (raw body, endpoint limit 55 MB).
- Server enforces question `maxFileSizeMb` (if set) and MIME category allow-list (`isMimeAllowed`), stores metadata in `uploaded_files`, and serves at `GET /api/v1/public/uploads/:fileId`.
- Answers store an array of `UploadedFileRef`: `{ fileId, originalName, mimeType, sizeBytes, url }`.
- `validation.maxFiles` (default 5) and `maxFileSizeMb` are enforced server-side.

### 5.2 GPS (Map)

- `GpsMapInput` shows an OpenStreetMap-style tiled map with pan/zoom and a pin.
- **Auto mode** uses browser geolocation (`navigator.geolocation`) to capture `{ latitude, longitude, accuracy, capturedAt, mode: 'auto' }`.
- **Manual mode** lets the respondent click/drag to drop the pin or type coordinates (`mode: 'manual'`).
- Settings: `gpsMode` (`auto`/`manual`), `gpsAccuracyLimit` (meters), `gpsRequireAccuracy`, `gpsDefaultLat`, `gpsDefaultLng`, `gpsZoom`.
- Validation checks lat in [-90, 90], lng in [-180, 180], and accuracy limit when configured.

### 5.3 Photo Heatmap

- Builder uploads a photo via `POST /api/v1/questionnaires/:id/heatmap-image` (max **6 MB**, JPEG/PNG/WebP/GIF), stored in `question_heatmap_images`, served at `GET /api/v1/public/heatmap-images/:imageId`.
- Creator can define normalized rectangular `heatmapZones` `{ id, label, code?, x, y, width, height, isExclusive? }`.
- Respondents tap one or more points on the photo (`PhotoHeatmapInput`); each point stores normalized `x`,`y` in 0..1 plus optional `zoneId`/`zoneLabel`.
- `heatmapMinPoints` and `heatmapMaxPoints` are enforced (as well as required minimum one point).
- Results contain `points` and can be inspected in Data Cleaning → Photo Heatmap (point frequency, zone grouping, export).

## 6. Matrix / Grid

- `gridRows` and `gridColumns` are `QuestionOption[]` with ids and codes.
- Grid columns support both **Other (specify)** (`allowSpecify`/`specifyPlaceholder`) and **Exclusive** (`isExclusive`) settings in the builder, for both Grid SA and Grid MA.
- `GRID_SINGLE`: one selected column id per row (`values[rowId] = columnId`). The exclusive flag is available for modeling consistency; single-select naturally keeps only one column per row.
- `GRID_MULTI`: array of column ids per row (`values[rowId] = [colId, ...]`). Selecting an exclusive column clears other selections in that row only; selecting another column clears the exclusive selection in that row. Both rules are independent per row.
- Other (specify) stores text per selected cell in `specifyTexts["<rowId>:<columnId>"]`; validation requires the text when the corresponding column is selected.
- Validation checks row/column membership, exclusive combinations per row, required specify text, and required per visible row; hidden rows/columns from control scripts are excluded.
- Grid column display order can be randomized with `RandomGridChoice(questionCode, excludeCodes?)`; excluded column codes stay fixed.
- Export places grid answers as one column per row (and code/label formatting).

## 7. Note / Instruction Block

- `NOTE` is read-only; no answer is stored or required.
- Useful for section introductions, consent text, or instructions with rich multiline label/help.
- Excluded from response analytics, quotas, and script summaries.

## 8. Per-Question Common Settings

- **Variable (`code`)**: unique identifier used in scripts/piping; renaming updates references project-wide.
- **Label / help text / placeholder** with per-language translations.
- **Required** toggle (`required`), ignored/different for `NOTE`.
- **Scoring**: `points`, `correctAnswer`, `yesPoints`, `noPoints` — see [VALIDATION_AND_SCORING.md](VALIDATION_AND_SCORING.md).
- **Show/Hide logic**, **control script**, **validation rules/scripts** — see [LOGIC_AND_SCRIPTS.md](LOGIC_AND_SCRIPTS.md).
