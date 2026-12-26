'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Braces,
  Check,
  Code2,
  FolderKanban,
  ImagePlus,
  Monitor,
  Redo2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  Undo2,
  Upload,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { SurveyRenderer } from '@/components/SurveyRenderer';
import { TemplateCodeEditor, TemplateCompletion } from '@/components/TemplateCodeEditor';
import { API_BASE, apiFetch, ApiError } from '@/lib/api';
import {
  ColorKey,
  ComponentStyle,
  ComponentStyles,
  composeCss,
  composeJs,
  createDefaultModel,
  DEFAULT_TEMPLATE_MODEL,
  getModelForDevice,
  getModelPathForDevice,
  getModelForPreview,
  normalizeTemplateModel,
  parseTemplateCss,
  parseTemplateJs,
  TemplateDevice,
  TemplateModel,
  updateModelPath,
} from '@/lib/templateModel';
import { QuestionnaireDefinition } from '@/lib/types';

interface TemplateUsage {
  projects: number;
  questionnaires: number;
  projectNames: string[];
}

interface TemplateMeta {
  id: string;
  name: string;
  description: string;
  currentVersionNumber: number | null;
  createdByName: string | null;
  updatedAt: string;
  usage: TemplateUsage;
}

interface TemplateDetailResponse {
  template: TemplateMeta;
  canManage: boolean;
  currentVersion: {
    id: string;
    versionNumber: number;
    model: unknown;
    customCss: string;
    customJs: string;
  } | null;
  versions: Array<{ id: string; versionNumber: number; changeNote: string; createdByName: string; createdAt: string }>;
}

interface ProjectOption {
  id: string;
  name: string;
}

interface Snapshot {
  model: TemplateModel;
  customCss: string;
  customJs: string;
}

const SAMPLE_DEFINITION: QuestionnaireDefinition = {
  defaultLanguage: 'en',
  supportedLanguages: ['en'],
  sections: [
    {
      id: 'sample_section',
      title: 'Customer Feedback',
      description: 'This is a live preview of your survey template.',
      questions: [
        {
          stableId: 'sample_q1',
          code: 'Q1',
          type: 'SINGLE_CHOICE',
          label: 'How satisfied are you with our service?',
          helpText: 'Choose the option that best describes your experience.',
          required: true,
          randomizeOptions: false,
          options: [
            { id: 's1', label: 'Very satisfied', code: 1 },
            { id: 's2', label: 'Satisfied', code: 2 },
            { id: 's3', label: 'Neutral', code: 3 },
            { id: 's4', label: 'Unsatisfied', code: 4 },
          ],
        },
        {
          stableId: 'sample_q2',
          code: 'Q2',
          type: 'SHORT_TEXT',
          label: 'What can we improve?',
          helpText: 'Optional feedback helps us get better.',
          placeholder: 'Type your answer...',
          required: false,
        },
      ],
    },
  ],
};

