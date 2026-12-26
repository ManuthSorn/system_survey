'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { AnalysisTable, QuestionDef } from '@/lib/types';

interface BreakdownResult {
  question: { stableId: string; code: string; label: string; type: string };
  totalResponses: number;
  answeredResponses: number;
  missingResponses: number;
  categories: Array<{ key: string; label: string; count?: number; percent?: number }>;
  splits: Array<{
    key: string;
    category: { key: string; label: string; code?: number | string };
    pathKeys: string[];
    pathLabels: string[];
    label: string;
    count: number;
    depth: number;
    isSubtotal: boolean;
    isLeaf: boolean;
    distribution: Array<{ key: string; label: string; count: number; percent: number }>;
  }>;
  splitDimensions: Array<{ stableId: string; code: string; label: string; type: string }>;
  byQuestion: { stableId: string; code: string; label: string; type: string } | null;
  byQuestions: Array<{ stableId: string; code: string; label: string; type: string }>;
}

interface MultiBreakdownWorkspaceProps {
  questionnaireId: string;
  questions: QuestionDef[];
  canEdit: boolean;
  filterQuery: string;
  refreshTick: number;
}

function qLabel(q: QuestionDef): string {
  return `${q.code} — ${q.label}`;
}

export function MultiBreakdownWorkspace({
  questionnaireId,
  questions,
  canEdit,
  filterQuery,
  refreshTick,
}: MultiBreakdownWorkspaceProps) {
  const [tables, setTables] = useState<AnalysisTable[]>([]);
  const [activeId, setActiveId] = useState('');
  const [targetQ, setTargetQ] = useState('');
  const [splitQs, setSplitQs] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [data, setData] = useState<BreakdownResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<'target' | 'split' | null>(null);

  const byId = useMemo(() => new Map(questions.map((q) => [q.stableId, q])), [questions]);
  const activeTable = tables.find((t) => t.id === activeId) || null;

  const loadTables = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: AnalysisTable[] }>(
        `/questionnaires/${questionnaireId}/data/tables?kind=BREAKDOWN`
      );
      setTables(res.items || []);
      setActiveId((prev) => {
        if (prev && (res.items || []).some((t) => t.id === prev)) return prev;
        return res.items?.[0]?.id || '';
      });
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load breakdown tables');
    }
  }, [questionnaireId]);

  useEffect(() => {
    void loadTables();
  }, [loadTables, refreshTick]);

  useEffect(() => {
    if (!activeTable) {
      setTargetQ('');
      setSplitQs([]);
      setDirty(false);
      return;
    }
    setTargetQ(activeTable.questionStableId || '');
    setSplitQs(activeTable.splitBy || []);
    setDirty(false);
  }, [activeTable?.id, activeTable?.updatedAt]);

  useEffect(() => {
    if (!targetQ) {
      setData(null);
      return;
    }
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams(filterQuery);
        qs.set('question', targetQ);
        if (splitQs.length > 0) qs.set('by', splitQs.join(','));
        const res = await apiFetch<BreakdownResult>(
          `/questionnaires/${questionnaireId}/data/breakdown?${qs.toString()}`
        );
        if (!cancelled) setData(res);
      } catch (err: unknown) {
        if (!cancelled) {
          setError((err as { message?: string }).message || 'Failed to load breakdown data');
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [questionnaireId, filterQuery, refreshTick, targetQ, splitQs.join(',')]);

  const createTable = async () => {
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    try {
      const target = targetQ || questions[0]?.stableId || '';
      if (!target) {
        setError('Add at least one question to the Survey Builder first.');
        return;
      }
      const splits = splitQs.length > 0 ? splitQs : questions[1] ? [questions[1].stableId] : [];
      const res = await apiFetch<{ table: AnalysisTable }>(
        `/questionnaires/${questionnaireId}/data/tables`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'BREAKDOWN',
            name: `Breakdown ${tables.length + 1}`,
            config: { questionStableId: target, splitBy: splits },
          }),
        }
      );
      await loadTables();
      if (res.table?.id) setActiveId(res.table.id);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to create breakdown table');
    } finally {
      setSaving(false);
    }
  };

  const saveLayout = async () => {
    if (!activeTable || !canEdit) return;
    if (!targetQ) {
      setError('A target question is required for a breakdown table.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/data/tables/${activeTable.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          config: { questionStableId: targetQ, splitBy: splitQs },
        }),
      });
      setDirty(false);
      await loadTables();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to save breakdown table');
    } finally {
      setSaving(false);
    }
  };

  const duplicateTable = async (table: AnalysisTable) => {
    if (!canEdit) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ table: AnalysisTable }>(`/data/tables/${table.id}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadTables();
      if (res.table?.id) setActiveId(res.table.id);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to duplicate table');
    } finally {
      setSaving(false);
    }
  };

  const deleteTable = async (table: AnalysisTable) => {
    if (!canEdit) return;
    if (!confirm(`Delete breakdown "${table.name}"?`)) return;
    setSaving(true);
    try {
      await apiFetch(`/data/tables/${table.id}`, { method: 'DELETE' });
      await loadTables();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete table');
    } finally {
      setSaving(false);
    }
  };

  const renameTable = async (table: AnalysisTable) => {
    if (!canEdit) return;
    const name = renameValue.trim();
    if (!name) {
      setRenamingId(null);
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/data/tables/${table.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      setRenamingId(null);
      await loadTables();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to rename table');
    } finally {
      setSaving(false);
    }
  };

  const addSplit = (stableId: string) => {
    if (!stableId || stableId === targetQ) return;
    setSplitQs((prev) => (prev.includes(stableId) ? prev : [...prev, stableId]));
    setDirty(true);
  };

  const moveSplit = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= splitQs.length) return;
    const next = [...splitQs];
    [next[index], next[target]] = [next[target], next[index]];
    setSplitQs(next);
    setDirty(true);
  };

  const handleSplitDrop = (e: React.DragEvent, dropIndex?: number) => {
    e.preventDefault();
    setDragOver(null);
    if (!canEdit) return;
    const questionId = e.dataTransfer.getData('application/x-bd-question');
    const dragIndexRaw = e.dataTransfer.getData('application/x-bd-index');
    if (questionId) {
      if (questionId === targetQ) return;
      if (dropIndex === undefined) addSplit(questionId);
      else if (!splitQs.includes(questionId)) {
        const next = [...splitQs];
        next.splice(dropIndex, 0, questionId);
        setSplitQs(next);
        setDirty(true);
      }
      return;
    }
    if (dragIndexRaw !== '') {
      const from = Number(dragIndexRaw);
      if (!Number.isFinite(from) || from < 0 || from >= splitQs.length) return;
      const next = [...splitQs];
      const [moved] = next.splice(from, 1);
      const insertAt = dropIndex === undefined ? next.length : dropIndex > from ? dropIndex - 1 : dropIndex;
      next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, moved);
      setSplitQs(next);
      setDirty(true);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
        <BarChart3 className="h-4 w-4 text-indigo-600" />
        <span className="text-xs font-semibold text-slate-700">Saved Breakdowns</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {tables.map((table) => (
            <div
              key={table.id}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
                table.id === activeId
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              {renamingId === table.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => void renameTable(table)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void renameTable(table);
                    if (e.key === 'Escape') setRenamingId(null);
                  }}
                  className="w-32 rounded border border-indigo-300 px-1 py-0.5 text-xs"
                />
              ) : (
                <button type="button" onClick={() => setActiveId(table.id)} className="font-medium">
                  {table.name}
                </button>
              )}
              {canEdit && renamingId !== table.id && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingId(table.id);
                      setRenameValue(table.name);
                    }}
                    className="text-slate-400 hover:text-indigo-600"
                    title="Rename"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void duplicateTable(table)}
                    className="text-slate-400 hover:text-indigo-600"
                    title="Duplicate"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteTable(table)}
                    className="text-slate-400 hover:text-rose-600"
                    title="Delete"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          ))}
          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void createTable()}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Breakdown
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadTables()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
            title="Refresh tables"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {tables.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          No saved breakdowns yet.{' '}
          {canEdit ? 'Click "Add Breakdown" to create a multi-question breakdown.' : ''}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                Questions (drag or add)
              </div>
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-1.5">
                {questions.map((q) => (
                  <div
                    key={q.stableId}
                    draggable={canEdit}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-bd-question', q.stableId);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="flex items-center justify-between gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      {canEdit && <GripVertical className="h-3 w-3 shrink-0 text-slate-400" />}
                      <span className="truncate">{qLabel(q)}</span>
                    </span>
                    {canEdit && (
                      <span className="flex shrink-0 gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTargetQ(q.stableId);
                            setSplitQs((prev) => prev.filter((id) => id !== q.stableId));
                            setDirty(true);
                          }}
                          className="rounded border border-slate-200 px-1 text-[9px] font-semibold text-slate-600 hover:bg-indigo-50"
                          title="Set as target question"
                        >
                          Target
                        </button>
                        <button
                          type="button"
                          onClick={() => addSplit(q.stableId)}
                          className="rounded border border-slate-200 px-1 text-[9px] font-semibold text-slate-600 hover:bg-indigo-50"
                          title="Add to split by"
                        >
                          +Split
                        </button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div
              className={`rounded-lg border-2 border-dashed p-2.5 ${
                dragOver === 'target' ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 bg-slate-50/60'
              }`}
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setDragOver('target');
              }}
              onDragLeave={() => setDragOver((prev) => (prev === 'target' ? null : prev))}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(null);
                if (!canEdit) return;
                const id = e.dataTransfer.getData('application/x-bd-question');
                if (id) {
                  setTargetQ(id);
                  setSplitQs((prev) => prev.filter((s) => s !== id));
                  setDirty(true);
                }
              }}
            >
              <div className="mb-1.5 text-[10px] font-semibold uppercase text-slate-500">
                Target Question
              </div>
              {targetQ ? (
                <div className="flex items-center justify-between gap-1.5 rounded border border-slate-200 bg-white px-2 py-1.5 text-xs">
                  <span className="truncate font-medium text-slate-700">
                    {byId.get(targetQ) ? qLabel(byId.get(targetQ)!) : targetQ}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setTargetQ('');
                        setDirty(true);
                      }}
                      className="rounded border border-rose-200 p-0.5 text-rose-600 hover:bg-rose-50"
                      title="Remove target"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-white p-3 text-center text-[11px] text-slate-400">
                  Drag a question here
                </div>
              )}
            </div>

            <div
              className={`rounded-lg border-2 border-dashed p-2.5 ${
                dragOver === 'split' ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 bg-slate-50/60'
              }`}
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setDragOver('split');
              }}
              onDragLeave={() => setDragOver((prev) => (prev === 'split' ? null : prev))}
              onDrop={(e) => handleSplitDrop(e)}
            >
              <div className="mb-1.5 text-[10px] font-semibold uppercase text-slate-500">
                Split By (multiple, ordered)
              </div>
              {splitQs.length === 0 ? (
                <div className="rounded border border-dashed border-slate-300 bg-white p-3 text-center text-[11px] text-slate-400">
                  Drag questions here to split the distribution
                </div>
              ) : (
                <div className="space-y-1">
                  {splitQs.map((id, index) => {
                    const q = byId.get(id);
                    return (
                      <div
                        key={id}
                        draggable={canEdit}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-bd-index', String(index));
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          if (canEdit) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          e.stopPropagation();
                          handleSplitDrop(e, index);
                        }}
                        className="flex items-center justify-between gap-1.5 rounded border border-slate-200 bg-white px-2 py-1.5 text-xs"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {canEdit && <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                          <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">
                            {index + 1}
                          </span>
                          <span className="truncate font-medium text-slate-700">
                            {q ? qLabel(q) : id}
                          </span>
                        </span>
                        {canEdit && (
                          <span className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={index === 0}
                              onClick={() => moveSplit(index, -1)}
                              className="rounded border border-slate-200 p-0.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={index === splitQs.length - 1}
                              onClick={() => moveSplit(index, 1)}
                              className="rounded border border-slate-200 p-0.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSplitQs((prev) => prev.filter((s) => s !== id));
                                setDirty(true);
                              }}
                              className="rounded border border-rose-200 p-0.5 text-rose-600 hover:bg-rose-50"
                              title="Remove"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2">
              {canEdit && activeTable && (
                <button
                  type="button"
                  disabled={saving || !dirty}
                  onClick={() => void saveLayout()}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : dirty ? 'Save Layout' : 'Layout Saved'}
                </button>
              )}
              {data && (
                <div className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
                  Total: <strong>{data.totalResponses}</strong> · Answered:{' '}
                  <strong>{data.answeredResponses}</strong> · Missing:{' '}
                  <strong>{data.missingResponses}</strong>
                </div>
              )}
            </div>
          </div>

          {!data ? (
            <div className="py-8 text-center text-sm text-slate-500">
              {loading ? 'Loading breakdown...' : 'Select a target question to see its distribution.'}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">
                  {data.question.code} — {data.question.label}
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Answer</th>
                      <th className="py-1.5 text-right">Count</th>
                      <th className="py-1.5 text-right">Percent</th>
                      <th className="w-1/2 py-1.5 pl-6">Distribution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.categories.map((c) => (
                      <tr key={c.key}>
                        <td className="py-1.5 font-medium text-slate-800">{c.label}</td>
                        <td className="py-1.5 text-right font-semibold text-slate-800">
                          {c.count ?? 0}
                        </td>
                        <td className="py-1.5 text-right text-slate-600">
                          {(c.percent ?? 0).toFixed(1)}%
                        </td>
                        <td className="py-1.5 pl-6">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-indigo-500"
                              style={{ width: `${Math.min(100, c.percent ?? 0)}%` }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {data.splits.length > 0 && data.byQuestions.length > 0 && (
                <div className="space-y-4 border-t border-slate-100 pt-3">
                  <div className="text-xs font-semibold text-slate-700">
                    Split by {data.byQuestions.map((q) => `${q.code} — ${q.label}`).join(' × ')}
                  </div>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {data.splits.map((split) => (
                      <div
                        key={split.key}
                        className={`rounded-lg border p-3 space-y-2 ${
                          split.isSubtotal
                            ? 'border-indigo-200 bg-indigo-50/40'
                            : 'border-slate-200 bg-slate-50'
                        }`}
                        style={{ marginLeft: `${Math.min(split.depth, 3) * 12}px` }}
                      >
                        <div className="text-xs font-semibold text-slate-800">
                          {split.label}{' '}
                          <span className="font-normal text-slate-500">
                            (n={split.count}){split.isSubtotal ? ' · subtotal' : ''}
                          </span>
                        </div>
                        <table className="w-full text-left text-[11px]">
                          <thead className="text-slate-500">
                            <tr>
                              <th className="py-1">Answer</th>
                              <th className="py-1 text-right">Count</th>
                              <th className="py-1 text-right">%</th>
                            </tr>
                          </thead>
                          <tbody>
                            {split.distribution.map((d) => (
                              <tr key={d.key} className="border-t border-slate-200/70">
                                <td className="py-1 text-slate-700">{d.label}</td>
                                <td className="py-1 text-right font-semibold">{d.count}</td>
                                <td className="py-1 text-right">{d.percent.toFixed(1)}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
