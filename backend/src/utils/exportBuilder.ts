import zlib from 'node:zlib';
import { LoopConfig, QuestionDef, QuestionnaireDefinition } from '../types/survey';
import { stripRichText } from './richText';

export interface ExportResponseRow {
  id: string;
  versionId: string;
  versionNumber: number;
  linkSlug: string | null;
  status: string;
  isFlagged: boolean;
  flagReason: string | null;
  startedAt: string;
  submittedAt: string;
  durationSeconds: number;
  metadata: Record<string, unknown>;
  answersByStableId: Record<
    string,
    {
      value: unknown;
      textValue: string | null;
      numericValue: number | null;
    }
  >;
}

export interface SampleSummaryStats {
  questionnaireTitle: string;
  pageViews: number;
  totalResponses: number;
  completedResponses: number;
  partialResponses: number;
  validResponses: number;
  flaggedResponses: number;
  conversionRatePct: number;
  avgDurationSeconds: number;
  byVersion: Array<{
    versionNumber: number;
    status: string;
    total: number;
    completed: number;
    valid: number;
  }>;
  byLink: Array<{
    name: string;
    slug: string;
    pageViews: number;
    responsesCount: number;
    maxResponses: number | null;
  }>;
}

interface ExportColumn {
  varName: string;
  header: string;
  questionCode: string;
  questionLabel: string;
  questionType: string;
  valueLabels?: Record<string, string>;
  extract: (row: ExportResponseRow, mode: 'labels' | 'codes') => string | number;
}

function sanitizeVarName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+/, '');
  return cleaned ? (/^[a-zA-Z]/.test(cleaned) ? cleaned : `V_${cleaned}`) : 'VAR';
}

function plainTextOption<T extends { label: string; translations?: Record<string, string> }>(opt: T): T {
  const translations = opt.translations
    ? Object.fromEntries(
        Object.entries(opt.translations).map(([lang, value]) => [lang, stripRichText(value)])
      )
    : opt.translations;
  return { ...opt, label: stripRichText(opt.label), translations };
}

/** Exports/reports always use readable plain text without HTML markup. */
function plainTextQuestion(q: QuestionDef): QuestionDef {
  return {
    ...q,
    label: stripRichText(q.label),
    helpText: q.helpText ? stripRichText(q.helpText) : q.helpText,
    placeholder: q.placeholder ? stripRichText(q.placeholder) : q.placeholder,
    options: q.options?.map((o) => plainTextOption(o)),
    gridRows: q.gridRows?.map((o) => plainTextOption(o)),
    gridColumns: q.gridColumns?.map((o) => plainTextOption(o)),
    specialAnswers: q.specialAnswers?.map((s) => plainTextOption(s)),
    translations: q.translations
      ? Object.fromEntries(
          Object.entries(q.translations).map(([lang, t]) => [
            lang,
            {
              ...t,
              label: t.label !== undefined ? stripRichText(t.label) : undefined,
              helpText: t.helpText !== undefined ? stripRichText(t.helpText) : undefined,
              placeholder: t.placeholder !== undefined ? stripRichText(t.placeholder) : undefined,
            },
          ])
        )
      : q.translations,
  };
}

function collectUnifiedQuestions(
  versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>
): QuestionDef[] {
  const byStableId = new Map<string, QuestionDef>();
  // Oldest to newest so newest metadata wins while preserving stable IDs
  const sorted = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  for (const v of sorted) {
    for (const sec of v.definition.sections) {
      for (const q of sec.questions) {
        if (q.type === 'NOTE') continue;
        byStableId.set(q.stableId, plainTextQuestion(q));
      }
    }
  }
  return Array.from(byStableId.values());
}

