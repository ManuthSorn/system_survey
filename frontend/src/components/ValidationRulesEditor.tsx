'use client';

import { Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { LANGUAGES } from '@/lib/i18n';
import { QuestionDef, ScriptLibraryContext, ValidationRule, ValidationSeverity } from '@/lib/types';
import { CodeEditor, CodeSampleItem } from './CodeEditor';
import { RichTextEditButton } from './RichTextEditButton';

interface ValidationRulesEditorProps {
  title?: string;
  rules: ValidationRule[];
  canEdit: boolean;
  supportedLanguages: string[];
  questions: QuestionDef[];
  scriptLibrary?: ScriptLibraryContext;
  samples?: CodeSampleItem[];
  defaultLanguage?: string;
  questionnaireId?: string;
  onChange: (next: ValidationRule[]) => void;
}

function makeRuleId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `val_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `val_${Math.random().toString(36).slice(2, 10)}`;
}

export function ValidationRulesEditor({
  title = 'Validation Rules (Soft / Hard)',
  rules,
  canEdit,
  supportedLanguages,
  questions,
  scriptLibrary,
  samples,
  defaultLanguage = 'en',
  questionnaireId,
  onChange,
}: ValidationRulesEditorProps) {
  const addRule = () => {
    onChange([
      ...rules,
      {
        id: makeRuleId(),
        name: `Rule ${rules.length + 1}`,
        severity: 'HARD',
        script: '',
        message: '',
        messageTranslations: {},
      },
    ]);
  };

  const updateRule = (id: string, patch: Partial<ValidationRule>) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChange(rules.filter((r) => r.id !== id));
  };

  const extraLangs = supportedLanguages.filter((c) => c !== 'en');

  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
          {title}
        </span>
        {canEdit && (
          <button
            type="button"
            onClick={addRule}
            className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <Plus className="h-3 w-3" />
            Add Rule
          </button>
        )}
      </div>

      {rules.length === 0 ? (
        <p className="text-[11px] text-slate-400">
          No validation rules added yet. Add Soft (warning, can continue) or Hard (error, blocks continue) rules.
        </p>
      ) : (
        <div className="space-y-3">
          {rules.map((rule, idx) => (
            <div
              key={rule.id}
              className={`rounded-lg border p-3 space-y-2.5 ${
                rule.severity === 'SOFT'
                  ? 'border-amber-200 bg-amber-50/40'
                  : 'border-rose-200 bg-rose-50/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">#{idx + 1}</span>
                  <select
                    disabled={!canEdit}
                    value={rule.severity}
                    onChange={(e) =>
                      updateRule(rule.id, { severity: e.target.value as ValidationSeverity })
                    }
                    className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      rule.severity === 'SOFT'
                        ? 'border-amber-300 bg-amber-100 text-amber-900'
                        : 'border-rose-300 bg-rose-100 text-rose-900'
                    }`}
                  >
                    <option value="HARD">Hard (Error — blocks continue)</option>
                    <option value="SOFT">Soft (Warning — allows continue)</option>
                  </select>
                </div>

                {canEdit && (
                  <button
                    type="button"
                    onClick={() => removeRule(rule.id)}
                    title="Delete rule"
                    className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-medium text-slate-600">
                    Message shown to user (Default)
                  </label>
                  <RichTextEditButton
                    title="Rule Message"
                    canEdit={canEdit}
                    html={rule.messageHtml}
                    plain={rule.message}
                    translationsHtml={rule.messageTranslationsHtml}
                    translationsPlain={rule.messageTranslations}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    initialLanguage="default"
                    questionnaireId={questionnaireId}
                    onSave={(value) => {
                      updateRule(rule.id, {
                        message: value.plain,
                        ...(value.html ? { messageHtml: value.html } : { messageHtml: undefined }),
                        messageTranslations: value.translationsPlain,
                        messageTranslationsHtml: value.translationsHtml,
                      });
                    }}
                  />
                </div>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={rule.message}
                  onChange={(e) =>
                    updateRule(rule.id, { message: e.target.value, messageHtml: undefined })
                  }
                  placeholder={
                    rule.severity === 'SOFT'
                      ? 'Warning message (interviewer can continue)...'
                      : 'Error message (must fix before continuing)...'
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                />
              </div>

              {extraLangs.length > 0 && (
                <div className="space-y-1.5 rounded border border-indigo-100 bg-white/80 p-2">
                  <div className="text-[10px] font-semibold text-indigo-800">
                    Optional Messages per Language
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {extraLangs.map((code) => {
                      const langName = LANGUAGES.find((l) => l.code === code)?.nativeName || code;
                      return (
                        <input
                          key={code}
                          type="text"
                          disabled={!canEdit}
                          placeholder={`${langName} message...`}
                          value={rule.messageTranslations?.[code] || ''}
                          onChange={(e) => {
                            const nextHtml = { ...(rule.messageTranslationsHtml || {}) };
                            delete nextHtml[code];
                            updateRule(rule.id, {
                              messageTranslations: {
                                ...(rule.messageTranslations || {}),
                                [code]: e.target.value,
                              },
                              ...(Object.keys(nextHtml).length > 0
                                ? { messageTranslationsHtml: nextHtml }
                                : { messageTranslationsHtml: undefined }),
                            });
                          }}
                          className="rounded border border-indigo-200 px-2 py-1 text-[11px]"
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              <CodeEditor
                label="Rule Condition / Script"
                value={rule.script}
                onChange={(next) => updateRule(rule.id, { script: next })}
                disabled={!canEdit}
                rows={3}
                questions={questions}
                scriptLibrary={scriptLibrary}
                samples={samples}
                accentColor={rule.severity === 'SOFT' ? 'amber' : 'purple'}
                placeholder={'// Expression (true = pass, false = fail):\nthis >= 18\n// Or script:\nif (this < 18) { error(); }'}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
