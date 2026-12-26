import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import {
  AuthedRequest,
  canEditProject,
  canEditResponseData,
  canViewResponseData,
  createAuthMiddleware,
  getUserProjectRole,
} from '../middleware/auth';
import { QuestionDef, QuestionnaireDefinition } from '../types/survey';
import { recordAuditLog } from '../utils/audit';
import {
  buildMultiBreakdown,
  buildMultiCrosstab,
} from '../utils/analysis';
import { newId } from '../utils/crypto';
import { buildSimpleXlsx } from '../utils/exportBuilder';
import {
  computeQuotaConfigSummary,
  normalizeQuotaConfig,
  parseQuotaConfig,
  parseQuotaRules,
} from '../utils/quotas';
import { flattenQuestions } from '../utils/surveyScript';
import { normalizeAnswerForEdit } from '../utils/validation';

interface AnswerCell {
  value: unknown;
  textValue: string | null;
  numericValue: number | null;
}

interface DataFilters {
  status?: string;
  versionId?: string;
  mode?: string;
  flagged?: string;
  dateFrom?: string;
  dateTo?: string;
  questionFilters: Array<{ questionStableId: string; operator: string; value: string }>;
}

interface Category {
  key: string;
  label: string;
  code?: number | string;
}

const NA_KEY = '__NA__';
const OTHER_KEY = '__OTHER__';
const NA_CATEGORY: Category = { key: NA_KEY, label: '(No answer)' };
const OTHER_CATEGORY: Category = { key: OTHER_KEY, label: 'Other' };

function getQuestionnaire(db: AppDatabase, questionnaireId: string) {
  return db.get<{ id: string; project_id: string; title: string }>(
    'SELECT id, project_id, title FROM questionnaires WHERE id = ?',
    [questionnaireId]
  );
}

function latestDefinition(db: AppDatabase, questionnaireId: string, versionId?: string): QuestionnaireDefinition | null {
  const row = versionId
    ? db.get<{ definition_json: string }>(
        'SELECT definition_json FROM questionnaire_versions WHERE id = ? AND questionnaire_id = ?',
        [versionId, questionnaireId]
      )
    : db.get<{ definition_json: string }>(
        'SELECT definition_json FROM questionnaire_versions WHERE questionnaire_id = ? ORDER BY version_number DESC LIMIT 1',
        [questionnaireId]
      );
  if (!row) return null;
  try {
    return JSON.parse(row.definition_json) as QuestionnaireDefinition;
  } catch {
    return null;
  }
}

function findQuestion(def: QuestionnaireDefinition | null, stableId: string): QuestionDef | undefined {
  if (!def) return undefined;
  return flattenQuestions(def).find((q) => q.stableId === stableId);
}

