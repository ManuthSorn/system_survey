import { AppDatabase } from '../db/database';
import {
  QuestionDef,
  QuestionnaireDefinition,
  QuotaCell,
  QuotaConfig,
  QuotaDimension,
  QuotaRange,
  QuotaRule,
} from '../types/survey';
import {
  AnswerCellLike,
  answerCandidates,
  extractNumericAnswer,
} from './analysis';
import { flattenQuestions } from './surveyScript';

function flattenQuestionsSafe(definition: QuestionnaireDefinition | null): QuestionDef[] {
  if (!definition) return [];
  return flattenQuestions(definition);
}

export interface QuotaCategoryOption {
  value: string;
  label: string;
  code?: string | number;
}

export function parseQuotaRules(raw: unknown): QuotaRule[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? (parsed as QuotaRule[]) : [];
  } catch {
    return [];
  }
}

export function matchesQuotaRule(rule: QuotaRule, rawAnswer: unknown): boolean {
  if (rawAnswer === undefined || rawAnswer === null) return false;

  const targetVal =
    typeof rawAnswer === 'object' && rawAnswer !== null && 'value' in rawAnswer
      ? (rawAnswer as { value: unknown }).value
      : rawAnswer;

  if (targetVal === undefined || targetVal === null) return false;

  if (rule.operator === 'equals') {
    if (Array.isArray(targetVal)) {
      return targetVal.map(String).includes(rule.value);
    }
    return String(targetVal).trim().toLowerCase() === rule.value.trim().toLowerCase();
  }

  if (rule.operator === 'not_equals') {
    if (Array.isArray(targetVal)) {
      return !targetVal.map(String).includes(rule.value);
    }
    return String(targetVal).trim().toLowerCase() !== rule.value.trim().toLowerCase();
  }

  if (rule.operator === 'contains') {
    if (Array.isArray(targetVal)) {
      return targetVal.map(String).includes(rule.value);
    }
    return String(targetVal).toLowerCase().includes(rule.value.toLowerCase());
  }

  return false;
}

export function getQuotaProgress(
  db: AppDatabase,
  linkId: string,
  rules: QuotaRule[]
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rules) counts[r.id] = 0;
  if (rules.length === 0) return counts;

  const targetQuestions = new Set(rules.map((r) => r.questionStableId));
  const questionList = Array.from(targetQuestions);
  if (questionList.length === 0) return counts;

  const placeholders = questionList.map(() => '?').join(', ');
  const rows = db.all<{ response_id: string; question_stable_id: string; value_json: string }>(
    `SELECT a.response_id, a.question_stable_id, a.value_json
     FROM answers a
     JOIN responses r ON r.id = a.response_id
     WHERE r.link_id = ?
       AND r.status = 'COMPLETED'
       AND r.is_test = 0
       AND a.question_stable_id IN (${placeholders})`,
    [linkId, ...questionList]
  );

  const answersByResp = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!answersByResp.has(row.response_id)) {
      answersByResp.set(row.response_id, {});
    }
    try {
      answersByResp.get(row.response_id)![row.question_stable_id] = JSON.parse(row.value_json);
    } catch {
      answersByResp.get(row.response_id)![row.question_stable_id] = row.value_json;
    }
  }

  for (const respAnswers of answersByResp.values()) {
    for (const rule of rules) {
      if (matchesQuotaRule(rule, respAnswers[rule.questionStableId])) {
        counts[rule.id] = (counts[rule.id] ?? 0) + 1;
      }
    }
  }

  return counts;
}

