'use client';

import { useEffect, useState } from 'react';
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { DistributionLink, QuestionDef, QuotaRule } from '@/lib/types';
import { CompositeQuotaBuilder } from './CompositeQuotaBuilder';

interface LinkQuotasPanelProps {
  links: DistributionLink[];
  questions: QuestionDef[];
  canEdit: boolean;
  onUpdated: () => Promise<void>;
}

export function LinkQuotasPanel({
  links,
  questions,
  canEdit,
  onUpdated,
}: LinkQuotasPanelProps) {
  const quotableQuestions = questions.filter((q) => q.type !== 'NOTE' && q.type !== 'FILE_UPLOAD');

  if (links.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Create a link in the <strong>Distribution</strong> tab (or publish your questionnaire) first
        to configure overall and question-based quotas.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
        <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
        Survey Quotas (Overall & By Question: Age, Gender, Location...)
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {links.map((link) => (
          <LinkQuotaCard
            key={link.id}
            link={link}
            quotableQuestions={quotableQuestions}
            canEdit={canEdit}
            onUpdated={onUpdated}
          />
        ))}
      </div>

      {links.map((link) => (
        <CompositeQuotaBuilder
          key={`composite-${link.id}`}
          link={link}
          questions={questions}
          canEdit={canEdit}
          onUpdated={onUpdated}
        />
      ))}
    </div>
  );
}