interface AnalysisTableRow {
  id: string;
  questionnaire_id: string;
  kind: 'CROSSTAB' | 'BREAKDOWN';
  name: string;
  config_json: string;
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

function parseMultiQuery(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function parseTableConfig(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function formatAnalysisTable(row: AnalysisTableRow) {
  const config = parseTableConfig(row.config_json);
  const rowQuestions = Array.isArray(config.rowQuestions)
    ? config.rowQuestions.map(String)
    : [];
  const colQuestions = Array.isArray(config.colQuestions)
    ? config.colQuestions.map(String)
    : [];
  const splitBy = Array.isArray(config.splitBy)
    ? config.splitBy.map(String)
    : Array.isArray(config.byQuestions)
      ? config.byQuestions.map(String)
      : [];
  return {
    id: row.id,
    questionnaireId: row.questionnaire_id,
    kind: row.kind,
    name: row.name,
    config,
    rowQuestions,
    colQuestions,
    questionStableId:
      typeof config.questionStableId === 'string' ? config.questionStableId : null,
    splitBy,
    createdBy: row.created_by,
    createdByName: row.created_by_name || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateTableConfig(
  definition: QuestionnaireDefinition,
  kind: 'CROSSTAB' | 'BREAKDOWN',
  rawConfig: Record<string, unknown>
): { ok: true; config: Record<string, unknown> } | { ok: false; error: string } {
  const questions = flattenQuestions(definition);
  const validIds = new Set(questions.map((q) => q.stableId));
  if (kind === 'CROSSTAB') {
    const rowQuestions = Array.isArray(rawConfig.rowQuestions)
      ? rawConfig.rowQuestions.map(String)
      : Array.isArray(rawConfig.rows)
        ? rawConfig.rows.map(String)
        : [];
    const colQuestions = Array.isArray(rawConfig.colQuestions)
      ? rawConfig.colQuestions.map(String)
      : Array.isArray(rawConfig.cols)
        ? rawConfig.cols.map(String)
        : [];
    if (rowQuestions.length === 0 || colQuestions.length === 0) {
      return { ok: false, error: 'At least one Rows question and one Columns question are required.' };
    }
    for (const id of [...rowQuestions, ...colQuestions]) {
      if (!validIds.has(id)) return { ok: false, error: `Question not found: ${id}` };
    }
    return { ok: true, config: { rowQuestions, colQuestions } };
  }
  const questionStableId =
    typeof rawConfig.questionStableId === 'string'
      ? rawConfig.questionStableId
      : typeof rawConfig.question === 'string'
        ? rawConfig.question
        : '';
  if (!questionStableId || !validIds.has(questionStableId)) {
    return { ok: false, error: 'A valid target question is required for a breakdown table.' };
  }
  const splitBy = Array.isArray(rawConfig.splitBy)
    ? rawConfig.splitBy.map(String)
    : Array.isArray(rawConfig.byQuestions)
      ? rawConfig.byQuestions.map(String)
      : typeof rawConfig.by === 'string'
        ? parseMultiQuery(rawConfig.by)
        : [];
  for (const id of splitBy) {
    if (!validIds.has(id)) return { ok: false, error: `Question not found: ${id}` };
  }
  return { ok: true, config: { questionStableId, splitBy } };
}

function parseFilters(query: Record<string, unknown>): DataFilters {
  const dataFilters: DataFilters = {
    status: query.status ? String(query.status) : undefined,
    versionId: query.versionId ? String(query.versionId) : undefined,
    mode: query.mode ? String(query.mode) : undefined,
    flagged: query.flagged !== undefined && query.flagged !== '' ? String(query.flagged) : undefined,
    dateFrom: query.dateFrom ? String(query.dateFrom) : undefined,
    dateTo: query.dateTo ? String(query.dateTo) : undefined,
    questionFilters: [],
  };
  if (query.questionFilters) {
    try {
      const parsed = JSON.parse(String(query.questionFilters));
      if (Array.isArray(parsed)) {
        dataFilters.questionFilters = parsed
          .filter((f) => f && f.questionStableId && f.operator)
          .map((f) => ({
            questionStableId: String(f.questionStableId),
            operator: String(f.operator),
            value: f.value === undefined || f.value === null ? '' : String(f.value),
          }));
      }
    } catch {
      // ignore invalid filter JSON
    }
  }
  if (query.filterQuestion && query.filterOperator) {
    dataFilters.questionFilters.push({
      questionStableId: String(query.filterQuestion),
      operator: String(query.filterOperator),
      value: query.filterValue === undefined ? '' : String(query.filterValue),
    });
  }
  return dataFilters;
}

function unwrapRaw(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ('special' in obj) return obj;
    if ('value' in obj) return obj.value;
  }
  return raw;
}

function answerStrings(q: QuestionDef | undefined, raw: unknown): string[] {
  const out = new Set<string>();
  const push = (v: unknown) => {
    if (v === undefined || v === null) return;
    out.add(String(v));
    out.add(String(v).toLowerCase());
  };
  const addOptionMatches = (value: unknown) => {
    if (!q?.options) return;
    const opt = q.options.find(
      (o) => o.id === String(value) || String(o.code) === String(value) || o.label === String(value)
    );
    if (opt) {
      push(opt.id);
      push(opt.code);
      push(opt.label);
    }
  };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.special === 'string') {
      push(obj.special);
      const sp = (q?.specialAnswers || []).find((s) => s.code === obj.special || s.id === obj.special);
      if (sp) {
        push(sp.code);
        push(sp.label);
      }
      if (obj.label) push(obj.label);
      return Array.from(out);
    }
    if ('value' in obj) {
      const inner = obj.value;
      if (Array.isArray(inner)) inner.forEach((x) => { push(x); addOptionMatches(x); });
      else { push(inner); addOptionMatches(inner); }
      if (obj.otherText) push(obj.otherText);
      return Array.from(out);
    }
    return Array.from(out);
  }
  if (Array.isArray(raw)) {
    raw.forEach((x) => { push(x); addOptionMatches(x); });
    return Array.from(out);
  }
  if (q?.type === 'YES_NO') {
    push(raw);
    if (String(raw).toUpperCase() === 'YES') push('1');
    if (String(raw).toUpperCase() === 'NO') push('0');
  }
  push(raw);
  addOptionMatches(raw);
  return Array.from(out);
}

function matchesOperator(q: QuestionDef | undefined, raw: unknown, operator: string, value: string): boolean {
  const isEmpty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
  if (operator === 'is_empty') return isEmpty;
  if (operator === 'is_not_empty') return !isEmpty;
  if (isEmpty) return false;
  const needle = value.trim().toLowerCase();
  const candidates = answerStrings(q, raw);
  const equals = candidates.includes(needle) || candidates.includes(value.trim());
  if (operator === 'equals') return equals;
  if (operator === 'not_equals') return !equals;
  if (operator === 'contains') {
    if (candidates.some((c) => c.toLowerCase().includes(needle))) return true;
    const numRaw = Number(unwrapRaw(raw));
    const numVal = Number(value);
    if (Number.isFinite(numRaw) && Number.isFinite(numVal) && numRaw === numVal) return true;
    return false;
  }
  if (operator === 'not_contains') return !matchesOperator(q, raw, 'contains', value);
  const numRaw = Number(unwrapRaw(raw));
  const numVal = Number(value);
  if (!Number.isFinite(numRaw) || !Number.isFinite(numVal)) return false;
  if (operator === 'greater_than') return numRaw > numVal;
  if (operator === 'less_than') return numRaw < numVal;
  if (operator === 'greater_or_equal') return numRaw >= numVal;
  if (operator === 'less_or_equal') return numRaw <= numVal;
  return false;
}

function loadFilteredData(
  db: AppDatabase,
  questionnaireId: string,
  definition: QuestionnaireDefinition | null,
  filters: DataFilters
): { responses: Array<Record<string, unknown>>; answersByResponse: Map<string, Record<string, AnswerCell>> } {
  const where: string[] = ['r.questionnaire_id = ?'];
  const params: Array<string | number> = [questionnaireId];
  if (filters.status && ['COMPLETED', 'PARTIAL', 'TERMINATED'].includes(filters.status)) {
    where.push('r.status = ?');
    params.push(filters.status);
  }
  if (filters.versionId) {
    where.push('r.version_id = ?');
    params.push(filters.versionId);
  }
  if (filters.mode === 'TEST') {
    where.push('r.is_test = 1');
  } else if (filters.mode !== 'ALL') {
    where.push('r.is_test = 0');
  }
  if (filters.flagged === 'true') where.push('r.is_flagged = 1');
  else if (filters.flagged === 'false') where.push('r.is_flagged = 0');
  if (filters.dateFrom) {
    where.push('r.submitted_at >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    where.push('r.submitted_at <= ?');
    params.push(filters.dateTo.length <= 10 ? `${filters.dateTo}T23:59:59.999Z` : filters.dateTo);
  }

  const responses = db.all<Record<string, unknown>>(
    `SELECT r.id, r.status, r.is_flagged, r.is_test, r.version_id, r.submitted_at, r.link_id
     FROM responses r
     WHERE ${where.join(' AND ')}
     ORDER BY r.submitted_at DESC`,
    params
  );
  const ids = responses.map((r) => String(r.id));
  const answersByResponse = new Map<string, Record<string, AnswerCell>>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db.all<Record<string, unknown>>(
      `SELECT response_id, question_stable_id, value_json, text_value, numeric_value
       FROM answers WHERE response_id IN (${placeholders})`,
      chunk
    );
    for (const row of rows) {
      const rid = String(row.response_id);
      if (!answersByResponse.has(rid)) answersByResponse.set(rid, {});
      let value: unknown = null;
      try {
        value = JSON.parse(String(row.value_json));
      } catch {
        value = row.value_json;
      }
      answersByResponse.get(rid)![String(row.question_stable_id)] = {
        value,
        textValue: row.text_value != null ? String(row.text_value) : null,
        numericValue: row.numeric_value != null ? Number(row.numeric_value) : null,
      };
    }
  }

  if (filters.questionFilters.length > 0) {
    const filtered = responses.filter((r) => {
      const answers = answersByResponse.get(String(r.id)) || {};
      return filters.questionFilters.every((f) => {
        const q = findQuestion(definition, f.questionStableId);
        const ans = answers[f.questionStableId];
        return matchesOperator(q, ans?.value, f.operator, f.value);
      });
    });
    const kept = new Set(filtered.map((r) => String(r.id)));
    for (const id of Array.from(answersByResponse.keys())) {
      if (!kept.has(id)) answersByResponse.delete(id);
    }
    return { responses: filtered, answersByResponse };
  }

  return { responses, answersByResponse };
}

function predefinedCategories(q: QuestionDef): Category[] {
  const out: Category[] = [];
  if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN') {
    for (const o of q.options || []) {
      out.push({ key: `opt:${o.id}`, label: o.label, code: o.code });
    }
    for (const s of q.specialAnswers || []) {
      out.push({ key: `sp:${s.code}`, label: s.label, code: s.code });
    }
  } else if (q.type === 'YES_NO') {
    out.push({ key: 'yes:YES', label: 'Yes' }, { key: 'yes:NO', label: 'No' });
  }
  return out;
}

function categoriesFor(q: QuestionDef, ans: AnswerCell | undefined): Category[] {
  const raw = ans?.value;
  if (raw === undefined || raw === null || raw === '') return [NA_CATEGORY];
  if (Array.isArray(raw) && raw.length === 0) return [NA_CATEGORY];

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.special === 'string' && obj.special) {
      const matched = (q.specialAnswers || []).find((s) => s.code === obj.special || s.id === obj.special);
      return [{ key: `sp:${obj.special}`, label: matched?.label || String(obj.label || obj.special), code: obj.special }];
    }
  }

  const unwrapped = unwrapRaw(raw);
  const optKey = (o: { id: string; label: string; code: number }): Category => ({
    key: `opt:${o.id}`,
    label: o.label,
    code: o.code,
  });

  if (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN') {
    const val = String(unwrapped ?? '');
    if (val === '__OTHER__') {
      const label = (raw as { otherText?: string })?.otherText || 'Other';
      return [{ key: OTHER_KEY, label }];
    }
    const opt = (q.options || []).find((o) => o.id === val);
    return opt ? [optKey(opt)] : [{ key: `val:${val}`, label: val || '(No answer)' }];
  }

  if (q.type === 'MULTIPLE_CHOICE') {
    const arr = Array.isArray(unwrapped) ? unwrapped.map(String) : [String(unwrapped ?? '')];
    const out: Category[] = [];
    for (const id of arr) {
      if (id === '__OTHER__') {
        const label = (raw as { otherText?: string })?.otherText || 'Other';
        out.push({ key: OTHER_KEY, label });
        continue;
      }
      const opt = (q.options || []).find((o) => o.id === id);
      out.push(opt ? optKey(opt) : { key: `val:${id}`, label: id });
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'YES_NO') {
    const val = String(unwrapped ?? '').toUpperCase();
    return [{ key: `yes:${val}`, label: val === 'YES' ? 'Yes' : val === 'NO' ? 'No' : val }];
  }

  if (q.type === 'GRID_SINGLE' || q.type === 'GRID_MULTI') {
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const gridVals =
      obj.values && typeof obj.values === 'object' ? (obj.values as Record<string, unknown>) : obj;
    const out: Category[] = [];
    for (const row of q.gridRows || []) {
      const chosen = gridVals[row.id];
      const chosenArr = Array.isArray(chosen) ? chosen.map(String) : chosen ? [String(chosen)] : [];
      for (const colId of chosenArr) {
        const col = (q.gridColumns || []).find((c) => c.id === colId);
        out.push({
          key: `grid:${row.id}:${colId}`,
          label: `${row.label}: ${col?.label || colId}`,
          code: col?.code,
        });
      }
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'PHOTO_HEATMAP') {
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const points = Array.isArray(obj.points) ? (obj.points as Array<Record<string, unknown>>) : [];
    if (points.length === 0) return [NA_CATEGORY];
    const out: Category[] = [];
    for (const pt of points) {
      const zoneId = pt.zoneId ? String(pt.zoneId) : '';
      const zoneLabel = pt.zoneLabel ? String(pt.zoneLabel) : '';
      out.push({
        key: zoneId ? `zone:${zoneId}` : 'point',
        label: zoneId ? zoneLabel || zoneId : 'Photo point',
      });
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'GPS') {
    return [{ key: 'gps', label: ans?.textValue || 'Location captured' }];
  }

  const text = ans?.textValue ?? String(unwrapped ?? '');
  return [{ key: `val:${text}`, label: text || '(No answer)' }];
}

function buildCrosstab(
  rowQ: QuestionDef,
  colQ: QuestionDef,
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCell>>
) {
  const rowMap = new Map<string, Category>();
  const colMap = new Map<string, Category>();
  for (const c of predefinedCategories(rowQ)) rowMap.set(c.key, c);
  for (const c of predefinedCategories(colQ)) colMap.set(c.key, c);

  const pairs: Array<[Category, Category]> = [];
  for (const r of responses) {
    const answers = answersByResponse.get(String(r.id)) || {};
    const rowCats = categoriesFor(rowQ, answers[rowQ.stableId]);
    const colCats = categoriesFor(colQ, answers[colQ.stableId]);
    const rowSeen = new Set<string>();
    const colSeen = new Set<string>();
    const uniqueRows = rowCats.filter((c) => (rowSeen.has(c.key) ? false : (rowSeen.add(c.key), true)));
    const uniqueCols = colCats.filter((c) => (colSeen.has(c.key) ? false : (colSeen.add(c.key), true)));
    for (const c of uniqueRows) if (!rowMap.has(c.key)) rowMap.set(c.key, c);
    for (const c of uniqueCols) if (!colMap.has(c.key)) colMap.set(c.key, c);
    for (const rc of uniqueRows) for (const cc of uniqueCols) pairs.push([rc, cc]);
  }
  if (!rowMap.has(NA_KEY)) rowMap.set(NA_KEY, NA_CATEGORY);
  if (!colMap.has(NA_KEY)) colMap.set(NA_KEY, NA_CATEGORY);

  const rowCategories = Array.from(rowMap.values());
  const colCategories = Array.from(colMap.values());
  const counts = rowCategories.map(() => colCategories.map(() => 0));
  const rowIdx = new Map(rowCategories.map((c, i) => [c.key, i]));
  const colIdx = new Map(colCategories.map((c, i) => [c.key, i]));
  for (const [rc, cc] of pairs) {
    counts[rowIdx.get(rc.key)!][colIdx.get(cc.key)!] += 1;
  }
  const rowTotals = counts.map((row) => row.reduce((a, b) => a + b, 0));
  const colTotals = colCategories.map((_, ci) => counts.reduce((sum, row) => sum + row[ci], 0));
  const grandTotal = rowTotals.reduce((a, b) => a + b, 0);
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
  const rowPercent = counts.map((row, ri) =>
    row.map((n) => pct(n, rowTotals[ri]))
  );
  const colPercent = counts.map((row) =>
    row.map((n, ci) => pct(n, colTotals[ci]))
  );
  const totalPercent = counts.map((row) => row.map((n) => pct(n, grandTotal)));

  const questionMeta = (q: QuestionDef) => ({
    stableId: q.stableId,
    code: q.code,
    label: q.label,
    type: q.type,
  });

  return {
    rowQuestion: questionMeta(rowQ),
    colQuestion: questionMeta(colQ),
    rowCategories,
    colCategories,
    counts,
    rowTotals,
    colTotals,
    grandTotal,
    rowPercent,
    colPercent,
    totalPercent,
    totalResponses: responses.length,
  };
}

function computeDistribution(
  q: QuestionDef,
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCell>>
) {
  const map = new Map<string, Category>();
  for (const c of predefinedCategories(q)) map.set(c.key, c);
  const counts = new Map<string, number>();
  for (const r of responses) {
    const answers = answersByResponse.get(String(r.id)) || {};
    const cats = categoriesFor(q, answers[q.stableId]);
    const seen = new Set<string>();
    for (const c of cats) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      if (!map.has(c.key)) map.set(c.key, c);
      counts.set(c.key, (counts.get(c.key) || 0) + 1);
    }
  }
  if (!map.has(NA_KEY)) map.set(NA_KEY, NA_CATEGORY);
  const totalResponses = responses.length;
  const categories = Array.from(map.values()).map((c) => {
    const count = counts.get(c.key) || 0;
    return {
      ...c,
      count,
      percent: totalResponses > 0 ? Math.round((count / totalResponses) * 1000) / 10 : 0,
    };
  });
  const missing = counts.get(NA_KEY) || 0;
  return {
    question: { stableId: q.stableId, code: q.code, label: q.label, type: q.type },
    totalResponses,
    answeredResponses: Math.max(0, totalResponses - missing),
    missingResponses: missing,
    categories,
  };
}

function quotaRuleMatches(q: QuestionDef | undefined, ans: AnswerCell | undefined, rule: { value: string; operator: string }) {
  return matchesOperator(q, ans?.value, rule.operator, rule.value);
}

function computeQuota(db: AppDatabase, questionnaireId: string, definition: QuestionnaireDefinition | null, filters: DataFilters) {
  const links = db.all<{ id: string; name: string; quotas_json: string }>(
    'SELECT id, name, quotas_json FROM links WHERE questionnaire_id = ? ORDER BY created_at ASC',
    [questionnaireId]
  );
  const { responses, answersByResponse } = loadFilteredData(db, questionnaireId, definition, filters);
  const rulesOut: Array<Record<string, unknown>> = [];
  for (const link of links) {
    const rules = parseQuotaRules(link.quotas_json);
    for (const rule of rules) {
      const q = findQuestion(definition, rule.questionStableId);
      const achieved = responses.filter((r) => {
        const answers = answersByResponse.get(String(r.id)) || {};
        return quotaRuleMatches(q, answers[rule.questionStableId], rule);
      }).length;
      const target = rule.maxResponses;
      const percent = target > 0 ? Math.round((achieved / target) * 1000) / 10 : 0;
      rulesOut.push({
        id: rule.id,
        name: rule.name,
        linkId: link.id,
        linkName: link.name,
        questionStableId: rule.questionStableId,
        questionCode: q?.code || rule.questionStableId,
        questionLabel: q?.label || rule.questionStableId,
        operator: rule.operator,
        value: rule.value,
        label: q?.options?.find((o) => o.id === rule.value)?.label || rule.value,
        target,
        achieved,
        remaining: Math.max(0, target - achieved),
        percent,
        isActive: rule.isActive,
      });
    }
  }
  return { rules: rulesOut, totalResponses: responses.length };
}

function computeHeatmap(
  q: QuestionDef,
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCell>>
) {
  const pointMap = new Map<string, { x: number; y: number; zoneId?: string; zoneLabel?: string; count: number }>();
  let totalPoints = 0;
  let responseCount = 0;
  for (const r of responses) {
    const answers = answersByResponse.get(String(r.id)) || {};
    const ans = answers[q.stableId];
    if (!ans) continue;
    let value = unwrapRaw(ans.value);
    if (value && typeof value === 'object' && !Array.isArray(value) && 'points' in (value as Record<string, unknown>)) {
      value = (value as Record<string, unknown>).points;
    }
    const pts = Array.isArray(value) ? value : [];
    if (pts.length > 0) responseCount += 1;
    for (const rawPt of pts) {
      if (!rawPt || typeof rawPt !== 'object') continue;
      const pt = rawPt as Record<string, unknown>;
      const x = Number(pt.x);
      const y = Number(pt.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const rx = Math.round(x * 10000) / 10000;
      const ry = Math.round(y * 10000) / 10000;
      const zoneId = pt.zoneId ? String(pt.zoneId) : undefined;
      const zoneLabel = pt.zoneLabel ? String(pt.zoneLabel) : undefined;
      const key = `${rx}|${ry}|${zoneId || ''}`;
      const existing = pointMap.get(key);
      if (existing) existing.count += 1;
      else pointMap.set(key, { x: rx, y: ry, ...(zoneId ? { zoneId, zoneLabel } : {}), count: 1 });
      totalPoints += 1;
    }
  }
  return {
    question: { stableId: q.stableId, code: q.code, label: q.label, type: q.type },
    imageUrl: q.heatmapImageUrl || null,
    imageName: q.heatmapImageName || null,
    zones: q.heatmapZones || [],
    totalPoints,
    responseCount,
    points: Array.from(pointMap.values()),
  };
}

function csvEscape(v: unknown): string {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sendTable(
  res: import('express').Response,
  rows: Array<Array<string | number>>,
  filenameBase: string,
  format: string
) {
  if (format === 'xlsx') {
    const buf = buildSimpleXlsx(rows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xlsx"`);
    res.send(buf);
    return;
  }
  const csv = `\uFEFF${rows.map((r) => r.map(csvEscape).join(',')).join('\r\n')}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
  res.send(csv);
}

function formatLog(row: Record<string, unknown>) {
  const parse = (s: unknown) => {
    if (s === null || s === undefined) return null;
    try {
      return JSON.parse(String(s));
    } catch {
      return s;
    }
  };
  return {
    id: row.id,
    responseId: row.response_id,
    questionStableId: row.question_stable_id,
    questionCode: row.question_code,
    questionLabel: row.question_label,
    oldValue: parse(row.old_value_json),
    newValue: parse(row.new_value_json),
    oldText: row.old_text,
    newText: row.new_text,
    changedBy: row.changed_by,
    changedByName: row.changed_by_name,
    reason: row.reason,
    changedAt: row.changed_at,
    isRevert: Boolean(row.is_revert),
    revertedLogId: row.reverted_log_id,
    ...(row.response_status ? { responseStatus: row.response_status } : {}),
  };
}

export function createDataCleaningRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  const getQuestionnaireOr403 = (req: AuthedRequest, res: import('express').Response) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = getQuestionnaire(db, questionnaireId);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return null;
    }
    if (!canViewResponseData(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return null;
    }
    return q;
  };

  // ------------------------------------------------------------------
  // Response answer editing + Data Log (audit trail)
  // ------------------------------------------------------------------
  const editSchema = z.object({
    value: z.unknown().nullable().optional(),
    reason: z.string().max(500).optional().default(''),
  });

  const getResponseContext = (responseId: string) =>
    db.get<{
      id: string;
      project_id: string;
      questionnaire_id: string;
      version_id: string;
      definition_json: string;
    }>(
      `SELECT r.id, r.project_id, r.questionnaire_id, r.version_id, v.definition_json
       FROM responses r JOIN questionnaire_versions v ON v.id = r.version_id
       WHERE r.id = ?`,
      [responseId]
    );

  const applyAnswerValue = (
    responseId: string,
    questionStableId: string,
    versionId: string,
    question: QuestionDef | undefined,
    newValue: unknown
  ): { error?: string; normalized?: { valueJson: unknown; textValue: string | null; numericValue: number | null } | null } => {
    if (newValue === null || newValue === undefined) {
      return { normalized: null };
    }
    if (!question) return { error: 'Question not found in this response version' };
    const norm = normalizeAnswerForEdit(question, newValue);
    if (norm.error) return { error: norm.error };
    if (norm.isEmpty || !norm.normalized) return { normalized: null };
    return {
      normalized: {
        valueJson: norm.normalized.valueJson,
        textValue: norm.normalized.textValue,
        numericValue: norm.normalized.numericValue,
      },
    };
  };

  router.patch('/responses/:responseId/answers/:questionStableId', (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const questionStableId = String(req.params.questionStableId);
    const ctx = getResponseContext(responseId);
    if (!ctx) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }
    if (!canEditResponseData(db, ctx.project_id, req.user!)) {
      res.status(403).json({ error: 'Insufficient permissions to edit response data' });
      return;
    }
    const parsed = editSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid edit payload', details: parsed.error.flatten() });
      return;
    }
    let definition: QuestionnaireDefinition | null = null;
    try {
      definition = JSON.parse(ctx.definition_json) as QuestionnaireDefinition;
    } catch {
      definition = null;
    }
    const question = findQuestion(definition, questionStableId);
    if (!question) {
      res.status(404).json({ error: 'Question not found in this response version' });
      return;
    }

    const applied = applyAnswerValue(responseId, questionStableId, ctx.version_id, question, parsed.data.value);
    if (applied.error) {
      res.status(422).json({ error: applied.error });
      return;
    }

    const oldRow = db.get<{
      id: string;
      value_json: string;
      text_value: string | null;
      numeric_value: number | null;
      question_id: string;
    }>(
      'SELECT id, value_json, text_value, numeric_value, question_id FROM answers WHERE response_id = ? AND question_stable_id = ?',
      [responseId, questionStableId]
    );
    const qRow = db.get<{ id: string }>(
      'SELECT id FROM questions WHERE version_id = ? AND stable_id = ?',
      [ctx.version_id, questionStableId]
    );
    const questionId = qRow?.id || oldRow?.question_id;
    if (!questionId) {
      res.status(400).json({ error: 'Question definition row not found for this version' });
      return;
    }

    const now = new Date().toISOString();
    const logId = newId();
    const newOldValueJson = oldRow ? oldRow.value_json : null;
    const newValueJson = applied.normalized ? JSON.stringify(applied.normalized.valueJson) : null;
    db.transaction(() => {
      if (applied.normalized) {
        if (oldRow) {
          db.run(
            'UPDATE answers SET value_json = ?, text_value = ?, numeric_value = ? WHERE id = ?',
            [
              newValueJson,
              applied.normalized!.textValue,
              applied.normalized!.numericValue,
              oldRow.id,
            ]
          );
        } else {
          db.run(
            `INSERT INTO answers (id, response_id, question_id, question_stable_id, value_json, text_value, numeric_value)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              newId(),
              responseId,
              questionId,
              questionStableId,
              newValueJson,
              applied.normalized!.textValue,
              applied.normalized!.numericValue,
            ]
          );
        }
      } else if (oldRow) {
        db.run('DELETE FROM answers WHERE id = ?', [oldRow.id]);
      }

      db.run(
        `INSERT INTO answer_edit_logs
          (id, response_id, question_stable_id, question_code, question_label, old_value_json, new_value_json, old_text, new_text, changed_by, changed_by_name, reason, changed_at, is_revert, reverted_log_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`,
        [
          logId,
          responseId,
          questionStableId,
          question.code,
          question.label,
          newOldValueJson,
          newValueJson,
          oldRow?.text_value ?? null,
          applied.normalized?.textValue ?? null,
          req.user!.id,
          req.user!.name,
          parsed.data.reason || '',
          now,
        ]
      );
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'ANSWER_EDITED',
        entityType: 'RESPONSE',
        entityId: responseId,
        details: {
          questionStableId,
          questionCode: question.code,
          oldValue: oldRow ? oldRow.value_json : null,
          newValue: newValueJson,
          reason: parsed.data.reason || '',
        },
      });
    });

    const logRow = db.get<Record<string, unknown>>('SELECT * FROM answer_edit_logs WHERE id = ?', [logId]);
    res.json({
      responseId,
      questionStableId,
      answer: applied.normalized
        ? {
            questionStableId,
            value: applied.normalized.valueJson,
            textValue: applied.normalized.textValue,
            numericValue: applied.normalized.numericValue,
          }
        : null,
      log: logRow ? formatLog(logRow) : null,
    });
  });

  const logFilters = (req: AuthedRequest) => {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (req.query.userId) {
      where.push('l.changed_by = ?');
      params.push(String(req.query.userId));
    }
    if (req.query.questionStableId) {
      where.push('l.question_stable_id = ?');
      params.push(String(req.query.questionStableId));
    }
    if (req.query.dateFrom) {
      where.push('l.changed_at >= ?');
      params.push(String(req.query.dateFrom));
    }
    if (req.query.dateTo) {
      const to = String(req.query.dateTo);
      where.push('l.changed_at <= ?');
      params.push(to.length <= 10 ? `${to}T23:59:59.999Z` : to);
    }
    if (req.query.responseId) {
      where.push('l.response_id = ?');
      params.push(String(req.query.responseId));
    }
    return { where, params };
  };

  router.get('/responses/:responseId/edit-logs', (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const ctx = getResponseContext(responseId);
    if (!ctx) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }
    if (!canViewResponseData(getUserProjectRole(db, ctx.project_id, req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const { where, params } = logFilters(req);
    where.unshift('l.response_id = ?');
    params.unshift(responseId);
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const total = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM answer_edit_logs l ${whereClause}`,
      params
    );
    const rows = db.all<Record<string, unknown>>(
      `SELECT l.*, u.name as current_user_name
       FROM answer_edit_logs l LEFT JOIN users u ON u.id = l.changed_by
       ${whereClause}
       ORDER BY l.changed_at DESC, l.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit]
    );
    res.json({
      items: rows.map(formatLog),
      total: total?.count ?? 0,
      page,
      limit,
    });
  });

  router.post('/responses/:responseId/edit-logs/:logId/revert', (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const logId = String(req.params.logId);
    const ctx = getResponseContext(responseId);
    if (!ctx) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }
    if (!canEditResponseData(db, ctx.project_id, req.user!)) {
      res.status(403).json({ error: 'Insufficient permissions to edit response data' });
      return;
    }
    const logRow = db.get<Record<string, unknown>>(
      'SELECT * FROM answer_edit_logs WHERE id = ? AND response_id = ?',
      [logId, responseId]
    );
    if (!logRow) {
      res.status(404).json({ error: 'Data log entry not found' });
      return;
    }
    const questionStableId = String(logRow.question_stable_id);
    let definition: QuestionnaireDefinition | null = null;
    try {
      definition = JSON.parse(ctx.definition_json) as QuestionnaireDefinition;
    } catch {
      definition = null;
    }
    const question = findQuestion(definition, questionStableId);
    const oldRaw = logRow.old_value_json === null || logRow.old_value_json === undefined
      ? null
      : (() => {
          try {
            return JSON.parse(String(logRow.old_value_json));
          } catch {
            return logRow.old_value_json;
          }
        })();
    const applied = applyAnswerValue(responseId, questionStableId, ctx.version_id, question, oldRaw);
    if (applied.error) {
      res.status(422).json({ error: applied.error });
      return;
    }
    const oldRow = db.get<{
      id: string;
      value_json: string;
      text_value: string | null;
      numeric_value: number | null;
      question_id: string;
    }>(
      'SELECT id, value_json, text_value, numeric_value, question_id FROM answers WHERE response_id = ? AND question_stable_id = ?',
      [responseId, questionStableId]
    );
    const qRow = db.get<{ id: string }>(
      'SELECT id FROM questions WHERE version_id = ? AND stable_id = ?',
      [ctx.version_id, questionStableId]
    );
    const questionId = qRow?.id || oldRow?.question_id;
    if (!questionId) {
      res.status(400).json({ error: 'Question definition row not found for this version' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const now = new Date().toISOString();
    const newLogId = newId();
    const newValueJson = applied.normalized ? JSON.stringify(applied.normalized.valueJson) : null;

    db.transaction(() => {
      if (applied.normalized) {
        if (oldRow) {
          db.run(
            'UPDATE answers SET value_json = ?, text_value = ?, numeric_value = ? WHERE id = ?',
            [newValueJson, applied.normalized!.textValue, applied.normalized!.numericValue, oldRow.id]
          );
        } else {
          db.run(
            `INSERT INTO answers (id, response_id, question_id, question_stable_id, value_json, text_value, numeric_value)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              newId(),
              responseId,
              questionId,
              questionStableId,
              newValueJson,
              applied.normalized!.textValue,
              applied.normalized!.numericValue,
            ]
          );
        }
      } else if (oldRow) {
        db.run('DELETE FROM answers WHERE id = ?', [oldRow.id]);
      }
      db.run(
        `INSERT INTO answer_edit_logs
          (id, response_id, question_stable_id, question_code, question_label, old_value_json, new_value_json, old_text, new_text, changed_by, changed_by_name, reason, changed_at, is_revert, reverted_log_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          newLogId,
          responseId,
          questionStableId,
          question?.code || logRow.question_code || questionStableId,
          question?.label || logRow.question_label || questionStableId,
          oldRow ? oldRow.value_json : null,
          newValueJson,
          oldRow?.text_value ?? null,
          applied.normalized?.textValue ?? null,
          req.user!.id,
          req.user!.name,
          reason || `Reverted edit ${logId}`,
          now,
          logId,
        ]
      );
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'ANSWER_EDIT_REVERTED',
        entityType: 'RESPONSE',
        entityId: responseId,
        details: { questionStableId, revertedLogId: logId, newLogId },
      });
    });

    const newLogRow = db.get<Record<string, unknown>>('SELECT * FROM answer_edit_logs WHERE id = ?', [newLogId]);
    res.json({
      responseId,
      questionStableId,
      answer: applied.normalized
        ? {
            questionStableId,
            value: applied.normalized.valueJson,
            textValue: applied.normalized.textValue,
            numericValue: applied.normalized.numericValue,
          }
        : null,
      log: newLogRow ? formatLog(newLogRow) : null,
    });
  });

  // Questionnaire-wide Data Log view for data cleaners
  router.get('/questionnaires/:questionnaireId/edit-logs', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const { where, params } = logFilters(req);
    where.unshift('r.questionnaire_id = ?');
    params.unshift(q.id);
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const total = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM answer_edit_logs l JOIN responses r ON r.id = l.response_id ${whereClause}`,
      params
    );
    const rows = db.all<Record<string, unknown>>(
      `SELECT l.*, r.status as response_status
       FROM answer_edit_logs l JOIN responses r ON r.id = l.response_id
       ${whereClause}
       ORDER BY l.changed_at DESC, l.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit]
    );
    const actors = db.all<{ changed_by: string; changed_by_name: string }>(
      `SELECT DISTINCT l.changed_by, l.changed_by_name
       FROM answer_edit_logs l JOIN responses r ON r.id = l.response_id
       WHERE r.questionnaire_id = ? AND l.changed_by IS NOT NULL`,
      [q.id]
    );
    const questions = db.all<{ question_stable_id: string; question_code: string; question_label: string }>(
      `SELECT DISTINCT l.question_stable_id, l.question_code, l.question_label
       FROM answer_edit_logs l JOIN responses r ON r.id = l.response_id
       WHERE r.questionnaire_id = ?`,
      [q.id]
    );
    res.json({
      items: rows.map(formatLog),
      total: total?.count ?? 0,
      page,
      limit,
      actors: actors.map((a) => ({ userId: a.changed_by, name: a.changed_by_name })),
      questions: questions.map((qrow) => ({
        stableId: qrow.question_stable_id,
        code: qrow.question_code,
        label: qrow.question_label,
      })),
    });
  });

  // ------------------------------------------------------------------
  // Saved multi-dimensional cross-table / breakdown tables
  // ------------------------------------------------------------------
  const tableListPaths = [
    '/questionnaires/:questionnaireId/data/tables',
    '/questionnaires/:questionnaireId/tables',
  ];
  const tableItemPaths = ['/data/tables/:tableId', '/analysis-tables/:tableId'];

  router.get(tableListPaths, (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const kindParam = req.query.kind ? String(req.query.kind).toUpperCase() : '';
    const rows = db.all<AnalysisTableRow>(
      `SELECT t.*, u.name as created_by_name
       FROM analysis_tables t LEFT JOIN users u ON u.id = t.created_by
       WHERE t.questionnaire_id = ?
       ORDER BY t.created_at ASC, t.id ASC`,
      [q.id]
    );
    res.json({
      items: rows
        .filter((r) => !kindParam || r.kind === kindParam)
        .map(formatAnalysisTable),
    });
  });

  router.post(tableListPaths, (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    if (!canEditProject(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to modify analysis tables' });
      return;
    }
    const definition = latestDefinition(db, q.id);
    if (!definition) {
      res.status(404).json({ error: 'No questionnaire version found' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const kind = String(body.kind || 'CROSSTAB').toUpperCase() === 'BREAKDOWN'
      ? 'BREAKDOWN'
      : 'CROSSTAB';
    const rawConfig = parseTableConfig(body.config ?? body);
    if (body.rowQuestions !== undefined && rawConfig.rowQuestions === undefined) {
      rawConfig.rowQuestions = body.rowQuestions;
    }
    if (body.colQuestions !== undefined && rawConfig.colQuestions === undefined) {
      rawConfig.colQuestions = body.colQuestions;
    }
    if (body.questionStableId !== undefined && rawConfig.questionStableId === undefined) {
      rawConfig.questionStableId = body.questionStableId;
    }
    if (body.splitBy !== undefined && rawConfig.splitBy === undefined) {
      rawConfig.splitBy = body.splitBy;
    }
    const validated = validateTableConfig(definition, kind, rawConfig);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const countRow = db.get<{ count: number }>(
      'SELECT COUNT(*) as count FROM analysis_tables WHERE questionnaire_id = ? AND kind = ?',
      [q.id, kind]
    );
    const defaultName =
      kind === 'CROSSTAB' ? `Cross-table ${(countRow?.count ?? 0) + 1}` : `Breakdown ${(countRow?.count ?? 0) + 1}`;
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 160) : defaultName;
    const id = newId();
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO analysis_tables (id, questionnaire_id, kind, name, config_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, q.id, kind, name, JSON.stringify(validated.config), req.user!.id, now, now]
    );
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'ANALYSIS_TABLE_CREATED',
      entityType: 'ANALYSIS_TABLE',
      entityId: id,
      details: { questionnaireId: q.id, kind, name },
    });
    const row = db.get<AnalysisTableRow>(
      `SELECT t.*, u.name as created_by_name
       FROM analysis_tables t LEFT JOIN users u ON u.id = t.created_by
       WHERE t.id = ?`,
      [id]
    );
    res.status(201).json({ table: row ? formatAnalysisTable(row) : null });
  });

  router.patch(tableItemPaths, (req: AuthedRequest, res) => {
    const tableId = String(req.params.tableId);
    const row = db.get<AnalysisTableRow>(
      'SELECT * FROM analysis_tables WHERE id = ?',
      [tableId]
    );
    if (!row) {
      res.status(404).json({ error: 'Analysis table not found' });
      return;
    }
    const questionnaire = getQuestionnaire(db, row.questionnaire_id);
    if (!questionnaire) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, questionnaire.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to modify analysis tables' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const definition = latestDefinition(db, questionnaire.id);
    if (!definition) {
      res.status(404).json({ error: 'No questionnaire version found' });
      return;
    }
    const existingConfig = parseTableConfig(row.config_json);
    const incoming = parseTableConfig(body.config ?? body);
    const mergedConfig = {
      ...existingConfig,
      ...incoming,
      ...(body.rowQuestions !== undefined ? { rowQuestions: body.rowQuestions } : {}),
      ...(body.colQuestions !== undefined ? { colQuestions: body.colQuestions } : {}),
      ...(body.questionStableId !== undefined ? { questionStableId: body.questionStableId } : {}),
      ...(body.splitBy !== undefined ? { splitBy: body.splitBy } : {}),
    };
    const validated = validateTableConfig(
      definition,
      row.kind,
      incoming.rowQuestions !== undefined || body.rowQuestions !== undefined || incoming.colQuestions !== undefined || body.colQuestions !== undefined
        ? mergedConfig
        : {
            ...existingConfig,
            ...(incoming.questionStableId !== undefined || body.questionStableId !== undefined
              ? { questionStableId: incoming.questionStableId ?? body.questionStableId }
              : {}),
            ...(incoming.splitBy !== undefined || body.splitBy !== undefined
              ? { splitBy: incoming.splitBy ?? body.splitBy }
              : {}),
          }
    );
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 160)
        : row.name;
    db.run(
      'UPDATE analysis_tables SET name = ?, config_json = ?, updated_at = ? WHERE id = ?',
      [name, JSON.stringify(validated.config), new Date().toISOString(), tableId]
    );
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'ANALYSIS_TABLE_UPDATED',
      entityType: 'ANALYSIS_TABLE',
      entityId: tableId,
      details: { questionnaireId: questionnaire.id, name },
    });
    const updated = db.get<AnalysisTableRow>(
      `SELECT t.*, u.name as created_by_name
       FROM analysis_tables t LEFT JOIN users u ON u.id = t.created_by
       WHERE t.id = ?`,
      [tableId]
    );
    res.json({ table: updated ? formatAnalysisTable(updated) : null });
  });

  router.post(
    ['/data/tables/:tableId/duplicate', '/analysis-tables/:tableId/duplicate'],
    (req: AuthedRequest, res) => {
      const tableId = String(req.params.tableId);
      const row = db.get<AnalysisTableRow>('SELECT * FROM analysis_tables WHERE id = ?', [tableId]);
      if (!row) {
        res.status(404).json({ error: 'Analysis table not found' });
        return;
      }
      const questionnaire = getQuestionnaire(db, row.questionnaire_id);
      if (!questionnaire) {
        res.status(404).json({ error: 'Questionnaire not found' });
        return;
      }
      if (!canEditProject(getUserProjectRole(db, questionnaire.project_id, req.user!))) {
        res.status(403).json({ error: 'Insufficient permissions to duplicate analysis tables' });
        return;
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const newIdValue = newId();
      const now = new Date().toISOString();
      const name =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 160)
          : `${row.name} (copy)`;
      db.run(
        `INSERT INTO analysis_tables (id, questionnaire_id, kind, name, config_json, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [newIdValue, row.questionnaire_id, row.kind, name, row.config_json, req.user!.id, now, now]
      );
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'ANALYSIS_TABLE_DUPLICATED',
        entityType: 'ANALYSIS_TABLE',
        entityId: newIdValue,
        details: { questionnaireId: row.questionnaire_id, sourceTableId: tableId, name },
      });
      const created = db.get<AnalysisTableRow>(
        `SELECT t.*, u.name as created_by_name
         FROM analysis_tables t LEFT JOIN users u ON u.id = t.created_by
         WHERE t.id = ?`,
        [newIdValue]
      );
      res.status(201).json({ table: created ? formatAnalysisTable(created) : null });
    }
  );

  router.delete(tableItemPaths, (req: AuthedRequest, res) => {
    const tableId = String(req.params.tableId);
    const row = db.get<AnalysisTableRow>('SELECT * FROM analysis_tables WHERE id = ?', [tableId]);
    if (!row) {
      res.status(404).json({ error: 'Analysis table not found' });
      return;
    }
    const questionnaire = getQuestionnaire(db, row.questionnaire_id);
    if (!questionnaire) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, questionnaire.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to delete analysis tables' });
      return;
    }
    db.run('DELETE FROM analysis_tables WHERE id = ?', [tableId]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'ANALYSIS_TABLE_DELETED',
      entityType: 'ANALYSIS_TABLE',
      entityId: tableId,
      details: { questionnaireId: row.questionnaire_id, name: row.name },
    });
    res.status(204).send();
  });

  // ------------------------------------------------------------------
  // Online Data Cleaning outputs
  // ------------------------------------------------------------------
  const resolveCrosstabQuestions = (
    req: AuthedRequest,
    definition: QuestionnaireDefinition,
    questionnaireId: string
  ): { ok: true; rowQs: QuestionDef[]; colQs: QuestionDef[] } | { ok: false; error: string } => {
    let rowIds = parseMultiQuery(req.query.rows ?? req.query.row);
    let colIds = parseMultiQuery(req.query.cols ?? req.query.col);
    const tableId = req.query.tableId ? String(req.query.tableId) : '';
    if (tableId && (rowIds.length === 0 || colIds.length === 0)) {
      const table = db.get<AnalysisTableRow>(
        'SELECT * FROM analysis_tables WHERE id = ? AND questionnaire_id = ?',
        [tableId, questionnaireId]
      );
      if (table && table.kind === 'CROSSTAB') {
        const cfg = parseTableConfig(table.config_json);
        if (rowIds.length === 0 && Array.isArray(cfg.rowQuestions)) {
          rowIds = cfg.rowQuestions.map(String);
        }
        if (colIds.length === 0 && Array.isArray(cfg.colQuestions)) {
          colIds = cfg.colQuestions.map(String);
        }
      }
    }
    if (rowIds.length === 0 || colIds.length === 0) {
      return { ok: false, error: 'row and col question parameters are required' };
    }
    const rowQs: QuestionDef[] = [];
    for (const id of rowIds) {
      const q = findQuestion(definition, id);
      if (!q) return { ok: false, error: `Row question not found: ${id}` };
      rowQs.push(q);
    }
    const colQs: QuestionDef[] = [];
    for (const id of colIds) {
      const q = findQuestion(definition, id);
      if (!q) return { ok: false, error: `Column question not found: ${id}` };
      colQs.push(q);
    }
    return { ok: true, rowQs, colQs };
  };

  router.get('/questionnaires/:questionnaireId/data/crosstab', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const definition = latestDefinition(db, q.id, req.query.versionId ? String(req.query.versionId) : undefined);
    if (!definition) {
      res.status(404).json({ error: 'No questionnaire version found' });
      return;
    }
    const resolved = resolveCrosstabQuestions(req, definition, q.id);
    if (!resolved.ok) {
      res.status(400).json({ error: resolved.error });
      return;
    }
    const filters = parseFilters(req.query as Record<string, unknown>);
    const { responses, answersByResponse } = loadFilteredData(db, q.id, definition, filters);
    res.json({
      ...buildMultiCrosstab(resolved.rowQs, resolved.colQs, responses, answersByResponse),
      filters,
    });
  });

  router.get('/questionnaires/:questionnaireId/data/breakdown', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const definition = latestDefinition(db, q.id, req.query.versionId ? String(req.query.versionId) : undefined);
    if (!definition) {
      res.status(404).json({ error: 'No questionnaire version found' });
      return;
    }
    const questionId = String(req.query.question || '');
    let splitIds = parseMultiQuery(
      req.query.by ?? req.query.splitBy ?? req.query.byQuestions
    );
    const tableId = req.query.tableId ? String(req.query.tableId) : '';
    let targetQuestionId = questionId;
    if (tableId) {
      const table = db.get<AnalysisTableRow>(
        'SELECT * FROM analysis_tables WHERE id = ? AND questionnaire_id = ?',
        [tableId, q.id]
      );
      if (table && table.kind === 'BREAKDOWN') {
        const cfg = parseTableConfig(table.config_json);
        if (!targetQuestionId && typeof cfg.questionStableId === 'string') {
          targetQuestionId = cfg.questionStableId;
        }
        if (splitIds.length === 0 && Array.isArray(cfg.splitBy)) {
          splitIds = cfg.splitBy.map(String);
        }
      }
    }
    const questionQ = findQuestion(definition, targetQuestionId);
    if (!questionQ) {
      res.status(400).json({ error: 'question parameter is required' });
      return;
    }
    const splitQs: QuestionDef[] = [];
    for (const id of splitIds) {
      const byQ = findQuestion(definition, id);
      if (!byQ) {
        res.status(400).json({ error: `by question not found: ${id}` });
        return;
      }
      splitQs.push(byQ);
    }
    const filters = parseFilters(req.query as Record<string, unknown>);
    const { responses, answersByResponse } = loadFilteredData(db, q.id, definition, filters);
    res.json({
      ...buildMultiBreakdown(questionQ, splitQs, responses, answersByResponse),
      filters,
    });
  });

  router.get('/questionnaires/:questionnaireId/data/quota', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const definition = latestDefinition(db, q.id, req.query.versionId ? String(req.query.versionId) : undefined);
    const filters = parseFilters(req.query as Record<string, unknown>);
    const quota = computeQuota(db, q.id, definition, filters);
    const { responses, answersByResponse } = loadFilteredData(db, q.id, definition, filters);
    const links = db.all<{
      id: string;
      name: string;
      quota_config_json: string;
    }>('SELECT id, name, quota_config_json FROM links WHERE questionnaire_id = ? ORDER BY created_at ASC', [
      q.id,
    ]);
    const quotaConfigs: Array<Record<string, unknown>> = [];
    const quotaCells: Array<Record<string, unknown>> = [];
    let topUnique = 0;
    for (const link of links) {
      const rawConfig = parseQuotaConfig(link.quota_config_json);
      if (rawConfig.dimensions.length === 0) continue;
      const config = normalizeQuotaConfig(definition, rawConfig);
      if (config.dimensions.length === 0) continue;
      const summary = computeQuotaConfigSummary(config, definition, responses, answersByResponse);
      quotaConfigs.push({
        linkId: link.id,
        linkName: link.name,
        ...summary,
      });
      if (quotaConfigs.length === 1) topUnique = summary.uniqueRespondents;
      for (const cell of summary.cells) {
        quotaCells.push({
          ...cell,
          linkId: link.id,
          linkName: link.name,
        });
      }
    }
    let distribution = null;
    let crosstab = null;
    if (req.query.question) {
      const questionQ = findQuestion(definition, String(req.query.question));
      if (!questionQ) {
        res.status(400).json({ error: 'question not found' });
        return;
      }
      distribution = computeDistribution(questionQ, responses, answersByResponse);
      if (req.query.by) {
        const byQ = findQuestion(definition, String(req.query.by));
        if (byQ) crosstab = buildCrosstab(questionQ, byQ, responses, answersByResponse);
      }
    }
    res.json({
      ...quota,
      quotaConfigs,
      cells: quotaCells,
      uniqueRespondents: quotaConfigs.length > 1 ? responses.length : topUnique,
      distribution,
      crosstab,
      filters,
    });
  });

  router.get('/questionnaires/:questionnaireId/data/heatmap', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const definition = latestDefinition(db, q.id, req.query.versionId ? String(req.query.versionId) : undefined);
    const questionQ = findQuestion(definition, String(req.query.question || ''));
    if (!questionQ) {
      res.status(400).json({ error: 'question parameter is required' });
      return;
    }
    if (questionQ.type !== 'PHOTO_HEATMAP') {
      res.status(400).json({ error: 'Selected question is not a PHOTO_HEATMAP question' });
      return;
    }
    const filters = parseFilters(req.query as Record<string, unknown>);
    const { responses, answersByResponse } = loadFilteredData(db, q.id, definition, filters);
    res.json({ ...computeHeatmap(questionQ, responses, answersByResponse), filters });
  });

  router.get('/questionnaires/:questionnaireId/data/export', (req: AuthedRequest, res) => {
    const q = getQuestionnaireOr403(req, res);
    if (!q) return;
    const view = String(req.query.view || 'crosstab');
    const format = String(req.query.format || 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
    const definition = latestDefinition(db, q.id, req.query.versionId ? String(req.query.versionId) : undefined);
    if (!definition) {
      res.status(404).json({ error: 'No questionnaire version found' });
      return;
    }
    const filters = parseFilters(req.query as Record<string, unknown>);
    const { responses, answersByResponse } = loadFilteredData(db, q.id, definition, filters);
    const rows: Array<Array<string | number>> = [];
    const safeTitle = q.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'survey';

    if (view === 'crosstab') {
      const rowQ = findQuestion(definition, String(req.query.row || ''));
      const colQ = findQuestion(definition, String(req.query.col || ''));
      if (!rowQ || !colQ) {
        res.status(400).json({ error: 'row and col question parameters are required' });
        return;
      }
      const cross = buildCrosstab(rowQ, colQ, responses, answersByResponse);
      rows.push([`${rowQ.code} \\ ${colQ.code}`, ...cross.colCategories.map((c) => c.label), 'Total']);
      cross.rowCategories.forEach((rc, ri) => {
        rows.push([rc.label, ...cross.counts[ri], cross.rowTotals[ri]]);
      });
      rows.push(['Total', ...cross.colTotals, cross.grandTotal]);
      rows.push([]);
      rows.push(['Row %', ...cross.colCategories.map((c) => c.label), 'Total']);
      cross.rowCategories.forEach((rc, ri) => {
        rows.push([rc.label, ...cross.rowPercent[ri], cross.rowTotals[ri] > 0 ? 100 : 0]);
      });
      rows.push([]);
      rows.push(['Column %', ...cross.colCategories.map((c) => c.label), 'Total']);
      cross.rowCategories.forEach((rc, ri) => {
        rows.push([rc.label, ...cross.colPercent[ri], 0]);
      });
      sendTable(res, rows, `${safeTitle}-crosstab`, format);
      return;
    }

    if (view === 'breakdown') {
      const questionQ = findQuestion(definition, String(req.query.question || ''));
      if (!questionQ) {
        res.status(400).json({ error: 'question parameter is required' });
        return;
      }
      const dist = computeDistribution(questionQ, responses, answersByResponse);
      rows.push([`${questionQ.code}: ${questionQ.label}`]);
      rows.push(['Answer', 'Count', 'Percent']);
      for (const c of dist.categories) rows.push([c.label, c.count, c.percent]);
      rows.push(['Total responses', dist.totalResponses]);
      if (req.query.by) {
        const byQ = findQuestion(definition, String(req.query.by));
        if (byQ) {
          const cross = buildCrosstab(questionQ, byQ, responses, answersByResponse);
          cross.colCategories.forEach((col, ci) => {
            rows.push([]);
            rows.push([`Split by ${byQ.code}: ${col.label} (n=${cross.colTotals[ci]})`]);
            rows.push(['Answer', 'Count', 'Percent']);
            cross.rowCategories.forEach((rc, ri) => {
              const count = cross.counts[ri][ci];
              rows.push([
                rc.label,
                count,
                cross.colTotals[ci] > 0 ? Math.round((count / cross.colTotals[ci]) * 1000) / 10 : 0,
              ]);
            });
          });
        }
      }
      sendTable(res, rows, `${safeTitle}-breakdown`, format);
      return;
    }

    if (view === 'quota') {
      const quota = computeQuota(db, q.id, definition, filters);
      rows.push(['Quota', 'Link', 'Question', 'Condition', 'Target', 'Achieved', 'Remaining', 'Percent']);
      for (const r of quota.rules) {
        rows.push([
          String(r.name),
          String(r.linkName),
          `${r.questionCode}: ${r.questionLabel}`,
          `${r.operator} ${r.label}`,
          Number(r.target),
          Number(r.achieved),
          Number(r.remaining),
          Number(r.percent),
        ]);
      }
      sendTable(res, rows, `${safeTitle}-quota`, format);
      return;
    }

    if (view === 'heatmap') {
      const questionQ = findQuestion(definition, String(req.query.question || ''));
      if (!questionQ || questionQ.type !== 'PHOTO_HEATMAP') {
        res.status(400).json({ error: 'question parameter must be a PHOTO_HEATMAP question' });
        return;
      }
      const heat = computeHeatmap(questionQ, responses, answersByResponse);
      rows.push(['X', 'Y', 'Zone', 'Count']);
      for (const p of heat.points) rows.push([p.x, p.y, p.zoneLabel || '', p.count]);
      rows.push([]);
      rows.push(['Total points', heat.totalPoints, 'Responses with points', heat.responseCount]);
      sendTable(res, rows, `${safeTitle}-heatmap`, format);
      return;
    }

    res.status(400).json({ error: 'Unsupported data export view' });
  });

  return router;
}