export function checkSegmentQuotas(
  db: AppDatabase,
  linkId: string,
  rules: QuotaRule[],
  submittedAnswers: Record<string, unknown>
):
  | { ok: true }
  | { ok: false; rule: QuotaRule; currentCount: number; message: string } {
  const activeRules = rules.filter((r) => r.isActive && r.maxResponses > 0);
  if (activeRules.length === 0) return { ok: true };

  const matchedRules = activeRules.filter((rule) =>
    matchesQuotaRule(rule, submittedAnswers[rule.questionStableId])
  );
  if (matchedRules.length === 0) return { ok: true };

  const progress = getQuotaProgress(db, linkId, matchedRules);
  for (const rule of matchedRules) {
    const currentCount = progress[rule.id] ?? 0;
    if (currentCount >= rule.maxResponses) {
      return {
        ok: false,
        rule,
        currentCount,
        message: `Quota reached for "${rule.name}" (${currentCount}/${rule.maxResponses}).`,
      };
    }
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Multi-question quota configuration (dimensions x generated cells)
// ---------------------------------------------------------------------------

export function isQuotaSuitableQuestion(q: QuestionDef | undefined): boolean {
  if (!q) return false;
  return (
    q.type === 'SINGLE_CHOICE' ||
    q.type === 'MULTIPLE_CHOICE' ||
    q.type === 'DROPDOWN' ||
    q.type === 'YES_NO' ||
    q.type === 'NUMBER' ||
    q.type === 'RATING'
  );
}

export function parseQuotaConfig(raw: unknown): QuotaConfig {
  if (!raw) return { dimensions: [], cells: [] };
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return { dimensions: [], cells: [] };
    const obj = parsed as Record<string, unknown>;
    const dimensions = Array.isArray(obj.dimensions) ? obj.dimensions : [];
    const cells = Array.isArray(obj.cells) ? obj.cells : [];
    return {
      dimensions: dimensions.filter(
        (d) => d && typeof d === 'object' && typeof (d as QuotaDimension).questionStableId === 'string'
      ) as QuotaDimension[],
      cells: cells.filter((c) => c && typeof c === 'object') as QuotaCell[],
      ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
    };
  } catch {
    return { dimensions: [], cells: [] };
  }
}

export function rangeLabel(range: QuotaRange): string {
  if (range.label && range.label.trim()) return range.label.trim();
  const hasMin = typeof range.min === 'number' && Number.isFinite(range.min);
  const hasMax = typeof range.max === 'number' && Number.isFinite(range.max);
  if (hasMin && hasMax) return `${range.min}–${range.max}`;
  if (hasMin) return `${range.min}+`;
  if (hasMax) return `≤${range.max}`;
  return 'Range';
}

export function quotaDimensionCategories(
  q: QuestionDef | undefined,
  dim: QuotaDimension
): QuotaCategoryOption[] {
  if (!q) return [];
  if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN') {
    const selectable = Array.isArray(dim.optionIds);
    const selected = selectable ? new Set(dim.optionIds!.map(String)) : null;
    const out: QuotaCategoryOption[] = [];
    for (const o of q.options || []) {
      if (!selected || selected.has(o.id)) {
        out.push({ value: o.id, label: o.label, code: o.code });
      }
    }
    for (const sp of q.specialAnswers || []) {
      const spValue = `sp:${sp.code}`;
      if (!selected || selected.has(spValue) || selected.has(sp.code)) {
        out.push({ value: spValue, label: sp.label, code: sp.code });
      }
    }
    return out;
  }
  if (q.type === 'YES_NO') {
    return [
      { value: 'YES', label: 'Yes' },
      { value: 'NO', label: 'No' },
    ];
  }
  if (q.type === 'NUMBER' || q.type === 'RATING') {
    return (dim.ranges || []).map((r) => ({
      value: r.id,
      label: rangeLabel(r),
    }));
  }
  return [];
}

export function quotaCellKey(values: Record<string, string>): string {
  return Object.keys(values)
    .sort()
    .map((k) => `${k}=${values[k]}`)
    .join('|');
}

export function stableQuotaCellId(values: Record<string, string>): string {
  const key = quotaCellKey(values);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `qcell_${(hash >>> 0).toString(36)}`;
}

export function quotaCellId(cell: QuotaCell): string {
  return cell.id || stableQuotaCellId(cell.values || {});
}

function normalizeCellValues(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const sid = obj.questionStableId ?? obj.stableId ?? obj.dimension;
      const val = obj.value ?? obj.answer;
      if (sid !== undefined && val !== undefined && val !== null) {
        out[String(sid)] = String(val);
      }
    }
    return out;
  }
  if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      out[k] = String(v);
    }
  }
  return out;
}