function LinkQuotaCard({
  link,
  quotableQuestions,
  canEdit,
  onUpdated,
}: {
  link: DistributionLink;
  quotableQuestions: QuestionDef[];
  canEdit: boolean;
  onUpdated: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [maxOverall, setMaxOverall] = useState<string>(
    link.maxResponses != null ? String(link.maxResponses) : ''
  );
  const [showAddQuota, setShowAddQuota] = useState(false);
  const [qStableId, setQStableId] = useState<string>(quotableQuestions[0]?.stableId || '');
  const [operator, setOperator] = useState<'equals' | 'not_equals' | 'contains'>('equals');
  const [quotaValue, setQuotaValue] = useState('');
  const [quotaName, setQuotaName] = useState('');
  const [quotaMax, setQuotaMax] = useState('50');

  useEffect(() => {
    setMaxOverall(link.maxResponses != null ? String(link.maxResponses) : '');
  }, [link.maxResponses]);

  const selectedQuestion =
    quotableQuestions.find((q) => q.stableId === qStableId) || quotableQuestions[0];

  const patchLink = async (payload: Record<string, unknown>) => {
    setSaving(true);
    try {
      await apiFetch(`/links/${link.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await onUpdated();
    } finally {
      setSaving(false);
    }
  };

  const handleAddQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuestion || !quotaValue.trim()) return;
    const maxNum = Math.max(1, Number(quotaMax) || 1);
    const matchedOpt = selectedQuestion.options?.find((o) => o.id === quotaValue);
    const defaultName = matchedOpt
      ? `${selectedQuestion.label}: ${matchedOpt.label}`
      : `${selectedQuestion.label} (${quotaValue.trim()})`;

    const nextRule: QuotaRule = {
      id: `qta_${Math.random().toString(36).slice(2, 10)}`,
      name: quotaName.trim() || defaultName,
      questionStableId: selectedQuestion.stableId,
      operator,
      value: quotaValue.trim(),
      maxResponses: maxNum,
      isActive: true,
    };

    const existingRules = (link.quotas || []).map((q) => ({
      id: q.id,
      name: q.name,
      questionStableId: q.questionStableId,
      operator: q.operator,
      value: q.value,
      maxResponses: q.maxResponses,
      isActive: q.isActive,
    }));

    await patchLink({ quotas: [...existingRules, nextRule] });
    setQuotaName('');
    setQuotaValue('');
    setShowAddQuota(false);
  };

  const handleRemoveQuota = async (ruleId: string) => {
    const target = (link.quotas || []).find((q) => q.id === ruleId);
    if (target && !confirm(`Delete quota "${target.name}"?`)) return;
    const nextRules = (link.quotas || [])
      .filter((q) => q.id !== ruleId)
      .map((q) => ({
        id: q.id,
        name: q.name,
        questionStableId: q.questionStableId,
        operator: q.operator,
        value: q.value,
        maxResponses: q.maxResponses,
        isActive: q.isActive,
      }));
    await patchLink({ quotas: nextRules });
  };

  const handleDeleteAllQuotas = async () => {
    if (!confirm('Delete all overall and question quotas for this link?')) return;
    await patchLink({ maxResponses: null, quotas: [] });
  };

  const prodCount = link.productionCount ?? 0;
  const overallPct =
    link.maxResponses && link.maxResponses > 0
      ? Math.min(100, Math.round((prodCount / link.maxResponses) * 100))
      : null;

  const hasAnyQuota = link.maxResponses != null || (link.quotas && link.quotas.length > 0);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <div className="font-semibold text-slate-900">{link.name}</div>
          <div className="text-xs text-slate-500">Slug: /{link.slug}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && hasAnyQuota && (
            <button
              type="button"
              disabled={saving}
              onClick={handleDeleteAllQuotas}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete All Quotas
            </button>
          )}
          {canEdit && quotableQuestions.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAddQuota((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Question Quota
            </button>
          )}
        </div>
      </div>

      {/* Overall Limit */}
      <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-700">
            Overall Link Quota ({prodCount}
            {link.maxResponses ? ` / ${link.maxResponses}` : ''} completed)
          </span>
          {canEdit ? (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                placeholder="Unlimited"
                value={maxOverall}
                onChange={(e) => setMaxOverall(e.target.value)}
                className="w-24 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  patchLink({
                    maxResponses: maxOverall.trim() === '' ? null : Math.max(1, Number(maxOverall)),
                  })
                }
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Save
              </button>
              {link.maxResponses != null && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => patchLink({ maxResponses: null })}
                  className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              )}
            </div>
          ) : (
            <span className="text-slate-600">
              {link.maxResponses ? `${link.maxResponses} max` : 'Unlimited'}
            </span>
          )}
        </div>
        {overallPct !== null && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full ${
                overallPct >= 100 ? 'bg-rose-500' : 'bg-emerald-600'
              }`}
              style={{ width: `${overallPct}%` }}
            />
          </div>
        )}
      </div>

      {/* Add Segment Quota Rule */}
      {showAddQuota && canEdit && selectedQuestion && (
        <form
          onSubmit={handleAddQuota}
          className="space-y-2.5 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5 text-xs"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Question (e.g. Age, Gender, Location)
              </label>
              <select
                value={selectedQuestion.stableId}
                onChange={(e) => {
                  setQStableId(e.target.value);
                  setQuotaValue('');
                }}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                {quotableQuestions.map((q) => (
                  <option key={q.stableId} value={q.stableId}>
                    {q.code}: {q.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Condition</label>
              <select
                value={operator}
                onChange={(e) =>
                  setOperator(e.target.value as 'equals' | 'not_equals' | 'contains')
                }
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="equals">Equals</option>
                <option value="not_equals">Not equals</option>
                <option value="contains">Contains</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Target Answer</label>
              {selectedQuestion.options && selectedQuestion.options.length > 0 ? (
                <select
                  required
                  value={quotaValue}
                  onChange={(e) => setQuotaValue(e.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Choose option...</option>
                  {selectedQuestion.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : selectedQuestion.type === 'YES_NO' ? (
                <select
                  required
                  value={quotaValue}
                  onChange={(e) => setQuotaValue(e.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Choose...</option>
                  <option value="YES">Yes</option>
                  <option value="NO">No</option>
                </select>
              ) : (
                <input
                  type="text"
                  required
                  placeholder="e.g. Phnom Penh or 25"
                  value={quotaValue}
                  onChange={(e) => setQuotaValue(e.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Quota Label (optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Female 18-24"
                value={quotaName}
                onChange={(e) => setQuotaName(e.target.value)}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600">Max Responses</label>
              <input
                type="number"
                min={1}
                required
                value={quotaMax}
                onChange={(e) => setQuotaMax(e.target.value)}
                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddQuota(false)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Save Quota Rule
            </button>
          </div>
        </form>
      )}

      {/* Active Segment Quotas List */}
      {!link.quotas || link.quotas.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
          No question-level quotas configured yet. Click &quot;Add Question Quota&quot; to limit
          responses by Age, Gender, Location, or any question.
        </div>
      ) : (
        <div className="space-y-2">
          {link.quotas.map((rule) => {
            const current = rule.currentCount ?? 0;
            const pct = Math.min(100, Math.round((current / Math.max(1, rule.maxResponses)) * 100));
            const isFull = current >= rule.maxResponses;
            return (
              <div
                key={rule.id}
                className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{rule.name}</span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-semibold ${isFull ? 'text-rose-600' : 'text-slate-700'}`}
                    >
                      {current} / {rule.maxResponses} {isFull ? '(FULL)' : ''}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleRemoveQuota(rule.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                        title="Delete quota rule"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${isFull ? 'bg-rose-500' : 'bg-indigo-600'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
