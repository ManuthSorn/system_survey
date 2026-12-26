'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Flag,
  History,
  Link2,
  Palette,
  Pencil,
  RotateCcw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { LinkDistributionCard } from '@/components/LinkDistributionCard';
import { LinkQuotasPanel } from '@/components/LinkQuotasPanel';
import { QuestionnaireBuilder } from '@/components/QuestionnaireBuilder';
import { API_BASE, ApiError, apiFetch, getStoredToken, getStoredUser } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import type { ResolvedTemplate } from '@/lib/templateModel';
import {
  AnswerEditLog,
  AuthUser,
  CodeValidationIssue,
  DistributionLink,
  QuestionDef,
  QuestionnaireDefinition,
  QuestionnaireVersion,
  ScoringResult,
  ScriptLibraryContext,
  SurveyResponseRow,
  UploadedFileRef,
} from '@/lib/types';

interface QuestionnaireDetail {
  id: string;
  projectId: string;
  projectName?: string | null;
  title: string;
  description: string;
  thankYouMessage: string;
  redirectUrl: string | null;
  templateId?: string | null;
}

interface TemplateOption {
  id: string;
  name: string;
  currentVersionNumber: number | null;
}

interface ResponseAnswer {
  id: string;
  questionStableId: string;
  questionCode: string;
  questionLabel: string;
  questionType: string;
  value: unknown;
  textValue: string | null;
  numericValue?: number | null;
}

interface AnalyticsData {
  questionnaireTitle: string;
  pageViews: number;
  totalResponses: number;
  testResponses?: number;
  completedResponses: number;
  partialResponses: number;
  validResponses: number;
  flaggedResponses: number;
  conversionRatePct: number;
  avgDurationSeconds: number;
  byVersion: Array<{
    versionNumber: number;
    status: string;
    total: number;
    completed: number;
    valid: number;
  }>;
  byLink: Array<{
    name: string;
    slug: string;
    pageViews: number;
    responsesCount: number;
    maxResponses: number | null;
  }>;
  questionStats: Array<{
    stableId: string;
    code: string;
    label: string;
    type: string;
    sampleCount: number;
  }>;
}