const COLOR_FIELDS: Array<{ key: ColorKey; label: string }> = [
  { key: 'primary', label: 'Primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'text', label: 'Text' },
  { key: 'mutedText', label: 'Muted text' },
  { key: 'surface', label: 'Surface' },
  { key: 'border', label: 'Border' },
  { key: 'background', label: 'Background' },
  { key: 'buttonPrimaryBg', label: 'Primary button background' },
  { key: 'buttonPrimaryText', label: 'Primary button text' },
  { key: 'buttonSecondaryBg', label: 'Secondary button background' },
  { key: 'buttonSecondaryText', label: 'Secondary button text' },
  { key: 'hover', label: 'Hover' },
  { key: 'focus', label: 'Focus' },
  { key: 'active', label: 'Active' },
  { key: 'disabled', label: 'Disabled' },
  { key: 'error', label: 'Error' },
  { key: 'success', label: 'Success' },
  { key: 'warning', label: 'Warning' },
];

const COMPONENT_LABELS = {
  'layout.header': 'Header box',
  'layout.content': 'Content box',
  'layout.footer': 'Footer box',
  question: 'Question card',
  answerOption: 'Answer option',
  optionInput: 'Option input',
  grid: 'Grid container',
  gridCell: 'Grid cell',
  textInput: 'Text input',
  buttonPrimary: 'Next / Submit button',
  buttonSecondary: 'Back button',
  progressBar: 'Progress bar',
} as const;
type ComponentTarget = keyof typeof COMPONENT_LABELS;

const FONT_PRESETS = [
  'Inter, "Noto Sans Khmer", "Khmer OS", system-ui, sans-serif',
  '"Noto Sans Khmer", "Khmer OS", Khmer, sans-serif',
  '"Kantumruy Pro", "Noto Sans Khmer", sans-serif',
  '"Khmer OS System", "Khmer OS", sans-serif',
  'Georgia, serif',
  '"Courier New", monospace',
];

const CSS_COMPLETIONS: TemplateCompletion[] = [
  { label: '.sv-root', insertText: '.sv-root {\n  background-color: #f8fafc;\n}', detail: 'Root' },
  { label: '.sv-header', insertText: '.sv-header {\n  padding: 24px;\n}', detail: 'Header' },
  { label: '.sv-content', insertText: '.sv-content {\n  padding: 0;\n}', detail: 'Content' },
  { label: '.sv-question', insertText: '.sv-question {\n  margin: 12px 0;\n  padding: 20px;\n  border-radius: 12px;\n}', detail: 'Question card' },
  { label: '.sv-question-label', insertText: '.sv-question-label {\n  font-size: 16px;\n  font-weight: 600;\n}', detail: 'Question text' },
  { label: '.sv-option', insertText: '.sv-option {\n  padding: 10px;\n  border-radius: 8px;\n}', detail: 'Answer option' },
  { label: '.sv-input', insertText: '.sv-input {\n  padding: 10px;\n  border-radius: 8px;\n}', detail: 'Input' },
  { label: '.sv-btn-next', insertText: '.sv-btn-next {\n  background-color: #4f46e5;\n  color: #ffffff;\n}', detail: 'Primary button' },
  { label: '.sv-btn-back', insertText: '.sv-btn-back {\n  background-color: #ffffff;\n  color: #334155;\n}', detail: 'Back button' },
  { label: '.sv-progress-bar', insertText: '.sv-progress-bar {\n  background-color: #4f46e5;\n}', detail: 'Progress bar' },
  { label: '.sv-footer', insertText: '.sv-footer {\n  padding: 12px;\n}', detail: 'Footer' },
  { label: '--sv-color-primary', insertText: '--sv-color-primary: #4f46e5;', detail: 'Color token' },
  { label: '--sv-font-size-base', insertText: '--sv-font-size-base: 16px;', detail: 'Font size token' },
  { label: '@media (max-width: 767px)', insertText: '@media (max-width: 767px) {\n  .sv-question {\n    padding: 12px;\n  }\n}', detail: 'Phone override' },
  { label: '@media (min-width: 768px) and (max-width: 1023px)', insertText: '@media (min-width: 768px) and (max-width: 1023px) {\n  .sv-question {\n    padding: 16px;\n  }\n}', detail: 'Tablet override' },
];

const JS_COMPLETIONS: TemplateCompletion[] = [
  { label: 'window.SurveyTemplateConfig', insertText: 'window.SurveyTemplateConfig = {\n  animation: { pageTransition: "fade", elementEffect: "fade-up", durationMs: 300, delayMs: 0, easing: "ease" },\n  layout: { showHeader: true, showFooter: true, showProgressBar: true }\n};', detail: 'Configuration object' },
  { label: 'SurveyTemplateBridge.animate', insertText: 'window.SurveyTemplateBridge.animate("fade", { durationMs: 300 });', detail: 'Sandbox bridge' },
  { label: 'SurveyTemplateBridge.emit', insertText: 'window.SurveyTemplateBridge.emit("event-name", { value: 1 });', detail: 'Sandbox bridge' },
  { label: 'addEventListener', insertText: 'window.addEventListener("sv-template-animate", function (event) {});', detail: 'Event listener' },
];

const CODE_DOC_CLASSES = [
  '.sv-root', '.sv-header', '.sv-logo-wrap', '.sv-logo', '.sv-title', '.sv-description',
  '.sv-progress-track', '.sv-progress-bar', '.sv-content', '.sv-sections', '.sv-section',
  '.sv-questions', '.sv-question', '.sv-question-label', '.sv-help', '.sv-options', '.sv-option',
  '.sv-option-input', '.sv-grid', '.sv-grid-cell', '.sv-input', '.sv-select', '.sv-textarea',
  '.sv-btn', '.sv-btn-next', '.sv-btn-back', '.sv-footer', '.sv-error', '.sv-success',
];

function resolveAssetUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/api/v1/') && typeof window !== 'undefined') {
    try {
      return `${new URL(API_BASE, window.location.origin).origin}${url}`;
    } catch {
      return url;
    }
  }
  return url;
}