export function generateQuotaCells(
  dimensions: QuotaDimension[],
  questionsById: Map<string, QuestionDef>,
  existingCells: QuotaCell[] = []
): QuotaCell[] {
  const dims = dimensions.filter((d) => questionsById.has(d.questionStableId));
  if (dims.length === 0) return [];
  const catLists = dims.map((d) =>
    quotaDimensionCategories(questionsById.get(d.questionStableId), d)
  );
  if (catLists.some((list) => list.length === 0)) return [];

  const existingByKey = new Map<string, QuotaCell>();
  for (const cell of existingCells) {
    const vals = normalizeCellValues(cell.values);
    if (Object.keys(vals).length > 0) existingByKey.set(quotaCellKey(vals), cell);
  }

  let combos: QuotaCategoryOption[][] = [[]];
  for (const list of catLists) {
    const next: QuotaCategoryOption[][] = [];
    for (const prefix of combos) {
      for (const option of list) next.push([...prefix, option]);
    }
    combos = next;
  }

  return combos.map((combo) => {
    const values: Record<string, string> = {};
    dims.forEach((d, i) => {
      values[d.questionStableId] = combo[i].value;
    });
    const key = quotaCellKey(values);
    const prev = existingByKey.get(key);
    return {
      id: prev?.id || stableQuotaCellId(values),
      values,
      target: prev && Number.isFinite(Number(prev.target)) ? Math.max(0, Math.round(Number(prev.target))) : 0,
    };
  });
}

export function normalizeQuotaConfig(
  definition: QuestionnaireDefinition | null,
  raw: unknown
): QuotaConfig {
  const parsed = parseQuotaConfig(raw);
  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));
  const seenDim = new Set<string>();
  const dimensions: QuotaDimension[] = [];

  for (const rawDim of parsed.dimensions) {
    const q = byId.get(rawDim.questionStableId);
    if (!q) continue;
    if (seenDim.has(q.stableId)) continue;
    seenDim.add(q.stableId);
    const dim: QuotaDimension = { questionStableId: q.stableId };
    if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN') {
      if (Array.isArray(rawDim.optionIds)) {
        const validOptions = new Set((q.options || []).map((o) => o.id));
        const validSpecial = new Set((q.specialAnswers || []).map((s) => `sp:${s.code}`));
        dim.optionIds = rawDim.optionIds
          .map(String)
          .filter((id) => validOptions.has(id) || validSpecial.has(id));
      }
    }
    if (q.type === 'NUMBER' || q.type === 'RATING') {
      const ranges: QuotaRange[] = [];
      for (const rawRange of rawDim.ranges || []) {
        if (!rawRange || typeof rawRange !== 'object') continue;
        const r = rawRange as QuotaRange;
        const min =
          r.min === null || r.min === undefined || r.min === ('' as unknown as number)
            ? null
            : Number(r.min);
        const max =
          r.max === null || r.max === undefined || r.max === ('' as unknown as number)
            ? null
            : Number(r.max);
        if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max))) {
          continue;
        }
        if (min === null && max === null) continue;
        const id = r.id ? String(r.id) : `range_${ranges.length + 1}`;
        ranges.push({
          id,
          ...(r.label ? { label: String(r.label) } : {}),
          min,
          max,
        });
      }
      if (ranges.length > 0) dim.ranges = ranges;
      else if (Array.isArray(rawDim.ranges)) dim.ranges = [];
    }
    dimensions.push(dim);
  }

  const cells = generateQuotaCells(dimensions, byId, parsed.cells);
  return { dimensions, cells };
}

