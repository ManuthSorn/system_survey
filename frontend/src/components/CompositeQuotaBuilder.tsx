'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  DistributionLink,
  QuestionDef,
  QuotaCell,
  QuotaConfig,
  QuotaDimension,
  QuotaRange,
} from '@/lib/types';

interface CompositeQuotaBuilderProps {
  link: DistributionLink;
  questions: QuestionDef[];
  canEdit: boolean;
  onUpdated: () => Promise<void>;
}

const SUITABLE_TYPES = new Set([
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'DROPDOWN',
  'YES_NO',
  'NUMBER',
  'RATING',
]);

function isSuitable(q: QuestionDef): boolean {
  return SUITABLE_TYPES.has(q.type);
}

function rangeLabel(r: QuotaRange): string {
  if (r.label && r.label.trim()) return r.label.trim();
  const hasMin = typeof r.min === 'number' && Number.isFinite(r.min);
  const hasMax = typeof r.max === 'number' && Number.isFinite(r.max);
  if (hasMin && hasMax) return `${r.min}–${r.max}`;
  if (hasMin) return `${r.min}+`;
  if (hasMax) return `≤${r.max}`;
  return 'Range';
}

function categoriesForDimension(q: QuestionDef | undefined, dim: QuotaDimension) {
  if (!q) return [];
  if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN') {
    const selected = Array.isArray(dim.optionIds) ? new Set(dim.optionIds) : null;
    const out: Array<{ value: string; label: string }> = [];
    for (const o of q.options || []) {
      if (!selected || selected.has(o.id)) out.push({ value: o.id, label: o.label });
    }
    for (const sp of q.specialAnswers || []) {
      const val = `sp:${sp.code}`;
      if (!selected || selected.has(val)) out.push({ value: val, label: sp.label });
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
    return (dim.ranges || [])
      .filter(
        (r) =>
          (typeof r.min === 'number' && Number.isFinite(r.min)) ||
          (typeof r.max === 'number' && Number.isFinite(r.max))
      )
      .map((r) => ({ value: r.id, label: rangeLabel(r) }));
  }
  return [];
}

function cellKey(values: Record<string, string>): string {
  return Object.keys(values)
    .sort()
    .map((k) => `${k}=${values[k]}`)
    .join('|');
}

function generateCells(
  dimensions: QuotaDimension[],
  byId: Map<string, QuestionDef>,
  existing: QuotaCell[]
): QuotaCell[] {
  if (dimensions.length === 0) return [];
  const lists = dimensions.map((d) => categoriesForDimension(byId.get(d.questionStableId), d));
  if (lists.some((l) => l.length === 0)) return [];
  const existingByKey = new Map<string, QuotaCell>();
  for (const c of existing) {
    if (c.values && Object.keys(c.values).length > 0) existingByKey.set(cellKey(c.values), c);
  }
  let combos: Array<Array<{ value: string; label: string }>> = [[]];
  for (const list of lists) {
    const next: Array<Array<{ value: string; label: string }>> = [];
    for (const prefix of combos) {
      for (const item of list) next.push([...prefix, item]);
    }
    combos = next;
  }
  return combos.map((combo) => {
    const values: Record<string, string> = {};
    dimensions.forEach((d, i) => {
      values[d.questionStableId] = combo[i].value;
    });
    const prev = existingByKey.get(cellKey(values));
    return {
      values,
      target: prev && Number.isFinite(Number(prev.target)) ? Math.max(0, Math.round(Number(prev.target))) : 0,
    };
  });
}

