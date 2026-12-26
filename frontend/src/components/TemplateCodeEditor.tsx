'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Maximize2, Minimize2, X } from 'lucide-react';

export interface TemplateCompletion {
  label: string;
  insertText: string;
  detail?: string;
}

interface TemplateCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  language: 'css' | 'js';
  error?: string | null;
  completions?: TemplateCompletion[];
  rows?: number;
  readOnly?: boolean;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightCss(code: string): string {
  // Tokenize by simple regex, preserving whitespace.
  const escaped = escapeHtml(code);
  return escaped
    .replace(/\/\*[\s\S]*?\*\//g, (m) => `<span class="text-emerald-600">${m}</span>`)
    .replace(/(@[a-z-]+)/g, '<span class="text-fuchsia-600">$1</span>')
    .replace(/(--sv-[a-z0-9-]+)/g, '<span class="text-sky-700">$1</span>')
    .replace(/(#[0-9a-fA-F]{3,8})\b/g, '<span class="text-orange-600">$1</span>')
    .replace(/(\b\d+(?:\.\d+)?(?:px|ms|s|deg|%)?\b)/g, '<span class="text-violet-600">$1</span>')
    .replace(/(^|\n)([^{}\n:]+)(\s*\{)/g, '$1<span class="text-indigo-700">$2</span>$3');
}

function highlightJs(code: string): string {
  const escaped = escapeHtml(code);
  return escaped
    .replace(/\/\*[\s\S]*?\*\//g, (m) => `<span class="text-emerald-600">${m}</span>`)
    .replace(/(\/\/[^\n]*)/g, '<span class="text-emerald-600">$1</span>')
    .replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g, '<span class="text-orange-600">$1</span>')
    .replace(
      /\b(window|SurveyTemplateConfig|SurveyTemplateBridge|var|let|const|function|return|if|else|for|while|try|catch|new|true|false|null|undefined|this)\b/g,
      '<span class="text-indigo-700">$1</span>'
    )
    .replace(/(\b\d+(?:\.\d+)?\b)/g, '<span class="text-violet-600">$1</span>');
}

export function TemplateCodeEditor({
  value,
  onChange,
  language,
  error,
  completions = [],
  rows = 20,
  readOnly = false,
}: TemplateCodeEditorProps) {
  const [fullScreen, setFullScreen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [wordContext, setWordContext] = useState<{ start: number; end: number; word: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullScreen) {
        e.preventDefault();
        setFullScreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullScreen]);

  const highlighted = useMemo(
    () => (language === 'css' ? highlightCss(value) : highlightJs(value)),
    [value, language]
  );

  const lineCount = useMemo(() => Math.max(1, value.split('\n').length), [value]);

  const syncScroll = () => {
    if (preRef.current && textareaRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  const updateWordContext = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart;
    const before = el.value.slice(0, pos);
    const m = before.match(/[A-Za-z0-9_-]*$/);
    const word = m ? m[0] : '';
    const start = pos - word.length;
    const filtered = completions.filter(
      (c) =>
        !word ||
        c.label.toLowerCase().includes(word.toLowerCase()) ||
        c.insertText.toLowerCase().includes(word.toLowerCase())
    );
    if (word.length >= 1 && filtered.length > 0) {
      setWordContext({ start, end: pos, word });
      setSuggestOpen(true);
    } else {
      setSuggestOpen(false);
    }
  };

  const insertCompletion = (completion: TemplateCompletion) => {
    const el = textareaRef.current;
    if (!el || !wordContext) return;
    const next =
      el.value.slice(0, wordContext.start) + completion.insertText + el.value.slice(wordContext.end);
    onChange(next);
    setSuggestOpen(false);
    const caret = wordContext.start + completion.insertText.length;
    window.setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(caret, caret);
      }
    }, 0);
  };

  const filteredCompletions = useMemo(() => {
    if (!wordContext) return [];
    return completions
      .filter(
        (c) =>
          c.label.toLowerCase().includes(wordContext.word.toLowerCase()) ||
          c.insertText.toLowerCase().includes(wordContext.word.toLowerCase())
      )
      .slice(0, 8);
  }, [completions, wordContext]);

  const editorBody = (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-300 bg-white">
      <div className="relative flex min-h-0 flex-1 overflow-hidden font-mono text-[13px] leading-5">
        <div className="select-none border-r border-slate-200 bg-slate-50 px-2 py-2 text-right text-slate-400">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-0 overflow-auto whitespace-pre-wrap break-words p-2 text-slate-800"
            dangerouslySetInnerHTML={{ __html: highlighted + '\n' }}
          />
          <textarea
            ref={textareaRef}
            value={value}
            readOnly={readOnly}
            spellCheck={false}
            onChange={(e) => {
              onChange(e.target.value);
              updateWordContext(e.target);
            }}
            onClick={(e) => updateWordContext(e.currentTarget)}
            onKeyUp={(e) => {
              if (e.key === 'Escape') setSuggestOpen(false);
              else updateWordContext(e.currentTarget);
            }}
            onScroll={syncScroll}
            onBlur={() => window.setTimeout(() => setSuggestOpen(false), 150)}
            className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre-wrap break-words bg-transparent p-2 font-mono text-[13px] leading-5 text-transparent caret-slate-900 outline-none"
            style={{ WebkitTextFillColor: 'transparent' }}
            aria-label={language === 'css' ? 'CSS code editor' : 'JavaScript code editor'}
          />
          {suggestOpen && filteredCompletions.length > 0 && (
            <div className="absolute left-6 top-7 z-20 max-h-56 w-72 overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
              {filteredCompletions.map((c) => (
                <button
                  key={`${c.label}-${c.insertText}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertCompletion(c);
                  }}
                  className="flex w-full items-start justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-indigo-50"
                >
                  <span className="font-mono text-indigo-700">{c.label}</span>
                  {c.detail && <span className="shrink-0 text-[10px] text-slate-400">{c.detail}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {error && (
        <div className="border-t border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
    </div>
  );

  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/80 p-4">
        <div className="flex min-h-0 flex-1 flex-col rounded-xl bg-white p-4 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Code2 className="h-4 w-4 text-indigo-600" />
              {language === 'css' ? 'CSS' : 'JavaScript'} — Full Screen
            </div>
            <button
              type="button"
              onClick={() => setFullScreen(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <X className="h-3.5 w-3.5" />
              Exit Full Screen (Esc)
            </button>
          </div>
          <div className="min-h-0 flex-1">{editorBody}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setFullScreen(true)}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
        >
          <Maximize2 className="h-3 w-3" />
          Full Screen
        </button>
      </div>
      <div style={{ height: `${rows * 1.25 + 1}rem` }} className="flex">
        {editorBody}
      </div>
    </div>
  );
}