export default function QuestionnaireStudioPage() {
  const params = useParams<{ questionnaireId: string }>();
  const router = useRouter();
  const { t } = useLanguage();
  const questionnaireId = params.questionnaireId;
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    setUser(getStoredUser());
  }, []);

  const [tab, setTab] = useState<'builder' | 'distribution' | 'quotas' | 'responses' | 'analytics'>('builder');
  const [questionnaire, setQuestionnaire] = useState<QuestionnaireDetail | null>(null);
  const [myRole, setMyRole] = useState('VIEWER');
  const [versions, setVersions] = useState<QuestionnaireVersion[]>([]);
  const [links, setLinks] = useState<DistributionLink[]>([]);
  const [definition, setDefinition] = useState<QuestionnaireDefinition>({ sections: [] });
  const [scriptLibrary, setScriptLibrary] = useState<ScriptLibraryContext | undefined>(undefined);
  const [template, setTemplate] = useState<ResolvedTemplate | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [templateOptions, setTemplateOptions] = useState<TemplateOption[]>([]);
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingQuestionnaire, setDeletingQuestionnaire] = useState(false);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Publish modal
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [changeNote, setChangeNote] = useState('');
  const [publishing, setPublishing] = useState(false);

  // Responses & export state
  const [responses, setResponses] = useState<SurveyResponseRow[]>([]);
  const [respTotal, setRespTotal] = useState(0);
  const [respPage, setRespPage] = useState(1);
  const [respVersionFilter, setRespVersionFilter] = useState('');
  const [respFlagFilter, setRespFlagFilter] = useState('');
  const [respModeFilter, setRespModeFilter] = useState('');
  const [exportValueMode, setExportValueMode] = useState<'labels' | 'codes'>('labels');
  const [downloadingFormat, setDownloadingFormat] = useState<string | null>(null);
  const [selectedResponse, setSelectedResponse] = useState<{
    response: SurveyResponseRow;
    answers: ResponseAnswer[];
  } | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  // Analytics / sample size state
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);

  // Code validation / variable rename state
  const [canEditData, setCanEditData] = useState(false);
  const [validationIssues, setValidationIssues] = useState<CodeValidationIssue[]>([]);
  const [autoSaving, setAutoSaving] = useState(false);
  const definitionRef = useRef(definition);
  const editRevisionRef = useRef(0);
  const autoSaveInFlightRef = useRef(false);

  // Answer editing + Data Log state
  const [editingAnswer, setEditingAnswer] = useState<{
    stableId: string;
    code: string;
    label: string;
    type: string;
    value: unknown;
  } | null>(null);
  const [editReason, setEditReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editLogs, setEditLogs] = useState<AnswerEditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logFilters, setLogFilters] = useState({
    userId: '',
    questionStableId: '',
    dateFrom: '',
    dateTo: '',
  });
  const [revertingLogId, setRevertingLogId] = useState<string | null>(null);

  const canEdit = myRole === 'SUPER_ADMIN' || myRole === 'PROJECT_MANAGER';
  const canEditBuilder = canEdit || myRole === 'SCRIPTER';
  const canViewResponses = myRole !== 'SCRIPTER';

  const loadQuestionnaire = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        questionnaire: QuestionnaireDetail;
        myRole: string;
        versions: QuestionnaireVersion[];
        links: DistributionLink[];
        scriptLibrary?: ScriptLibraryContext;
        canEditData?: boolean;
        template?: ResolvedTemplate | null;
      }>(`/questionnaires/${questionnaireId}`);
      setQuestionnaire(res.questionnaire);
      setMyRole(res.myRole);
      setVersions(res.versions);
      setLinks(res.links);
      setScriptLibrary(res.scriptLibrary);
      setCanEditData(Boolean(res.canEditData));
      setTemplate(res.template || null);
      setTemplateId(res.questionnaire.templateId ?? null);

      const draft = res.versions.find((v) => v.status === 'DRAFT');
      const latest = draft || res.versions[0];
      if (latest) {
        definitionRef.current = latest.definition;
        editRevisionRef.current += 1;
        setDefinition(latest.definition);
      }
      setIsDirty(false);
      setValidationIssues([]);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load questionnaire');
    } finally {
      setLoading(false);
    }
  }, [questionnaireId]);

  const loadResponses = useCallback(async () => {
    const qs = new URLSearchParams({
      page: String(respPage),
      limit: '15',
      ...(respVersionFilter ? { versionId: respVersionFilter } : {}),
      ...(respFlagFilter ? { flagged: respFlagFilter } : {}),
      ...(respModeFilter ? { mode: respModeFilter } : {}),
    });
    const res = await apiFetch<{ items: SurveyResponseRow[]; total: number }>(
      `/questionnaires/${questionnaireId}/responses?${qs.toString()}`
    );
    setResponses(res.items);
    setRespTotal(res.total);
  }, [questionnaireId, respPage, respVersionFilter, respFlagFilter, respModeFilter]);

  const loadAnalytics = useCallback(async () => {
    const res = await apiFetch<AnalyticsData>(`/questionnaires/${questionnaireId}/analytics`);
    setAnalytics(res);
  }, [questionnaireId]);

  useEffect(() => {
    loadQuestionnaire();
  }, [loadQuestionnaire]);

  useEffect(() => {
    apiFetch<{ items: TemplateOption[] }>('/templates?limit=100')
      .then((res) => setTemplateOptions(res.items || []))
      .catch(() => {});
  }, []);

  const handleChangeTemplate = async (nextTemplateId: string) => {
    setApplyingTemplate(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{ templateId: string | null; template: ResolvedTemplate | null }>(
        `/questionnaires/${questionnaireId}/template`,
        {
          method: 'PUT',
          body: JSON.stringify({ templateId: nextTemplateId || null }),
        }
      );
      setTemplateId(res.templateId);
      setTemplate(res.template);
      setBanner(
        res.template
          ? `Template "${res.template.name}" v${res.template.versionNumber ?? 1} applied to draft previews. Publish to pin it to live surveys.`
          : 'Template cleared — this survey uses the built-in default design.'
      );
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to update template');
    } finally {
      setApplyingTemplate(false);
    }
  };

  useEffect(() => {
    if (!canViewResponses) return;
    if (tab === 'responses') {
      loadResponses();
      loadAnalytics();
    } else if (tab === 'analytics') {
      loadAnalytics();
    }
  }, [tab, canViewResponses, loadResponses, loadAnalytics]);

  // Debounced silent draft auto-save. Only clears the dirty flag when no newer
  // edits happened while the request was in flight.
  useEffect(() => {
    if (!canEditBuilder || !isDirty || tab !== 'builder' || loading || saving) return;
    const revisionAtSchedule = editRevisionRef.current;
    const payload = definition;
    let cancelled = false;
    const runAutoSave = async () => {
      if (cancelled || editRevisionRef.current !== revisionAtSchedule) return;
      // Serialize auto-saves so an older request can never overwrite newer edits.
      if (autoSaveInFlightRef.current) {
        timer = window.setTimeout(() => void runAutoSave(), 500);
        return;
      }
      autoSaveInFlightRef.current = true;
      setAutoSaving(true);
      try {
        await apiFetch(`/questionnaires/${questionnaireId}/draft`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (editRevisionRef.current === revisionAtSchedule) {
          setIsDirty(false);
          setValidationIssues([]);
        }
      } catch (err: unknown) {
        if (
          editRevisionRef.current === revisionAtSchedule &&
          err instanceof ApiError &&
          err.issues?.length
        ) {
          setValidationIssues(err.issues);
        }
      } finally {
        autoSaveInFlightRef.current = false;
        setAutoSaving(false);
      }
    };
    let timer = window.setTimeout(() => void runAutoSave(), 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [definition, isDirty, canEditBuilder, tab, loading, saving, questionnaireId]);

  const handleSaveDraft = async () => {
    const payload = definitionRef.current;
    const revisionAtSave = editRevisionRef.current;
    setSaving(true);
    setBanner(null);
    setError(null);
    try {
      await apiFetch(`/questionnaires/${questionnaireId}/draft`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setValidationIssues([]);
      if (editRevisionRef.current === revisionAtSave) {
        setIsDirty(false);
        setBanner('Draft saved.');
        await loadQuestionnaire();
      } else {
        setBanner('Draft saved — newer edits are still unsaved.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.issues?.length) {
        setValidationIssues(err.issues);
      }
      setError((err as { message?: string }).message || 'Failed to save draft');
    } finally {
      setSaving(false);
    }
  };

  const handleValidateDefinition = async () => {
    try {
      const res = await apiFetch<{ valid: boolean; issues: CodeValidationIssue[] }>(
        `/questionnaires/${questionnaireId}/validate-definition`,
        {
          method: 'POST',
          body: JSON.stringify(definition),
        }
      );
      setValidationIssues(res.issues || []);
      if (res.valid) {
        setBanner('Code validation passed — no issues found.');
      } else {
        setBanner(null);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.issues?.length) {
        setValidationIssues(err.issues);
      }
      setError((err as { message?: string }).message || 'Validation failed');
    }
  };

  const handleRenameVariable = async (stableId: string, newCode: string) => {
    const res = await apiFetch<{
      definition: QuestionnaireDefinition;
      oldCode: string;
      newCode: string;
      scriptLibrary?: ScriptLibraryContext;
    }>(`/questionnaires/${questionnaireId}/rename-variable`, {
      method: 'POST',
      body: JSON.stringify({ definition, stableId, newCode }),
    });
    setDefinition(res.definition);
    setValidationIssues([]);
    setIsDirty(false);
    if (res.scriptLibrary) setScriptLibrary(res.scriptLibrary);
    setBanner(`Variable renamed: ${res.oldCode} → ${res.newCode}. References updated.`);
    await loadQuestionnaire();
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishing(true);
    setError(null);
    try {
      if (isDirty) {
        await apiFetch(`/questionnaires/${questionnaireId}/draft`, {
          method: 'PUT',
          body: JSON.stringify(definition),
        });
      }
      await apiFetch(`/questionnaires/${questionnaireId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ changeNote }),
      });
      setChangeNote('');
      setShowPublishModal(false);
      setValidationIssues([]);
      setBanner('Published! Public link is live.');
      setTab('distribution');
      await loadQuestionnaire();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.issues?.length) {
        setValidationIssues(err.issues);
        setShowPublishModal(false);
        setTab('builder');
      }
      setError((err as { message?: string }).message || 'Failed to publish');
    } finally {
      setPublishing(false);
    }
  };

  const handleCreateLink = async (mode: 'DRAFT' | 'TEST' | 'PRODUCTION' = 'TEST') => {
    setError(null);
    try {
      await apiFetch(`/questionnaires/${questionnaireId}/links`, {
        method: 'POST',
        body: JSON.stringify({
          name: links.length === 0 ? 'Primary Web Link' : `Link ${links.length + 1}`,
          mode,
        }),
      });
      await loadQuestionnaire();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to create link');
    }
  };

  const handleClearTestResponses = async () => {
    if (!confirm('Clear all Test Mode responses for this questionnaire? Production data will remain untouched.')) {
      return;
    }
    await apiFetch(`/questionnaires/${questionnaireId}/test-responses`, { method: 'DELETE' });
    setSelectedResponse(null);
    await loadResponses();
    await loadAnalytics();
  };

  const handleRestoreVersion = async (versionId: string) => {
    await apiFetch(`/questionnaires/${questionnaireId}/versions/${versionId}/restore`, {
      method: 'POST',
    });
    setBanner('Version restored into Draft.');
    setTab('builder');
    await loadQuestionnaire();
  };

  const loadEditLogs = useCallback(
    async (responseId: string) => {
      setLoadingLogs(true);
      try {
        const qs = new URLSearchParams({
          limit: '100',
          ...(logFilters.userId ? { userId: logFilters.userId } : {}),
          ...(logFilters.questionStableId ? { questionStableId: logFilters.questionStableId } : {}),
          ...(logFilters.dateFrom ? { dateFrom: logFilters.dateFrom } : {}),
          ...(logFilters.dateTo ? { dateTo: logFilters.dateTo } : {}),
        });
        const res = await apiFetch<{ items: AnswerEditLog[] }>(
          `/responses/${responseId}/edit-logs?${qs.toString()}`
        );
        setEditLogs(res.items || []);
      } catch {
        setEditLogs([]);
      } finally {
        setLoadingLogs(false);
      }
    },
    [logFilters]
  );

  useEffect(() => {
    if (selectedResponse && canEditData) {
      void loadEditLogs(selectedResponse.response.id);
    }
  }, [selectedResponse, canEditData, loadEditLogs]);

  const handleInspectResponse = async (responseId: string) => {
    const res = await apiFetch<{ response: SurveyResponseRow; answers: ResponseAnswer[] }>(
      `/responses/${responseId}`
    );
    setSelectedResponse(res);
    setEditingAnswer(null);
    setEditError(null);
    setEditReason('');
    setEditLogs([]);
  };

  const handleSaveAnswerEdit = async () => {
    if (!selectedResponse || !editingAnswer) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await apiFetch(
        `/responses/${selectedResponse.response.id}/answers/${editingAnswer.stableId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ value: editingAnswer.value, reason: editReason }),
        }
      );
      setEditingAnswer(null);
      setEditReason('');
      await handleInspectResponse(selectedResponse.response.id);
      setBanner('Answer updated. Change recorded in the Data Log.');
    } catch (err: unknown) {
      setEditError((err as { message?: string }).message || 'Failed to update answer');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRevertLog = async (log: AnswerEditLog) => {
    if (!selectedResponse) return;
    const reason = window.prompt('Reason for reverting this change (optional):', '') ?? null;
    if (reason === null) return;
    setRevertingLogId(log.id);
    setError(null);
    try {
      await apiFetch(
        `/responses/${selectedResponse.response.id}/edit-logs/${log.id}/revert`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }
      );
      await handleInspectResponse(selectedResponse.response.id);
      setBanner('Change reverted. A new revert entry was added to the Data Log.');
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to revert change');
    } finally {
      setRevertingLogId(null);
    }
  };

  const handleToggleFlag = async (r: SurveyResponseRow) => {
    await apiFetch(`/responses/${r.id}/flag`, {
      method: 'PATCH',
      body: JSON.stringify({
        isFlagged: !r.isFlagged,
        flagReason: !r.isFlagged ? 'Flagged during review' : null,
      }),
    });
    await loadResponses();
    await loadAnalytics();
    if (selectedResponse?.response.id === r.id) {
      await handleInspectResponse(r.id);
    }
  };

  const handleDeleteResponse = async (responseId: string) => {
    if (!confirm('Delete this response permanently? This action is audit-logged.')) return;
    await apiFetch(`/responses/${responseId}`, { method: 'DELETE' });
    setSelectedResponse(null);
    await loadResponses();
    await loadAnalytics();
  };

  const handleDownloadExport = async (format: 'xlsx' | 'csv' | 'spss_csv' | 'spss_sps') => {
    setDownloadingFormat(format);
    setError(null);
    try {
      const qs = new URLSearchParams({
        format,
        valueMode: format === 'spss_csv' ? 'codes' : exportValueMode,
        ...(respVersionFilter ? { versionId: respVersionFilter } : {}),
        ...(respFlagFilter ? { flagged: respFlagFilter } : {}),
        ...(respModeFilter ? { mode: respModeFilter } : {}),
      });
      const token = getStoredToken();
      const res = await fetch(`${API_BASE}/questionnaires/${questionnaireId}/export?${qs.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const fallbackExt =
        format === 'xlsx' ? 'xlsx' : format === 'spss_sps' ? 'sps' : 'csv';
      const filename = match ? match[1] : `survey-export.${fallbackExt}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export data');
    } finally {
      setDownloadingFormat(null);
    }
  };

  const copyUrl = (link: DistributionLink) => {
    const url = `${window.location.origin}/s/${link.slug}`;
    navigator.clipboard.writeText(url);
    setCopiedSlug(link.slug);
    setTimeout(() => setCopiedSlug(null), 2000);
  };

  const resolveMediaSrc = (url: string) => {
    if (url.startsWith('http') || url.startsWith('blob:')) return url;
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    return `${origin}${url}`;
  };

  const handleDeleteQuestionnaire = async () => {
    if (!questionnaire) return;
    if (!confirm(t('questionnaires.deleteConfirm', { title: questionnaire.title }))) return;
    setDeletingQuestionnaire(true);
    setError(null);
    try {
      await apiFetch(`/questionnaires/${questionnaireId}`, { method: 'DELETE' });
      router.push(`/projects/${questionnaire.projectId}`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete questionnaire');
      setDeletingQuestionnaire(false);
    }
  };

  return (
    <AppShell>
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">{t('common.loading')}</div>
      ) : !questionnaire ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error || 'Questionnaire not found'}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Link
                href={`/projects/${questionnaire.projectId}`}
                className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t('questionnaires.backToProject')}
              </Link>
              <h1 className="text-2xl font-bold text-slate-900">{questionnaire.title}</h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
                {(
                  [
                    { id: 'builder', label: t('studio.tab.builder') },
                    { id: 'distribution', label: t('studio.tab.distribution') },
                    { id: 'quotas', label: t('studio.tab.quotas') },
                    ...(canViewResponses
                      ? [
                          { id: 'responses', label: t('studio.tab.responses') },
                          { id: 'analytics', label: t('studio.tab.analytics') },
                        ]
                      : []),
                  ] as Array<{
                    id: 'builder' | 'distribution' | 'quotas' | 'responses' | 'analytics';
                    label: string;
                  }>
                ).map((tabItem) => (
                  <button
                    key={tabItem.id}
                    type="button"
                    onClick={() => setTab(tabItem.id)}
                    className={`rounded-md px-3.5 py-1.5 font-medium ${
                      tab === tabItem.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tabItem.label}
                  </button>
                ))}
              </div>
              {canViewResponses && (
                <Link
                  href={`/questionnaires/${questionnaireId}/data-cleaning`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Database className="h-3.5 w-3.5" />
                  Data Cleaning
                </Link>
              )}
              {canEdit && (
                <button
                  type="button"
                  disabled={deletingQuestionnaire}
                  onClick={handleDeleteQuestionnaire}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingQuestionnaire
                    ? t('common.deleting')
                    : t('questionnaires.deleteQuestionnaire')}
                </button>
              )}
            </div>
          </div>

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

          {tab === 'builder' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <Palette className="h-4 w-4 text-indigo-600" />
                <span className="text-sm font-semibold text-slate-800">Survey Template</span>
                <select
                  value={templateId || ''}
                  disabled={!canEdit || applyingTemplate}
                  onChange={(e) => void handleChangeTemplate(e.target.value)}
                  className="min-w-[200px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm disabled:bg-slate-50"
                >
                  <option value="">Built-in default (no template)</option>
                  {templateOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                      {opt.currentVersionNumber ? ` (v${opt.currentVersionNumber})` : ''}
                    </option>
                  ))}
                </select>
                {templateId && (
                  <Link
                    href={`/templates/${templateId}`}
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Edit template
                  </Link>
                )}
                {template && (
                  <span className="text-[11px] text-slate-500">
                    Draft preview uses v{template.versionNumber ?? 1}; live surveys keep their pinned version until republished.
                  </span>
                )}
                {applyingTemplate && (
                  <span className="text-[11px] text-slate-500">Applying...</span>
                )}
              </div>
              <QuestionnaireBuilder
                questionnaireId={questionnaireId}
                projectName={questionnaire.projectName || undefined}
                title={questionnaire.title}
                description={questionnaire.description}
                thankYouMessage={questionnaire.thankYouMessage}
                redirectUrl={questionnaire.redirectUrl}
                definition={definition}
                scriptLibrary={scriptLibrary}
                template={template}
                canEdit={canEditBuilder}
                isDirty={isDirty}
                saving={saving || autoSaving}
                onChangeDefinition={(next) => {
                  definitionRef.current = next;
                  editRevisionRef.current += 1;
                  setDefinition(next);
                  setIsDirty(true);
                }}
                onSaveDraft={handleSaveDraft}
                onOpenPublish={() => setShowPublishModal(true)}
                onValidateDefinition={handleValidateDefinition}
                validationIssues={validationIssues}
                onRenameVariable={handleRenameVariable}
              />
            </div>
          )}

          {tab === 'distribution' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                    <Link2 className="h-4 w-4 text-indigo-600" />
                    Distribution Link & Mode
                  </div>
                  {canEdit && links.length === 0 && (
                    <button
                      type="button"
                      onClick={() => handleCreateLink('DRAFT')}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Generate Survey Link
                    </button>
                  )}
                </div>

                {links.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 space-y-3">
                    <p>
                      Click <strong>Generate Survey Link</strong> to start in{' '}
                      <strong>1. Draft</strong> or <strong>2. Test Mode</strong>, or publish your
                      questionnaire to launch directly in <strong>3. Production Mode</strong>.
                    </p>
                  </div>
                ) : (
                  <LinkDistributionCard
                    key={links[0].id}
                    link={links[0]}
                    canEdit={canEditBuilder}
                    copiedSlug={copiedSlug}
                    onCopy={copyUrl}
                    onUpdated={loadQuestionnaire}
                  />
                )}
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <History className="h-4 w-4 text-indigo-600" />
                  Version History
                </div>
                <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {versions.map((v) => (
                    <div key={v.id} className="flex items-start justify-between gap-3 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">v{v.versionNumber}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              v.status === 'PUBLISHED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : v.status === 'DRAFT'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {v.status}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          {v.changeNote || 'No change note'}
                        </p>
                        <div className="mt-1 text-[11px] text-slate-400">
                          By {v.createdByName} · {new Date(v.updatedAt).toLocaleString()}
                        </div>
                      </div>
                      {canEditBuilder && v.status !== 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => handleRestoreVersion(v.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore as Draft
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'quotas' && (
            <LinkQuotasPanel
              links={links}
              questions={definition.sections.flatMap((s) => s.questions)}
              canEdit={canEdit}
              onUpdated={loadQuestionnaire}
            />
          )}

          {tab === 'analytics' && (
            <div className="space-y-6">
              {!analytics ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  Loading sample size & pageview metrics...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Page Views</span>
                        <Eye className="h-4 w-4 text-indigo-600" />
                      </div>
                      <div className="mt-2 text-3xl font-bold text-slate-900">
                        {analytics.pageViews}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Total survey link opens
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Sample Size Got</span>
                        <Users className="h-4 w-4 text-emerald-600" />
                      </div>
                      <div className="mt-2 text-3xl font-bold text-slate-900">
                        {analytics.totalResponses}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {analytics.validResponses} valid · {analytics.flaggedResponses} flagged
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Completion Rate</span>
                        <BarChart3 className="h-4 w-4 text-sky-600" />
                      </div>
                      <div className="mt-2 text-3xl font-bold text-slate-900">
                        {analytics.conversionRatePct}%
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {analytics.completedResponses} completed / {analytics.pageViews} views
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Avg Duration</span>
                        <History className="h-4 w-4 text-amber-600" />
                      </div>
                      <div className="mt-2 text-3xl font-bold text-slate-900">
                        {analytics.avgDurationSeconds}s
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Completed interviews
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Sample Size & Page Views by Link
                      </h3>
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-100 text-xs text-slate-500">
                          <tr>
                            <th className="py-2">Link</th>
                            <th className="py-2">Page Views</th>
                            <th className="py-2">Sample Got</th>
                            <th className="py-2">Quota</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {analytics.byLink.map((l) => {
                            const pct =
                              l.maxResponses && l.maxResponses > 0
                                ? Math.min(100, Math.round((l.responsesCount / l.maxResponses) * 100))
                                : null;
                            return (
                              <tr key={l.slug}>
                                <td className="py-2.5 font-medium text-slate-800">
                                  {l.name}{' '}
                                  <span className="font-mono text-slate-400">/{l.slug}</span>
                                </td>
                                <td className="py-2.5">{l.pageViews}</td>
                                <td className="py-2.5 font-semibold text-emerald-700">
                                  {l.responsesCount}
                                </td>
                                <td className="py-2.5">
                                  {l.maxResponses ? (
                                    <div className="space-y-1">
                                      <span>
                                        {l.responsesCount} / {l.maxResponses} ({pct}%)
                                      </span>
                                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                                        <div
                                          className="h-full bg-emerald-600"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                    </div>
                                  ) : (
                                    'Unlimited'
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Sample Size by Version
                      </h3>
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-100 text-xs text-slate-500">
                          <tr>
                            <th className="py-2">Version</th>
                            <th className="py-2">Status</th>
                            <th className="py-2">Total Got</th>
                            <th className="py-2">Valid</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {analytics.byVersion.map((v) => (
                            <tr key={v.versionNumber}>
                              <td className="py-2.5 font-semibold">v{v.versionNumber}</td>
                              <td className="py-2.5">{v.status}</td>
                              <td className="py-2.5 font-semibold text-slate-900">{v.total}</td>
                              <td className="py-2.5 text-emerald-700">{v.valid}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Sample Size (n) per Question
                    </h3>
                    <div className="space-y-2.5">
                      {analytics.questionStats.map((qs) => {
                        const pct =
                          analytics.totalResponses > 0
                            ? Math.round((qs.sampleCount / analytics.totalResponses) * 100)
                            : 0;
                        return (
                          <div key={qs.stableId} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-800">
                                <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600">
                                  {qs.code}
                                </span>
                                {qs.label}
                              </span>
                              <span className="font-semibold text-slate-700">
                                n = {qs.sampleCount} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-indigo-500"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'responses' && (
            <div className="space-y-4">
              {/* Sample Size Quick Bar + Download Data Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span className="text-slate-500">Page Views:</span>{' '}
                    <span className="font-bold text-slate-900">{analytics?.pageViews ?? 0}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Sample Size Got:</span>{' '}
                    <span className="font-bold text-emerald-700">
                      {analytics?.totalResponses ?? respTotal}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Valid:</span>{' '}
                    <span className="font-bold text-slate-900">{analytics?.validResponses ?? 0}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Conversion:</span>{' '}
                    <span className="font-bold text-indigo-700">
                      {analytics?.conversionRatePct ?? 0}%
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={exportValueMode}
                    onChange={(e) => setExportValueMode(e.target.value as 'labels' | 'codes')}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                    title="Export choice labels or numeric codes"
                  >
                    <option value="labels">Export Labels</option>
                    <option value="codes">Export Numeric Codes</option>
                  </select>

                  <button
                    type="button"
                    disabled={downloadingFormat !== null}
                    onClick={() => handleDownloadExport('xlsx')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    {downloadingFormat === 'xlsx' ? 'Exporting...' : 'Excel (.xlsx)'}
                  </button>

                  <button
                    type="button"
                    disabled={downloadingFormat !== null}
                    onClick={() => handleDownloadExport('spss_csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloadingFormat === 'spss_csv' ? 'Exporting...' : 'SPSS Data (.csv)'}
                  </button>

                  <button
                    type="button"
                    disabled={downloadingFormat !== null}
                    onClick={() => handleDownloadExport('spss_sps')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    SPSS Syntax (.sps)
                  </button>

                  <button
                    type="button"
                    disabled={downloadingFormat !== null}
                    onClick={() => handleDownloadExport('csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-7">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={respVersionFilter}
                      onChange={(e) => {
                        setRespPage(1);
                        setRespVersionFilter(e.target.value);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">All Versions</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          v{v.versionNumber} ({v.status})
                        </option>
                      ))}
                    </select>
                    <select
                      value={respFlagFilter}
                      onChange={(e) => {
                        setRespPage(1);
                        setRespFlagFilter(e.target.value);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">All Responses</option>
                      <option value="false">Valid only</option>
                      <option value="true">Flagged only</option>
                    </select>
                    <select
                      value={respModeFilter}
                      onChange={(e) => {
                        setRespPage(1);
                        setRespModeFilter(e.target.value);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">All Modes</option>
                      <option value="PRODUCTION">Production only</option>
                      <option value="TEST">Test Mode only</option>
                    </select>
                    {canEdit && (analytics?.testResponses ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={handleClearTestResponses}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100"
                      >
                        Clear Test Data ({analytics?.testResponses})
                      </button>
                    )}
                    <span className="ml-auto text-xs text-slate-500">{respTotal} filtered</span>
                  </div>

                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Submitted</th>
                          <th className="px-4 py-3">Version</th>
                          <th className="px-4 py-3">Score</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {responses.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                              No responses collected yet.
                            </td>
                          </tr>
                        ) : (
                          responses.map((r) => {
                            const scoring = (r.metadata?.scoring || null) as ScoringResult | null;
                            return (
                              <tr
                                key={r.id}
                                onClick={() => handleInspectResponse(r.id)}
                                className={`cursor-pointer hover:bg-slate-50 ${
                                  selectedResponse?.response.id === r.id ? 'bg-indigo-50/50' : ''
                                }`}
                              >
                                <td className="px-4 py-3 text-xs text-slate-700">
                                  <div>{new Date(r.submittedAt).toLocaleString()}</div>
                                  <div className="text-[11px] text-slate-400">
                                    {r.durationSeconds}s
                                    {r.isTest && (
                                      <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                                        TEST
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-xs font-medium">v{r.versionNumber}</td>
                                <td className="px-4 py-3 text-xs">
                                  {scoring?.enabled ? (
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-slate-800">
                                        {scoring.score}/{scoring.maxScore}
                                      </span>
                                      {scoring.passed !== null && (
                                        <span
                                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                            scoring.passed
                                              ? 'bg-emerald-100 text-emerald-700'
                                              : 'bg-rose-100 text-rose-700'
                                          }`}
                                        >
                                          {scoring.passed ? 'PASS' : 'FAIL'}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                      r.isFlagged
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-emerald-50 text-emerald-700'
                                    }`}
                                  >
                                    {r.isFlagged ? 'Flagged' : r.status}
                                  </span>
                                </td>
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1">
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleFlag(r)}
                                      title={r.isFlagged ? 'Unflag' : 'Flag invalid'}
                                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-amber-600"
                                    >
                                      <Flag className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {user?.role === 'SUPER_ADMIN' && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteResponse(r.id)}
                                      title="Delete response"
                                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {respTotal > 15 && (
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>
                        Page {respPage} of {Math.ceil(respTotal / 15)}
                      </span>
                      <div className="flex gap-2">
                        <button
                          disabled={respPage <= 1}
                          onClick={() => setRespPage((p) => p - 1)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <button
                          disabled={respPage * 15 >= respTotal}
                          onClick={() => setRespPage((p) => p + 1)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5">
                  {!selectedResponse ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                      Click a response row to view individual answers, uploaded media, and metadata.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                      <div className="border-b border-slate-100 pb-3">
                        <div className="text-sm font-semibold text-slate-900">Response Detail</div>
                        <div className="mt-1 text-xs text-slate-500">
                          ID: <span className="font-mono">{selectedResponse.response.id}</span>
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          Version v{selectedResponse.response.versionNumber} · Duration{' '}
                          {selectedResponse.response.durationSeconds}s
                          {selectedResponse.response.isTest && (
                            <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                              TEST MODE
                            </span>
                          )}
                        </div>
                        {(() => {
                          const sc = (selectedResponse.response.metadata?.scoring || null) as ScoringResult | null;
                          if (!sc?.enabled) return null;
                          return (
                            <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs">
                              <span className="font-semibold text-slate-800">
                                Score: {sc.score} / {sc.maxScore}
                              </span>
                              {sc.passed !== null && (
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    sc.passed
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {sc.passed ? 'PASS' : 'FAIL'}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {selectedResponse.response.terminationReason && (
                        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                          Termination reason:{' '}
                          <span className="font-semibold">
                            {selectedResponse.response.terminationReason}
                          </span>
                        </div>
                      )}

                      <div className="space-y-3">
                        {selectedResponse.answers.map((a) => {
                          const qDef = definition.sections
                            .flatMap((s) => s.questions)
                            .find((q) => q.stableId === a.questionStableId);
                          const isEditing = editingAnswer?.stableId === a.questionStableId;
                          const displayValue = formatAnswerDisplay(a, qDef);
                          return (
                            <div key={a.id} className="rounded-lg bg-slate-50 p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="text-xs font-semibold text-slate-500">
                                  {a.questionCode} · {a.questionLabel}
                                </div>
                                {canEditData && !isEditing && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingAnswer({
                                        stableId: a.questionStableId,
                                        code: a.questionCode,
                                        label: a.questionLabel,
                                        type: a.questionType,
                                        value: a.value,
                                      });
                                      setEditReason('');
                                      setEditError(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    Edit
                                  </button>
                                )}
                              </div>

                              {isEditing && editingAnswer ? (
                                <div className="mt-2 space-y-2 rounded-lg border border-indigo-200 bg-white p-3">
                                  <AnswerEditor
                                    question={qDef}
                                    questionType={a.questionType}
                                    value={editingAnswer.value}
                                    onChange={(next) =>
                                      setEditingAnswer((prev) =>
                                        prev ? { ...prev, value: next } : prev
                                      )
                                    }
                                  />
                                  <input
                                    type="text"
                                    value={editReason}
                                    onChange={(e) => setEditReason(e.target.value)}
                                    placeholder="Reason / comment for this change (recommended)..."
                                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                                  />
                                  {editError && (
                                    <div className="text-xs font-medium text-rose-600">{editError}</div>
                                  )}
                                  <div className="flex justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingAnswer(null);
                                        setEditError(null);
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700"
                                    >
                                      <X className="h-3 w-3" />
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingEdit}
                                      onClick={() => void handleSaveAnswerEdit()}
                                      className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                                    >
                                      {savingEdit ? 'Saving...' : 'Save Change'}
                                    </button>
                                  </div>
                                </div>
                              ) : a.questionType === 'FILE_UPLOAD' && Array.isArray(a.value) ? (
                                <div className="mt-2 space-y-2">
                                  {(a.value as UploadedFileRef[]).map((f) => {
                                    const src = resolveMediaSrc(f.url);
                                    return (
                                      <div key={f.fileId} className="space-y-1.5 rounded border border-slate-200 bg-white p-2">
                                        {f.mimeType?.startsWith('image/') && (
                                          <img
                                            src={src}
                                            alt={f.originalName}
                                            className="max-h-48 rounded object-contain"
                                          />
                                        )}
                                        {f.mimeType?.startsWith('video/') && (
                                          <video src={src} controls className="max-h-56 w-full rounded" />
                                        )}
                                        <a
                                          href={src}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
                                        >
                                          <Download className="h-3 w-3" />
                                          {f.originalName} ({(f.sizeBytes / 1024).toFixed(1)} KB)
                                        </a>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="mt-1 whitespace-pre-wrap text-sm font-medium text-slate-900">
                                  {displayValue}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {canEditData && (
                        <div className="border-t border-slate-100 pt-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                              <History className="h-4 w-4 text-indigo-600" />
                              Data Log (edit history)
                            </div>
                            <button
                              type="button"
                              onClick={() => void loadEditLogs(selectedResponse.response.id)}
                              className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              Refresh
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                            <select
                              value={logFilters.questionStableId}
                              onChange={(e) =>
                                setLogFilters((f) => ({ ...f, questionStableId: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-1.5 py-1"
                            >
                              <option value="">All questions</option>
                              {selectedResponse.answers.map((a) => (
                                <option key={a.questionStableId} value={a.questionStableId}>
                                  {a.questionCode} · {a.questionLabel}
                                </option>
                              ))}
                            </select>
                            <select
                              value={logFilters.userId}
                              onChange={(e) =>
                                setLogFilters((f) => ({ ...f, userId: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-1.5 py-1"
                            >
                              <option value="">All users</option>
                              {Array.from(
                                new Map(
                                  editLogs
                                    .filter((l) => l.changedBy)
                                    .map((l) => [l.changedBy as string, l.changedByName || l.changedBy as string])
                                ).entries()
                              ).map(([id, name]) => (
                                <option key={id} value={id}>
                                  {name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="date"
                              value={logFilters.dateFrom}
                              onChange={(e) =>
                                setLogFilters((f) => ({ ...f, dateFrom: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-1.5 py-1"
                              title="From date"
                            />
                            <input
                              type="date"
                              value={logFilters.dateTo}
                              onChange={(e) =>
                                setLogFilters((f) => ({ ...f, dateTo: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-1.5 py-1"
                              title="To date"
                            />
                          </div>
                          {loadingLogs ? (
                            <div className="text-xs text-slate-500">Loading Data Log...</div>
                          ) : editLogs.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              No edits recorded for this case yet.
                            </div>
                          ) : (
                            <div className="space-y-1.5 max-h-64 overflow-y-auto">
                              {editLogs.map((log) => (
                                <div
                                  key={log.id}
                                  className={`rounded border p-2 text-[11px] ${
                                    log.isRevert
                                      ? 'border-amber-200 bg-amber-50'
                                      : 'border-slate-200 bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="font-semibold text-slate-700">
                                      {log.questionCode || log.questionStableId} ·{' '}
                                      {log.questionLabel || ''}
                                      {log.isRevert && (
                                        <span className="ml-1 rounded bg-amber-200 px-1 text-[10px] text-amber-900">
                                          REVERT
                                        </span>
                                      )}
                                    </div>
                                    {!log.isRevert && (
                                      <button
                                        type="button"
                                        disabled={revertingLogId === log.id}
                                        onClick={() => void handleRevertLog(log)}
                                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                      >
                                        <RotateCcw className="h-2.5 w-2.5" />
                                        {revertingLogId === log.id ? 'Reverting...' : 'Revert'}
                                      </button>
                                    )}
                                  </div>
                                  <div className="mt-1 text-slate-600">
                                    <span className="font-medium text-rose-700">
                                      {formatLogValue(log.oldValue, log.oldText)}
                                    </span>
                                    {' → '}
                                    <span className="font-medium text-emerald-700">
                                      {formatLogValue(log.newValue, log.newText)}
                                    </span>
                                  </div>
                                  <div className="mt-1 text-slate-500">
                                    {log.changedByName || 'Unknown'} ·{' '}
                                    {new Date(log.changedAt).toLocaleString()}
                                    {log.reason ? ` · "${log.reason}"` : ''}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {showPublishModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handlePublish}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-semibold text-slate-900">Publish Questionnaire</h2>
            <p className="text-xs text-slate-600">
              Publishing locks this version as immutable so existing and future responses stay
              consistent. Describe what changed in this version.
            </p>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                Change Note (Required)
              </label>
              <textarea
                rows={3}
                required
                placeholder="e.g. Initial release for field data collection"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={publishing}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {publishing ? 'Publishing...' : 'Publish Live'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}

function formatLogValue(value: unknown, text: string | null): string {
  if (value === null || value === undefined) return '(empty)';
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.special === 'string') {
      return typeof obj.label === 'string' ? obj.label : obj.special;
    }
    if ('value' in obj && typeof obj.value === 'string' && typeof obj.otherText === 'string') {
      return obj.otherText;
    }
  }
  if (text) return text;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function formatAnswerDisplay(a: ResponseAnswer, q?: QuestionDef): string {
  const value = a.value;
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.special === 'string') {
      const sp = (q?.specialAnswers || []).find(
        (s) => s.code === obj.special || s.id === obj.special
      );
      return sp?.label || String(obj.label || obj.special);
    }
    if (a.questionType === 'GPS' && 'latitude' in obj) {
      const lat = Number(obj.latitude);
      const lng = Number(obj.longitude);
      const acc = obj.accuracy != null ? ` (±${Number(obj.accuracy).toFixed(1)} m)` : '';
      const mode = obj.mode ? ` · ${obj.mode}` : '';
      return `${lat.toFixed(6)}, ${lng.toFixed(6)}${acc}${mode}`;
    }
    if (a.questionType === 'PHOTO_HEATMAP' && Array.isArray(obj.points)) {
      const pts = obj.points as Array<Record<string, unknown>>;
      const zones = pts
        .map((p) => (p.zoneLabel || p.zoneId ? String(p.zoneLabel || p.zoneId) : ''))
        .filter(Boolean);
      return `${pts.length} point(s)${zones.length ? ` · Zones: ${zones.join(', ')}` : ''}`;
    }
  }
  if (a.questionType === 'PHOTO_HEATMAP' && Array.isArray(value)) {
    return `${value.length} point(s)`;
  }
  if (a.textValue) return a.textValue;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value, null, 2);
}

function JsonValueEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(value ?? null, null, 2));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setText(JSON.stringify(value ?? null, null, 2));
    setErr(null);
  }, [value]);
  return (
    <div className="space-y-1">
      <textarea
        rows={4}
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          try {
            const parsed = JSON.parse(next);
            setErr(null);
            onChange(parsed);
          } catch {
            setErr('Invalid JSON — edit will not be saved until JSON is valid.');
          }
        }}
        className={`w-full rounded border px-2.5 py-1.5 font-mono text-xs ${
          err ? 'border-rose-400' : 'border-slate-300'
        }`}
      />
      {err && <div className="text-[10px] font-medium text-rose-600">{err}</div>}
    </div>
  );
}