export function quotaCellMatchesAnswer(
  q: QuestionDef | undefined,
  dim: QuotaDimension,
  rawAnswer: unknown,
  expectedValue: string,
  ans?: AnswerCellLike
): boolean {
  if (!q) return false;
  const range = (dim.ranges || []).find((r) => r.id === expectedValue);
  if (range) {
    const num = extractNumericAnswer(rawAnswer, ans);
    if (num === null) return false;
    const min = typeof range.min === 'number' ? range.min : null;
    const max = typeof range.max === 'number' ? range.max : null;
    if (min !== null && num < min) return false;
    if (max !== null && num > max) return false;
    return true;
  }

  const candidates = answerCandidates(q, rawAnswer);
  if (candidates.length === 0) return false;

  let expected = expectedValue;
  if (expected.startsWith('sp:')) {
    const code = expected.slice(3);
    return candidates.some((c) => c === code || c.toLowerCase() === code.toLowerCase());
  }
  if (q.type === 'YES_NO') {
    const upper = candidates.map((c) => c.toUpperCase());
    const want = expectedValue.toUpperCase();
    if (want === 'YES') return upper.includes('YES') || upper.includes('1');
    if (want === 'NO') return upper.includes('NO') || upper.includes('0');
  }
  if (candidates.includes(expected)) return true;
  const lower = expected.toLowerCase();
  return candidates.some((c) => c.toLowerCase() === lower);
}

export function quotaCellMatchesAnswers(
  cell: QuotaCell,
  dimensions: QuotaDimension[],
  questionsById: Map<string, QuestionDef>,
  rawAnswers: Record<string, unknown>,
  answerCells?: Record<string, AnswerCellLike>
): boolean {
  if (dimensions.length === 0) return false;
  const values = normalizeCellValues(cell.values);
  for (const dim of dimensions) {
    const expected = values[dim.questionStableId];
    if (expected === undefined) return false;
    const q = questionsById.get(dim.questionStableId);
    const ans = answerCells?.[dim.questionStableId];
    const raw = answerCells ? ans?.value : rawAnswers[dim.questionStableId];
    if (!quotaCellMatchesAnswer(q, dim, raw, expected, ans)) return false;
  }
  return true;
}

export function enrichQuotaConfig(
  config: QuotaConfig,
  definition: QuestionnaireDefinition | null,
  counts: Record<string, number>,
  uniqueRespondents: number
) {
  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));
  const dimensions = config.dimensions.map((dim) => {
    const q = byId.get(dim.questionStableId);
    return {
      ...dim,
      questionCode: q?.code || dim.questionStableId,
      questionLabel: q?.label || dim.questionStableId,
      questionType: q?.type || null,
      isMultipleAnswer: q?.type === 'MULTIPLE_CHOICE',
      categories: quotaDimensionCategories(q, dim),
    };
  });
  const cellLabels = new Map<string, string>();
  const catLabelByKey = new Map<string, string>();
  for (const dim of config.dimensions) {
    const q = byId.get(dim.questionStableId);
    for (const cat of quotaDimensionCategories(q, dim)) {
      catLabelByKey.set(`${dim.questionStableId}\u0001${cat.value}`, cat.label);
    }
  }
  let totalTarget = 0;
  let totalCompleted = 0;
  const cells = config.cells.map((cell) => {
    const id = quotaCellId(cell);
    const values = normalizeCellValues(cell.values);
    const valueLabels: Record<string, string> = {};
    const labelParts: string[] = [];
    for (const dim of config.dimensions) {
      const val = values[dim.questionStableId] || '';
      const label =
        catLabelByKey.get(`${dim.questionStableId}\u0001${val}`) ||
        val ||
        '(missing)';
      valueLabels[dim.questionStableId] = label;
      const q = byId.get(dim.questionStableId);
      labelParts.push(`${q?.code || dim.questionStableId}: ${label}`);
    }
    const label = labelParts.join(' / ');
    cellLabels.set(id, label);
    const target = Number.isFinite(Number(cell.target)) ? Math.max(0, Number(cell.target)) : 0;
    const completed = counts[id] ?? 0;
    totalTarget += target;
    totalCompleted += completed;
    return {
      id,
      values,
      valueLabels,
      label,
      target,
      completed,
      achieved: completed,
      remaining: Math.max(0, target - completed),
      percent: target > 0 ? Math.round((completed / target) * 1000) / 10 : 0,
      isFull: target > 0 && completed >= target,
    };
  });
  return {
    dimensions,
    cells,
    uniqueRespondents,
    totalCompleted,
    totalTarget,
    ...(config.updatedAt ? { updatedAt: config.updatedAt } : {}),
  };
}

