'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Download,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { MultiBreakdownWorkspace } from '@/components/MultiBreakdownWorkspace';
import { MultiCrosstabWorkspace } from '@/components/MultiCrosstabWorkspace';
import { API_BASE, apiFetch, getStoredToken } from '@/lib/api';
import {
  AnswerEditLog,
  QuestionDef,
  QuestionnaireDefinition,
  QuestionnaireVersion,
} from '@/lib/types';

interface Category {
  key: string;
  label: string;
  code?: number | string;
  count?: number;
  percent?: number;
}

interface CrosstabData {
  rowQuestion: { stableId: string; code: string; label: string; type: string };
  colQuestion: { stableId: string; code: string; label: string; type: string };
  rowCategories: Category[];
  colCategories: Category[];
  counts: number[][];
  rowTotals: number[];
  colTotals: number[];
  grandTotal: number;
  rowPercent: number[][];
  colPercent: number[][];
  totalPercent: number[][];
  totalResponses: number;
}

interface BreakdownData {
  question: { stableId: string; code: string; label: string; type: string };
  totalResponses: number;
  answeredResponses: number;
  missingResponses: number;
  categories: Category[];
  splits: Array<{
    category: Category;
    count: number;
    distribution: Array<Category & { count: number; percent: number }>;
  }>;
  byQuestion: { stableId: string; code: string; label: string; type: string } | null;
}

interface QuotaData {
  totalResponses: number;
  quotaConfigs?: Array<{
    linkId: string;
    linkName: string;
    dimensions: Array<{
      questionStableId: string;
      questionCode?: string;
      questionLabel?: string;
      isMultipleAnswer?: boolean;
    }>;
    cells: Array<{
      id: string;
      label: string;
      target: number;
      completed: number;
      remaining: number;
      percent: number;
      isFull: boolean;
    }>;
    uniqueRespondents: number;
    totalCompleted: number;
    totalTarget: number;
  }>;
  rules: Array<{
    id: string;
    name: string;
    linkName: string;
    questionStableId: string;
    questionCode: string;
    questionLabel: string;
    operator: string;
    value: string;
    label: string;
    target: number;
    achieved: number;
    remaining: number;
    percent: number;
    isActive: boolean;
  }>;
  distribution: BreakdownData | null;
  crosstab: CrosstabData | null;
}

interface HeatmapData {
  question: { stableId: string; code: string; label: string; type: string };
  imageUrl: string | null;
  imageName: string | null;
  zones: Array<{ id: string; label: string; x: number; y: number; width: number; height: number }>;
  totalPoints: number;
  responseCount: number;
  points: Array<{ x: number; y: number; zoneId?: string; zoneLabel?: string; count: number }>;
}

interface EditLogsResponse {
  items: AnswerEditLog[];
  total: number;
  page: number;
  limit: number;
  actors: Array<{ userId: string; name: string }>;
  questions: Array<{ stableId: string; code: string; label: string }>;
}

type DataView = 'crosstab' | 'breakdown' | 'quota' | 'log' | 'heatmap';

const OPERATORS: Array<{ value: string; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'not_equals', label: 'not equals', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'not_contains', label: 'not contains', needsValue: true },
  { value: 'greater_than', label: '>', needsValue: true },
  { value: 'greater_or_equal', label: '>=', needsValue: true },
  { value: 'less_than', label: '<', needsValue: true },
  { value: 'less_or_equal', label: '<=', needsValue: true },
  { value: 'is_empty', label: 'is empty', needsValue: false },
  { value: 'is_not_empty', label: 'is not empty', needsValue: false },
];

function flattenQuestions(def: QuestionnaireDefinition | null): QuestionDef[] {
  if (!def) return [];
  return def.sections.flatMap((s) => s.questions).filter((q) => q.type !== 'NOTE');
}

function qLabel(q: QuestionDef): string {
  return `${q.code} — ${q.label}`;
}

function resolveMediaSrc(url: string): string {
  if (url.startsWith('http') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
  return `${origin}${url}`;
}

function formatLogValue(value: unknown, text: string | null): string {
  if (value === null || value === undefined) return '(empty)';
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.special === 'string') {
      return typeof obj.label === 'string' ? obj.label : obj.special;
    }
  }
  if (text) return text;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