function AnswerEditor({
  question,
  questionType,
  value,
  onChange,
}: {
  question: QuestionDef | undefined;
  questionType: string;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const inputCls =
    'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none';
  const objVal =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const specialSelected = objVal && typeof objVal.special === 'string' ? objVal.special : null;

  const specialList = question?.specialAnswers || [];
  const specialUi =
    specialList.length > 0 && [
      'NUMBER',
      'SHORT_TEXT',
      'LONG_TEXT',
      'DATE',
      'SINGLE_CHOICE',
      'DROPDOWN',
      'MULTIPLE_CHOICE',
    ].includes(questionType) ? (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-slate-500">Special answer:</span>
        {specialList.map((sa) => (
          <button
            key={sa.id}
            type="button"
            onClick={() => onChange(specialSelected === sa.code ? null : { special: sa.code })}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
              specialSelected === sa.code
                ? 'border-amber-500 bg-amber-100 text-amber-800'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {sa.label}
          </button>
        ))}
      </div>
    ) : null;

  const clearBtn =
    value !== null && value !== undefined && value !== '' ? (
      <button
        type="button"
        onClick={() => onChange(null)}
        className="text-[11px] font-medium text-slate-500 underline hover:text-slate-700"
      >
        Clear answer
      </button>
    ) : null;

  if (specialSelected) {
    return (
      <div className="space-y-2">
        {specialUi}
        <div className="text-xs text-slate-500">
          Special answer selected. Choose another special answer or clear to enter a value.
        </div>
      </div>
    );
  }

  const unwrapped =
    objVal && 'value' in objVal ? objVal.value : value;

  if (questionType === 'SHORT_TEXT' || questionType === 'LONG_TEXT') {
    return (
      <div className="space-y-2">
        {specialUi}
        {questionType === 'LONG_TEXT' ? (
          <textarea
            rows={3}
            value={typeof unwrapped === 'string' ? unwrapped : ''}
            onChange={(e) => onChange(e.target.value)}
            className={inputCls}
          />
        ) : (
          <input
            type="text"
            value={typeof unwrapped === 'string' ? unwrapped : ''}
            onChange={(e) => onChange(e.target.value)}
            className={inputCls}
          />
        )}
        {clearBtn}
      </div>
    );
  }

  if (questionType === 'NUMBER' || questionType === 'RATING') {
    return (
      <div className="space-y-2">
        {specialUi}
        <input
          type="number"
          value={typeof unwrapped === 'number' || typeof unwrapped === 'string' ? unwrapped : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          className={inputCls}
        />
        {clearBtn}
      </div>
    );
  }

  if (questionType === 'DATE') {
    const mode = question?.dateMode || 'date';
    const inputType =
      mode === 'time' ? 'time' : mode === 'datetime' ? 'datetime-local' : 'date';
    return (
      <div className="space-y-2">
        {specialUi}
        <input
          type={inputType}
          value={typeof unwrapped === 'string' ? unwrapped : ''}
          onChange={(e) => onChange(e.target.value)}
          className={inputCls}
        />
        {clearBtn}
      </div>
    );
  }

  if (questionType === 'YES_NO') {
    return (
      <div className="space-y-2">
        <select
          value={typeof unwrapped === 'string' ? unwrapped : ''}
          onChange={(e) => onChange(e.target.value || null)}
          className={inputCls}
        >
          <option value="">(No answer)</option>
          <option value="YES">Yes</option>
          <option value="NO">No</option>
        </select>
      </div>
    );
  }

  if (questionType === 'SINGLE_CHOICE' || questionType === 'DROPDOWN') {
    const options = question?.options || [];
    return (
      <div className="space-y-2">
        {specialUi}
        <select
          value={typeof unwrapped === 'string' ? unwrapped : ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__OTHER__') {
              const otherText = window.prompt('Specify "Other" text:', String(objVal?.otherText || '')) ?? '';
              onChange(otherText ? { value: '__OTHER__', otherText } : null);
            } else {
              onChange(v || null);
            }
          }}
          className={inputCls}
        >
          <option value="">(No answer)</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {question?.allowOther && <option value="__OTHER__">Other (specify)</option>}
        </select>
        {clearBtn}
      </div>
    );
  }

  if (questionType === 'MULTIPLE_CHOICE') {
    const options = question?.options || [];
    const selectedArr = Array.isArray(unwrapped)
      ? unwrapped.map(String)
      : typeof unwrapped === 'string' && unwrapped
        ? [unwrapped]
        : [];
    const toggle = (opt: { id: string; isExclusive?: boolean }) => {
      let next: string[];
      if (selectedArr.includes(opt.id)) {
        next = selectedArr.filter((x) => x !== opt.id);
      } else if (opt.isExclusive) {
        next = [opt.id];
      } else {
        const exclusiveIds = new Set(options.filter((o) => o.isExclusive).map((o) => o.id));
        next = [...selectedArr.filter((x) => !exclusiveIds.has(x)), opt.id];
      }
      onChange(next.length ? next : null);
    };
    return (
      <div className="space-y-2">
        {specialUi}
        <div className="space-y-1 rounded border border-slate-200 bg-white p-2">
          {options.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={selectedArr.includes(o.id)}
                onChange={() => toggle(o)}
              />
              <span>
                {o.label}
                {o.isExclusive && (
                  <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-500">
                    exclusive
                  </span>
                )}
              </span>
            </label>
          ))}
          {options.length === 0 && (
            <div className="text-xs text-slate-400">No options configured.</div>
          )}
        </div>
        {clearBtn}
      </div>
    );
  }

  if (questionType === 'GPS') {
    const cur = objVal && 'latitude' in objVal ? objVal : null;
    const lat = cur ? Number(cur.latitude) : NaN;
    const lng = cur ? Number(cur.longitude) : NaN;
    const acc = cur && cur.accuracy != null ? Number(cur.accuracy) : '';
    const update = (patch: Record<string, unknown>) => {
      const next = {
        latitude: Number.isFinite(lat) ? lat : 0,
        longitude: Number.isFinite(lng) ? lng : 0,
        accuracy: acc === '' ? null : Number(acc),
        ...(cur?.mode ? { mode: cur.mode } : {}),
        ...patch,
      };
      onChange(next);
    };
    return (
      <div className="grid grid-cols-3 gap-1.5">
        <div>
          <label className="block text-[10px] font-semibold text-slate-500">Latitude</label>
          <input
            type="number"
            step="any"
            value={Number.isFinite(lat) ? lat : ''}
            onChange={(e) => update({ latitude: e.target.value === '' ? 0 : Number(e.target.value) })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-slate-500">Longitude</label>
          <input
            type="number"
            step="any"
            value={Number.isFinite(lng) ? lng : ''}
            onChange={(e) => update({ longitude: e.target.value === '' ? 0 : Number(e.target.value) })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-slate-500">Accuracy (m)</label>
          <input
            type="number"
            step="any"
            value={acc}
            onChange={(e) => update({ accuracy: e.target.value === '' ? null : Number(e.target.value) })}
            className={inputCls}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {specialUi}
      <div className="text-[11px] text-slate-500">
        Edit raw value (JSON) for {questionType}:
      </div>
      <JsonValueEditor value={value} onChange={onChange} />
      {clearBtn}
    </div>
  );
}