export function getQuotaConfigProgress(
  db: AppDatabase,
  linkId: string,
  config: QuotaConfig
): { cellCounts: Record<string, number>; uniqueRespondents: number; totalCompletedResponses: number } {
  const cellCounts: Record<string, number> = {};
  for (const cell of config.cells) cellCounts[quotaCellId(cell)] = 0;
  const questionList = Array.from(new Set(config.dimensions.map((d) => d.questionStableId)));
  if (questionList.length === 0 || config.dimensions.length === 0) {
    return { cellCounts, uniqueRespondents: 0, totalCompletedResponses: 0 };
  }

  const placeholders = questionList.map(() => '?').join(', ');
  const rows = db.all<{ response_id: string; question_stable_id: string; value_json: string }>(
    `SELECT a.response_id, a.question_stable_id, a.value_json
     FROM answers a
     JOIN responses r ON r.id = a.response_id
     WHERE r.link_id = ?
       AND r.status = 'COMPLETED'
       AND r.is_test = 0
       AND a.question_stable_id IN (${placeholders})`,
    [linkId, ...questionList]
  );
  const answersByResp = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!answersByResp.has(row.response_id)) answersByResp.set(row.response_id, {});
    try {
      answersByResp.get(row.response_id)![row.question_stable_id] = JSON.parse(row.value_json);
    } catch {
      answersByResp.get(row.response_id)![row.question_stable_id] = row.value_json;
    }
  }

  const matchedRespondents = new Set<string>();
  // Without question definitions, matching still works by candidate id/code/string forms.
  const placeholderById = new Map<string, QuestionDef>();
  for (const dim of config.dimensions) {
    placeholderById.set(dim.questionStableId, {
      stableId: dim.questionStableId,
      code: dim.questionStableId,
      type: dim.ranges && dim.ranges.length > 0 ? 'NUMBER' : 'SINGLE_CHOICE',
      label: dim.questionStableId,
      required: false,
      options: (dim.optionIds || []).map((id, i) => ({ id, label: id, code: i + 1 })),
    });
  }
  for (const [rid, respAnswers] of answersByResp.entries()) {
    for (const cell of config.cells) {
      const id = quotaCellId(cell);
      if (
        quotaCellMatchesAnswers(
          cell,
          config.dimensions,
          placeholderById,
          respAnswers
        )
      ) {
        cellCounts[id] = (cellCounts[id] ?? 0) + 1;
        matchedRespondents.add(rid);
      }
    }
  }
  const totalCompleted = db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM responses WHERE link_id = ? AND status = 'COMPLETED' AND is_test = 0",
    [linkId]
  );
  return {
    cellCounts,
    uniqueRespondents: matchedRespondents.size,
    totalCompletedResponses: totalCompleted?.count ?? 0,
  };
}

/**
 * Like getQuotaConfigProgress but with actual question definitions so option
 * labels/codes/special answers and numeric ranges match reliably.
 */
export function getQuotaConfigProgressWithDefinition(
  db: AppDatabase,
  linkId: string,
  config: QuotaConfig,
  definition: QuestionnaireDefinition | null
): { cellCounts: Record<string, number>; uniqueRespondents: number; totalCompletedResponses: number } {
  const cellCounts: Record<string, number> = {};
  for (const cell of config.cells) cellCounts[quotaCellId(cell)] = 0;
  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));
  const questionList = Array.from(new Set(config.dimensions.map((d) => d.questionStableId)));
  const totalCompletedRow = db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM responses WHERE link_id = ? AND status = 'COMPLETED' AND is_test = 0",
    [linkId]
  );
  const totalCompletedResponses = totalCompletedRow?.count ?? 0;
  if (questionList.length === 0 || config.dimensions.length === 0) {
    return { cellCounts, uniqueRespondents: 0, totalCompletedResponses };
  }
  const placeholders = questionList.map(() => '?').join(', ');
  const rows = db.all<{
    response_id: string;
    question_stable_id: string;
    value_json: string;
    text_value: string | null;
    numeric_value: number | null;
  }>(
    `SELECT a.response_id, a.question_stable_id, a.value_json, a.text_value, a.numeric_value
     FROM answers a
     JOIN responses r ON r.id = a.response_id
     WHERE r.link_id = ?
       AND r.status = 'COMPLETED'
       AND r.is_test = 0
       AND a.question_stable_id IN (${placeholders})`,
    [linkId, ...questionList]
  );
  const answersByResp = new Map<string, Record<string, AnswerCellLike>>();
  for (const row of rows) {
    if (!answersByResp.has(row.response_id)) answersByResp.set(row.response_id, {});
    let value: unknown = null;
    try {
      value = JSON.parse(row.value_json);
    } catch {
      value = row.value_json;
    }
    answersByResp.get(row.response_id)![row.question_stable_id] = {
      value,
      textValue: row.text_value != null ? String(row.text_value) : null,
      numericValue: row.numeric_value != null ? Number(row.numeric_value) : null,
    };
  }
  const matched = new Set<string>();
  for (const [rid, respAnswers] of answersByResp.entries()) {
    for (const cell of config.cells) {
      const id = quotaCellId(cell);
      if (
        quotaCellMatchesAnswers(cell, config.dimensions, byId, {}, respAnswers)
      ) {
        cellCounts[id] = (cellCounts[id] ?? 0) + 1;
        matched.add(rid);
      }
    }
  }
  return {
    cellCounts,
    uniqueRespondents: matched.size,
    totalCompletedResponses,
  };
}