export default function DataCleaningPage() {
  const params = useParams<{ questionnaireId: string }>();
  const questionnaireId = params.questionnaireId;

  const [title, setTitle] = useState('');
  const [definition, setDefinition] = useState<QuestionnaireDefinition | null>(null);
  const [versions, setVersions] = useState<QuestionnaireVersion[]>([]);
  const [canEditData, setCanEditData] = useState(false);
  const [canEditAnalysis, setCanEditAnalysis] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tab, setTab] = useState<DataView>('crosstab');
  const [refreshTick, setRefreshTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  // Filters
  const [status, setStatus] = useState('');
  const [versionId, setVersionId] = useState('');
  const [mode, setMode] = useState('PRODUCTION');
  const [flagged, setFlagged] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [questionFilters, setQuestionFilters] = useState<
    Array<{ questionStableId: string; operator: string; value: string }>
  >([]);

  // Views
  const [crosstabRow, setCrosstabRow] = useState('');
  const [crosstabCol, setCrosstabCol] = useState('');
  const [measure, setMeasure] = useState<'count' | 'row' | 'col' | 'total'>('count');
  const [crosstab, setCrosstab] = useState<CrosstabData | null>(null);

  const [breakdownQ, setBreakdownQ] = useState('');
  const [breakdownBy, setBreakdownBy] = useState('');
  const [breakdown, setBreakdown] = useState<BreakdownData | null>(null);

  const [quotaQ, setQuotaQ] = useState('');
  const [quotaBy, setQuotaBy] = useState('');
  const [quota, setQuota] = useState<QuotaData | null>(null);

  const [heatQ, setHeatQ] = useState('');
  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null);

  // Data Log
  const [logUserId, setLogUserId] = useState('');
  const [logQuestion, setLogQuestion] = useState('');
  const [logFrom, setLogFrom] = useState('');
  const [logTo, setLogTo] = useState('');
  const [logPage, setLogPage] = useState(1);
  const [logs, setLogs] = useState<EditLogsResponse | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);

  const questions = useMemo(() => flattenQuestions(definition), [definition]);
  const heatmapQuestions = useMemo(
    () => questions.filter((q) => q.type === 'PHOTO_HEATMAP'),
    [questions]
  );

  // Load questionnaire + definition
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await apiFetch<{
          questionnaire: { id: string; title: string };
          versions: QuestionnaireVersion[];
          canEditData?: boolean;
          myRole?: string;
        }>(`/questionnaires/${questionnaireId}`);
        if (cancelled) return;
        setTitle(res.questionnaire.title);
        setVersions(res.versions || []);
        setCanEditData(Boolean(res.canEditData));
        setCanEditAnalysis(res.myRole === 'PROJECT_MANAGER' || res.myRole === 'SUPER_ADMIN');
        const draft = res.versions.find((v) => v.status === 'DRAFT');
        const latest = draft || res.versions[0];
        const def = latest?.definition || null;
        setDefinition(def);
        const qs = flattenQuestions(def);
        const choiceQs = qs.filter((q) =>
          ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'DROPDOWN', 'YES_NO', 'RATING'].includes(q.type)
        );
        const startQs = choiceQs.length >= 2 ? choiceQs : qs;
        if (startQs[0]) {
          setCrosstabRow(startQs[0].stableId);
          setBreakdownQ(startQs[0].stableId);
          setQuotaQ(startQs[0].stableId);
        }
        if (startQs[1]) {
          setCrosstabCol(startQs[1].stableId);
          setBreakdownBy(startQs[1].stableId);
        }
        const heat = qs.find((q) => q.type === 'PHOTO_HEATMAP');
        if (heat) setHeatQ(heat.stableId);
        setLoaded(true);
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError((err as { message?: string }).message || 'Failed to load questionnaire');
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [questionnaireId]);

  const buildFilterParams = useCallback(() => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (versionId) qs.set('versionId', versionId);
    if (mode && mode !== 'PRODUCTION') qs.set('mode', mode);
    if (flagged) qs.set('flagged', flagged);
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    const activeFilters = questionFilters
      .filter((f) => f.questionStableId && f.operator)
      .map((f) => ({
        questionStableId: f.questionStableId,
        operator: f.operator,
        value: f.value,
      }));
    if (activeFilters.length > 0) qs.set('questionFilters', JSON.stringify(activeFilters));
    return qs;
  }, [status, versionId, mode, flagged, dateFrom, dateTo, questionFilters]);

  // Load current view data
  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const base = buildFilterParams();
        if (tab === 'crosstab') {
          if (!crosstabRow || !crosstabCol) {
            setCrosstab(null);
            return;
          }
          base.set('row', crosstabRow);
          base.set('col', crosstabCol);
          const res = await apiFetch<CrosstabData>(
            `/questionnaires/${questionnaireId}/data/crosstab?${base.toString()}`
          );
          if (!cancelled) setCrosstab(res);
        } else if (tab === 'breakdown') {
          if (!breakdownQ) {
            setBreakdown(null);
            return;
          }
          base.set('question', breakdownQ);
          if (breakdownBy) base.set('by', breakdownBy);
          const res = await apiFetch<BreakdownData>(
            `/questionnaires/${questionnaireId}/data/breakdown?${base.toString()}`
          );
          if (!cancelled) setBreakdown(res);
        } else if (tab === 'quota') {
          if (quotaQ) base.set('question', quotaQ);
          if (quotaQ && quotaBy) base.set('by', quotaBy);
          const res = await apiFetch<QuotaData>(
            `/questionnaires/${questionnaireId}/data/quota?${base.toString()}`
          );
          if (!cancelled) setQuota(res);
        } else if (tab === 'heatmap') {
          if (!heatQ) {
            setHeatmap(null);
            return;
          }
          base.set('question', heatQ);
          const res = await apiFetch<HeatmapData>(
            `/questionnaires/${questionnaireId}/data/heatmap?${base.toString()}`
          );
          if (!cancelled) setHeatmap(res);
        } else if (tab === 'log') {
          const logParams = new URLSearchParams({
            page: String(logPage),
            limit: '50',
          });
          if (logUserId) logParams.set('userId', logUserId);
          if (logQuestion) logParams.set('questionStableId', logQuestion);
          if (logFrom) logParams.set('dateFrom', logFrom);
          if (logTo) logParams.set('dateTo', logTo);
          const res = await apiFetch<EditLogsResponse>(
            `/questionnaires/${questionnaireId}/edit-logs?${logParams.toString()}`
          );
          if (!cancelled) setLogs(res);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError((err as { message?: string }).message || 'Failed to load data');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    loaded,
    tab,
    refreshTick,
    questionnaireId,
    buildFilterParams,
    crosstabRow,
    crosstabCol,
    breakdownQ,
    breakdownBy,
    quotaQ,
    quotaBy,
    heatQ,
    logUserId,
    logQuestion,
    logFrom,
    logTo,
    logPage,
  ]);

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (tab === 'log') return;
    setDownloading(format);
    setError(null);
    try {
      const qs = buildFilterParams();
      qs.set('format', format);
      qs.set('view', tab);
      if (tab === 'crosstab') {
        qs.set('row', crosstabRow);
        qs.set('col', crosstabCol);
      } else if (tab === 'breakdown') {
        qs.set('question', breakdownQ);
        if (breakdownBy) qs.set('by', breakdownBy);
      } else if (tab === 'quota') {
        if (quotaQ) qs.set('question', quotaQ);
      } else if (tab === 'heatmap') {
        qs.set('question', heatQ);
      }
      const token = getStoredToken();
      const res = await fetch(
        `${API_BASE}/questionnaires/${questionnaireId}/data/export?${qs.toString()}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `data-${tab}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Export failed');
    } finally {
      setDownloading(null);
    }
  };

  const handleRevertLog = async (log: AnswerEditLog) => {
    const reason = window.prompt('Reason for reverting this change (optional):', '') ?? null;
    if (reason === null) return;
    setRevertingId(log.id);
    setError(null);
    try {
      await apiFetch(`/responses/${log.responseId}/edit-logs/${log.id}/revert`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setRefreshTick((n) => n + 1);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to revert change');
    } finally {
      setRevertingId(null);
    }
  };

  const clearFilters = () => {
    setStatus('');
    setVersionId('');
    setMode('PRODUCTION');
    setFlagged('');
    setDateFrom('');
    setDateTo('');
    setQuestionFilters([]);
  };

  const crosstabCell = (ri: number, ci: number): number => {
    if (!crosstab) return 0;
    if (measure === 'row') return crosstab.rowPercent[ri]?.[ci] ?? 0;
    if (measure === 'col') return crosstab.colPercent[ri]?.[ci] ?? 0;
    if (measure === 'total') return crosstab.totalPercent[ri]?.[ci] ?? 0;
    return crosstab.counts[ri]?.[ci] ?? 0;
  };

  const tabs: Array<{ id: DataView; label: string; icon: React.ReactNode }> = [
    { id: 'crosstab', label: 'Cross-table', icon: <Table2 className="h-3.5 w-3.5" /> },
    { id: 'breakdown', label: 'Breakdown by Question', icon: <BarChart3 className="h-3.5 w-3.5" /> },
    { id: 'quota', label: 'Quota Progress', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'heatmap', label: 'Photo Heatmap', icon: <ImageIcon className="h-3.5 w-3.5" /> },
    { id: 'log', label: 'Data Log', icon: <History className="h-3.5 w-3.5" /> },
  ];

  const selectCls =
    'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700';

  return (
    <AppShell>
      {!loaded && !loadError ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading Data Cleaning workspace...</div>
      ) : loadError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {loadError}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Link
                href={`/questionnaires/${questionnaireId}`}
                className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Questionnaire
              </Link>
              <h1 className="text-2xl font-bold text-slate-900">Data Cleaning — {title}</h1>
              <p className="text-xs text-slate-500">
                Online cross-tables, breakdowns, quota progress, heatmap results and edit audit trail.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRefreshTick((n) => n + 1)}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {tab !== 'log' && (
                <>
                  <button
                    type="button"
                    disabled={downloading !== null}
                    onClick={() => void handleExport('csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloading === 'csv' ? 'Exporting...' : 'Export CSV'}
                  </button>
                  <button
                    type="button"
                    disabled={downloading !== null}
                    onClick={() => void handleExport('xlsx')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    {downloading === 'xlsx' ? 'Exporting...' : 'Export Excel'}
                  </button>
                </>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
              {error}
            </div>
          )}

          {/* Filters */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">Status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
                  <option value="">All statuses</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="TERMINATED">Terminated</option>
                  <option value="PARTIAL">Partial</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">Version</label>
                <select
                  value={versionId}
                  onChange={(e) => {
                    setVersionId(e.target.value);
                    setLogPage(1);
                  }}
                  className={selectCls}
                >
                  <option value="">Latest version</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} ({v.status})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">Mode</label>
                <select value={mode} onChange={(e) => setMode(e.target.value)} className={selectCls}>
                  <option value="PRODUCTION">Production</option>
                  <option value="TEST">Test only</option>
                  <option value="ALL">All modes</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">Quality</label>
                <select value={flagged} onChange={(e) => setFlagged(e.target.value)} className={selectCls}>
                  <option value="">All</option>
                  <option value="false">Valid only</option>
                  <option value="true">Flagged only</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">From</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className={selectCls}
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">To</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className={selectCls}
                />
              </div>
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Clear filters
              </button>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase text-slate-500">
                  Question filters ({questionFilters.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setQuestionFilters((prev) => [
                      ...prev,
                      { questionStableId: '', operator: 'equals', value: '' },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3 w-3" />
                  Add filter
                </button>
              </div>
              {questionFilters.map((f, idx) => {
                const op = OPERATORS.find((o) => o.value === f.operator);
                const update = (patch: Partial<typeof f>) =>
                  setQuestionFilters((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
                  );
                return (
                  <div key={idx} className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={f.questionStableId}
                      onChange={(e) => update({ questionStableId: e.target.value })}
                      className={`${selectCls} max-w-[260px]`}
                    >
                      <option value="">Select question...</option>
                      {questions.map((q) => (
                        <option key={q.stableId} value={q.stableId}>
                          {qLabel(q)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={f.operator}
                      onChange={(e) => {
                        const nextOp = OPERATORS.find((o) => o.value === e.target.value);
                        update({
                          operator: e.target.value,
                          ...(nextOp && !nextOp.needsValue ? { value: '' } : {}),
                        });
                      }}
                      className={selectCls}
                    >
                      {OPERATORS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {op?.needsValue !== false && (
                      <input
                        type="text"
                        value={f.value}
                        onChange={(e) => update({ value: e.target.value })}
                        placeholder="Value"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setQuestionFilters((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Remove filter"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* View tabs */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  tab === t.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>

          {/* Cross-table */}
          {tab === 'crosstab' && (
            <MultiCrosstabWorkspace
              questionnaireId={questionnaireId}
              questions={questions}
              canEdit={canEditAnalysis}
              filterQuery={buildFilterParams().toString()}
              refreshTick={refreshTick}
            />
          )}

          {/* Breakdown */}
          {tab === 'breakdown' && (
            <MultiBreakdownWorkspace
              questionnaireId={questionnaireId}
              questions={questions}
              canEdit={canEditAnalysis}
              filterQuery={buildFilterParams().toString()}
              refreshTick={refreshTick}
            />
          )}

          {/* Quota */}
          {tab === 'quota' && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">
                    Cross/breakdown question (optional)
                  </label>
                  <select
                    value={quotaQ}
                    onChange={(e) => setQuotaQ(e.target.value)}
                    className={`${selectCls} max-w-[280px]`}
                  >
                    <option value="">Quota target table only</option>
                    {questions.map((q) => (
                      <option key={q.stableId} value={q.stableId}>
                        {qLabel(q)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">
                    Split by (optional)
                  </label>
                  <select
                    value={quotaBy}
                    onChange={(e) => setQuotaBy(e.target.value)}
                    disabled={!quotaQ}
                    className={`${selectCls} max-w-[280px] disabled:opacity-50`}
                  >
                    <option value="">No split</option>
                    {questions.map((q) => (
                      <option key={q.stableId} value={q.stableId}>
                        {qLabel(q)}
                      </option>
                    ))}
                  </select>
                </div>
                {quota && (
                  <div className="ml-auto text-xs text-slate-500">
                    Filtered responses: <strong>{quota.totalResponses}</strong>
                  </div>
                )}
              </div>

              {!quota ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  {loading ? 'Loading quota progress...' : 'No quota data.'}
                </div>
              ) : (
                <>
                  {(quota.quotaConfigs || []).map((cfg) => (
                    <div key={cfg.linkId} className="space-y-2 rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-800">
                          Multi-question Quota — {cfg.linkName}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                          <span>
                            Total target: <strong>{cfg.totalTarget}</strong>
                          </span>
                          <span>
                            Cell hits: <strong>{cfg.totalCompleted}</strong>
                          </span>
                          {cfg.dimensions.some((d) => d.isMultipleAnswer) && (
                            <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                              Unique respondents: {cfg.uniqueRespondents}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Breakdown: {cfg.dimensions.map((d) => `${d.questionCode || d.questionStableId}: ${d.questionLabel || ''}`).join(' × ')}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2">Quota Cell</th>
                              <th className="py-2 text-right">Target</th>
                              <th className="py-2 text-right">Completed</th>
                              <th className="py-2 text-right">Remaining</th>
                              <th className="py-2 text-right">% Achieved</th>
                              <th className="py-2 pl-4">Progress</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {cfg.cells.map((cell) => (
                              <tr key={cell.id}>
                                <td className="py-2 font-medium text-slate-800">{cell.label}</td>
                                <td className="py-2 text-right font-semibold">{cell.target}</td>
                                <td className="py-2 text-right font-semibold text-emerald-700">
                                  {cell.completed}
                                </td>
                                <td className="py-2 text-right">{cell.remaining}</td>
                                <td className="py-2 text-right font-semibold">
                                  {cell.percent.toFixed(1)}%
                                </td>
                                <td className="py-2 pl-4">
                                  <div className="flex items-center gap-2">
                                    <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100">
                                      <div
                                        className={`h-full rounded-full ${
                                          cell.isFull
                                            ? 'bg-rose-500'
                                            : cell.percent >= 80
                                              ? 'bg-amber-500'
                                              : 'bg-emerald-600'
                                        }`}
                                        style={{ width: `${Math.min(100, cell.percent)}%` }}
                                      />
                                    </div>
                                    {cell.isFull && (
                                      <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                        FULL
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}

                  {quota.rules.length === 0 && (quota.quotaConfigs || []).length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                      No quota rules configured on this questionnaire&apos;s links. Add quotas in the
                      Quotas tab of the questionnaire.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2">Quota</th>
                            <th className="py-2">Link</th>
                            <th className="py-2">Question</th>
                            <th className="py-2">Condition</th>
                            <th className="py-2 text-right">Target</th>
                            <th className="py-2 text-right">Achieved</th>
                            <th className="py-2 text-right">Remaining</th>
                            <th className="py-2 pl-4">Progress</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {quota.rules.map((r) => (
                            <tr key={r.id} className={r.isActive ? '' : 'opacity-50'}>
                              <td className="py-2 font-medium text-slate-800">{r.name}</td>
                              <td className="py-2 text-slate-600">{r.linkName}</td>
                              <td className="py-2 text-slate-700">
                                {r.questionCode}: {r.questionLabel}
                              </td>
                              <td className="py-2 text-slate-600">
                                {r.operator.replace(/_/g, ' ')} {r.label}
                              </td>
                              <td className="py-2 text-right font-semibold">{r.target}</td>
                              <td className="py-2 text-right font-semibold text-emerald-700">
                                {r.achieved}
                              </td>
                              <td className="py-2 text-right">{r.remaining}</td>
                              <td className="py-2 pl-4">
                                <div className="flex items-center gap-2">
                                  <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100">
                                    <div
                                      className={`h-full rounded-full ${
                                        r.percent >= 100
                                          ? 'bg-rose-500'
                                          : r.percent >= 80
                                            ? 'bg-amber-500'
                                            : 'bg-emerald-600'
                                      }`}
                                      style={{ width: `${Math.min(100, r.percent)}%` }}
                                    />
                                  </div>
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    {r.percent.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {quota.distribution && (
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <div className="text-xs font-semibold text-slate-700">
                        {quota.distribution.question.code} — {quota.distribution.question.label}
                      </div>
                      <BreakdownTable data={quota.distribution} />
                    </div>
                  )}
                  {quota.crosstab && (
                    <div className="overflow-x-auto border-t border-slate-100 pt-3">
                      <div className="mb-2 text-xs font-semibold text-slate-700">
                        {quota.crosstab.rowQuestion.code} \ {quota.crosstab.colQuestion.code}
                      </div>
                      <CrosstabTable data={quota.crosstab} />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Heatmap */}
          {tab === 'heatmap' && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">
                    Photo Heatmap question
                  </label>
                  <select
                    value={heatQ}
                    onChange={(e) => setHeatQ(e.target.value)}
                    className={`${selectCls} max-w-[300px]`}
                  >
                    <option value="">Select heatmap question...</option>
                    {heatmapQuestions.map((q) => (
                      <option key={q.stableId} value={q.stableId}>
                        {qLabel(q)}
                      </option>
                    ))}
                  </select>
                </div>
                {heatmap && (
                  <div className="ml-auto text-xs text-slate-500">
                    Total taps: <strong>{heatmap.totalPoints}</strong> · Responses with points:{' '}
                    <strong>{heatmap.responseCount}</strong>
                  </div>
                )}
              </div>

              {heatmapQuestions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  This questionnaire has no Photo Heatmap question.
                </div>
              ) : !heatmap ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  {loading ? 'Loading heatmap results...' : 'Select a heatmap question.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                  <div className="lg:col-span-2 space-y-3">
                    {heatmap.imageUrl ? (
                      <div className="relative inline-block w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={resolveMediaSrc(heatmap.imageUrl)}
                          alt={heatmap.imageName || 'Heatmap photo'}
                          className="block w-full select-none"
                          draggable={false}
                        />
                        {heatmap.zones.map((z) => (
                          <div
                            key={z.id}
                            className="pointer-events-none absolute border border-dashed border-amber-500/70 bg-amber-300/10"
                            style={{
                              left: `${z.x * 100}%`,
                              top: `${z.y * 100}%`,
                              width: `${z.width * 100}%`,
                              height: `${z.height * 100}%`,
                            }}
                          >
                            <span className="absolute left-1 top-0.5 rounded bg-amber-100/90 px-1 text-[10px] font-semibold text-amber-900">
                              {z.label}
                            </span>
                          </div>
                        ))}
                        {heatmap.points.map((p, i) => {
                          const maxCount = Math.max(1, ...heatmap.points.map((pt) => pt.count));
                          const intensity = Math.min(1, p.count / maxCount);
                          const size = 16 + intensity * 42;
                          return (
                            <div
                              key={`${p.x}-${p.y}-${p.zoneId || ''}-${i}`}
                              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-rose-500/70"
                              style={{
                                left: `${p.x * 100}%`,
                                top: `${p.y * 100}%`,
                                width: `${size}px`,
                                height: `${size}px`,
                                background: `radial-gradient(circle, rgba(239,68,68,${0.25 + intensity * 0.55}) 0%, rgba(245,158,11,${0.12 + intensity * 0.2}) 60%, transparent 100%)`,
                              }}
                              title={`${p.zoneLabel || p.zoneId || 'Point'} · x=${p.x}, y=${p.y} · ${p.count} tap(s)`}
                            />
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                        No photo configured for this question (showing coordinate points only).
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-3 w-3 rounded-full bg-rose-500/70" />
                        Hotter / more taps
                      </span>
                      <span>Larger circle = higher tap count at the same point.</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="text-xs font-semibold text-slate-800">Taps by zone</div>
                      {heatmap.zones.length === 0 ? (
                        <div className="text-[11px] text-slate-500">No zones defined.</div>
                      ) : (
                        <table className="w-full text-left text-[11px]">
                          <thead className="text-slate-500">
                            <tr>
                              <th className="py-1">Zone</th>
                              <th className="py-1 text-right">Taps</th>
                            </tr>
                          </thead>
                          <tbody>
                            {heatmap.zones.map((z) => {
                              const count = heatmap.points
                                .filter((p) => p.zoneId === z.id)
                                .reduce((sum, p) => sum + p.count, 0);
                              return (
                                <tr key={z.id} className="border-t border-slate-200">
                                  <td className="py-1 text-slate-700">{z.label}</td>
                                  <td className="py-1 text-right font-semibold">{count}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-800">
                        Top points ({heatmap.points.length})
                      </div>
                      <div className="max-h-64 overflow-y-auto space-y-1">
                        {[...heatmap.points]
                          .sort((a, b) => b.count - a.count)
                          .slice(0, 20)
                          .map((p, i) => (
                            <div key={i} className="flex justify-between text-[11px] text-slate-600">
                              <span>
                                ({p.x.toFixed(3)}, {p.y.toFixed(3)})
                                {p.zoneLabel ? ` · ${p.zoneLabel}` : ''}
                              </span>
                              <span className="font-semibold text-slate-800">{p.count}</span>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Data Log */}
          {tab === 'log' && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">User</label>
                  <select
                    value={logUserId}
                    onChange={(e) => {
                      setLogUserId(e.target.value);
                      setLogPage(1);
                    }}
                    className={selectCls}
                  >
                    <option value="">All users</option>
                    {(logs?.actors || []).map((a) => (
                      <option key={a.userId} value={a.userId}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">
                    Question
                  </label>
                  <select
                    value={logQuestion}
                    onChange={(e) => {
                      setLogQuestion(e.target.value);
                      setLogPage(1);
                    }}
                    className={`${selectCls} max-w-[260px]`}
                  >
                    <option value="">All questions</option>
                    {(logs?.questions || []).map((q) => (
                      <option key={q.stableId} value={q.stableId}>
                        {q.code} — {q.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">From</label>
                  <input
                    type="date"
                    value={logFrom}
                    onChange={(e) => {
                      setLogFrom(e.target.value);
                      setLogPage(1);
                    }}
                    className={selectCls}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500">To</label>
                  <input
                    type="date"
                    value={logTo}
                    onChange={(e) => {
                      setLogTo(e.target.value);
                      setLogPage(1);
                    }}
                    className={selectCls}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLogUserId('');
                    setLogQuestion('');
                    setLogFrom('');
                    setLogTo('');
                    setLogPage(1);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Clear
                </button>
                {!canEditData && (
                  <div className="ml-auto text-[11px] text-slate-500">
                    View-only access — data edit permission is required to revert changes.
                  </div>
                )}
              </div>

              {!logs ? (
                <div className="py-8 text-center text-sm text-slate-500">Loading Data Log...</div>
              ) : logs.items.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  No edits recorded matching the current filters.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2">Date/Time</th>
                          <th className="py-2">Case ID</th>
                          <th className="py-2">Question</th>
                          <th className="py-2">Old value</th>
                          <th className="py-2">New value</th>
                          <th className="py-2">Changed by</th>
                          <th className="py-2">Reason</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {logs.items.map((log) => (
                          <tr
                            key={log.id}
                            className={log.isRevert ? 'bg-amber-50/60' : undefined}
                          >
                            <td className="py-2 whitespace-nowrap text-slate-600">
                              {new Date(log.changedAt).toLocaleString()}
                            </td>
                            <td className="py-2 font-mono text-[10px] text-slate-500">
                              <span title={log.responseId}>{log.responseId.slice(0, 8)}…</span>
                              {log.responseStatus && (
                                <span className="ml-1 rounded bg-slate-100 px-1 text-[9px] text-slate-600">
                                  {log.responseStatus}
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-slate-700">
                              <span className="font-semibold">{log.questionCode || log.questionStableId}</span>
                              {log.questionLabel ? ` · ${log.questionLabel}` : ''}
                            </td>
                            <td className="py-2 text-rose-700">
                              {formatLogValue(log.oldValue, log.oldText)}
                            </td>
                            <td className="py-2 text-emerald-700">
                              {formatLogValue(log.newValue, log.newText)}
                            </td>
                            <td className="py-2 text-slate-700">{log.changedByName || 'Unknown'}</td>
                            <td className="py-2 text-slate-600">
                              {log.isRevert ? (
                                <span className="rounded bg-amber-200 px-1 text-[10px] font-semibold text-amber-900">
                                  REVERT
                                </span>
                              ) : null}{' '}
                              {log.reason || '—'}
                            </td>
                            <td className="py-2 text-right">
                              {canEditData && !log.isRevert && (
                                <button
                                  type="button"
                                  disabled={revertingId === log.id}
                                  onClick={() => void handleRevertLog(log)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  {revertingId === log.id ? 'Reverting...' : 'Revert'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Showing page {logs.page} · {logs.total} edit log{logs.total === 1 ? '' : 's'}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={logPage <= 1}
                        onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={logPage * logs.limit >= logs.total}
                        onClick={() => setLogPage((p) => p + 1)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

function BreakdownTable({ data }: { data: BreakdownData }) {
  return (
    <table className="w-full text-left text-xs">
      <thead className="border-b border-slate-200 text-slate-500">
        <tr>
          <th className="py-1.5">Answer</th>
          <th className="py-1.5 text-right">Count</th>
          <th className="py-1.5 text-right">Percent</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {data.categories.map((c) => (
          <tr key={c.key}>
            <td className="py-1.5 text-slate-800">{c.label}</td>
            <td className="py-1.5 text-right font-semibold">{c.count ?? 0}</td>
            <td className="py-1.5 text-right text-slate-600">{(c.percent ?? 0).toFixed(1)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CrosstabTable({ data }: { data: CrosstabData }) {
  return (
    <table className="min-w-full border-collapse text-xs">
      <thead>
        <tr className="bg-slate-50">
          <th className="border border-slate-200 px-2.5 py-1.5 text-left">
            {data.rowQuestion.code} \ {data.colQuestion.code}
          </th>
          {data.colCategories.map((c) => (
            <th key={c.key} className="border border-slate-200 px-2.5 py-1.5 text-center">
              {c.label}
            </th>
          ))}
          <th className="border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-center">Total</th>
        </tr>
      </thead>
      <tbody>
        {data.rowCategories.map((rc, ri) => (
          <tr key={rc.key}>
            <th className="border border-slate-200 px-2.5 py-1.5 text-left font-medium">
              {rc.label}
            </th>
            {data.colCategories.map((cc, ci) => (
              <td key={cc.key} className="border border-slate-200 px-2.5 py-1.5 text-center">
                {data.counts[ri][ci]}
              </td>
            ))}
            <td className="border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-center font-semibold">
              {data.rowTotals[ri]}
            </td>
          </tr>
        ))}
        <tr className="bg-slate-50 font-semibold">
          <th className="border border-slate-200 px-2.5 py-1.5 text-left">Total</th>
          {data.colCategories.map((cc, ci) => (
            <td key={cc.key} className="border border-slate-200 px-2.5 py-1.5 text-center">
              {data.colTotals[ci]}
            </td>
          ))}
          <td className="border border-slate-200 px-2.5 py-1.5 text-center">{data.grandTotal}</td>
        </tr>
      </tbody>
    </table>
  );
}
