'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Maximize2, Minimize2, Sparkles, X } from 'lucide-react';
import { extractDeclaredFunctionNames, validateScriptSyntax } from '@/lib/surveyScript';
import { QuestionDef, ScriptLibraryContext } from '@/lib/types';

export interface CodeSampleItem {
  label: string;
  code: string;
}

export interface AutocompleteItem {
  insertText: string;
  label: string;
  category: 'Question' | 'Built-in' | 'Public Fn' | 'Private Fn';
  detail?: string;
}

interface CodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  rows?: number;
  samples?: CodeSampleItem[];
  questions?: QuestionDef[];
  scriptLibrary?: ScriptLibraryContext;
  helperHint?: React.ReactNode;
  accentColor?: 'indigo' | 'purple' | 'emerald' | 'amber';
}

const BUILTIN_COMPLETIONS: AutocompleteItem[] = [
  { insertText: 'if () {\n  \n} else {\n  \n}', label: 'if / else', category: 'Built-in', detail: 'Conditional branch' },
  { insertText: 'try {\n  \n} catch (err) {\n  \n}', label: 'try / catch', category: 'Built-in', detail: 'Error handling' },
  { insertText: 'foreach (item in ) {\n  \n}', label: 'foreach', category: 'Built-in', detail: 'Loop over array/options' },
  { insertText: 'for (let i = 0; i < ; i++) {\n  \n}', label: 'for loop', category: 'Built-in', detail: 'Indexed loop' },
  { insertText: 'while () {\n  \n}', label: 'while loop', category: 'Built-in', detail: 'While loop' },
  { insertText: 'error("")', label: 'error(msg)', category: 'Built-in', detail: 'Hard validation error' },
  { insertText: 'warn("")', label: 'warn(msg)', category: 'Built-in', detail: 'Soft validation warning' },
  { insertText: 'valid()', label: 'valid()', category: 'Built-in', detail: 'Mark validation passed' },
  { insertText: 'show()', label: 'show()', category: 'Built-in', detail: 'Show question / section' },
  { insertText: 'hide()', label: 'hide()', category: 'Built-in', detail: 'Hide question / section' },
  { insertText: 'showOption()', label: 'showOption(code)', category: 'Built-in', detail: 'Show answer option' },
  { insertText: 'hideOption()', label: 'hideOption(code)', category: 'Built-in', detail: 'Hide answer option' },
  { insertText: 'showAllOptions()', label: 'showAllOptions()', category: 'Built-in', detail: 'Clear hidden answer options' },
  { insertText: 'hideAllOptions()', label: 'hideAllOptions()', category: 'Built-in', detail: 'Hide all answer options' },
  { insertText: 'showRow()', label: 'showRow(code)', category: 'Built-in', detail: 'Show grid row' },
  { insertText: 'hideRow()', label: 'hideRow(code)', category: 'Built-in', detail: 'Hide grid row' },
  { insertText: 'showColumn()', label: 'showColumn(code)', category: 'Built-in', detail: 'Show grid column' },
  { insertText: 'hideColumn()', label: 'hideColumn(code)', category: 'Built-in', detail: 'Hide grid column' },
  { insertText: 'showQuestion("")', label: 'showQuestion(code)', category: 'Built-in', detail: 'Section script: show question' },
  { insertText: 'hideQuestion("")', label: 'hideQuestion(code)', category: 'Built-in', detail: 'Section script: hide question' },
  { insertText: 'setAnswer("", )', label: 'setAnswer(code, val)', category: 'Built-in', detail: 'Section script: set answer' },
  { insertText: 'setVar("", )', label: 'setVar(name, val)', category: 'Built-in', detail: 'Store section/survey variable' },
  { insertText: 'getVar("")', label: 'getVar(name)', category: 'Built-in', detail: 'Read section/survey variable' },
  { insertText: 'skip()', label: 'skip(target)', category: 'Built-in', detail: 'Skip to a question code / question' },
  { insertText: 'skipCurrent()', label: 'skipCurrent()', category: 'Built-in', detail: 'Skip the current question' },
  { insertText: 'goToEnd()', label: 'goToEnd()', category: 'Built-in', detail: 'Jump to the end of the survey' },
  { insertText: 'terminate("", "")', label: 'terminate(reason?, message?)', category: 'Built-in', detail: 'End interview as TERMINATED' },
  { insertText: 'submit()', label: 'submit()', category: 'Built-in', detail: 'Finish and submit now' },
  { insertText: 'hideBack()', label: 'hideBack()', category: 'Built-in', detail: 'Hide Back button' },
  { insertText: 'showBack()', label: 'showBack()', category: 'Built-in', detail: 'Show Back button' },
  { insertText: 'hideNext()', label: 'hideNext()', category: 'Built-in', detail: 'Hide Next/Submit button' },
  { insertText: 'showNext()', label: 'showNext()', category: 'Built-in', detail: 'Show Next/Submit button' },
  { insertText: 'format("Hello {0}", )', label: 'format(tpl, ...args)', category: 'Built-in', detail: 'Text piping {0}, {1}...' },
  { insertText: 'filter(, x => )', label: 'filter(arr, fn)', category: 'Built-in', detail: 'Filter array items' },
  { insertText: 'map(, x => )', label: 'map(arr, fn)', category: 'Built-in', detail: 'Transform array items' },
  { insertText: 'contains(, )', label: 'contains(arr, item)', category: 'Built-in', detail: 'Check membership (nested ok)' },
  { insertText: 'length()', label: 'length(arrOrStr)', category: 'Built-in', detail: 'Array or string length' },
  { insertText: 'isEmpty()', label: 'isEmpty(q)', category: 'Built-in', detail: 'True if unanswered' },
  { insertText: 'isAnswered()', label: 'isAnswered(q)', category: 'Built-in', detail: 'True if answered' },
  { insertText: 'selectedCodes()', label: 'selectedCodes(q)', category: 'Built-in', detail: 'Array of selected codes' },
  { insertText: 'RandomAnswer(this, [])', label: 'RandomAnswer(this | "Q1", excludeCodes)', category: 'Built-in', detail: 'Shuffle SA/MA options (Control or Section Start; this = current question)' },
  { insertText: 'RandomGridChoice(this, [])', label: 'RandomGridChoice(this | "Q13", excludeCodes)', category: 'Built-in', detail: 'Shuffle Grid SA/MA columns (Control or Section Start; this = current question)' },
];

