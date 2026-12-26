'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { AnalysisTable, QuestionDef } from '@/lib/types';

interface AxisNode {
  key: string;
  label: string;
  code?: number | string;
  count: number;
  depth: number;
  dimensionIndex: number;
  dimensionStableId: string;
  dimensionCode: string;
  dimensionLabel: string;
  valueKey: string;
  isLeaf: boolean;
  isSubtotal: boolean;
  pathKeys: string[];
}

interface CrosstabResult {
  rowDimensions: Array<{ stableId: string; code: string; label: string; type: string; isMultipleAnswer: boolean }>;
  colDimensions: Array<{ stableId: string; code: string; label: string; type: string; isMultipleAnswer: boolean }>;
  rowNodes: AxisNode[];
  colNodes: AxisNode[];
  matrix: number[][];
  matrixRowPercent: number[][];
  matrixColPercent: number[][];
  matrixTotalPercent: number[][];
  totalResponses: number;
  grandTotal: number;
}

interface MultiCrosstabWorkspaceProps {
  questionnaireId: string;
  questions: QuestionDef[];
  canEdit: boolean;
  filterQuery: string;
  refreshTick: number;
}

function qLabel(q: QuestionDef): string {
  return `${q.code} — ${q.label}`;
}

export function MultiCrosstabWorkspace({
  questionnaireId,
  questions,
  canEdit,
  filterQuery,
  refreshTick,
}: MultiCrosstabWorkspaceProps) {
  const [tables, setTables] = useState<AnalysisTable[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [rowQs, setRowQs] = useState<string[]>([]);
  const [colQs, setColQs] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [data, setData] = useState<CrosstabResult | null>(null);
  const [measure, setMeasure] = useState<'count' | 'row' | 'col' | 'total'>('count');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOverAxis, setDragOverAxis] = useState<'rows' | 'cols' | null>(null);

  const byId = useMemo(() => new Map(questions.map((q) => [q.stableId, q])), [questions]);
  const activeTable = tables.find((t) => t.id === activeId) || null;

  const loadTables = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: AnalysisTable[] }>(
        `/questionnaires/${questionnaireId}/data/tables?kind=CROSSTAB`
      );
      setTables(res.items || []);
      setActiveId((prev) => {
        if (prev && (res.items || []).some((t) => t.id === prev)) return prev;
        return res.items?.[0]?.id || '';
      });
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load cross-tables');
    }
  }, [questionnaireId]);

  useEffect(() => {
    void loadTables();
  }, [loadTables, refreshTick]);

  // Load active table config into editor.
  useEffect(() => {
    if (!activeTable) {
      setRowQs([]);
      setColQs([]);
      setDirty(false);
      return;
    }
    setRowQs(activeTable.rowQuestions || []);
    setColQs(activeTable.colQuestions || []);
    setDirty(false);
  }, [activeTable?.id, activeTable?.updatedAt]);

  // Fetch crosstab data for current layout.
  useEffect(() => {
    if (rowQs.length === 0 || colQs.length === 0) {
      setData(null);
      return;
    }
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams(filterQuery);
        qs.set('rows', rowQs.join(','));
        qs.set('cols', colQs.join(','));
        const res = await apiFetch<CrosstabResult>(
          `/questionnaires/${questionnaireId}/data/crosstab?${qs.toString()}`
        );
        if (!cancelled) setData(res);
      } catch (err: unknown) {
        if (!cancelled) {
          setError((err as { message?: string }).message || 'Failed to load cross-table data');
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
  }, [questionnaireId, filterQuery, refreshTick, rowQs.join(','), colQs.join(',')]);

  const createTable = async () => {
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    try {
      const defaultRows = rowQs.length > 0 ? rowQs : questions[0] ? [questions[0].stableId] : [];
      const defaultCols =
        colQs.length > 0
          ? colQs
          : questions[1]
            ? [questions[1].stableId]
            : questions[0]
              ? [questions[0].stableId]
              : [];
      if (defaultRows.length === 0 || defaultCols.length === 0) {
        setError('Add at least two questions to the Survey Builder first.');
        return;
      }
      const res = await apiFetch<{ table: AnalysisTable }>(
        `/questionnaires/${questionnaireId}/data/tables`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'CROSSTAB',
            name: `Cross-table ${tables.length + 1}`,
            config: { rowQuestions: defaultRows, colQuestions: defaultCols },
          }),
        }
      );
      await loadTables();
      if (res.table?.id) setActiveId(res.table.id);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to create cross-table');
    } finally {
      setSaving(false);
    }
  };

  const saveLayout = async () => {
    if (!activeTable || !canEdit) return;
    if (rowQs.length === 0 || colQs.length === 0) {
      setError('At least one Rows question and one Columns question are required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/data/tables/${activeTable.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          config: { rowQuestions: rowQs, colQuestions: colQs },
        }),
      });
      setDirty(false);
      await loadTables();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to save cross-table');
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
    if (!confirm(`Delete cross-table "${table.name}"?`)) return;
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

  const addToAxis = (axis: 'rows' | 'cols', stableId: string) => {
    if (!stableId) return;
    if (axis === 'rows') {
      setRowQs((prev) => (prev.includes(stableId) ? prev : [...prev, stableId]));
    } else {
      setColQs((prev) => (prev.includes(stableId) ? prev : [...prev, stableId]));
    }
    setDirty(true);
  };

  const removeFromAxis = (axis: 'rows' | 'cols', stableId: string) => {
    if (axis === 'rows') setRowQs((prev) => prev.filter((id) => id !== stableId));
    else setColQs((prev) => prev.filter((id) => id !== stableId));
    setDirty(true);
  };

  const moveInAxis = (axis: 'rows' | 'cols', index: number, dir: -1 | 1) => {
    const list = axis === 'rows' ? rowQs : colQs;
    const target = index + dir;
    if (target < 0 || target >= list.length) return;
    const next = [...list];
    [next[index], next[target]] = [next[target], next[index]];
    if (axis === 'rows') setRowQs(next);
    else setColQs(next);
    setDirty(true);
  };

  const handleAxisDrop = (axis: 'rows' | 'cols', e: React.DragEvent, dropIndex?: number) => {
    e.preventDefault();
    setDragOverAxis(null);
    if (!canEdit) return;
    const questionId = e.dataTransfer.getData('application/x-ct-question');
    const dragAxis = e.dataTransfer.getData('application/x-ct-axis');
    const dragIndexRaw = e.dataTransfer.getData('application/x-ct-index');
    if (questionId) {
      if (dropIndex === undefined) addToAxis(axis, questionId);
      else {
        const list = axis === 'rows' ? rowQs : colQs;
        if (!list.includes(questionId)) {
          const next = [...list];
          next.splice(dropIndex, 0, questionId);
          if (axis === 'rows') setRowQs(next);
          else setColQs(next);
          setDirty(true);
        }
      }
      return;
    }
    if (dragAxis === axis && dragIndexRaw !== '') {
      const from = Number(dragIndexRaw);
      const list = axis === 'rows' ? rowQs : colQs;
      if (!Number.isFinite(from) || from < 0 || from >= list.length) return;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      const insertAt = dropIndex === undefined ? next.length : dropIndex > from ? dropIndex - 1 : dropIndex;
      next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, moved);
      if (axis === 'rows') setRowQs(next);
      else setColQs(next);
      setDirty(true);
    }
  };

  const cellValue = (ri: number, ci: number): number => {
    if (!data) return 0;
    if (measure === 'row') return data.matrixRowPercent[ri]?.[ci] ?? 0;
    if (measure === 'col') return data.matrixColPercent[ri]?.[ci] ?? 0;
    if (measure === 'total') return data.matrixTotalPercent[ri]?.[ci] ?? 0;
    return data.matrix[ri]?.[ci] ?? 0;
  };

  const renderAxis = (axis: 'rows' | 'cols') => {
    const list = axis === 'rows' ? rowQs : colQs;
    const title = axis === 'rows' ? 'Rows' : 'Columns';
    return (
      <div
        className={`rounded-lg border-2 border-dashed p-2.5 ${
          dragOverAxis === axis ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 bg-slate-50/60'
        }`}
        onDragOver={(e) => {
          if (!canEdit) return;
          e.preventDefault();
          setDragOverAxis(axis);
        }}
        onDragLeave={() => setDragOverAxis((prev) => (prev === axis ? null : prev))}
        onDrop={(e) => handleAxisDrop(axis, e)}
      >
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase text-slate-500">{title}</span>
          <span className="text-[10px] text-slate-400">Drop questions here · order = nesting</span>
        </div>
        {list.length === 0 ? (
          <div className="rounded border border-dashed border-slate-300 bg-white p-3 text-center text-[11px] text-slate-400">
            Drag a question here or use + {title}
          </div>
        ) : (
          <div className="space-y-1">
            {list.map((id, index) => {
              const q = byId.get(id);
              return (
                <div
                  key={id}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-ct-axis', axis);
                    e.dataTransfer.setData('application/x-ct-index', String(index));
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (canEdit) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.stopPropagation();
                    handleAxisDrop(axis, e, index);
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
                    {q?.type === 'MULTIPLE_CHOICE' && (
                      <span className="shrink-0 rounded bg-amber-100 px-1 text-[9px] font-semibold text-amber-800">
                        MA
                      </span>
                    )}
                  </span>
                  {canEdit && (
                    <span className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveInAxis(axis, index, -1)}
                        className="rounded border border-slate-200 p-0.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === list.length - 1}
                        onClick={() => moveInAxis(axis, index, 1)}
                        className="rounded border border-slate-200 p-0.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFromAxis(axis, id)}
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
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
      {/* Table manager */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
        <Table2 className="h-4 w-4 text-indigo-600" />
        <span className="text-xs font-semibold text-slate-700">Saved Cross-tables</span>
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
              Add Table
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
          No saved cross-tables yet.{' '}
          {canEdit ? 'Click "Add Table" to create your first multi-question cross-table.' : ''}
        </div>
      ) : (
        <>
          {/* Builder */}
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
                      e.dataTransfer.setData('application/x-ct-question', q.stableId);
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
                          onClick={() => addToAxis('rows', q.stableId)}
                          className="rounded border border-slate-200 px-1 text-[9px] font-semibold text-slate-600 hover:bg-indigo-50"
                          title="Add to Rows"
                        >
                          +R
                        </button>
                        <button
                          type="button"
                          onClick={() => addToAxis('cols', q.stableId)}
                          className="rounded border border-slate-200 px-1 text-[9px] font-semibold text-slate-600 hover:bg-indigo-50"
                          title="Add to Columns"
                        >
                          +C
                        </button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {renderAxis('rows')}
            {renderAxis('cols')}
            <div className="space-y-2">
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500">
                  Show
                </label>
                <select
                  value={measure}
                  onChange={(e) =>
                    setMeasure(e.target.value as 'count' | 'row' | 'col' | 'total')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="count">Counts (n)</option>
                  <option value="row">Row %</option>
                  <option value="col">Column %</option>
                  <option value="total">Total %</option>
                </select>
              </div>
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
                  Base respondents: <strong>{data.totalResponses}</strong>
                  <div className="mt-1 text-[10px] text-slate-500">
                    MA questions count a respondent in every selected option; percentages use
                    respondent counts.
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Result table */}
          {!data ? (
            <div className="py-8 text-center text-sm text-slate-500">
              {loading
                ? 'Loading cross-table...'
                : 'Add at least one Rows question and one Columns question.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="border border-slate-200 px-3 py-2 text-left font-semibold text-slate-700">
                      {data.rowDimensions.map((d) => d.code).join(' × ') || 'Rows'} \{' '}
                      {data.colDimensions.map((d) => d.code).join(' × ') || 'Columns'}
                    </th>
                    {data.colNodes.map((cn) => (
                      <th
                        key={cn.key}
                        className={`border border-slate-200 px-2.5 py-2 text-center font-semibold ${
                          cn.isSubtotal ? 'bg-slate-100 text-slate-800' : 'text-slate-700'
                        }`}
                        title={`${cn.dimensionCode}: ${cn.dimensionLabel} — ${cn.label}`}
                      >
                        <span style={{ paddingLeft: `${cn.depth * 8}px` }}>
                          {cn.isSubtotal ? `${cn.label} (subtotal)` : cn.label}
                        </span>
                      </th>
                    ))}
                    <th className="border border-slate-200 bg-slate-100 px-3 py-2 text-center font-semibold text-slate-800">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rowNodes.map((rn, ri) => (
                    <tr key={rn.key} className={rn.isSubtotal ? 'bg-slate-50/70' : 'hover:bg-slate-50'}>
                      <th
                        className={`border border-slate-200 px-3 py-1.5 text-left ${
                          rn.isSubtotal ? 'font-semibold text-slate-800' : 'font-medium text-slate-700'
                        }`}
                      >
                        <span style={{ paddingLeft: `${rn.depth * 12}px` }}>
                          {rn.label}
                          {rn.isSubtotal ? ' (subtotal)' : ''}
                        </span>
                      </th>
                      {data.colNodes.map((cn, ci) => (
                        <td
                          key={cn.key}
                          className={`border border-slate-200 px-2.5 py-1.5 text-center ${
                            rn.isSubtotal || cn.isSubtotal
                              ? 'bg-slate-50 font-semibold text-slate-800'
                              : 'text-slate-800'
                          }`}
                        >
                          {cellValue(ri, ci)}
                          {measure !== 'count' ? '%' : ''}
                        </td>
                      ))}
                      <td className="border border-slate-200 bg-slate-50 px-3 py-1.5 text-center font-semibold text-slate-800">
                        {measure === 'count'
                          ? rn.count
                          : measure === 'row'
                            ? rn.count > 0
                              ? '100%'
                              : '0%'
                            : data.totalResponses > 0
                              ? `${Math.round((rn.count / data.totalResponses) * 1000) / 10}%`
                              : '0%'}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-semibold">
                    <th className="border border-slate-200 px-3 py-1.5 text-left text-slate-800">
                      Total
                    </th>
                    {data.colNodes.map((cn, ci) => (
                      <td
                        key={cn.key}
                        className="border border-slate-200 px-2.5 py-1.5 text-center text-slate-800"
                      >
                        {measure === 'count'
                          ? cn.count
                          : measure === 'row'
                            ? data.totalResponses > 0
                              ? `${Math.round((cn.count / data.totalResponses) * 1000) / 10}%`
                              : '0%'
                            : measure === 'col'
                              ? cn.count > 0
                                ? '100%'
                                : '0%'
                              : data.totalResponses > 0
                                ? `${Math.round((cn.count / data.totalResponses) * 1000) / 10}%`
                                : '0%'}
                      </td>
                    ))}
                    <td className="border border-slate-200 px-3 py-1.5 text-center text-slate-900">
                      {measure === 'count' ? data.totalResponses : '100%'}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-slate-400">
                Subtotal rows/columns aggregate nested questions. Row % = share within the row
                node; Column % = share within the column node; Total % = share of all respondents.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
