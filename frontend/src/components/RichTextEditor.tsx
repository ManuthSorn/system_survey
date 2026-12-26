'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Eraser,
  Eye,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Palette,
  Redo2,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  Undo2,
  Unlink,
  X,
} from 'lucide-react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Image } from '@tiptap/extension-image';
import { Link } from '@tiptap/extension-link';
import { TextAlign } from '@tiptap/extension-text-align';
import { Highlight } from '@tiptap/extension-highlight';
import { Underline as UnderlineMark } from '@tiptap/extension-underline';
import { Superscript as SuperscriptMark } from '@tiptap/extension-superscript';
import { Subscript as SubscriptMark } from '@tiptap/extension-subscript';
import { LANGUAGES } from '@/lib/i18n';
import { compressOptionImage, uploadOptionImage } from '@/lib/imageUtils';
import { cacheSingleMediaDataUrl } from '@/lib/offlineCache';
import {
  cleanPastedHtml,
  derivedPlainFromHtml,
  normalizeCleanHtml,
  plainToHtml,
  richHtmlToPlainText,
  sanitizeRichHtml,
} from '@/lib/richText';
import { RichText } from './RichText';

export interface RichTextEditorSaveValue {
  html: string;
  plain: string;
  translationsHtml: Record<string, string>;
  translationsPlain: Record<string, string>;
}

export interface RichTextEditorProps {
  title: string;
  html: string;
  plain: string;
  translationsHtml?: Record<string, string>;
  translationsPlain?: Record<string, string>;
  defaultLanguage?: string;
  supportedLanguages?: string[];
  /** Current builder language ('default' or a language code). */
  initialLanguage?: string;
  canEdit?: boolean;
  questionnaireId?: string;
  onSave: (value: RichTextEditorSaveValue) => void;
  onClose: () => void;
}

interface TabContent {
  html: string;
  plain: string;
}

const TEXT_COLOR_PRESETS = [
  '#111827',
  '#374151',
  '#dc2626',
  '#ea580c',
  '#d97706',
  '#16a34a',
  '#0284c7',
  '#4f46e5',
  '#9333ea',
  '#db2777',
  '#ffffff',
  '#000000',
];

const HIGHLIGHT_COLOR_PRESETS = [
  '#fef08a',
  '#fde68a',
  '#fdba74',
  '#fca5a5',
  '#f9a8d4',
  '#d8b4fe',
  '#93c5fd',
  '#86efac',
  '#a7f3d0',
  '#e2e8f0',
  '#ffffff',
];

const FONT_FAMILIES = [
  { label: 'Template default', value: '' },
  { label: 'Noto Sans Khmer', value: "'Noto Sans Khmer', 'Khmer OS Siemreap', sans-serif" },
  { label: 'Kantumruy Pro', value: "'Kantumruy Pro', 'Noto Sans Khmer', sans-serif" },
  { label: 'Khmer OS Siemreap', value: "'Khmer OS Siemreap', 'Noto Sans Khmer', sans-serif" },
  { label: 'Khmer OS Battambang', value: "'Khmer OS Battambang', 'Noto Sans Khmer', serif" },
  { label: 'Inter', value: "'Inter', Arial, sans-serif" },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: "'Times New Roman', serif" },
  { label: 'Courier New', value: "'Courier New', monospace" },
];

const FONT_SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '36px'];
const LINE_HEIGHTS = [
  { label: 'Default', value: '' },
  { label: '1.0', value: '1' },
  { label: '1.15', value: '1.15' },
  { label: '1.5', value: '1.5' },
  { label: '2.0', value: '2' },
];

interface ToolbarState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  superscript: boolean;
  subscript: boolean;
  bulletList: boolean;
  orderedList: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
  link: boolean;
  canUndo: boolean;
  canRedo: boolean;
  textColor: string;
  highlightColor: string;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
}

const EMPTY_TOOLBAR: ToolbarState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  superscript: false,
  subscript: false,
  bulletList: false,
  orderedList: false,
  align: 'left',
  link: false,
  canUndo: false,
  canRedo: false,
  textColor: '#111827',
  highlightColor: '#fef08a',
  fontFamily: '',
  fontSize: '',
  lineHeight: '',
};

