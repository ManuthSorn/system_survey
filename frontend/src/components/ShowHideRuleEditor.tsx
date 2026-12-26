'use client';

import { AlertTriangle, Code2, ListFilter, Plus, Trash2 } from 'lucide-react';
import { simpleRulesToCode } from '@/lib/surveyScript';
import {
  ConditionGroup,
  ConditionOperator,
  ConditionRuleItem,
  QuestionDef,
  ScriptLibraryContext,
} from '@/lib/types';
import { CodeEditor, CodeSampleItem } from './CodeEditor';

interface ShowHideRuleEditorProps {
  question: QuestionDef;
  allQuestions: QuestionDef[];
  canEdit: boolean;
  scriptLibrary?: ScriptLibraryContext;
  controlSamples: CodeSampleItem[];
  onUpdate: (patch: Partial<QuestionDef>) => void;
}

const OPERATORS: Array<{ value: ConditionOperator; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'equals (=)', needsValue: true },
  { value: 'not_equals', label: 'not equals (!=)', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'not_contains', label: 'not contains', needsValue: true },
  { value: 'greater_than', label: 'greater than (>)', needsValue: true },
  { value: 'less_than', label: 'less than (<)', needsValue: true },
  { value: 'greater_or_equal', label: 'greater or equal (>=)', needsValue: true },
  { value: 'less_or_equal', label: 'less or equal (<=)', needsValue: true },
  { value: 'is_empty', label: 'is empty', needsValue: false },
  { value: 'is_not_empty', label: 'is answered (not empty)', needsValue: false },
];