function resizeImageToDataUrl(file: File, maxWidth = 900, quality = 0.85): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas not available'));
          return;
        }
        const mime = file.type === 'image/png' ? 'image/png' : 'image/webp';
        if (mime === 'image/webp') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = mime === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/webp', quality);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Could not load image'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function TemplateEditorPage() {
  const params = useParams<{ templateId: string }>();
  const router = useRouter();
  const templateId = params.templateId;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [meta, setMeta] = useState<TemplateMeta | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [model, setModel] = useState<TemplateModel>(() => createDefaultModel());
  const [customCss, setCustomCss] = useState('');
  const [customJs, setCustomJs] = useState('');
  const [codeCss, setCodeCss] = useState('');
  const [codeJs, setCodeJs] = useState('');
  const [mode, setMode] = useState<'simple' | 'dev'>('simple');
  const [devTab, setDevTab] = useState<'css' | 'js'>('css');
  // `device` is the device whose style settings are being edited (Web = shared
  // base design; Tablet/Phone = per-device overrides). `previewDevice` only
  // controls the Live preview frame, so browsing device previews never
  // silently redirects edits into a device override.
  const [device, setDevice] = useState<TemplateDevice>('web');
  const [previewDevice, setPreviewDevice] = useState<TemplateDevice>('web');
  const [cssError, setCssError] = useState<string | null>(null);
  const [jsError, setJsError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [usePrompt, setUsePrompt] = useState<TemplateUsage | null>(null);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [applyProjectId, setApplyProjectId] = useState('');
  const [applyExisting, setApplyExisting] = useState(true);
  const [applying, setApplying] = useState(false);
  const [activeComponent, setActiveComponent] = useState<ComponentTarget>('question');
  const [showDocs, setShowDocs] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  const loadTemplate = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<TemplateDetailResponse>(`/templates/${templateId}`);
      setMeta(res.template);
      setCanManage(res.canManage);
      setName(res.template.name);
      setDescription(res.template.description);
      if (res.currentVersion) {
        const m = normalizeTemplateModel(res.currentVersion.model);
        setModel(m);
        setCustomCss(res.currentVersion.customCss || '');
        setCustomJs(res.currentVersion.customJs || '');
        setCodeCss(composeCss(m, res.currentVersion.customCss || ''));
        setCodeJs(composeJs(m, res.currentVersion.customJs || ''));
      }
      setPast([]);
      setFuture([]);
      setDirty(false);
      setCssError(null);
      setJsError(null);
    } catch (err: unknown) {
      setLoadError((err as { message?: string }).message || 'Failed to load template');
    } finally {
      setLoading(false);
    }
  }, [templateId]);

  useEffect(() => {
    void loadTemplate();
  }, [loadTemplate]);

  useEffect(() => {
    apiFetch<{ items: ProjectOption[] }>('/projects?limit=100')
      .then((res) => setProjects(res.items || []))
      .catch(() => {});
  }, []);

  const currentSnapshot = (): Snapshot => ({ model, customCss, customJs });

  const pushHistory = () => {
    setPast((prev) => [...prev.slice(-49), currentSnapshot()]);
    setFuture([]);
  };

  const restoreSnapshot = (snap: Snapshot) => {
    setModel(snap.model);
    setCustomCss(snap.customCss);
    setCustomJs(snap.customJs);
    setCodeCss(composeCss(snap.model, snap.customCss));
    setCodeJs(composeJs(snap.model, snap.customJs));
    setCssError(null);
    setJsError(null);
    setDirty(true);
  };

  const undo = () => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [currentSnapshot(), ...f].slice(0, 50));
    restoreSnapshot(prev);
  };

  const redo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-49), currentSnapshot()]);
    restoreSnapshot(next);
  };

  const applyModel = (
    next: TemplateModel,
    nextCustomCss: string = customCss,
    nextCustomJs: string = customJs,
    push = true
  ) => {
    if (push) pushHistory();
    setModel(next);
    setCustomCss(nextCustomCss);
    setCustomJs(nextCustomJs);
    setCodeCss(composeCss(next, nextCustomCss));
    setCodeJs(composeJs(next, nextCustomJs));
    setDirty(true);
    setBanner(null);
  };

  const getVal = (path: string): unknown => getModelPathForDevice(model, device, path);

  const setField = (path: string, value: unknown) => {
    const next = updateModelPath(model, device, path, value);
    applyModel(next);
  };

  const handleCssChange = (text: string) => {
    setCodeCss(text);
    setBanner(null);
    const parsed = parseTemplateCss(text, model);
    if (parsed.errors.length > 0) {
      setCssError(parsed.errors.join('; '));
      return;
    }
    setCssError(null);
    if (
      JSON.stringify(parsed.model) !== JSON.stringify(model) ||
      parsed.customCss !== customCss
    ) {
      pushHistory();
      setModel(parsed.model);
      setCustomCss(parsed.customCss);
      setCodeJs(composeJs(parsed.model, customJs));
      setDirty(true);
    }
  };

  const handleJsChange = (text: string) => {
    setCodeJs(text);
    setBanner(null);
    const parsed = parseTemplateJs(text, model);
    if (parsed.errors.length > 0) {
      setJsError(parsed.errors.join('; '));
      return;
    }
    setJsError(null);
    if (
      JSON.stringify(parsed.model) !== JSON.stringify(model) ||
      parsed.customJs !== customJs
    ) {
      pushHistory();
      setModel(parsed.model);
      setCustomJs(parsed.customJs);
      setCodeCss(composeCss(parsed.model, customCss));
      setDirty(true);
    }
  };

  const handleReset = () => {
    if (!confirm('Reset the template to the default design? Custom CSS and JavaScript will be cleared (undo is available).')) return;
    applyModel(createDefaultModel(), '', '');
    setCssError(null);
    setJsError(null);
    setBanner('Reset to default. Use Undo to restore the previous design.');
  };

  const performSave = async (saveMode?: 'update_all' | 'save_copy', overrideName?: string) => {
    if (cssError || jsError) {
      setError('Fix CSS/JavaScript syntax errors before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{
        template: TemplateMeta;
        copied?: boolean;
      }>(`/templates/${templateId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: (overrideName ?? name).trim() || name,
          description,
          model,
          customCss,
          customJs,
          changeNote: saveMode === 'save_copy' ? 'Saved as new copy' : 'Template updated',
          ...(saveMode ? { mode: saveMode } : {}),
        }),
      });
      setUsePrompt(null);
      setDirty(false);
      if (res.copied) {
        router.push(`/templates/${res.template.id}`);
        return;
      }
      setMeta(res.template);
      await loadTemplate();
      setBanner(`Saved template version v${res.template.currentVersionNumber ?? ''}.`);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'TEMPLATE_IN_USE') {
        const usage =
          (err.data?.usage as TemplateUsage | undefined) ||
          meta?.usage || { projects: 0, questionnaires: 0, projectNames: [] };
        setUsePrompt(usage);
        return;
      }
      setError((err as { message?: string }).message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  };

  const handleAssetUpload = async (file: File, target: 'logo' | 'background') => {
    setUploadingAsset(true);
    setError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file, target === 'logo' ? 600 : 1600);
      const res = await apiFetch<{ asset: { id: string; url: string } }>(
        `/templates/${templateId}/assets`,
        {
          method: 'POST',
          body: JSON.stringify({ dataUrl, originalName: file.name }),
        }
      );
      if (target === 'logo') {
        const next = updateModelPath(model, device, 'logo.assetId', res.asset.id);
        const next2 = updateModelPath(next, device, 'logo.url', res.asset.url);
        applyModel(next2);
      } else {
        const next = updateModelPath(model, device, 'background.type', 'image');
        const next2 = updateModelPath(next, device, 'background.imageAssetId', res.asset.id);
        const next3 = updateModelPath(next2, device, 'background.imageUrl', res.asset.url);
        applyModel(next3);
      }
      setBanner(`${target === 'logo' ? 'Logo' : 'Background image'} uploaded. Save to keep it in the template.`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to upload image');
    } finally {
      setUploadingAsset(false);
    }
  };

  const handleApplyToProject = async () => {
    if (!applyProjectId) return;
    setApplying(true);
    setError(null);
    setBanner(null);
    try {
      await apiFetch(`/templates/${templateId}/apply`, {
        method: 'POST',
        body: JSON.stringify({ projectId: applyProjectId, applyToExisting: applyExisting }),
      });
      setBanner('Template applied to project.');
      const refreshed = await apiFetch<TemplateDetailResponse>(`/templates/${templateId}`);
      setMeta(refreshed.template);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to apply template to project');
    } finally {
      setApplying(false);
    }
  };

  const hasSyntaxError = Boolean(cssError || jsError);
  const resolvedTemplate = useMemo(
    () => ({
      id: templateId,
      name,
      model: getModelForPreview(model, previewDevice),
      customCss,
      customJs,
    }),
    [templateId, name, model, previewDevice, customCss, customJs]
  );
  const hasEditingOverrides =
    device !== 'web' && Object.keys(model.devices?.[device] || {}).length > 0;

  const clearDeviceOverrides = () => {
    if (device === 'web') return;
    applyModel({
      ...model,
      devices: {
        ...model.devices,
        [device]: {},
      },
    });
  };

  const compStyle = (key: ComponentTarget): ComponentStyle => {
    const path = key.startsWith('layout.') ? key : `components.${key}`;
    const value = getVal(path);
    if (value && typeof value === 'object') {
      return value as ComponentStyle;
    }
    if (key === 'layout.header') return DEFAULT_TEMPLATE_MODEL.layout.header;
    if (key === 'layout.content') return DEFAULT_TEMPLATE_MODEL.layout.content;
    if (key === 'layout.footer') return DEFAULT_TEMPLATE_MODEL.layout.footer;
    return DEFAULT_TEMPLATE_MODEL.components[key as keyof ComponentStyles];
  };

  const updateComponentField = (
    key: ComponentTarget,
    field: string,
    value: unknown
  ) => {
    const path = key.startsWith('layout.') ? key : `components.${key}`;
    setField(`${path}.${field}`, value);
  };

  const deviceLabel = (d: TemplateDevice) => (d === 'web' ? 'Web' : d === 'tablet' ? 'Tablet' : 'Phone');
  const deviceValueLabel =
    device === 'web'
      ? 'Web base design — applies to all devices unless overridden'
      : `${deviceLabel(device)} overrides — applies only to ${deviceLabel(device)}`;

  if (loading) {
    return (
      <AppShell>
        <div className="py-16 text-center text-sm text-slate-500">Loading template editor...</div>
      </AppShell>
    );
  }

  if (loadError) {
    return (
      <AppShell>
        <div className="space-y-4">
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {loadError}
          </div>
          <Link href="/templates" className="text-sm font-medium text-indigo-600 hover:underline">
            Back to templates
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Link
              href="/templates"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
              title="Back to templates"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0 flex-1">
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
                disabled={!canManage}
                className="w-full max-w-md truncate rounded border border-transparent px-1 py-0.5 text-lg font-bold text-slate-900 hover:border-slate-200 focus:border-indigo-400 focus:outline-none disabled:bg-transparent"
              />
              <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] text-slate-500">
                <span>v{meta?.currentVersionNumber ?? 1}</span>
                <span>· {meta?.usage.projects ?? 0} project(s)</span>
                <span>· {meta?.usage.questionnaires ?? 0} survey(s)</span>
                {customCss.trim() && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-700">
                    Custom CSS
                  </span>
                )}
                {customJs.trim() && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-700">
                    Custom JavaScript
                  </span>
                )}
                {dirty && <span className="text-amber-600">Unsaved changes</span>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setMode('simple')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                  mode === 'simple' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Simple Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('dev');
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                  mode === 'dev' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                Dev Mode
              </button>
            </div>
            <button
              type="button"
              onClick={undo}
              disabled={past.length === 0}
              title="Undo"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={future.length === 0}
              title="Redo"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <Redo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!canManage}
              title="Reset to default"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => void performSave()}
              disabled={!canManage || saving || hasSyntaxError}
              title={hasSyntaxError ? 'Fix syntax errors before saving' : 'Save template'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>

        {!canManage && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
            You can preview this template, but only its creator or a super admin can edit it.
          </div>
        )}
        {banner && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {banner}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}
        {hasSyntaxError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            Saving is blocked until syntax errors are fixed.
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_430px]">
          <div className="min-w-0 space-y-4">
            {mode === 'simple' ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Editing target</div>
                      <div className="text-xs text-slate-500">{deviceValueLabel}</div>
                      {hasEditingOverrides && (
                        <button
                          type="button"
                          onClick={clearDeviceOverrides}
                          className="mt-1 text-[11px] font-medium text-indigo-600 hover:underline"
                        >
                          Clear {deviceLabel(device)} overrides
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                      {([
                        { id: 'web', label: 'Web', icon: Monitor },
                        { id: 'tablet', label: 'Tablet', icon: Tablet },
                        { id: 'phone', label: 'Phone', icon: Smartphone },
                      ] as const).map((d) => {
                        const Icon = d.icon;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setDevice(d.id);
                              setPreviewDevice(d.id);
                            }}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                              device === d.id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {d.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Description</label>
                    <input
                      value={description}
                      onChange={(e) => {
                        setDescription(e.target.value);
                        setDirty(true);
                      }}
                      disabled={!canManage}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <SimplePanel title="Layout">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <NumberField label="Content width (px)" value={Number(getVal('layout.contentWidth'))} onChange={(v) => setField('layout.contentWidth', v)} min={280} />
                    <NumberField label="Section gap (px)" value={Number(getVal('layout.sectionGap'))} onChange={(v) => setField('layout.sectionGap', v)} min={0} />
                    <NumberField label="Question gap (px)" value={Number(getVal('layout.questionGap'))} onChange={(v) => setField('layout.questionGap', v)} min={0} />
                    <SelectField
                      label="Alignment"
                      value={String(getVal('layout.alignment') ?? 'left')}
                      options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }]}
                      onChange={(v) => setField('layout.alignment', v)}
                    />
                    <CheckboxField label="Show header" checked={Boolean(getVal('layout.showHeader'))} onChange={(v) => setField('layout.showHeader', v)} />
                    <CheckboxField label="Show progress bar" checked={Boolean(getVal('layout.showProgressBar'))} onChange={(v) => setField('layout.showProgressBar', v)} />
                    <CheckboxField label="Show footer" checked={Boolean(getVal('layout.showFooter'))} onChange={(v) => setField('layout.showFooter', v)} />
                    <CheckboxField label="Show Back button" checked={Boolean(getVal('layout.showBackButton'))} onChange={(v) => setField('layout.showBackButton', v)} />
                    <CheckboxField label="Show Next button" checked={Boolean(getVal('layout.showNextButton'))} onChange={(v) => setField('layout.showNextButton', v)} />
                    <TextField label="Back button label" value={String(getVal('layout.backLabel') ?? '')} onChange={(v) => setField('layout.backLabel', v)} placeholder="Default" />
                    <TextField label="Next button label" value={String(getVal('layout.nextLabel') ?? '')} onChange={(v) => setField('layout.nextLabel', v)} placeholder="Default" />
                    <TextField label="Submit button label" value={String(getVal('layout.submitLabel') ?? '')} onChange={(v) => setField('layout.submitLabel', v)} placeholder="Default" />
                    <TextField label="Footer text" value={String(getVal('layout.footerText') ?? '')} onChange={(v) => setField('layout.footerText', v)} />
                  </div>
                </SimplePanel>

                <SimplePanel title="Branding / Logo">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleAssetUpload(f, 'logo');
                      e.target.value = '';
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      disabled={uploadingAsset || !canManage}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Upload logo
                    </button>
                    {String(getVal('logo.url') || '') && (
                      <>
                        <img
                          src={resolveAssetUrl(String(getVal('logo.url')))}
                          alt="Logo preview"
                          className="h-10 max-w-[160px] rounded border border-slate-200 bg-white object-contain p-1"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = updateModelPath(
                              updateModelPath(model, device, 'logo.url', null),
                              device,
                              'logo.assetId',
                              null
                            );
                            applyModel(next);
                          }}
                          className="text-xs font-medium text-rose-600 hover:underline"
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <NumberField label="Logo width (px)" value={Number(getVal('logo.width'))} onChange={(v) => setField('logo.width', v)} min={16} />
                    <NumberField label="Logo height (px)" value={Number(getVal('logo.height'))} onChange={(v) => setField('logo.height', v)} min={16} />
                    <SelectField label="Position" value={String(getVal('logo.position') ?? 'left')} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} onChange={(v) => setField('logo.position', v)} />
                    <SelectField label="Alignment" value={String(getVal('logo.alignment') ?? 'left')} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} onChange={(v) => setField('logo.alignment', v)} />
                  </div>
                </SimplePanel>

                <SimplePanel title="Colors">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {COLOR_FIELDS.map((c) => (
                      <ColorField
                        key={c.key}
                        label={c.label}
                        value={String(getVal(`colors.${c.key}`) ?? '#000000')}
                        onChange={(v) => setField(`colors.${c.key}`, v)}
                      />
                    ))}
                  </div>
                </SimplePanel>

                <SimplePanel title="Typography">
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Font family</label>
                      <input
                        list="sv-font-presets"
                        value={String(getVal('typography.fontFamily') ?? '')}
                        onChange={(e) => setField('typography.fontFamily', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                      <datalist id="sv-font-presets">
                        {FONT_PRESETS.map((f) => (
                          <option key={f} value={f} />
                        ))}
                      </datalist>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <NumberField label="Base size (px)" value={Number(getVal('typography.baseSize'))} onChange={(v) => setField('typography.baseSize', v)} min={8} />
                      <NumberField label="Line height" value={Number(getVal('typography.lineHeight'))} onChange={(v) => setField('typography.lineHeight', v)} min={0.8} step={0.1} />
                      <NumberField label="Heading size (px)" value={Number(getVal('typography.headingSize'))} onChange={(v) => setField('typography.headingSize', v)} min={8} />
                      <NumberField label="Question size (px)" value={Number(getVal('typography.questionSize'))} onChange={(v) => setField('typography.questionSize', v)} min={8} />
                      <NumberField label="Question weight" value={Number(getVal('typography.questionWeight'))} onChange={(v) => setField('typography.questionWeight', v)} min={100} max={900} step={100} />
                      <NumberField label="Answer size (px)" value={Number(getVal('typography.answerSize'))} onChange={(v) => setField('typography.answerSize', v)} min={8} />
                      <NumberField label="Answer weight" value={Number(getVal('typography.answerWeight'))} onChange={(v) => setField('typography.answerWeight', v)} min={100} max={900} step={100} />
                      <NumberField label="Button size (px)" value={Number(getVal('typography.buttonSize'))} onChange={(v) => setField('typography.buttonSize', v)} min={8} />
                      <NumberField label="Button weight" value={Number(getVal('typography.buttonWeight'))} onChange={(v) => setField('typography.buttonWeight', v)} min={100} max={900} step={100} />
                      <NumberField label="Help text size (px)" value={Number(getVal('typography.helpSize'))} onChange={(v) => setField('typography.helpSize', v)} min={8} />
                    </div>
                  </div>
                </SimplePanel>

                <SimplePanel title="Background">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField
                      label="Background type"
                      value={String(getVal('background.type') ?? 'solid')}
                      options={[
                        { value: 'solid', label: 'Solid color' },
                        { value: 'gradient', label: 'Gradient' },
                        { value: 'image', label: 'Image' },
                      ]}
                      onChange={(v) => setField('background.type', v)}
                    />
                    <ColorField label="Solid background color" value={String(getVal('colors.background') ?? '#f8fafc')} onChange={(v) => setField('colors.background', v)} />
                    {String(getVal('background.type')) === 'gradient' && (
                      <>
                        <ColorField label="Gradient from" value={String(getVal('background.gradientFrom') ?? '#eef2ff')} onChange={(v) => setField('background.gradientFrom', v)} />
                        <ColorField label="Gradient to" value={String(getVal('background.gradientTo') ?? '#ffffff')} onChange={(v) => setField('background.gradientTo', v)} />
                        <NumberField label="Gradient angle (deg)" value={Number(getVal('background.gradientAngle'))} onChange={(v) => setField('background.gradientAngle', v)} min={0} max={360} />
                      </>
                    )}
                    {String(getVal('background.type')) === 'image' && (
                      <>
                        <input
                          ref={bgInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleAssetUpload(f, 'background');
                            e.target.value = '';
                          }}
                        />
                        <div className="flex flex-wrap items-end gap-2">
                          <button
                            type="button"
                            onClick={() => bgInputRef.current?.click()}
                            disabled={uploadingAsset || !canManage}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Upload background image
                          </button>
                          {String(getVal('background.imageUrl') || '') && (
                            <img
                              src={resolveAssetUrl(String(getVal('background.imageUrl')))}
                              alt="Background preview"
                              className="h-10 w-16 rounded border border-slate-200 object-cover"
                            />
                          )}
                        </div>
                        <SelectField
                          label="Image size"
                          value={String(getVal('background.size') ?? 'cover')}
                          options={[
                            { value: 'cover', label: 'Cover' },
                            { value: 'contain', label: 'Contain' },
                            { value: 'auto', label: 'Auto' },
                          ]}
                          onChange={(v) => setField('background.size', v)}
                        />
                        <TextField label="Image position" value={String(getVal('background.position') ?? 'center')} onChange={(v) => setField('background.position', v)} />
                        <SelectField
                          label="Image repeat"
                          value={String(getVal('background.repeat') ?? 'no-repeat')}
                          options={[
                            { value: 'no-repeat', label: 'No repeat' },
                            { value: 'repeat', label: 'Repeat' },
                            { value: 'repeat-x', label: 'Repeat X' },
                            { value: 'repeat-y', label: 'Repeat Y' },
                          ]}
                          onChange={(v) => setField('background.repeat', v)}
                        />
                      </>
                    )}
                  </div>
                </SimplePanel>

                <SimplePanel title="Animation">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField
                      label="Page transition"
                      value={String(getVal('animation.pageTransition') ?? 'fade')}
                      options={['none', 'fade', 'slide-left', 'slide-right', 'zoom'].map((v) => ({ value: v, label: v }))}
                      onChange={(v) => setField('animation.pageTransition', v)}
                    />
                    <SelectField
                      label="Element effect"
                      value={String(getVal('animation.elementEffect') ?? 'none')}
                      options={['none', 'fade-in', 'fade-up', 'scale-in'].map((v) => ({ value: v, label: v }))}
                      onChange={(v) => setField('animation.elementEffect', v)}
                    />
                    <NumberField label="Duration (ms)" value={Number(getVal('animation.durationMs'))} onChange={(v) => setField('animation.durationMs', v)} min={0} />
                    <NumberField label="Delay (ms)" value={Number(getVal('animation.delayMs'))} onChange={(v) => setField('animation.delayMs', v)} min={0} />
                    <TextField label="Easing" value={String(getVal('animation.easing') ?? 'ease')} onChange={(v) => setField('animation.easing', v)} />
                  </div>
                </SimplePanel>

                <SimplePanel title="Components">
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {(Object.keys(COMPONENT_LABELS) as ComponentTarget[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActiveComponent(key)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                          activeComponent === key
                            ? 'bg-indigo-600 text-white'
                            : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {COMPONENT_LABELS[key]}
                      </button>
                    ))}
                  </div>
                  <ComponentEditor
                    value={compStyle(activeComponent)}
                    onChange={(field, value) => updateComponentField(activeComponent, field, value)}
                  />
                </SimplePanel>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => setDevTab('css')}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                          devTab === 'css' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        <Braces className="h-3.5 w-3.5" />
                        CSS
                      </button>
                      <button
                        type="button"
                        onClick={() => setDevTab('js')}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                          devTab === 'js' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        JavaScript
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDocs((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      {showDocs ? 'Hide documentation' : 'Class & function documentation'}
                    </button>
                  </div>
                  <p className="mt-3 text-xs text-slate-500">
                    Changes in CSS sync supported rules back to Simple Mode. JavaScript settings sync through{' '}
                    <code className="rounded bg-slate-100 px-1">window.SurveyTemplateConfig</code>; everything else is preserved as custom code.
                  </p>
                  {devTab === 'css' ? (
                    <div className="mt-3">
                      <TemplateCodeEditor
                        value={codeCss}
                        onChange={handleCssChange}
                        language="css"
                        error={cssError}
                        completions={CSS_COMPLETIONS}
                        rows={24}
                        readOnly={!canManage}
                      />
                    </div>
                  ) : (
                    <div className="mt-3">
                      <TemplateCodeEditor
                        value={codeJs}
                        onChange={handleJsChange}
                        language="js"
                        error={jsError}
                        completions={JS_COMPLETIONS}
                        rows={24}
                        readOnly={!canManage}
                      />
                    </div>
                  )}
                  {showDocs && (
                    <div className="mt-4 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                      <div>
                        <div className="mb-2 font-semibold text-slate-900">CSS class names</div>
                        <div className="flex flex-wrap gap-1.5">
                          {CODE_DOC_CLASSES.map((c) => (
                            <code key={c} className="rounded bg-white px-1.5 py-0.5 text-[11px] text-indigo-700">
                              {c}
                            </code>
                          ))}
                        </div>
                        <p className="mt-2 text-slate-500">
                          Color tokens: <code>--sv-color-primary</code>, <code>--sv-color-text</code>,{' '}
                          <code>--sv-color-button-primary-bg</code>, <code>--sv-color-background</code>. Typography tokens:{' '}
                          <code>--sv-font-family</code>, <code>--sv-font-size-base</code>, <code>--sv-line-height</code>.
                          Device media queries: tablet <code>(min-width: 768px) and (max-width: 1023px)</code>, phone{' '}
                          <code>(max-width: 767px)</code>.
                        </p>
                      </div>
                      <div>
                        <div className="mb-2 font-semibold text-slate-900">JavaScript runtime API (sandboxed)</div>
                        <ul className="list-disc space-y-1 pl-5">
                          <li><code>window.SurveyTemplateConfig</code> — synced configuration object: <code>animation</code> and <code>layout</code> settings; any other keys are preserved.</li>
                          <li><code>window.SurveyTemplateBridge.animate(effect, options)</code> — request an allowlisted effect (<code>fade</code>, <code>slide-left</code>, <code>slide-right</code>, <code>zoom</code>, <code>none</code>).</li>
                          <li><code>window.SurveyTemplateBridge.emit(name, payload)</code> — send a visual-effect event via <code>postMessage</code>.</li>
                          <li>Template JavaScript runs in an isolated iframe with an opaque origin. It cannot access the parent DOM, localStorage, tokens, admin routes or other projects. Errors are caught and never block survey completion.</li>
                        </ul>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {canManage && (
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FolderKanban className="h-4 w-4 text-indigo-600" />
                  Apply to a project
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[200px] flex-1">
                    <label className="mb-1 block text-xs font-medium text-slate-600">Project</label>
                    <select
                      value={applyProjectId}
                      onChange={(e) => setApplyProjectId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="">Select a project...</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="flex items-center gap-2 pb-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={applyExisting}
                      onChange={(e) => setApplyExisting(e.target.checked)}
                    />
                    Also apply to existing surveys in this project
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleApplyToProject()}
                    disabled={!applyProjectId || applying}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {applying ? 'Applying...' : 'Apply'}
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Sets the project default (new surveys inherit it). Published surveys keep their current template version until republished.
                </p>
              </div>
            )}
          </div>

          <div className="min-w-0 xl:sticky xl:top-4 xl:self-start">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900">Live preview</div>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  {([
                    { id: 'phone', label: 'Phone', icon: Smartphone },
                    { id: 'tablet', label: 'Tablet', icon: Tablet },
                    { id: 'web', label: 'Web', icon: Monitor },
                  ] as const).map((d) => {
                    const Icon = d.icon;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setPreviewDevice(d.id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                          previewDevice === d.id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-center rounded-xl bg-slate-100 p-3">
                <div
                  className={`w-full overflow-hidden rounded-xl bg-white shadow ${
                    previewDevice === 'phone'
                      ? 'max-w-[390px] border-[6px] border-slate-900'
                      : previewDevice === 'tablet'
                        ? 'max-w-[768px] border-[6px] border-slate-900'
                        : 'max-w-full border border-slate-300'
                  }`}
                >
                  <div className="survey-light">
                    <div
                      data-sv-preview-device={previewDevice}
                      className="max-h-[78vh] overflow-y-auto bg-slate-50 p-3"
                    >
                      <SurveyRenderer
                        title="Customer Feedback"
                        description="This is a live preview of your survey template."
                        definition={SAMPLE_DEFINITION}
                        template={resolvedTemplate}
                        previewMode
                      />
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                Preview device: {deviceLabel(previewDevice)} · Editing: {deviceValueLabel}
              </div>
            </div>
          </div>
        </div>
      </div>

      {usePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-slate-900">Template is used by multiple projects</h2>
            <p className="text-sm text-slate-600">
              This template is used by {usePrompt.projects} project(s) and {usePrompt.questionnaires} survey(s)
              {usePrompt.projectNames.length > 0 ? ` (${usePrompt.projectNames.join(', ')})` : ''}.
              Choose how to save your changes. Published surveys keep their pinned template version either way.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setUsePrompt(null);
                  void performSave('update_all');
                }}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Update all projects
              </button>
              <button
                type="button"
                onClick={() => {
                  const copyName = window.prompt('Name for the new template copy', `${name} (copy)`);
                  if (!copyName || !copyName.trim()) return;
                  setUsePrompt(null);
                  void performSave('save_copy', copyName.trim());
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Save as a new copy
              </button>
              <button
                type="button"
                onClick={() => setUsePrompt(null)}
                className="w-full rounded-lg px-4 py-2 text-sm font-medium text-slate-500 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function SimplePanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-3 text-sm font-semibold text-slate-900">{title}</div>
      {children}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step ?? 1}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n);
        }}
        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
      />
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
      />
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function CheckboxField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const pickerValue = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000';
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={pickerValue}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
        />
      </div>
    </div>
  );
}

function SpacingFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: { top: number; right: number; bottom: number; left: number };
  onChange: (next: { top: number; right: number; bottom: number; left: number }) => void;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-slate-600">{label}</div>
      <div className="grid grid-cols-4 gap-2">
        {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
          <div key={side}>
            <label className="mb-0.5 block text-[10px] uppercase text-slate-400">{side}</label>
            <input
              type="number"
              value={value?.[side] ?? 0}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) onChange({ ...value, [side]: n });
              }}
              className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ComponentEditor({
  value,
  onChange,
}: {
  value: ComponentStyle;
  onChange: (field: string, value: unknown) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <TextField label="Width" value={value.width || 'auto'} onChange={(v) => onChange('width', v)} placeholder="auto / 100% / 320px" />
        <TextField label="Height" value={value.height || 'auto'} onChange={(v) => onChange('height', v)} placeholder="auto / 48px" />
        <NumberField label="Border width (px)" value={value.borderWidth} onChange={(v) => onChange('borderWidth', v)} min={0} />
        <SelectField
          label="Border style"
          value={value.borderStyle}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'dashed', label: 'Dashed' },
            { value: 'dotted', label: 'Dotted' },
            { value: 'none', label: 'None' },
          ]}
          onChange={(v) => onChange('borderStyle', v)}
        />
        <NumberField label="Border radius (px)" value={value.borderRadius} onChange={(v) => onChange('borderRadius', v)} min={0} />
        <ColorField label="Background color" value={value.backgroundColor} onChange={(v) => onChange('backgroundColor', v)} />
        <ColorField label="Text color" value={value.textColor} onChange={(v) => onChange('textColor', v)} />
        <ColorField label="Border color" value={value.borderColor} onChange={(v) => onChange('borderColor', v)} />
      </div>
      <SpacingFields label="Margin (px)" value={value.margin} onChange={(next) => onChange('margin', next)} />
      <SpacingFields label="Padding (px)" value={value.padding} onChange={(next) => onChange('padding', next)} />
    </div>
  );
}