export function CompositeQuotaBuilder({
  link,
  questions,
  canEdit,
  onUpdated,
}: CompositeQuotaBuilderProps) {
  const [dimensions, setDimensions] = useState<QuotaDimension[]>([]);
  const [cells, setCells] = useState<QuotaCell[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const byId = useMemo(() => new Map(questions.map((q) => [q.stableId, q])), [questions]);

  // Sync from server when link config changes and there are no unsaved edits.
  useEffect(() => {
    if (dirty) return;
    const cfg = link.quotaConfig;
    const dims = (cfg?.dimensions || []).map((d) => ({
      questionStableId: d.questionStableId,
      ...(d.optionIds ? { optionIds: [...d.optionIds] } : {}),
      ...(d.ranges ? { ranges: d.ranges.map((r) => ({ ...r })) } : {}),
    }));
    setDimensions(dims);
    const generated = generateCells(dims, byId, cfg?.cells || []);
    // Merge server progress values for display.
    const progressByKey = new Map<string, QuotaCell>();
    for (const c of cfg?.cells || []) {
      if (c.values) progressByKey.set(cellKey(c.values), c);
    }
    setCells(
      generated.map((c) => {
        const server = progressByKey.get(cellKey(c.values));
        return server ? { ...server, target: c.target } : c;
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.id, link.quotaConfig?.updatedAt, link.quotaConfig?.cells?.length, questions.length]);

  const updateDimensions = (next: QuotaDimension[]) => {
    setDimensions(next);
    setCells((prev) => generateCells(next, byId, prev));
    setDirty(true);
  };

  const addQuestion = (stableId: string) => {
    if (!stableId || dimensions.some((d) => d.questionStableId === stableId)) return;
    const q = byId.get(stableId);
    if (!q || !isSuitable(q)) return;
    const dim: QuotaDimension = { questionStableId: stableId };
    if (q.type === 'NUMBER' || q.type === 'RATING') {
      dim.ranges = [
        { id: `range_${Date.now()}_1`, min: null, max: null },
      ];
    }
    updateDimensions([...dimensions, dim]);
  };

  const removeDimension = (stableId: string) => {
    updateDimensions(dimensions.filter((d) => d.questionStableId !== stableId));
  };

  const moveDimension = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= dimensions.length) return;
    const next = [...dimensions];
    [next[index], next[target]] = [next[target], next[index]];
    updateDimensions(next);
  };

  const toggleOption = (stableId: string, optionId: string) => {
    const q = byId.get(stableId);
    if (!q) return;
    const allValues = [
      ...(q.options || []).map((o) => o.id),
      ...(q.specialAnswers || []).map((s) => `sp:${s.code}`),
    ];
    updateDimensions(
      dimensions.map((d) => {
        if (d.questionStableId !== stableId) return d;
        const current = Array.isArray(d.optionIds) ? d.optionIds : allValues;
        const set = new Set(current);
        if (set.has(optionId)) set.delete(optionId);
        else set.add(optionId);
        return { ...d, optionIds: allValues.filter((v) => set.has(v)) };
      })
    );
  };

  const selectAllOptions = (stableId: string, select: boolean) => {
    const q = byId.get(stableId);
    if (!q) return;
    const allValues = [
      ...(q.options || []).map((o) => o.id),
      ...(q.specialAnswers || []).map((s) => `sp:${s.code}`),
    ];
    updateDimensions(
      dimensions.map((d) =>
        d.questionStableId === stableId
          ? { ...d, optionIds: select ? allValues : [] }
          : d
      )
    );
  };

  const updateRanges = (stableId: string, updater: (ranges: QuotaRange[]) => QuotaRange[]) => {
    updateDimensions(
      dimensions.map((d) =>
        d.questionStableId === stableId ? { ...d, ranges: updater(d.ranges || []) } : d
      )
    );
  };

  const addRange = (stableId: string) => {
    updateRanges(stableId, (ranges) => [
      ...ranges,
      { id: `range_${Date.now()}_${ranges.length + 1}`, min: null, max: null },
    ]);
  };

  const updateRangeField = (
    stableId: string,
    rangeId: string,
    field: 'min' | 'max' | 'label',
    value: string
  ) => {
    updateRanges(stableId, (ranges) =>
      ranges.map((r) => {
        if (r.id !== rangeId) return r;
        if (field === 'label') return { ...r, label: value };
        const num = value.trim() === '' ? null : Number(value);
        return { ...r, [field]: num !== null && Number.isFinite(num) ? num : null };
      })
    );
  };

  const removeRange = (stableId: string, rangeId: string) => {
    updateRanges(stableId, (ranges) => ranges.filter((r) => r.id !== rangeId));
  };

  const setTarget = (index: number, value: string) => {
    const num = value.trim() === '' ? 0 : Math.max(0, Math.round(Number(value) || 0));
    setCells((prev) => prev.map((c, i) => (i === index ? { ...c, target: num } : c)));
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/links/${link.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          quotaConfig: {
            dimensions: dimensions.map((d) => ({
              questionStableId: d.questionStableId,
              ...(d.optionIds !== undefined ? { optionIds: d.optionIds } : {}),
              ...(d.ranges !== undefined ? { ranges: d.ranges } : {}),
            })),
            cells: cells.map((c) => ({ values: c.values, target: c.target })),
          },
        }),
      });
      setDirty(false);
      await onUpdated();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to save quota setup');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    if (dirty && !confirm('Discard unsaved quota changes and refresh progress?')) return;
    setDirty(false);
    await onUpdated();
  };

  const handleClear = async () => {
    if (!confirm('Remove all multi-question quota dimensions and cells for this link?')) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/links/${link.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ quotaConfig: { dimensions: [], cells: [] } }),
      });
      setDimensions([]);
      setCells([]);
      setDirty(false);
      await onUpdated();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to clear quota setup');
    } finally {
      setSaving(false);
    }
  };

  const cfg = link.quotaConfig;
  const hasMultipleAnswer = dimensions.some(
    (d) => byId.get(d.questionStableId)?.type === 'MULTIPLE_CHOICE'
  );
  const totalTarget = cells.reduce((sum, c) => sum + (Number(c.target) || 0), 0);
  const totalCompleted = cells.reduce((sum, c) => sum + (Number(c.completed) || 0), 0);
  const uniqueRespondents = cfg?.uniqueRespondents ?? 0;

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">Multi-question Quota Setup</div>
          <div className="text-xs text-slate-500">
            Drag questions from the list into the quota setup, choose breakdown options or numeric
            ranges, then set a target per generated cell.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Progress
          </button>
          {canEdit && (dimensions.length > 0 || (cfg?.dimensions?.length || 0) > 0) && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleClear()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Setup
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : dirty ? 'Save Quota Setup' : 'Saved'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Question palette */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            Survey Builder Questions ({questions.length})
          </div>
          <div className="max-h-80 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
            {questions.length === 0 && (
              <div className="p-3 text-center text-[11px] text-slate-500">
                No questions in the Survey Builder yet.
              </div>
            )}
            {questions.map((q) => {
              const suitable = isSuitable(q);
              const added = dimensions.some((d) => d.questionStableId === q.stableId);
              return (
                <div
                  key={q.stableId}
                  draggable={canEdit && suitable && !added}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-quota-question', q.stableId);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                    suitable
                      ? added
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                        : 'cursor-grab border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                      : 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                  }`}
                  title={
                    suitable
                      ? added
                        ? 'Already added to quota setup'
                        : 'Drag into quota setup or click +'
                      : 'This question type is not suitable for quotas'
                  }
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {suitable && !added && <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                    <span className="truncate">
                      <span className="font-semibold">{q.code}</span> — {q.label}
                    </span>
                  </span>
                  {canEdit && suitable && !added && (
                    <button
                      type="button"
                      onClick={() => addQuestion(q.stableId)}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Quota setup */}
        <div
          className={`space-y-3 rounded-lg border-2 border-dashed p-3 lg:col-span-2 ${
            dragOver ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200 bg-slate-50/50'
          }`}
          onDragOver={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (!canEdit) return;
            const id = e.dataTransfer.getData('application/x-quota-question');
            if (id) addQuestion(id);
          }}
        >
          <div className="text-xs font-semibold text-slate-700">
            Quota Breakdown Questions (order defines hierarchy)
          </div>
          {dimensions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Drag suitable questions here (or click Add) to generate quota cells. Numeric questions
              support ranges such as 18–25, 26–35, 36+.
            </div>
          ) : (
            <div className="space-y-2.5">
              {dimensions.map((dim, index) => {
                const q = byId.get(dim.questionStableId);
                if (!q) return null;
                const isChoice =
                  q.type === 'SINGLE_CHOICE' ||
                  q.type === 'MULTIPLE_CHOICE' ||
                  q.type === 'DROPDOWN';
                const isNumeric = q.type === 'NUMBER' || q.type === 'RATING';
                const allValues = [
                  ...(q.options || []).map((o) => o.id),
                  ...(q.specialAnswers || []).map((s) => `sp:${s.code}`),
                ];
                const selectedSet = Array.isArray(dim.optionIds)
                  ? new Set(dim.optionIds)
                  : new Set(allValues);
                return (
                  <div key={dim.questionStableId} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-800">
                        <span className="mr-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] text-indigo-700">
                          {index + 1}
                        </span>
                        {q.code} — {q.label}
                        <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                          {q.type.replace(/_/g, ' ')}
                        </span>
                        {q.type === 'MULTIPLE_CHOICE' && (
                          <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">
                            Multi-answer: one respondent can count in several cells
                          </span>
                        )}
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveDimension(index, -1)}
                            className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={index === dimensions.length - 1}
                            onClick={() => moveDimension(index, 1)}
                            className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDimension(dim.questionStableId)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        </div>
                      )}
                    </div>

                    {isChoice && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-[11px] text-slate-500">
                          <span>Answer options used to generate cells:</span>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => selectAllOptions(dim.questionStableId, true)}
                                className="text-indigo-600 hover:underline"
                              >
                                Select all
                              </button>
                              <button
                                type="button"
                                onClick={() => selectAllOptions(dim.questionStableId, false)}
                                className="text-indigo-600 hover:underline"
                              >
                                Clear
                              </button>
                            </>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {allValues.map((val) => {
                            const opt = (q.options || []).find((o) => o.id === val);
                            const sp = (q.specialAnswers || []).find((s) => `sp:${s.code}` === val);
                            const label = opt?.label || sp?.label || val;
                            const checked = selectedSet.has(val);
                            return (
                              <label
                                key={val}
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                                  checked
                                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                                    : 'border-slate-200 bg-white text-slate-500'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!canEdit}
                                  onChange={() => toggleOption(dim.questionStableId, val)}
                                  className="h-3 w-3"
                                />
                                {label}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {isNumeric && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-slate-500">
                          Numeric ranges (leave min or max blank for open-ended, e.g. 36+):
                        </div>
                        {(dim.ranges || []).map((r) => (
                          <div key={r.id} className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="number"
                              placeholder="Min"
                              value={r.min ?? ''}
                              disabled={!canEdit}
                              onChange={(e) =>
                                updateRangeField(dim.questionStableId, r.id, 'min', e.target.value)
                              }
                              className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <span className="text-slate-400">–</span>
                            <input
                              type="number"
                              placeholder="Max"
                              value={r.max ?? ''}
                              disabled={!canEdit}
                              onChange={(e) =>
                                updateRangeField(dim.questionStableId, r.id, 'max', e.target.value)
                              }
                              className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <input
                              type="text"
                              placeholder="Label (optional)"
                              value={r.label || ''}
                              disabled={!canEdit}
                              onChange={(e) =>
                                updateRangeField(dim.questionStableId, r.id, 'label', e.target.value)
                              }
                              className="w-36 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                              {rangeLabel(r)}
                            </span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => removeRange(dim.questionStableId, r.id)}
                                className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                                title="Remove range"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => addRange(dim.questionStableId)}
                            className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <Plus className="h-3 w-3" />
                            Add Range
                          </button>
                        )}
                      </div>
                    )}

                    {q.type === 'YES_NO' && (
                      <div className="text-[11px] text-slate-500">
                        Cells are generated for Yes and No.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Generated cells & progress */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-700">
            Generated Quota Cells ({cells.length})
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span>
              Total target: <strong>{totalTarget}</strong>
            </span>
            <span>
              Total completed (cell hits): <strong>{totalCompleted}</strong>
            </span>
            {hasMultipleAnswer && (
              <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                Unique respondents matched: {uniqueRespondents}
              </span>
            )}
          </div>
        </div>

        {cells.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
            {dimensions.length === 0
              ? 'Add at least one breakdown question to generate quota cells.'
              : 'Select at least one answer option or numeric range for every breakdown question to generate cells.'}
          </div>
        ) : (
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
                {cells.map((cell, index) => {
                  const labelParts = dimensions.map((d) => {
                    const q = byId.get(d.questionStableId);
                    const val = cell.values[d.questionStableId];
                    const cat = categoriesForDimension(q, d).find((c) => c.value === val);
                    return `${q?.code || d.questionStableId}: ${cat?.label || val || '(missing)'}`;
                  });
                  const target = Number(cell.target) || 0;
                  const completed = Number(cell.completed) || 0;
                  const remaining = Math.max(0, target - completed);
                  const percent = target > 0 ? Math.round((completed / target) * 1000) / 10 : 0;
                  const isFull = target > 0 && completed >= target;
                  return (
                    <tr key={cellKey(cell.values)}>
                      <td className="py-2 font-medium text-slate-800">
                        {labelParts.join(' / ')}
                      </td>
                      <td className="py-2 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min={0}
                            value={cell.target}
                            onChange={(e) => setTarget(index, e.target.value)}
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-right text-xs"
                          />
                        ) : (
                          <span className="font-semibold">{target}</span>
                        )}
                      </td>
                      <td className="py-2 text-right font-semibold text-emerald-700">{completed}</td>
                      <td className="py-2 text-right">{remaining}</td>
                      <td className="py-2 text-right font-semibold">{percent.toFixed(1)}%</td>
                      <td className="py-2 pl-4">
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                isFull ? 'bg-rose-500' : percent >= 80 ? 'bg-amber-500' : 'bg-emerald-600'
                              }`}
                              style={{ width: `${Math.min(100, percent)}%` }}
                            />
                          </div>
                          {isFull && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              FULL
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