const KEYWORDS = new Set([
  'if', 'else', 'for', 'foreach', 'while', 'loop', 'in', 'of', 'let', 'var', 'const',
  'return', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'function', 'new',
  'true', 'false', 'null', 'undefined', 'and', 'or', 'not', 'contains',
]);

const BUILTIN_NAMES = new Set([
  'error', 'fail', 'invalid', 'warn', 'warning', 'softwarn', 'valid', 'ok', 'pass',
  'show', 'hide', 'showOption', 'hideOption', 'showAllOptions', 'hideAllOptions',
  'showRow', 'hideRow', 'showColumn', 'hideColumn', 'showCol', 'hideCol',
  'showQuestion', 'hideQuestion', 'setAnswer', 'setVar', 'getVar',
  'skip', 'skipCurrent', 'goToEnd', 'terminate', 'submit',
  'hideBack', 'showBack', 'hideNext', 'showNext',
  'isEmpty', 'empty', 'isAnswered', 'count', 'length', 'len', 'selectedCodes',
  'contains', 'includes', 'format', 'textFormat', 'stringFormat', 'sprintf',
  'filter', 'map', 'find', 'some', 'every', 'reduce', 'flat', 'flatten', 'join',
  'push', 'slice', 'unique', 'number', 'num', 'parseFloat', 'parseInt', 'string', 'str',
  'boolean', 'bool', 'isArray', 'typeof',
  'abs', 'round', 'floor', 'ceil', 'min', 'max', 'sum', 'avg', 'regex', 'regexMatch',
  'jsonParse', 'jsonStringify', 'now', 'today', 'trim', 'lower', 'upper',
  'toLowerCase', 'toUpperCase',
  'RandomAnswer', 'RandomGridChoice',
  'this', 'value', 'answer', 'current', 'options', 'rows', 'columns', 'cols',
]);

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightCode(
  code: string,
  questionCodes: Set<string>,
  customFns: Set<string>
): string {
  const tokenRegex =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][a-zA-Z0-9_$]*\b)/g;

  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(code.slice(lastIndex, match.index));
    }
    const tok = match[0];
    const escaped = escapeHtml(tok);

    if (tok.startsWith('//') || tok.startsWith('/*')) {
      out += `<span class="text-slate-500 italic">${escaped}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      out += `<span class="text-amber-300">${escaped}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="text-orange-300">${escaped}</span>`;
    } else if (KEYWORDS.has(tok.toLowerCase())) {
      out += `<span class="text-fuchsia-400 font-semibold">${escaped}</span>`;
    } else if (questionCodes.has(tok.toLowerCase())) {
      out += `<span class="text-cyan-300 font-semibold">${escaped}</span>`;
    } else if (customFns.has(tok.toLowerCase())) {
      out += `<span class="text-emerald-300 font-semibold">${escaped}</span>`;
    } else if (BUILTIN_NAMES.has(tok) || BUILTIN_NAMES.has(tok.toLowerCase())) {
      out += `<span class="text-sky-300">${escaped}</span>`;
    } else {
      out += `<span class="text-slate-100">${escaped}</span>`;
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < code.length) {
    out += escapeHtml(code.slice(lastIndex));
  }
  if (code.endsWith('\n')) {
    out += ' ';
  }
  return out;
}

export function CodeEditor({
  value,
  onChange,
  label,
  placeholder,
  disabled = false,
  rows = 5,
  samples,
  questions = [],
  scriptLibrary,
  helperHint,
  accentColor = 'indigo',
}: CodeEditorProps) {
  const [fullScreen, setFullScreen] = useState(false);
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [acFilter, setAcFilter] = useState('');
  const [acIndex, setAcIndex] = useState(0);

  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inlinePreRef = useRef<HTMLPreElement | null>(null);
  const inlineGutterRef = useRef<HTMLDivElement | null>(null);

  const fsTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fsPreRef = useRef<HTMLPreElement | null>(null);
  const fsGutterRef = useRef<HTMLDivElement | null>(null);

  const syntax = useMemo(() => validateScriptSyntax(value), [value]);

  const privateFnNames = useMemo(
    () => extractDeclaredFunctionNames(scriptLibrary?.privateScript || ''),
    [scriptLibrary?.privateScript]
  );

  const privateFnSet = useMemo(
    () => new Set(privateFnNames.map((n) => n.toLowerCase())),
    [privateFnNames]
  );

  const questionCodesSet = useMemo(
    () => new Set(questions.map((q) => q.code.toLowerCase())),
    [questions]
  );

  const customFnSet = useMemo(() => {
    const s = new Set<string>(privateFnNames.map((n) => n.toLowerCase()));
    for (const pf of scriptLibrary?.publicFunctions || []) {
      s.add(pf.name.toLowerCase());
    }
    return s;
  }, [privateFnNames, scriptLibrary?.publicFunctions]);

  const autocompleteItems = useMemo<AutocompleteItem[]>(() => {
    const items: AutocompleteItem[] = [];

    for (const q of questions) {
      if (q.type === 'NOTE') continue;
      items.push({
        insertText: q.code,
        label: q.code,
        category: 'Question',
        detail: q.label.slice(0, 48),
      });
    }

    for (const fn of privateFnNames) {
      items.push({
        insertText: `${fn}()`,
        label: `${fn}()`,
        category: 'Private Fn',
        detail: 'Project private function',
      });
    }

    for (const pf of scriptLibrary?.publicFunctions || []) {
      if (privateFnSet.has(pf.name.toLowerCase())) continue;
      const sig = `${pf.name}(${(pf.params || []).join(', ')})`;
      items.push({
        insertText: `${pf.name}()`,
        label: sig,
        category: 'Public Fn',
        detail: 'Global public function',
      });
    }

    items.push(...BUILTIN_COMPLETIONS);
    return items;
  }, [questions, privateFnNames, privateFnSet, scriptLibrary?.publicFunctions]);

  const filteredAc = useMemo(() => {
    const q = acFilter.trim().toLowerCase();
    if (!q) return autocompleteItems.slice(0, 14);
    return autocompleteItems
      .filter((item) => item.label.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))
      .slice(0, 14);
  }, [autocompleteItems, acFilter]);

  // Esc key to exit fullscreen (or close autocomplete first)
  useEffect(() => {
    if (!fullScreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showAutocomplete) {
          setShowAutocomplete(false);
        } else {
          e.preventDefault();
          setFullScreen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreen, showAutocomplete]);

  // Focus fullscreen textarea when opened
  useEffect(() => {
    if (fullScreen && fsTextareaRef.current) {
      fsTextareaRef.current.focus();
    }
  }, [fullScreen]);

  const insertAtCursor = useCallback(
    (snippet: string, replaceWordPrefix = false) => {
      const ta = fullScreen ? fsTextareaRef.current : inlineTextareaRef.current;
      if (!ta) {
        onChange(value ? `${value}\n${snippet}` : snippet);
        return;
      }
      const start = ta.selectionStart ?? value.length;
      const end = ta.selectionEnd ?? value.length;
      let replaceStart = start;
      if (replaceWordPrefix) {
        const before = value.slice(0, start);
        const match = before.match(/[a-zA-Z_$][a-zA-Z0-9_$]*$/);
        if (match) {
          replaceStart = start - match[0].length;
        }
      }
      const next = value.slice(0, replaceStart) + snippet + value.slice(end);
      onChange(next);
      setShowAutocomplete(false);
      requestAnimationFrame(() => {
        ta.focus();
        const cursorPos = replaceStart + snippet.length;
        ta.setSelectionRange(cursorPos, cursorPos);
      });
    },
    [fullScreen, onChange, value]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showAutocomplete && filteredAc.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((i) => (i + 1) % filteredAc.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((i) => (i - 1 + filteredAc.length) % filteredAc.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = filteredAc[acIndex] || filteredAc[0];
        if (chosen) insertAtCursor(chosen.insertText, true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowAutocomplete(false);
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      const ta = e.currentTarget;
      const before = value.slice(0, ta.selectionStart ?? 0);
      const m = before.match(/[a-zA-Z_$][a-zA-Z0-9_$]*$/);
      setAcFilter(m ? m[0] : '');
      setAcIndex(0);
      setShowAutocomplete(true);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      const next = value.slice(0, start) + '  ' + value.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.setSelectionRange(start + 2, start + 2);
      });
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    onChange(nextVal);
    const pos = e.target.selectionStart ?? nextVal.length;
    const before = nextVal.slice(0, pos);
    const m = before.match(/[a-zA-Z_$][a-zA-Z0-9_$]*$/);
    if (m && m[0].length >= 2) {
      setAcFilter(m[0]);
      setAcIndex(0);
      setShowAutocomplete(true);
    } else if (showAutocomplete) {
      setShowAutocomplete(false);
    }
  };

  const lines = useMemo(() => {
    const split = (value || '').split('\n');
    return split.length > 0 ? split : [''];
  }, [value]);

  const highlightedHtml = useMemo(
    () => highlightCode(value || '', questionCodesSet, customFnSet),
    [value, questionCodesSet, customFnSet]
  );

  const syncScroll = (
    ta: HTMLTextAreaElement,
    pre: HTMLPreElement | null,
    gutter: HTMLDivElement | null
  ) => {
    if (pre) {
      pre.scrollTop = ta.scrollTop;
      pre.scrollLeft = ta.scrollLeft;
    }
    if (gutter) {
      gutter.scrollTop = ta.scrollTop;
    }
  };

  const sampleBtnCls =
    accentColor === 'purple'
      ? 'border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100'
      : accentColor === 'emerald'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
        : accentColor === 'amber'
          ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
          : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100';

  const renderEditorSurface = (isFs: boolean) => {
    const taRef = isFs ? fsTextareaRef : inlineTextareaRef;
    const preRef = isFs ? fsPreRef : inlinePreRef;
    const gutterRef = isFs ? fsGutterRef : inlineGutterRef;
    const minHeight = isFs ? '100%' : `${Math.max(rows, 3) * 20 + 20}px`;

    return (
      <div
        className={`relative flex overflow-hidden rounded-lg border bg-slate-950 font-mono text-xs leading-5 ${
          !syntax.valid ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-700'
        } ${isFs ? 'flex-1 min-h-0' : ''}`}
        style={isFs ? undefined : { height: minHeight }}
      >
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-10 shrink-0 select-none overflow-hidden border-r border-slate-800 bg-slate-900/90 py-2.5 text-right text-[11px] leading-5 text-slate-500"
        >
          {lines.map((_, idx) => {
            const lineNum = idx + 1;
            const isErrLine = !syntax.valid && syntax.line === lineNum;
            return (
              <div
                key={lineNum}
                className={`pr-2 ${isErrLine ? 'bg-rose-500/30 font-bold text-rose-300' : ''}`}
              >
                {lineNum}
              </div>
            );
          })}
        </div>

        {/* Highlighted Overlay + Transparent Textarea */}
        <div className="relative flex-1 overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre-wrap break-words p-2.5 font-mono text-xs leading-5"
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
          <textarea
            ref={taRef}
            disabled={disabled}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            placeholder={placeholder}
            value={value}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            onScroll={(e) => syncScroll(e.currentTarget, preRef.current, gutterRef.current)}
            className="relative z-10 h-full w-full resize-none bg-transparent p-2.5 font-mono text-xs leading-5 text-transparent caret-emerald-300 placeholder:text-slate-600 focus:outline-none"
          />

          {/* Autocomplete Dropdown */}
          {showAutocomplete && filteredAc.length > 0 && !disabled && (
            <div className="absolute bottom-2 right-2 z-30 w-72 max-h-56 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1 text-[10px] text-slate-400">
                <span>Autocomplete (Tab / Enter)</span>
                <button
                  type="button"
                  onClick={() => setShowAutocomplete(false)}
                  className="hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              {filteredAc.map((item, idx) => (
                <button
                  key={`${item.category}-${item.label}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertAtCursor(item.insertText, true);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] ${
                    idx === acIndex ? 'bg-indigo-600 text-white' : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono font-semibold">{item.label}</div>
                    {item.detail && (
                      <div className={`truncate text-[10px] ${idx === acIndex ? 'text-indigo-100' : 'text-slate-400'}`}>
                        {item.detail}
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                      item.category === 'Private Fn'
                        ? 'bg-amber-500/20 text-amber-300'
                        : item.category === 'Public Fn'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : item.category === 'Question'
                            ? 'bg-cyan-500/20 text-cyan-300'
                            : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    {item.category}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Code2 className="h-3.5 w-3.5 text-indigo-600" />
            {label}
          </span>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-1.5">
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              syntax.valid ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
            }`}
          >
            {syntax.valid ? 'Syntax OK' : `Syntax Error${syntax.line ? ` (L${syntax.line})` : ''}`}
          </span>

          {!disabled && (
            <button
              type="button"
              onClick={() => {
                setAcFilter('');
                setAcIndex(0);
                setShowAutocomplete((v) => !v);
              }}
              title="Show autocomplete (Ctrl+Space)"
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
            >
              <Sparkles className="h-3 w-3 text-indigo-500" />
              Suggest
            </button>
          )}

          <button
            type="button"
            onClick={() => setFullScreen(true)}
            title="Full Screen Editor"
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Maximize2 className="h-3 w-3" />
            Full Screen
          </button>
        </div>
      </div>

      {!disabled && samples && samples.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {samples.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => onChange(s.code)}
              className={`rounded border px-2 py-0.5 text-[11px] font-medium ${sampleBtnCls}`}
            >
              + {s.label}
            </button>
          ))}
        </div>
      )}

      {renderEditorSurface(false)}

      {!syntax.valid && <p className="text-[11px] font-medium text-rose-600">{syntax.error}</p>}
      {helperHint && <div className="text-[11px] text-slate-400">{helperHint}</div>}

      {/* Full Screen Overlay */}
      {fullScreen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3">
            <div className="flex items-center gap-3">
              <Code2 className="h-5 w-5 text-indigo-400" />
              <div>
                <div className="text-sm font-semibold text-white">{label || 'Script Editor'}</div>
                <div className="text-[11px] text-slate-400">
                  Press <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">Esc</kbd> to exit ·{' '}
                  <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">Ctrl+Space</kbd> for autocomplete
                </div>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-xs font-semibold ${
                  syntax.valid ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {syntax.valid ? 'Syntax OK' : syntax.error}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {!disabled && samples && samples.length > 0 && (
                <div className="hidden md:flex flex-wrap gap-1.5">
                  {samples.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => onChange(s.code)}
                      className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      + {s.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => setFullScreen(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                Exit Full Screen (Esc)
              </button>
            </div>
          </div>

          <div className="flex flex-1 min-h-0">
            <div className="flex flex-1 flex-col p-4 min-w-0">
              {renderEditorSurface(true)}
            </div>

            {/* Right Reference Sidebar */}
            <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-slate-800 bg-slate-900/70 p-4 space-y-5 lg:block">
              {questions.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Questions (Click to insert)
                  </h4>
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto">
                    {questions
                      .filter((q) => q.type !== 'NOTE')
                      .map((q) => (
                        <button
                          key={q.stableId}
                          type="button"
                          disabled={disabled}
                          onClick={() => insertAtCursor(q.code)}
                          className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-slate-800"
                        >
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono font-semibold text-cyan-300">
                            {q.code}
                          </span>
                          <span className="truncate text-slate-300">{q.label}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {privateFnNames.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Project Private Functions (Priority)
                  </h4>
                  <div className="mt-2 space-y-1">
                    {privateFnNames.map((fn) => (
                      <button
                        key={fn}
                        type="button"
                        disabled={disabled}
                        onClick={() => insertAtCursor(`${fn}()`)}
                        className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-slate-800"
                      >
                        <span className="font-mono text-amber-300">{fn}()</span>
                        <span className="text-[10px] text-slate-400">Private</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(scriptLibrary?.publicFunctions || []).length > 0 && (
                <div>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    Global Public Functions
                  </h4>
                  <div className="mt-2 space-y-1">
                    {(scriptLibrary?.publicFunctions || []).map((pf) => {
                      const overridden = privateFnSet.has(pf.name.toLowerCase());
                      return (
                        <button
                          key={pf.name}
                          type="button"
                          disabled={disabled}
                          onClick={() => insertAtCursor(`${pf.name}()`)}
                          className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-slate-800"
                        >
                          <span className="font-mono text-emerald-300">
                            {pf.name}({(pf.params || []).join(', ')})
                          </span>
                          {overridden && (
                            <span className="text-[10px] text-amber-400">Overridden</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Built-in Helpers
                </h4>
                <div className="mt-2 space-y-1">
                  {BUILTIN_COMPLETIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={disabled}
                      onClick={() => insertAtCursor(item.insertText)}
                      className="flex w-full flex-col rounded px-2 py-1 text-left text-xs hover:bg-slate-800"
                    >
                      <span className="font-mono text-sky-300">{item.label}</span>
                      {item.detail && <span className="text-[10px] text-slate-400">{item.detail}</span>}
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