function buildColumnsLegacy(questions: QuestionDef[]): ExportColumn[] {
  const cols: ExportColumn[] = [];
  const usedNames = new Set<string>(['response_id', 'version', 'status', 'flagged', 'submitted_at', 'duration_s', 'link_slug']);

  const uniqueVar = (base: string) => {
    let candidate = sanitizeVarName(base);
    let idx = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${sanitizeVarName(base)}_${idx++}`;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  };

  for (const q of questions) {
    const baseCode = q.code || q.stableId;

    if (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN') {
      const valueLabels: Record<string, string> = {};
      for (const o of q.options || []) {
        valueLabels[String(o.code)] = o.label;
      }
      const varName = uniqueVar(baseCode);
      cols.push({
        varName,
        header: `${q.code}: ${q.label}`,
        questionCode: q.code,
        questionLabel: q.label,
        questionType: q.type,
        valueLabels,
        extract: (row, mode) => {
          const ans = row.answersByStableId[q.stableId];
          if (!ans) return '';
          const val = ans.value;
          const selectedId =
            typeof val === 'object' && val !== null && 'value' in val
              ? String((val as { value: unknown }).value ?? '')
              : String(val ?? '');
          if (selectedId === '__OTHER__') {
            return mode === 'codes' ? 999 : ans.textValue || 'Other';
          }
          const opt = (q.options || []).find((o) => o.id === selectedId);
          if (mode === 'codes') return opt ? opt.code : ans.numericValue ?? '';
          return opt ? opt.label : ans.textValue ?? selectedId;
        },
      });

      const hasSpecify = q.allowOther || (q.options || []).some((o) => o.allowSpecify);
      if (hasSpecify) {
        cols.push({
          varName: uniqueVar(`${baseCode}_specify`),
          header: `${q.code}: ${q.label} (Specify text)`,
          questionCode: `${q.code}_specify`,
          questionLabel: `${q.label} (Specify text)`,
          questionType: 'TEXT',
          extract: (row) => {
            const ans = row.answersByStableId[q.stableId];
            if (!ans || typeof ans.value !== 'object' || ans.value === null) return '';
            const obj = ans.value as { otherText?: string; specifyTexts?: Record<string, string> };
            if (obj.otherText) return obj.otherText;
            if (obj.specifyTexts) return Object.values(obj.specifyTexts).join('; ');
            return '';
          },
        });
      }
      continue;
    }

    if (q.type === 'MULTIPLE_CHOICE') {
      for (const opt of q.options || []) {
        const varName = uniqueVar(`${baseCode}_${opt.code}`);
        cols.push({
          varName,
          header: `${q.code} [${opt.code}: ${opt.label}]`,
          questionCode: `${q.code}_${opt.code}`,
          questionLabel: `${q.label} - ${opt.label}`,
          questionType: 'MULTI_FLAG',
          valueLabels: { '0': 'Not Selected', '1': 'Selected' },
          extract: (row, mode) => {
            const ans = row.answersByStableId[q.stableId];
            if (!ans) return mode === 'codes' ? 0 : '';
            const val = ans.value;
            const arr =
              typeof val === 'object' && val !== null && !Array.isArray(val) && 'value' in val
                ? ((val as { value?: unknown[] }).value || []).map(String)
                : Array.isArray(val)
                  ? val.map(String)
                  : [];
            const checked = arr.includes(opt.id);
            if (mode === 'codes') return checked ? 1 : 0;
            return checked ? opt.label : '';
          },
        });
        if (opt.allowSpecify) {
          cols.push({
            varName: uniqueVar(`${baseCode}_${opt.code}_spec`),
            header: `${q.code} [${opt.label} - Specify]`,
            questionCode: `${q.code}_${opt.code}_spec`,
            questionLabel: `${q.label} - ${opt.label} (Specify)`,
            questionType: 'TEXT',
            extract: (row) => {
              const ans = row.answersByStableId[q.stableId];
              if (!ans || typeof ans.value !== 'object' || ans.value === null || Array.isArray(ans.value)) {
                return '';
              }
              const spec = (ans.value as { specifyTexts?: Record<string, string> }).specifyTexts;
              return spec?.[opt.id] ?? '';
            },
          });
        }
      }
      if (q.allowOther) {
        cols.push({
          varName: uniqueVar(`${baseCode}_other`),
          header: `${q.code} [Other specify]`,
          questionCode: `${q.code}_other`,
          questionLabel: `${q.label} - Other (specify)`,
          questionType: 'TEXT',
          extract: (row) => {
            const ans = row.answersByStableId[q.stableId];
            if (!ans || typeof ans.value !== 'object' || ans.value === null || Array.isArray(ans.value)) {
              return '';
            }
            return (ans.value as { otherText?: string }).otherText ?? '';
          },
        });
      }
      continue;
    }

    if (q.type === 'GRID_SINGLE') {
      const colValueLabels: Record<string, string> = {};
      for (const c of q.gridColumns || []) {
        colValueLabels[String(c.code)] = c.label;
      }
      for (const rowDef of q.gridRows || []) {
        cols.push({
          varName: uniqueVar(`${baseCode}_R${rowDef.code}`),
          header: `${q.code} [${rowDef.label}]`,
          questionCode: `${q.code}_R${rowDef.code}`,
          questionLabel: `${q.label} - ${rowDef.label}`,
          questionType: 'GRID_SINGLE_ROW',
          valueLabels: colValueLabels,
          extract: (row, mode) => {
            const ans = row.answersByStableId[q.stableId];
            if (!ans || typeof ans.value !== 'object' || ans.value === null) return '';
            const obj = ans.value as { values?: Record<string, string> };
            const gridVals = obj.values || (ans.value as Record<string, string>);
            const colId = gridVals[rowDef.id];
            if (!colId) return '';
            const colDef = (q.gridColumns || []).find((c) => c.id === colId);
            if (mode === 'codes') return colDef ? colDef.code : colId;
            return colDef ? colDef.label : colId;
          },
        });
      }
      continue;
    }

    if (q.type === 'GRID_MULTI') {
      for (const rowDef of q.gridRows || []) {
        for (const colDef of q.gridColumns || []) {
          cols.push({
            varName: uniqueVar(`${baseCode}_R${rowDef.code}_C${colDef.code}`),
            header: `${q.code} [${rowDef.label} / ${colDef.label}]`,
            questionCode: `${q.code}_R${rowDef.code}_C${colDef.code}`,
            questionLabel: `${q.label} - ${rowDef.label} / ${colDef.label}`,
            questionType: 'GRID_MULTI_CELL',
            valueLabels: { '0': 'Not Selected', '1': 'Selected' },
            extract: (row, mode) => {
              const ans = row.answersByStableId[q.stableId];
              if (!ans || typeof ans.value !== 'object' || ans.value === null) {
                return mode === 'codes' ? 0 : '';
              }
              const obj = ans.value as { values?: Record<string, string[]> };
              const gridVals = obj.values || (ans.value as Record<string, string[]>);
              const selected = Array.isArray(gridVals[rowDef.id]) ? gridVals[rowDef.id] : [];
              const hit = selected.includes(colDef.id);
              if (mode === 'codes') return hit ? 1 : 0;
              return hit ? colDef.label : '';
            },
          });
        }
      }
      continue;
    }

    if (q.type === 'YES_NO') {
      cols.push({
        varName: uniqueVar(baseCode),
        header: `${q.code}: ${q.label}`,
        questionCode: q.code,
        questionLabel: q.label,
        questionType: q.type,
        valueLabels: { '1': 'Yes', '0': 'No' },
        extract: (row, mode) => {
          const ans = row.answersByStableId[q.stableId];
          if (!ans) return '';
          if (mode === 'codes') return ans.numericValue ?? '';
          return ans.textValue ?? String(ans.value ?? '');
        },
      });
      continue;
    }

    if (q.type === 'NUMBER' || q.type === 'RATING') {
      cols.push({
        varName: uniqueVar(baseCode),
        header: `${q.code}: ${q.label}`,
        questionCode: q.code,
        questionLabel: q.label,
        questionType: q.type,
        extract: (row) => {
          const ans = row.answersByStableId[q.stableId];
          if (!ans) return '';
          return ans.numericValue ?? ans.textValue ?? '';
        },
      });
      continue;
    }

    // SHORT_TEXT, LONG_TEXT, DATE, FILE_UPLOAD
    cols.push({
      varName: uniqueVar(baseCode),
      header: `${q.code}: ${q.label}`,
      questionCode: q.code,
      questionLabel: q.label,
      questionType: q.type,
      extract: (row) => {
        const ans = row.answersByStableId[q.stableId];
        if (!ans) return '';
        if (q.type === 'FILE_UPLOAD' && Array.isArray(ans.value)) {
          return ans.value
            .map((f) => {
              const obj = f as { originalName?: string; url?: string };
              return obj.url ? `${obj.originalName || 'file'} (${obj.url})` : obj.originalName || '';
            })
            .join('; ');
        }
        return ans.textValue ?? (typeof ans.value === 'string' ? ans.value : JSON.stringify(ans.value));
      },
    });
  }

  return cols;
}

interface LoopBinding {
  config: LoopConfig;
  sectionQuestions: string[];
}

function collectLoopBindings(versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>): Map<string, LoopBinding> {
  const bindings = new Map<string, LoopBinding>();
  const sorted = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  for (const v of sorted) {
    for (const sec of v.definition.sections) {
      if (!sec.loop?.enabled) {
        for (const q of sec.questions) bindings.delete(q.stableId);
        continue;
      }
      const binding = { config: sec.loop, sectionQuestions: sec.questions.map((q) => q.stableId) };
      for (const q of sec.questions) bindings.set(q.stableId, binding);
    }
  }
  return bindings;
}

function collectLoopBounds(
  versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>,
  rows: ExportResponseRow[]
): Map<string, number> {
  const bindings = collectLoopBindings(versions);
  const bounds = new Map<string, number>();
  for (const [stableId, binding] of bindings) {
    const loop = binding.config;
    let observed = 0;
    for (const row of rows) {
      const raw = row.answersByStableId[stableId]?.value;
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && '__loop' in (raw as Record<string, unknown>)) {
        const arr = (raw as { __loop?: unknown[] }).__loop;
        if (Array.isArray(arr)) observed = Math.max(observed, arr.length);
      }
    }
    let bound = observed;
    if (loop.source === 'fixed') {
      bound = Math.max(bound, Number(loop.fixedCount ?? 0));
    } else if (loop.source === 'maOptions') {
      const source = versions
        .slice()
        .sort((a, b) => b.versionNumber - a.versionNumber)
        .flatMap((v) => v.definition.sections.flatMap((s) => s.questions))
        .find((q) => q.stableId === loop.questionStableId);
      bound = Math.max(bound, source?.options?.length ?? 0);
    } else if (loop.source === 'question') {
      if (bound === 0) bound = Math.min(Number(loop.maxIterations ?? 10), 10);
    } else {
      if (bound === 0) bound = Math.min(Number(loop.maxIterations ?? 10), 10);
    }
    const capped = Math.max(1, Math.min(100, Math.floor(bound || 1)));
    bounds.set(stableId, capped);
  }
  return bounds;
}

function specialAnswerCell(ans: { value: unknown } | undefined): { code: string; label: string } | null {
  if (!ans || !ans.value || typeof ans.value !== 'object' || Array.isArray(ans.value)) return null;
  const obj = ans.value as Record<string, unknown>;
  if (typeof obj.special !== 'string' || !obj.special) return null;
  return { code: obj.special, label: String(obj.label ?? obj.special) };
}

function iterationAnswerCell(
  ans: { value: unknown; textValue: string | null; numericValue: number | null } | undefined,
  index: number
): { value: unknown; textValue: string | null; numericValue: number | null } | undefined {
  if (!ans) return undefined;
  const raw = ans.value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('__loop' in (raw as Record<string, unknown>))) {
    return undefined;
  }
  const arr = (raw as { __loop?: unknown[] }).__loop;
  if (!Array.isArray(arr) || arr[index] === undefined || arr[index] === null) return undefined;
  const cell = arr[index];
  let numericValue: number | null = null;
  let textValue: string | null = null;
  if (typeof cell === 'number') numericValue = cell;
  if (typeof cell === 'string') textValue = cell;
  if (cell && typeof cell === 'object' && !Array.isArray(cell)) {
    const obj = cell as Record<string, unknown>;
    if (typeof obj.special === 'string') textValue = String(obj.label ?? obj.special);
    else if ('value' in obj) {
      if (typeof obj.value === 'number') numericValue = obj.value;
      else if (typeof obj.value === 'string') textValue = obj.value;
    }
  }
  return { value: cell, textValue, numericValue };
}

function buildColumns(questions: QuestionDef[], loopBounds?: Map<string, number>): ExportColumn[] {
  const used = new Set<string>(['response_id', 'version', 'status', 'flagged', 'submitted_at', 'duration_s', 'link_slug']);
  const uniqueVar = (base: string) => {
    let candidate = sanitizeVarName(base);
    let idx = 2;
    while (used.has(candidate.toLowerCase())) candidate = `${sanitizeVarName(base)}_${idx++}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };

  const cols: ExportColumn[] = [];
  for (const q of questions) {
    const loops = loopBounds?.get(q.stableId) ?? 0;
    const iterations = loops > 0 ? Array.from({ length: loops }, (_, i) => i) : [null];
    const baseCode = q.code || q.stableId;

    for (const iter of iterations) {
      const suffix = iter === null ? '' : `_${iter + 1}`;
      const headerSuffix = iter === null ? '' : ` (loop ${iter + 1})`;
      const getCell = (row: ExportResponseRow) => {
        const ans = row.answersByStableId[q.stableId];
        return iter === null ? ans : iterationAnswerCell(ans, iter);
      };

      if (q.type === 'GPS') {
        const latName = uniqueVar(`${baseCode}${suffix}_lat`);
        const lngName = uniqueVar(`${baseCode}${suffix}_lng`);
        const accName = uniqueVar(`${baseCode}${suffix}_accuracy`);
        const readGps = (row: ExportResponseRow) => {
          const cell = getCell(row);
          const raw = cell?.value;
          return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
        };
        cols.push({
          varName: latName,
          header: `${q.code}: ${q.label} - Latitude${headerSuffix}`,
          questionCode: q.code,
          questionLabel: `${q.label} - Latitude`,
          questionType: 'GPS_LAT',
          extract: (row) => {
            const g = readGps(row);
            return g && g.latitude !== undefined && g.latitude !== null ? Number(g.latitude) : '';
          },
        });
        cols.push({
          varName: lngName,
          header: `${q.code}: ${q.label} - Longitude${headerSuffix}`,
          questionCode: q.code,
          questionLabel: `${q.label} - Longitude`,
          questionType: 'GPS_LNG',
          extract: (row) => {
            const g = readGps(row);
            return g && g.longitude !== undefined && g.longitude !== null ? Number(g.longitude) : '';
          },
        });
        cols.push({
          varName: accName,
          header: `${q.code}: ${q.label} - Accuracy (m)${headerSuffix}`,
          questionCode: q.code,
          questionLabel: `${q.label} - Accuracy`,
          questionType: 'GPS_ACC',
          extract: (row) => {
            const g = readGps(row);
            return g && g.accuracy !== undefined && g.accuracy !== null ? Number(g.accuracy) : '';
          },
        });
      } else if (q.type === 'PHOTO_HEATMAP') {
        cols.push({
          varName: uniqueVar(`${baseCode}${suffix}_points`),
          header: `${q.code}: ${q.label} - Points JSON${headerSuffix}`,
          questionCode: q.code,
          questionLabel: `${q.label} - Points`,
          questionType: 'HEATMAP_POINTS',
          extract: (row) => {
            const cell = getCell(row);
            const raw = cell?.value;
            const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
            const pts = obj && Array.isArray(obj.points) ? obj.points : [];
            return JSON.stringify(pts);
          },
        });
        cols.push({
          varName: uniqueVar(`${baseCode}${suffix}_zones`),
          header: `${q.code}: ${q.label} - Zones${headerSuffix}`,
          questionCode: q.code,
          questionLabel: `${q.label} - Zones`,
          questionType: 'HEATMAP_ZONES',
          extract: (row) => {
            const cell = getCell(row);
            const raw = cell?.value;
            const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
            const pts = obj && Array.isArray(obj.points) ? (obj.points as Array<Record<string, unknown>>) : [];
            return Array.from(
              new Set(pts.map((p) => (p.zoneLabel ? String(p.zoneLabel) : p.zoneId ? String(p.zoneId) : '')).filter(Boolean))
            ).join('; ');
          },
        });
      } else {
        const legacy = buildColumnsLegacy([q]);
        for (const col of legacy) {
          const originalExtract = col.extract;
          const wrappedExtract = iter === null
            ? originalExtract
            : (row: ExportResponseRow, mode: 'labels' | 'codes') => {
                const cell = getCell(row);
                const adapted: ExportResponseRow = {
                  ...row,
                  answersByStableId: { ...row.answersByStableId },
                };
                if (cell) adapted.answersByStableId[q.stableId] = cell;
                else delete adapted.answersByStableId[q.stableId];
                return originalExtract(adapted, mode);
              };
          cols.push({
            ...col,
            varName: iter === null ? uniqueVar(col.varName) : uniqueVar(`${baseCode}${suffix}_${col.varName}`),
            header: iter === null ? col.header : `${col.header}${headerSuffix}`,
            extract: wrappedExtract,
          });
        }
      }

      if (q.specialAnswers && q.specialAnswers.length > 0) {
        cols.push({
          varName: uniqueVar(`${baseCode}${suffix}_special`),
          header: `${q.code}: ${q.label} - Special answer${headerSuffix}`,
          questionCode: `${q.code}_special`,
          questionLabel: `${q.label} - Special answer`,
          questionType: 'SPECIAL',
          extract: (row, mode) => {
            const special = specialAnswerCell(getCell(row));
            if (!special) return '';
            if (mode === 'codes') return special.code;
            const matched = (q.specialAnswers || []).find((s) => s.code === special.code);
            return matched?.label || special.label;
          },
        });
      }
    }
  }
  return cols;
}