export function checkQuotaConfig(
  db: AppDatabase,
  linkId: string,
  rawConfig: unknown,
  definition: QuestionnaireDefinition | null,
  submittedAnswers: Record<string, unknown>
):
  | { ok: true }
  | {
      ok: false;
      rule: QuotaRule;
      currentCount: number;
      message: string;
      cellId: string;
      cellLabel: string;
    } {
  const config = normalizeQuotaConfig(definition, rawConfig);
  if (config.dimensions.length === 0 || config.cells.length === 0) return { ok: true };
  const activeCells = config.cells.filter((c) => Number(c.target) > 0);
  if (activeCells.length === 0) return { ok: true };

  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));
  const matchedCells = activeCells.filter((cell) =>
    quotaCellMatchesAnswers(cell, config.dimensions, byId, submittedAnswers)
  );
  if (matchedCells.length === 0) return { ok: true };

  const progress = getQuotaConfigProgressWithDefinition(db, linkId, config, definition);
  const enriched = enrichQuotaConfig(config, definition, progress.cellCounts, progress.uniqueRespondents);
  const enrichedById = new Map(enriched.cells.map((c) => [c.id, c]));
  for (const cell of matchedCells) {
    const id = quotaCellId(cell);
    const currentCount = progress.cellCounts[id] ?? 0;
    const target = Number(cell.target) || 0;
    if (currentCount >= target) {
      const info = enrichedById.get(id);
      const label = info?.label || id;
      return {
        ok: false,
        rule: {
          id,
          name: label,
          questionStableId: '',
          operator: 'equals',
          value: '',
          maxResponses: target,
          isActive: true,
        },
        currentCount,
        message: `Quota reached for "${label}" (${currentCount}/${target}).`,
        cellId: id,
        cellLabel: label,
      };
    }
  }
  return { ok: true };
}

export function computeQuotaConfigSummary(
  config: QuotaConfig,
  definition: QuestionnaireDefinition | null,
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCellLike>>
) {
  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));
  const counts: Record<string, number> = {};
  for (const cell of config.cells) counts[quotaCellId(cell)] = 0;
  const matchedRespondents = new Set<string>();
  for (const r of responses) {
    const rid = String(r.id);
    const answers = answersByResponse.get(rid) || {};
    for (const cell of config.cells) {
      const id = quotaCellId(cell);
      if (quotaCellMatchesAnswers(cell, config.dimensions, byId, {}, answers)) {
        counts[id] = (counts[id] ?? 0) + 1;
        matchedRespondents.add(rid);
      }
    }
  }
  return enrichQuotaConfig(config, definition, counts, matchedRespondents.size);
}

export function validateQuotaConfigReferences(
  definition: QuestionnaireDefinition | null,
  raw: unknown
): QuotaConfig {
  return normalizeQuotaConfig(definition, raw);
}