function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.nativeName || code.toUpperCase();
}

function sourceToEditorContent(raw: string): string {
  const clean = sanitizeRichHtml(raw);
  if (!clean) return '';
  if (!/<[a-z!/][^>]*>/i.test(clean)) return plainToHtml(clean);
  return clean;
}

function ColorMenu({
  title,
  presets,
  current,
  onApply,
  onClear,
  onClose,
}: {
  title: string;
  presets: string[];
  current: string;
  onApply: (color: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const initialHex = /^#[0-9a-f]{6}$/i.test(current) ? current : '#111827';
  const [hex, setHex] = useState(initialHex);
  const [error, setError] = useState('');

  const applyHex = () => {
    const next = hex.trim();
    if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(next)) {
      setError('Enter a HEX color such as #1d4ed8.');
      return;
    }
    setError('');
    onApply(next);
  };

  return (
    <div className="absolute left-0 top-full z-40 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-2.5 shadow-xl">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-700">{title}</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close color picker"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {presets.map((color) => (
          <button
            key={color}
            type="button"
            title={color}
            aria-label={`${title}: ${color}`}
            onClick={() => {
              onApply(color);
              onClose();
            }}
            className={`h-6 w-full rounded-md border ${
              current.toLowerCase() === color.toLowerCase()
                ? 'border-indigo-600 ring-2 ring-indigo-200'
                : 'border-slate-200'
            }`}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        <input
          type="color"
          value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : initialHex}
          onChange={(e) => {
            setHex(e.target.value);
            setError('');
          }}
          className="h-7 w-8 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
          aria-label="Custom color picker"
        />
        <input
          type="text"
          value={hex}
          onChange={(e) => {
            setHex(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              applyHex();
            }
          }}
          placeholder="#1d4ed8"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono focus:border-indigo-500 focus:outline-none"
          aria-label="Custom HEX color"
        />
        <button
          type="button"
          onClick={applyHex}
          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          Apply
        </button>
      </div>
      {error && <p className="mt-1 text-[11px] text-rose-600">{error}</p>}
      <button
        type="button"
        onClick={() => {
          onClear();
          onClose();
        }}
        className="mt-2 w-full rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
      >
        Clear (use template default)
      </button>
    </div>
  );
}

function ToolButton({
  onClick,
  active = false,
  disabled = false,
  title,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-1.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-indigo-300 bg-indigo-100 text-indigo-800'
          : 'border-transparent bg-white text-slate-600 hover:border-slate-200 hover:bg-slate-50 hover:text-slate-900'
      }`}
    >
      {children}
    </button>
  );
}

export function RichTextEditor({
  title,
  html,
  plain,
  translationsHtml,
  translationsPlain,
  defaultLanguage = 'en',
  supportedLanguages = [],
  initialLanguage = 'default',
  canEdit = true,
  questionnaireId,
  onSave,
  onClose,
}: RichTextEditorProps) {
  const baseLanguage = defaultLanguage || 'en';

  const tabLanguages = useMemo(() => {
    const list: string[] = [baseLanguage];
    for (const lang of supportedLanguages) {
      if (lang && !list.includes(lang)) list.push(lang);
    }
    for (const lang of Object.keys(translationsHtml || {})) {
      if (lang && !list.includes(lang)) list.push(lang);
    }
    for (const lang of Object.keys(translationsPlain || {})) {
      if (lang && !list.includes(lang)) list.push(lang);
    }
    if (initialLanguage && initialLanguage !== 'default' && !list.includes(initialLanguage)) {
      list.push(initialLanguage);
    }
    return list;
  }, [
    baseLanguage,
    supportedLanguages,
    translationsHtml,
    translationsPlain,
    initialLanguage,
  ]);

  const tabKeyForLanguage = (lang: string) => (lang === baseLanguage ? 'base' : lang);
  const initialTabKey =
    initialLanguage && initialLanguage !== 'default'
      ? tabKeyForLanguage(initialLanguage)
      : 'base';

  const buildContents = (): Record<string, TabContent> => {
    const next: Record<string, TabContent> = {};
    const baseHtml = normalizeCleanHtml(html) || plainToHtml(plain || '');
    next.base = { html: baseHtml, plain: plain || richHtmlToPlainText(baseHtml) };
    for (const lang of tabLanguages) {
      if (lang === baseLanguage) continue;
      const translatedHtml = translationsHtml?.[lang] || '';
      const translatedPlain = translationsPlain?.[lang] || '';
      const normalized = normalizeCleanHtml(translatedHtml);
      next[lang] = {
        html: normalized || plainToHtml(translatedPlain),
        plain: translatedPlain || richHtmlToPlainText(normalized),
      };
    }
    return next;
  };

  const [contents] = useState<Record<string, TabContent>>(buildContents);
  const initialContents = contents;
  const [activeTab, setActiveTab] = useState<string>(
    initialContents[initialTabKey] ? initialTabKey : 'base'
  );
  const [sourceHtml, setSourceHtml] = useState<string>(
    initialContents[initialTabKey]?.html || initialContents.base?.html || ''
  );
  const [view, setView] = useState<'visual' | 'source'>('visual');
  const [openColorMenu, setOpenColorMenu] = useState<'text' | 'highlight' | null>(null);
  const [actionError, setActionError] = useState('');
  const [uploading, setUploading] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const contentsRef = useRef<Record<string, TabContent>>(initialContents);
  const activeTabRef = useRef<string>(activeTab);
  const sourceHtmlRef = useRef<string>(sourceHtml);
  const viewRef = useRef<'visual' | 'source'>(view);

  useEffect(() => {
    contentsRef.current = contents;
  }, [contents]);
  activeTabRef.current = activeTab;
  sourceHtmlRef.current = sourceHtml;
  viewRef.current = view;

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: canEdit,
      extensions: [
        StarterKit.configure({
          link: false,
          underline: false,
          heading: { levels: [1, 2, 3] },
        }),
        TextStyleKit,
        Placeholder.configure({ placeholder: 'Type text here…' }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: 'https',
          protocols: ['tel'],
          HTMLAttributes: {
            target: '_blank',
            rel: 'noopener noreferrer nofollow',
          },
          isAllowedUri: (url, ctx) => /^\/(?!\/)/.test(url) || /^#/.test(url) || ctx.defaultValidate(url),
        }),
        UnderlineMark,
        TextAlign.configure({
          types: ['heading', 'paragraph'],
        }),
        Highlight.configure({ multicolor: true }),
        SuperscriptMark,
        SubscriptMark,
        Image.configure({ allowBase64: true }),
      ],
      content: initialContents[initialTabKey]?.html || initialContents.base?.html || '',
      editorProps: {
        attributes: {
          class: 'rich-text-editor-content focus:outline-none',
          'aria-label': `${title} editor`,
        },
        transformPastedHTML: (pasted) => cleanPastedHtml(pasted),
      },
      onUpdate: ({ editor: currentEditor }) => {
        const nextHtml = currentEditor.getHTML();
        sourceHtmlRef.current = nextHtml;
        setSourceHtml(nextHtml);
      },
    },
    []
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handler);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const toolbar = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => {
      if (!currentEditor) return EMPTY_TOOLBAR;
      const textStyle = currentEditor.getAttributes('textStyle') as {
        color?: string;
        fontFamily?: string;
        fontSize?: string;
        lineHeight?: string;
      };
      const highlightAttrs = currentEditor.getAttributes('highlight') as { color?: string };
      const align = currentEditor.isActive({ textAlign: 'center' })
        ? 'center'
        : currentEditor.isActive({ textAlign: 'right' })
          ? 'right'
          : currentEditor.isActive({ textAlign: 'justify' })
            ? 'justify'
            : 'left';
      return {
        bold: currentEditor.isActive('bold'),
        italic: currentEditor.isActive('italic'),
        underline: currentEditor.isActive('underline'),
        strike: currentEditor.isActive('strike'),
        superscript: currentEditor.isActive('superscript'),
        subscript: currentEditor.isActive('subscript'),
        bulletList: currentEditor.isActive('bulletList'),
        orderedList: currentEditor.isActive('orderedList'),
        align,
        link: currentEditor.isActive('link'),
        canUndo: currentEditor.can().undo(),
        canRedo: currentEditor.can().redo(),
        textColor: textStyle.color || '#111827',
        highlightColor: highlightAttrs.color || '#fef08a',
        fontFamily: textStyle.fontFamily || '',
        fontSize: textStyle.fontSize || '',
        lineHeight: textStyle.lineHeight || '',
      };
    },
  }) || EMPTY_TOOLBAR;

  const toolbarDisabled = !canEdit || !editor || view === 'source';
  const cleanPreviewHtml = useMemo(() => sanitizeRichHtml(sourceHtml), [sourceHtml]);

  const commitCurrentIntoRef = (rawOverride?: string): Record<string, TabContent> => {
    const currentRaw = rawOverride !== undefined ? rawOverride : sourceHtmlRef.current;
    const clean = normalizeCleanHtml(currentRaw);
    const tab = activeTabRef.current;
    contentsRef.current = {
      ...contentsRef.current,
      [tab]: { html: clean, plain: derivedPlainFromHtml(clean) },
    };
    return contentsRef.current;
  };

  const handleTabChange = (nextTab: string) => {
    if (nextTab === activeTabRef.current) return;
    const currentRaw =
      viewRef.current === 'visual' && editor ? editor.getHTML() : sourceHtmlRef.current;
    const nextContents = commitCurrentIntoRef(currentRaw);
    const target = nextContents[nextTab] || { html: '', plain: '' };
    activeTabRef.current = nextTab;
    setActiveTab(nextTab);
    sourceHtmlRef.current = target.html;
    setSourceHtml(target.html);
    setOpenColorMenu(null);
    setActionError('');
    if (editor) {
      editor.commands.setContent(target.html || '<p></p>', { emitUpdate: false });
    }
  };

  const handleToggleView = () => {
    if (view === 'visual') {
      const current = editor ? editor.getHTML() : sourceHtml;
      sourceHtmlRef.current = current;
      setSourceHtml(current);
      setView('source');
      setOpenColorMenu(null);
      return;
    }
    const nextEditorHtml = sourceToEditorContent(sourceHtml);
    if (editor) {
      editor.commands.setContent(nextEditorHtml || '<p></p>', { emitUpdate: false });
    }
    const normalized = editor ? editor.getHTML() : nextEditorHtml;
    sourceHtmlRef.current = normalized;
    setSourceHtml(normalized);
    setView('visual');
  };

  const handleSave = () => {
    const currentRaw =
      viewRef.current === 'visual' && editor ? editor.getHTML() : sourceHtmlRef.current;
    const nextContents = commitCurrentIntoRef(currentRaw);
    const baseClean = normalizeCleanHtml(nextContents.base?.html || '');
    const translationsHtmlOut: Record<string, string> = {};
    const translationsPlainOut: Record<string, string> = {};
    for (const lang of tabLanguages) {
      if (lang === baseLanguage) continue;
      const clean = normalizeCleanHtml(nextContents[lang]?.html || '');
      if (!clean) continue;
      translationsHtmlOut[lang] = clean;
      translationsPlainOut[lang] = derivedPlainFromHtml(clean);
    }
    onSave({
      html: baseClean,
      plain: derivedPlainFromHtml(baseClean),
      translationsHtml: translationsHtmlOut,
      translationsPlain: translationsPlainOut,
    });
  };

  const applyLink = () => {
    if (!editor || toolbarDisabled) return;
    const { from, to } = editor.state.selection;
    if (from === to && !editor.isActive('link')) {
      setActionError('Select the text you want to link first.');
      return;
    }
    const previous = (editor.getAttributes('link').href as string | undefined) || '';
    const input = window.prompt('Link URL (leave empty to remove link)', previous);
    if (input === null) return;
    const trimmed = input.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setActionError('');
      return;
    }
    if (/^\s*(?:javascript|vbscript|data):/i.test(trimmed)) {
      setActionError('That link type is not allowed.');
      return;
    }
    let href = trimmed;
    if (!/^(?:https?:|mailto:|tel:|\/|#)/i.test(href)) {
      href = `https://${href}`;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setActionError('');
  };

  const handleImageFile = async (file: File) => {
    if (!editor || !canEdit) return;
    setActionError('');
    setUploading(true);
    try {
      let src = '';
      if (questionnaireId) {
        const res = await uploadOptionImage(questionnaireId, file);
        await cacheSingleMediaDataUrl(res.url, res.dataUrl);
        src = res.url;
      } else {
        const compressed = await compressOptionImage(file);
        src = compressed.dataUrl;
      }
      if (viewRef.current === 'source') {
        const current = sourceHtmlRef.current;
        const imgTag = `<img src="${src.replace(/"/g, '&quot;')}" alt="${file.name.replace(/"/g, '&quot;')}" />`;
        const next = `${current}${imgTag}`;
        sourceHtmlRef.current = next;
        setSourceHtml(next);
        editor.commands.setContent(sourceToEditorContent(next) || '<p></p>', { emitUpdate: false });
      } else {
        editor.chain().focus().setImage({ src, alt: file.name }).run();
        const nextHtml = editor.getHTML();
        sourceHtmlRef.current = nextHtml;
        setSourceHtml(nextHtml);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to upload image.');
    } finally {
      setUploading(false);
    }
  };

  const setColor = (color: string | null) => {
    if (!editor || toolbarDisabled) return;
    if (!color) {
      editor.chain().focus().unsetColor().run();
      return;
    }
    editor.chain().focus().setColor(color).run();
  };

  const setHighlight = (color: string | null) => {
    if (!editor || toolbarDisabled) return;
    if (!color) {
      editor.chain().focus().unsetHighlight().run();
      return;
    }
    editor.chain().focus().setHighlight({ color }).run();
  };

  const fontFamilyValue = FONT_FAMILIES.some((f) => f.value === toolbar.fontFamily)
    ? toolbar.fontFamily
    : '';
  const fontSizeValue = FONT_SIZES.includes(toolbar.fontSize) ? toolbar.fontSize : '';
  const lineHeightValue = LINE_HEIGHTS.some((l) => l.value === toolbar.lineHeight)
    ? toolbar.lineHeight
    : '';

  const tabLabel = (lang: string) =>
    lang === baseLanguage ? `${languageLabel(lang)} (default)` : languageLabel(lang);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-slate-900">{title}</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Formatting applies only to selected text. Unformatted text keeps the survey template style.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {tabLanguages.length > 1 && (
          <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-1.5">
            {tabLanguages.map((lang) => {
              const key = tabKeyForLanguage(lang);
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleTabChange(key)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-indigo-200'
                      : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                  }`}
                >
                  {tabLabel(lang)}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/80 px-3 py-2">
          <ToolButton
            title="Bold"
            active={toolbar.bold}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <Bold className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Italic"
            active={toolbar.italic}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <Italic className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Underline"
            active={toolbar.underline}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
          >
            <Underline className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Strikethrough"
            active={toolbar.strike}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="h-4 w-4" />
          </ToolButton>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <div className="relative">
            <ToolButton
              title="Text color"
              disabled={toolbarDisabled}
              onClick={() => setOpenColorMenu(openColorMenu === 'text' ? null : 'text')}
            >
              <span className="relative inline-flex flex-col items-center">
                <Palette className="h-4 w-4" />
                <span
                  className="mt-0.5 h-0.5 w-4 rounded"
                  style={{ backgroundColor: toolbar.textColor }}
                />
              </span>
            </ToolButton>
            {openColorMenu === 'text' && (
              <ColorMenu
                title="Text color"
                presets={TEXT_COLOR_PRESETS}
                current={toolbar.textColor}
                onApply={(color) => setColor(color)}
                onClear={() => setColor(null)}
                onClose={() => setOpenColorMenu(null)}
              />
            )}
          </div>
          <div className="relative">
            <ToolButton
              title="Highlight color"
              disabled={toolbarDisabled}
              onClick={() => setOpenColorMenu(openColorMenu === 'highlight' ? null : 'highlight')}
            >
              <span className="relative inline-flex flex-col items-center">
                <Highlighter className="h-4 w-4" />
                <span
                  className="mt-0.5 h-0.5 w-4 rounded"
                  style={{ backgroundColor: toolbar.highlightColor }}
                />
              </span>
            </ToolButton>
            {openColorMenu === 'highlight' && (
              <ColorMenu
                title="Highlight color"
                presets={HIGHLIGHT_COLOR_PRESETS}
                current={toolbar.highlightColor}
                onApply={(color) => setHighlight(color)}
                onClear={() => setHighlight(null)}
                onClose={() => setOpenColorMenu(null)}
              />
            )}
          </div>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <select
            title="Font family"
            aria-label="Font family"
            disabled={toolbarDisabled}
            value={fontFamilyValue}
            onChange={(e) => {
              if (!editor) return;
              const next = e.target.value;
              if (!next) editor.chain().focus().unsetFontFamily().run();
              else editor.chain().focus().setFontFamily(next).run();
            }}
            className="h-8 max-w-[150px] rounded-lg border border-slate-200 bg-white px-1.5 text-xs text-slate-700 disabled:opacity-40"
          >
            <option value="">Font</option>
            {FONT_FAMILIES.map((font) => (
              <option key={font.label} value={font.value}>
                {font.label}
              </option>
            ))}
          </select>
          <select
            title="Font size"
            aria-label="Font size"
            disabled={toolbarDisabled}
            value={fontSizeValue}
            onChange={(e) => {
              if (!editor) return;
              const next = e.target.value;
              if (!next) editor.chain().focus().unsetFontSize().run();
              else editor.chain().focus().setFontSize(next).run();
            }}
            className="h-8 w-[74px] rounded-lg border border-slate-200 bg-white px-1.5 text-xs text-slate-700 disabled:opacity-40"
          >
            <option value="">Size</option>
            {FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size.replace('px', '')}
              </option>
            ))}
          </select>
          <select
            title="Line spacing"
            aria-label="Line spacing"
            disabled={toolbarDisabled}
            value={lineHeightValue}
            onChange={(e) => {
              if (!editor) return;
              const next = e.target.value;
              if (!next) editor.chain().focus().unsetLineHeight().run();
              else editor.chain().focus().setLineHeight(next).run();
            }}
            className="h-8 w-[82px] rounded-lg border border-slate-200 bg-white px-1.5 text-xs text-slate-700 disabled:opacity-40"
          >
            <option value="">Spacing</option>
            {LINE_HEIGHTS.filter((l) => l.value).map((line) => (
              <option key={line.value} value={line.value}>
                {line.label}
              </option>
            ))}
          </select>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <ToolButton
            title="Align left"
            active={toolbar.align === 'left'}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().setTextAlign('left').run()}
          >
            <AlignLeft className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Align center"
            active={toolbar.align === 'center'}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().setTextAlign('center').run()}
          >
            <AlignCenter className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Align right"
            active={toolbar.align === 'right'}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().setTextAlign('right').run()}
          >
            <AlignRight className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Justify"
            active={toolbar.align === 'justify'}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().setTextAlign('justify').run()}
          >
            <AlignJustify className="h-4 w-4" />
          </ToolButton>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <ToolButton
            title="Bulleted list"
            active={toolbar.bulletList}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <List className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Numbered list"
            active={toolbar.orderedList}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered className="h-4 w-4" />
          </ToolButton>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <ToolButton
            title="Superscript"
            active={toolbar.superscript}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleSuperscript().run()}
          >
            <Superscript className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Subscript"
            active={toolbar.subscript}
            disabled={toolbarDisabled}
            onClick={() => editor?.chain().focus().toggleSubscript().run()}
          >
            <Subscript className="h-4 w-4" />
          </ToolButton>

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <ToolButton
            title="Add or edit link"
            active={toolbar.link}
            disabled={toolbarDisabled}
            onClick={applyLink}
          >
            <Link2 className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Remove link"
            disabled={toolbarDisabled || !toolbar.link}
            onClick={() => editor?.chain().focus().extendMarkRange('link').unsetLink().run()}
          >
            <Unlink className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title={uploading ? 'Uploading image…' : 'Insert image'}
            disabled={toolbarDisabled || uploading}
            onClick={() => imageInputRef.current?.click()}
          >
            <ImagePlus className="h-4 w-4" />
          </ToolButton>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImageFile(file);
            }}
          />

          <span className="mx-0.5 h-6 w-px bg-slate-200" />

          <ToolButton
            title="Undo"
            disabled={toolbarDisabled || !toolbar.canUndo}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <Undo2 className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Redo"
            disabled={toolbarDisabled || !toolbar.canRedo}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <Redo2 className="h-4 w-4" />
          </ToolButton>
          <ToolButton
            title="Clear formatting (return to template style)"
            disabled={toolbarDisabled}
            onClick={() => {
              if (!editor) return;
              editor.chain().focus().unsetAllMarks().clearNodes().run();
            }}
          >
            <Eraser className="h-4 w-4" />
          </ToolButton>

          <span className="ml-auto">
            <ToolButton
              title={view === 'visual' ? 'HTML source' : 'Visual editor'}
              active={view === 'source'}
              disabled={!editor}
              onClick={handleToggleView}
            >
              <span className="inline-flex items-center gap-1 px-0.5 text-[11px] font-semibold">
                {view === 'visual' ? <Code2 className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                {view === 'visual' ? 'HTML' : 'Visual'}
              </span>
            </ToolButton>
          </span>
        </div>

        {actionError && (
          <div className="border-b border-rose-100 bg-rose-50 px-4 py-1.5 text-[11px] text-rose-700">
            {actionError}
          </div>
        )}

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-5">
          <div className="flex min-h-0 flex-col overflow-hidden border-slate-200 lg:col-span-3 lg:border-r">
            {view === 'source' ? (
              <textarea
                value={sourceHtml}
                onChange={(e) => {
                  const value = e.target.value;
                  sourceHtmlRef.current = value;
                  setSourceHtml(value);
                }}
                spellCheck={false}
                className="rich-source-editor min-h-[280px] flex-1 resize-none border-0 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 focus:outline-none"
                aria-label="HTML source editor"
                placeholder="<p>Enter HTML here…</p>"
              />
            ) : (
              <div
                className="rich-editor-scroll flex-1 overflow-y-auto bg-white px-4 py-3"
                onClick={() => editor?.commands.focus()}
              >
                <EditorContent editor={editor} />
              </div>
            )}
            <div className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">
              {view === 'source'
                ? 'Edit HTML directly; switch back to Visual to verify the layout. Scripts, event handlers and unsafe links are removed on save.'
                : 'Paste from Word or web pages is cleaned automatically. Piped variables such as {Q1} are kept as text.'}
            </div>
          </div>

          <div className="flex min-h-0 flex-col overflow-hidden bg-slate-50 lg:col-span-2">
            <div className="border-b border-slate-200 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Live preview
              </div>
              <div className="text-[11px] text-slate-400">
                {tabLabel(
                  activeTab === 'base' ? baseLanguage : activeTab
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                {cleanPreviewHtml ? (
                  <RichText
                    html={cleanPreviewHtml}
                    className="rich-text-content text-sm leading-relaxed text-slate-800"
                  />
                ) : (
                  <p className="text-xs italic text-slate-400">Nothing to preview yet.</p>
                )}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                The live survey uses the same renderer. Template typography, colors and spacing stay the
                default; inline formatting above overrides only the selected text.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3">
          <span className="text-[11px] text-slate-500">
            Saved separately for each language tab.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canEdit}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