function makeRuleId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `cond_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `cond_${Math.random().toString(36).slice(2, 10)}`;
}

function getNormalizedRules(q: QuestionDef): ConditionRuleItem[] {
  if (q.conditionGroup?.rules && q.conditionGroup.rules.length > 0) {
    return q.conditionGroup.rules;
  }
  if (q.condition && q.condition.questionStableId) {
    return [
      {
        id: 'legacy_1',
        questionStableId: q.condition.questionStableId,
        operator: q.condition.operator,
        value: q.condition.value,
      },
    ];
  }
  return [];
}

export function ShowHideRuleEditor({
  question,
  allQuestions,
  canEdit,
  scriptLibrary,
  controlSamples,
  onUpdate,
}: ShowHideRuleEditorProps) {
  const mode: 'simple' | 'code' =
    question.conditionMode ||
    (question.controlScript && !question.conditionGroup?.rules?.length && !question.condition
      ? 'code'
      : 'simple');

  const rules = getNormalizedRules(question);
  const currentIdx = allQuestions.findIndex((x) => x.stableId === question.stableId);
  const availableQuestions = allQuestions.filter(
    (q) => q.stableId !== question.stableId && q.type !== 'NOTE'
  );

  const setSimpleRules = (nextRules: ConditionRuleItem[]) => {
    const group: ConditionGroup | null = nextRules.length > 0 ? { rules: nextRules } : null;
    onUpdate({
      conditionMode: 'simple',
      conditionGroup: group,
      condition:
        nextRules.length === 1 && nextRules[0].questionStableId
          ? {
              questionStableId: nextRules[0].questionStableId,
              operator: nextRules[0].operator,
              value: nextRules[0].value,
            }
          : null,
    });
  };

  const addSimpleRule = () => {
    const defaultTarget = availableQuestions[0]?.stableId || '';
    setSimpleRules([
      ...rules,
      {
        id: makeRuleId(),
        questionStableId: defaultTarget,
        operator: 'equals',
        value: '',
        connector: rules.length > 0 ? 'AND' : undefined,
      },
    ]);
  };

  const switchToCodeMode = () => {
    const generated = simpleRulesToCode(question.conditionGroup, question.condition, allQuestions);
    onUpdate({
      conditionMode: 'code',
      controlScript: generated || question.controlScript || '',
    });
  };

  const switchToSimpleMode = () => {
    onUpdate({ conditionMode: 'simple' });
  };

  const generatedPreview =
    rules.length > 0 ? simpleRulesToCode({ rules }, null, allQuestions) : '';

  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">Show / Hide &amp; Control Logic</span>
        <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={switchToSimpleMode}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
              mode === 'simple'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ListFilter className="h-3 w-3" />
            Simple Mode
          </button>
          <button
            type="button"
            onClick={switchToCodeMode}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
              mode === 'code'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code2 className="h-3 w-3" />
            Code Mode
          </button>
        </div>
      </div>

      {mode === 'simple' ? (
        <div className="space-y-2.5">
          {rules.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-3 text-center">
              <p className="text-xs text-slate-500">Always shown (no conditions).</p>
              {canEdit && (
                <button
                  type="button"
                  disabled={availableQuestions.length === 0}
                  onClick={addSimpleRule}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Show/Hide Condition
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {rules.map((rule, idx) => {
                const targetQ = allQuestions.find((q) => q.stableId === rule.questionStableId);
                const targetIdx = allQuestions.findIndex((q) => q.stableId === rule.questionStableId);
                const isOutOfOrder = targetIdx !== -1 && targetIdx >= currentIdx;
                const opMeta = OPERATORS.find((o) => o.value === rule.operator);

                const updateRule = (patch: Partial<ConditionRuleItem>) => {
                  setSimpleRules(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
                };

                return (
                  <div
                    key={rule.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2"
                  >
                    {idx > 0 && (
                      <div className="flex items-center gap-2">
                        <select
                          disabled={!canEdit}
                          value={rule.connector || 'AND'}
                          onChange={(e) =>
                            updateRule({ connector: e.target.value as 'AND' | 'OR' })
                          }
                          className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                        >
                          <option value="AND">AND</option>
                          <option value="OR">OR</option>
                        </select>
                        <span className="text-[11px] text-slate-400">join with previous condition</span>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <select
                        disabled={!canEdit}
                        value={rule.questionStableId}
                        onChange={(e) => updateRule({ questionStableId: e.target.value, value: '' })}
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="">Select question...</option>
                        {availableQuestions.map((q) => {
                          const qIdx = allQuestions.findIndex((x) => x.stableId === q.stableId);
                          const laterTag = qIdx >= currentIdx ? ' [Later in flow!]' : '';
                          return (
                            <option key={q.stableId} value={q.stableId}>
                              {q.code}: {q.label.slice(0, 32)}
                              {laterTag}
                            </option>
                          );
                        })}
                      </select>

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setSimpleRules(rules.filter((_, i) => i !== idx))}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove condition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {isOutOfOrder && (
                      <div className="flex items-center gap-1.5 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          Warning: {targetQ?.code} is not earlier in the flow than {question.code}.
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        disabled={!canEdit}
                        value={rule.operator}
                        onChange={(e) => updateRule({ operator: e.target.value as ConditionOperator })}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {OPERATORS.map((op) => (
                          <option key={op.value} value={op.value}>
                            {op.label}
                          </option>
                        ))}
                      </select>

                      {opMeta?.needsValue !== false && (
                        <>
                          {targetQ &&
                          (targetQ.type === 'SINGLE_CHOICE' ||
                            targetQ.type === 'MULTIPLE_CHOICE' ||
                            targetQ.type === 'DROPDOWN') &&
                          (targetQ.options || []).length > 0 ? (
                            <select
                              disabled={!canEdit}
                              value={rule.value}
                              onChange={(e) => updateRule({ value: e.target.value })}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="">Choose answer...</option>
                              {(targetQ.options || []).map((o) => (
                                <option key={o.id} value={String(o.code)}>
                                  [{o.code}] {o.label}
                                </option>
                              ))}
                            </select>
                          ) : targetQ?.type === 'YES_NO' ? (
                            <select
                              disabled={!canEdit}
                              value={rule.value}
                              onChange={(e) => updateRule({ value: e.target.value })}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="">Choose Yes/No...</option>
                              <option value="YES">YES</option>
                              <option value="NO">NO</option>
                            </select>
                          ) : (
                            <input
                              type="text"
                              disabled={!canEdit}
                              placeholder="Answer value..."
                              value={rule.value}
                              onChange={(e) => updateRule({ value: e.target.value })}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              {canEdit && (
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={addSimpleRule}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    <Plus className="h-3 w-3" />
                    Add Condition (AND / OR)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimpleRules([])}
                    className="text-[11px] text-rose-600 hover:underline"
                  >
                    Clear All
                  </button>
                </div>
              )}

              {generatedPreview && (
                <div className="rounded border border-slate-200 bg-slate-900 p-2 text-[10px] text-slate-300">
                  <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                    <span>Auto-converted Code Preview (switches to Code Mode automatically):</span>
                  </div>
                  <pre className="overflow-x-auto font-mono text-sky-300">{generatedPreview}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <CodeEditor
          label="Control Script (Show/Hide & Option Filtering)"
          value={question.controlScript ?? ''}
          onChange={(next) => onUpdate({ conditionMode: 'code', controlScript: next || null })}
          disabled={!canEdit}
          rows={6}
          samples={controlSamples}
          questions={allQuestions}
          scriptLibrary={scriptLibrary}
          placeholder={'if (Q1 == 1 && Q2 > 18) {\n  show();\n} else {\n  hide();\n}'}
          helperHint="Use this for the current question (for example RandomAnswer(this, [2, 3]) or Q13 for another question). Supports show/hide, option/row/column control, skip/terminate, loops, try/catch, filter/map/contains, public & private functions, and RandomAnswer / RandomGridChoice."
        />
      )}
    </div>
  );
}