function escapeCsvCell(val: string | number | boolean | null | undefined): string {
  if (val === undefined || val === null) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvExport(
  versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>,
  rows: ExportResponseRow[],
  options: { mode: 'labels' | 'codes'; spssHeaders?: boolean }
): string {
  const questions = collectUnifiedQuestions(versions);
  const cols = buildColumns(questions, collectLoopBounds(versions, rows));

  const metaHeaders = options.spssHeaders
    ? ['response_id', 'version', 'status', 'flagged', 'submitted_at', 'duration_s', 'link_slug']
    : [
        'Response ID',
        'Version',
        'Mode',
        'Status',
        'Flagged',
        'Score',
        'Max Score',
        'Result',
        'Submitted At',
        'Duration (s)',
        'Link',
      ];

  const headerRow = [...metaHeaders, ...cols.map((c) => (options.spssHeaders ? c.varName : c.header))];
  const lines = [headerRow.map(escapeCsvCell).join(',')];

  for (const r of rows) {
    const scoring = (r.metadata?.scoring || null) as
      | { score?: number; maxScore?: number; passed?: boolean | null }
      | null;
    const modeLabel = String(r.metadata?.mode || 'PRODUCTION');
    const resultLabel =
      scoring && scoring.passed !== null && scoring.passed !== undefined
        ? scoring.passed
          ? 'PASS'
          : 'FAIL'
        : '';

    const meta = options.spssHeaders
      ? [
          r.id,
          r.versionNumber,
          r.status === 'COMPLETED' ? 1 : r.status === 'TERMINATED' ? 3 : 2,
          r.isFlagged ? 1 : 0,
          r.submittedAt,
          r.durationSeconds,
          r.linkSlug || '',
        ]
      : [
          r.id,
          `v${r.versionNumber}`,
          modeLabel,
          r.status,
          r.isFlagged ? 'YES' : 'NO',
          scoring?.score ?? '',
          scoring?.maxScore ?? '',
          resultLabel,
          r.submittedAt,
          r.durationSeconds,
          r.linkSlug || '',
        ];
    const qVals = cols.map((c) => c.extract(r, options.mode));
    lines.push([...meta, ...qVals].map(escapeCsvCell).join(','));
  }

  // UTF-8 BOM helps Excel & SPSS detect UTF-8 automatically
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildSpssSyntax(
  versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>,
  csvFilename: string,
  rows: ExportResponseRow[] = []
): string {
  const questions = collectUnifiedQuestions(versions);
  const cols = buildColumns(questions, collectLoopBounds(versions, rows));

  const lines: string[] = [
    '* IBM SPSS Statistics Syntax generated by SurveySystem.',
    `* Import data from "${csvFilename}" using File -> Import Data -> CSV or adjust /FILE path below.`,
    '',
    'GET DATA',
    '  /TYPE=TXT',
    `  /FILE="${csvFilename}"`,
    '  /ENCODING="UTF8"',
    '  /DELCASE=LINE',
    '  /DELIMITERS=","',
    '  /QUALIFIER=\'"\'',
    '  /ARRANGEMENT=DELIMITED',
    '  /FIRSTCASE=2',
    '  /VARIABLES=',
    '    response_id A40',
    '    version F4.0',
    '    status F2.0',
    '    flagged F2.0',
    '    submitted_at A32',
    '    duration_s F8.0',
    '    link_slug A64',
  ];

  for (const c of cols) {
    const isNum =
      c.questionType === 'NUMBER' ||
      c.questionType === 'RATING' ||
      c.questionType === 'YES_NO' ||
      c.questionType === 'SINGLE_CHOICE' ||
      c.questionType === 'DROPDOWN' ||
      c.questionType === 'MULTI_FLAG' ||
      c.questionType === 'GRID_SINGLE_ROW' ||
      c.questionType === 'GRID_MULTI_CELL';
    lines.push(`    ${c.varName} ${isNum ? 'F10.2' : 'A500'}`);
  }
  lines.push('.');
  lines.push('');

  lines.push('VARIABLE LABELS');
  lines.push('  response_id "Response Unique ID"');
  lines.push('  version "Questionnaire Version"');
  lines.push('  status "Completion Status"');
  lines.push('  flagged "Flagged as Invalid"');
  lines.push('  submitted_at "Submission Timestamp (ISO)"');
  lines.push('  duration_s "Duration in Seconds"');
  lines.push('  link_slug "Distribution Link Slug"');
  for (const c of cols) {
    const safeLabel = c.questionLabel.replace(/"/g, "'").replace(/\r?\n/g, ' ');
    lines.push(`  ${c.varName} "${safeLabel}"`);
  }
  lines.push('.');
  lines.push('');

  lines.push('VALUE LABELS');
  lines.push('  status 1 "COMPLETED" 2 "PARTIAL" 3 "TERMINATED"');
  lines.push('  /flagged 0 "Valid" 1 "Flagged"');
  for (const c of cols) {
    if (c.valueLabels && Object.keys(c.valueLabels).length > 0) {
      const pairs = Object.entries(c.valueLabels)
        .map(([code, lbl]) => `${code} "${lbl.replace(/"/g, "'").replace(/\r?\n/g, ' ')}"`)
        .join(' ');
      lines.push(`  /${c.varName} ${pairs}`);
    }
  }
  lines.push('.');
  lines.push('');
  lines.push('EXECUTE.');

  return lines.join('\r\n');
}

// --- Pure Node.js OOXML (.xlsx) Generator ---

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(rows: Array<Array<string | number>>): string {
  const rowXml: string[] = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    const cells: string[] = [];
    for (let cIdx = 0; cIdx < row.length; cIdx++) {
      const val = row[cIdx];
      const ref = `${colLetter(cIdx)}${rIdx + 1}`;
      if (typeof val === 'number' && Number.isFinite(val)) {
        cells.push(`<c r="${ref}"><v>${val}</v></c>`);
      } else {
        cells.push(`<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`);
      }
    }
    rowXml.push(`<row r="${rIdx + 1}">${cells.join('')}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml.join('')}</sheetData>
</worksheet>`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files: Array<{ name: string; content: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf-8');
    const rawBuf = typeof file.content === 'string' ? Buffer.from(file.content, 'utf-8') : file.content;
    const compressed = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

export function buildXlsxExport(
  versions: Array<{ versionNumber: number; definition: QuestionnaireDefinition }>,
  rows: ExportResponseRow[],
  summary: SampleSummaryStats,
  mode: 'labels' | 'codes' = 'labels'
): Buffer {
  const questions = collectUnifiedQuestions(versions);
  const cols = buildColumns(questions, collectLoopBounds(versions, rows));

  // Sheet 1: Responses
  const sheet1Rows: Array<Array<string | number>> = [
    [
      'Response ID',
      'Version',
      'Mode',
      'Status',
      'Flagged',
      'Score',
      'Max Score',
      'Result',
      'Submitted At',
      'Duration (s)',
      'Link',
      ...cols.map((c) => c.header),
    ],
  ];
  for (const r of rows) {
    const scoring = (r.metadata?.scoring || null) as
      | { score?: number; maxScore?: number; passed?: boolean | null }
      | null;
    const modeLabel = String(r.metadata?.mode || 'PRODUCTION');
    const resultLabel =
      scoring && scoring.passed !== null && scoring.passed !== undefined
        ? scoring.passed
          ? 'PASS'
          : 'FAIL'
        : '';
    sheet1Rows.push([
      r.id,
      `v${r.versionNumber}`,
      modeLabel,
      r.status,
      r.isFlagged ? 'YES' : 'NO',
      scoring?.score ?? '',
      scoring?.maxScore ?? '',
      resultLabel,
      r.submittedAt,
      r.durationSeconds,
      r.linkSlug || '',
      ...cols.map((c) => c.extract(r, mode)),
    ]);
  }

  // Sheet 2: Codebook
  const sheet2Rows: Array<Array<string | number>> = [
    ['Variable Name', 'Question Code', 'Question Label', 'Type', 'Value Codes / Options'],
  ];
  for (const c of cols) {
    const valDesc = c.valueLabels
      ? Object.entries(c.valueLabels)
          .map(([k, v]) => `${k} = ${v}`)
          .join('; ')
      : '';
    sheet2Rows.push([c.varName, c.questionCode, c.questionLabel, c.questionType, valDesc]);
  }

  // Sheet 3: Sample Summary
  const sheet3Rows: Array<Array<string | number>> = [
    ['Survey Title', summary.questionnaireTitle],
    ['Page Views', summary.pageViews],
    ['Total Sample Got', summary.totalResponses],
    ['Completed Responses', summary.completedResponses],
    ['Partial Responses', summary.partialResponses],
    ['Valid (Unflagged)', summary.validResponses],
    ['Flagged', summary.flaggedResponses],
    ['Conversion Rate (%)', summary.conversionRatePct],
    ['Average Duration (s)', summary.avgDurationSeconds],
    [],
    ['Version', 'Status', 'Total Sample', 'Completed', 'Valid'],
    ...summary.byVersion.map((v) => [
      `v${v.versionNumber}`,
      v.status,
      v.total,
      v.completed,
      v.valid,
    ]),
    [],
    ['Distribution Link', 'Slug', 'Page Views', 'Responses Got', 'Target Quota'],
    ...summary.byLink.map((l) => [
      l.name,
      l.slug,
      l.pageViews,
      l.responsesCount,
      l.maxResponses ?? 'Unlimited',
    ]),
  ];

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Responses" sheetId="1" r:id="rId1"/>
    <sheet name="Codebook" sheetId="2" r:id="rId2"/>
    <sheet name="Sample Summary" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/worksheets/sheet1.xml', content: buildWorksheetXml(sheet1Rows) },
    { name: 'xl/worksheets/sheet2.xml', content: buildWorksheetXml(sheet2Rows) },
    { name: 'xl/worksheets/sheet3.xml', content: buildWorksheetXml(sheet3Rows) },
  ]);
}

/** Build a single-sheet XLSX workbook from a simple 2-D string/number table. */
export function buildSimpleXlsx(rows: Array<Array<string | number>>): Buffer {
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Data" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/worksheets/sheet1.xml', content: buildWorksheetXml(rows) },
  ]);
}