// Remove references to deleted questions / deleted answer options from saved
// analysis tables, legacy quota rules, and multi-question quota configs.
export function pruneAnalysisReferences(
  db: AppDatabase,
  questionnaireId: string,
  definition: QuestionnaireDefinition
): void {
  const questions = flattenQuestionsSafe(definition);
  const byId = new Map(questions.map((q) => [q.stableId, q]));

  const tableRows = db.all<{
    id: string;
    kind: string;
    config_json: string;
  }>('SELECT id, kind, config_json FROM analysis_tables WHERE questionnaire_id = ?', [
    questionnaireId,
  ]);

  for (const row of tableRows) {
    let cfg: Record<string, unknown> = {};
    try {
      cfg = JSON.parse(row.config_json) as Record<string, unknown>;
    } catch {
      cfg = {};
    }
    const now = new Date().toISOString();
    if (row.kind === 'BREAKDOWN') {
      const main = typeof cfg.questionStableId === 'string' ? cfg.questionStableId : '';
      const splitBy = Array.isArray(cfg.splitBy)
        ? cfg.splitBy.map(String).filter((id) => byId.has(id))
        : [];
      if (!main || !byId.has(main)) {
        db.run('DELETE FROM analysis_tables WHERE id = ?', [row.id]);
        continue;
      }
      const nextCfg = { ...cfg, questionStableId: main, splitBy };
      if (JSON.stringify(nextCfg) !== JSON.stringify(cfg)) {
        db.run('UPDATE analysis_tables SET config_json = ?, updated_at = ? WHERE id = ?', [
          JSON.stringify(nextCfg),
          now,
          row.id,
        ]);
      }
    } else {
      const rows = Array.isArray(cfg.rowQuestions)
        ? cfg.rowQuestions.map(String).filter((id) => byId.has(id))
        : [];
      const cols = Array.isArray(cfg.colQuestions)
        ? cfg.colQuestions.map(String).filter((id) => byId.has(id))
        : [];
      if (rows.length === 0 || cols.length === 0) {
        db.run('DELETE FROM analysis_tables WHERE id = ?', [row.id]);
        continue;
      }
      const nextCfg = { ...cfg, rowQuestions: rows, colQuestions: cols };
      if (JSON.stringify(nextCfg) !== JSON.stringify(cfg)) {
        db.run('UPDATE analysis_tables SET config_json = ?, updated_at = ? WHERE id = ?', [
          JSON.stringify(nextCfg),
          now,
          row.id,
        ]);
      }
    }
  }

  const linkRows = db.all<{ id: string; quotas_json: string; quota_config_json: string }>(
    'SELECT id, quotas_json, quota_config_json FROM links WHERE questionnaire_id = ?',
    [questionnaireId]
  );
  for (const link of linkRows) {
    // Legacy single-question quota rules.
    const legacyRules = parseQuotaRules(link.quotas_json);
    const keptRules = legacyRules.filter((rule) => {
      const q = byId.get(rule.questionStableId);
      if (!q) return false;
      if (
        (q.type === 'SINGLE_CHOICE' ||
          q.type === 'MULTIPLE_CHOICE' ||
          q.type === 'DROPDOWN') &&
        rule.operator === 'equals'
      ) {
        const isOption = (q.options || []).some((o) => o.id === rule.value);
        const isSpecial = (q.specialAnswers || []).some(
          (s) => s.code === rule.value || s.id === rule.value
        );
        // Non-choice text values (e.g. number equality) are retained.
        if (!isOption && !isSpecial && !rule.value.trim().match(/^\d+$/)) return false;
      }
      return true;
    });
    if (keptRules.length !== legacyRules.length) {
      db.run('UPDATE links SET quotas_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(keptRules),
        new Date().toISOString(),
        link.id,
      ]);
    }

    // Multi-question quota config.
    const rawCfg = parseQuotaConfig(link.quota_config_json);
    if (rawCfg.dimensions.length > 0) {
      const normalized = normalizeQuotaConfig(definition, rawCfg);
      const nextJson = JSON.stringify(normalized);
      if (nextJson !== link.quota_config_json) {
        db.run('UPDATE links SET quota_config_json = ?, updated_at = ? WHERE id = ?', [
          nextJson,
          new Date().toISOString(),
          link.id,
        ]);
      }
    }
  }
}
