'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Braces,
  ExternalLink,
  FilePlus2,
  History,
  Play,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CodeEditor } from '@/components/CodeEditor';
import { apiFetch } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { extractDeclaredFunctionNames } from '@/lib/surveyScript';
import { ProjectMember } from '@/lib/types';

interface ProjectDetail {
  id: string;
  name: string;
  description: string;
  status: 'ACTIVE' | 'ARCHIVED';
  ownerName: string;
}

interface QuestionnaireRow {
  id: string;
  title: string;
  description: string;
  liveVersion: number | null;
  latestVersion: number;
  latestStatus: string;
  primarySlug: string | null;
  responseCount: number;
}

export default function ProjectDetailPage() {
  const params = useParams<{ projectId: string }>();
  const router = useRouter();
  const { t } = useLanguage();
  const projectId = params.projectId;

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [myRole, setMyRole] = useState<string>('VIEWER');
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [questionnaires, setQuestionnaires] = useState<QuestionnaireRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewQ, setShowNewQ] = useState(false);
  const [qTitle, setQTitle] = useState('');
  const [qDesc, setQDesc] = useState('');
  const [deletingProject, setDeletingProject] = useState(false);
  const [deletingQId, setDeletingQId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'questionnaires' | 'advancedScript'>('questionnaires');

  // Project Private Functions (Advanced Script)
  const [advancedScript, setAdvancedScript] = useState('');
  const [scriptChangeNote, setScriptChangeNote] = useState('');
  const [publicFns, setPublicFns] = useState<Array<{ name: string; params: string[] }>>([]);
  const [scriptVersions, setScriptVersions] = useState<
    Array<{ id: string; versionNumber: number; script: string; changeNote: string; createdByName?: string; createdAt: string }>
  >([]);
  const [savingScript, setSavingScript] = useState(false);
  const [scriptBanner, setScriptBanner] = useState<string | null>(null);
  const [testExpr, setTestExpr] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; result?: unknown; error?: string; durationMs?: number } | null>(null);
  const [testingScript, setTestingScript] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  const canEdit = myRole === 'SUPER_ADMIN' || myRole === 'PROJECT_MANAGER';
  const canEditScripts = canEdit || myRole === 'SCRIPTER';

  const loadAdvancedScript = useCallback(async () => {
    try {
      const res = await apiFetch<{
        advancedScript: string;
        publicFunctions: Array<{ name: string; params: string[] }>;
        versions: Array<{ id: string; versionNumber: number; script: string; changeNote: string; createdByName?: string; createdAt: string }>;
      }>(`/projects/${projectId}/advanced-script`);
      setAdvancedScript(res.advancedScript || '');
      setPublicFns(res.publicFunctions || []);
      setScriptVersions(res.versions || []);
    } catch {
      // ignore if unauthorized
    }
  }, [projectId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [detailRes, qRes] = await Promise.all([
        apiFetch<{ project: ProjectDetail; myRole: string; members: ProjectMember[] }>(
          `/projects/${projectId}`
        ),
        apiFetch<{ items: QuestionnaireRow[] }>(`/projects/${projectId}/questionnaires`),
      ]);
      setProject(detailRes.project);
      setMyRole(detailRes.myRole);
      setMembers(detailRes.members);
      setQuestionnaires(qRes.items);
      await loadAdvancedScript();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load project');
    } finally {
      setLoading(false);
    }
  }, [projectId, loadAdvancedScript]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleToggleArchive = async () => {
    if (!project) return;
    const nextStatus = project.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    await apiFetch(`/projects/${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadData();
  };

  const handleCreateQuestionnaire = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/projects/${projectId}/questionnaires`, {
      method: 'POST',
      body: JSON.stringify({ title: qTitle, description: qDesc }),
    });
    setQTitle('');
    setQDesc('');
    setShowNewQ(false);
    await loadData();
  };

  const handleDeleteProject = async () => {
    if (!project) return;
    if (!confirm(t('projects.deleteConfirm', { name: project.name }))) return;
    setDeletingProject(true);
    setError(null);
    try {
      await apiFetch(`/projects/${projectId}`, { method: 'DELETE' });
      router.push('/projects');
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete project');
      setDeletingProject(false);
    }
  };

  const handleDeleteQuestionnaire = async (q: QuestionnaireRow) => {
    if (!confirm(t('questionnaires.deleteConfirm', { title: q.title }))) return;
    setDeletingQId(q.id);
    setError(null);
    try {
      await apiFetch(`/questionnaires/${q.id}`, { method: 'DELETE' });
      await loadData();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete questionnaire');
    } finally {
      setDeletingQId(null);
    }
  };

  const handleToggleCanEditData = async (m: ProjectMember) => {
    setUpdatingMemberId(m.userId);
    setError(null);
    try {
      await apiFetch(`/projects/${projectId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          userId: m.userId,
          role: m.role,
          canEditData: !m.canEditData,
        }),
      });
      await loadData();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to update member permission');
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleSaveAdvancedScript = async () => {
    setSavingScript(true);
    setScriptBanner(null);
    setError(null);
    try {
      const res = await apiFetch<{
        versionNumber: number;
        declaredFunctions: string[];
        overriddenPublicFunctions: string[];
      }>(`/projects/${projectId}/advanced-script`, {
        method: 'PUT',
        body: JSON.stringify({
          script: advancedScript,
          changeNote: scriptChangeNote || 'Updated private functions',
        }),
      });
      setScriptChangeNote('');
      setScriptBanner(
        `Saved Private Functions (v${res.versionNumber}). Detected ${res.declaredFunctions.length} function(s).`
      );
      await loadAdvancedScript();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to save advanced script');
    } finally {
      setSavingScript(false);
    }
  };

  const handleTestAdvancedScript = async () => {
    if (!testExpr.trim()) return;
    setTestingScript(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; result?: unknown; error?: string; durationMs?: number }>(
        `/projects/${projectId}/advanced-script/test`,
        {
          method: 'POST',
          body: JSON.stringify({
            script: advancedScript,
            testExpression: testExpr,
          }),
        }
      );
      setTestResult(res);
    } catch (err: unknown) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingScript(false);
    }
  };

  const declaredPrivateFns = extractDeclaredFunctionNames(advancedScript);
  const publicFnNamesLower = new Set(publicFns.map((f) => f.name.toLowerCase()));
  const overriddenFns = declaredPrivateFns.filter((n) => publicFnNamesLower.has(n.toLowerCase()));

  return (
    <AppShell>
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">{t('common.loading')}</div>
      ) : error || !project ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error || 'Project not found'}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <Link
                href="/projects"
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t('projects.backToProjects')}
              </Link>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-slate-900">{project.name}</h1>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    project.status === 'ACTIVE'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {project.status}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">{project.description}</p>
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleToggleArchive}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Archive className="h-4 w-4" />
                  {project.status === 'ACTIVE' ? t('projects.archive') : t('projects.unarchive')}
                </button>
                <button
                  onClick={handleDeleteProject}
                  disabled={deletingProject}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  {deletingProject ? t('common.deleting') : t('projects.deleteProject')}
                </button>
                <button
                  onClick={() => setShowNewQ(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  <FilePlus2 className="h-4 w-4" />
                  {t('questionnaires.newQuestionnaire')}
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
            <button
              type="button"
              onClick={() => setTab('questionnaires')}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold ${
                tab === 'questionnaires'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t('questionnaires.title')} ({questionnaires.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('advancedScript')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold ${
                tab === 'advancedScript'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Braces className="h-4 w-4" />
              Advanced Script (Private Functions)
              {declaredPrivateFns.length > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    tab === 'advancedScript'
                      ? 'bg-indigo-500 text-white'
                      : 'bg-indigo-100 text-indigo-700'
                  }`}
                >
                  {declaredPrivateFns.length}
                </span>
              )}
            </button>
          </div>

          {tab === 'advancedScript' ? (
            <div className="space-y-4">
              {scriptBanner && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
                  {scriptBanner}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Project Advanced Script — Private Functions
                    </h2>
                    <p className="text-xs text-slate-500">
                      Functions declared here are private to this project. If a private function shares a name with a global Public Function, the private function takes priority.
                    </p>
                  </div>
                  {canEditScripts && (
                    <button
                      type="button"
                      disabled={savingScript}
                      onClick={handleSaveAdvancedScript}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingScript ? 'Saving...' : 'Save Private Functions'}
                    </button>
                  )}
                </div>

                {declaredPrivateFns.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-slate-600">Declared:</span>
                    {declaredPrivateFns.map((fn) => {
                      const overrides = overriddenFns.includes(fn);
                      return (
                        <span
                          key={fn}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-xs font-medium ${
                            overrides
                              ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'
                              : 'bg-indigo-50 text-indigo-800'
                          }`}
                        >
                          {fn}()
                          {overrides && (
                            <span className="font-sans text-[10px] font-semibold text-amber-700">
                              (Overrides Public)
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}

                {overriddenFns.length > 0 && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      Priority rule active: Private function(s){' '}
                      <strong className="font-mono">{overriddenFns.join(', ')}</strong> override
                      global Public Function(s) of the same name within this project.
                    </span>
                  </div>
                )}

                <CodeEditor
                  label="Private Functions Script"
                  value={advancedScript}
                  onChange={setAdvancedScript}
                  disabled={!canEditScripts}
                  rows={12}
                  scriptLibrary={{
                    publicFunctions: publicFns.map((f) => ({ name: f.name, params: f.params, code: '' })),
                    privateScript: advancedScript,
                  }}
                  samples={[
                    {
                      label: 'Private Helper Function',
                      code: `${advancedScript ? advancedScript + '\n\n' : ''}function isEligible(age, country) {\n  if (age >= 18 && country == "KH") {\n    return true;\n  }\n  return false;\n}`,
                    },
                  ]}
                  placeholder={'// Write one or more private functions for this project:\nfunction customCheck(val) {\n  return val > 10;\n}'}
                />

                {canEditScripts && (
                  <input
                    type="text"
                    value={scriptChangeNote}
                    onChange={(e) => setScriptChangeNote(e.target.value)}
                    placeholder="Optional change note for script version history..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                )}
              </div>

              {/* Test Private Functions */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Test Private &amp; Public Functions
                  </h3>
                  <button
                    type="button"
                    disabled={testingScript || !testExpr.trim()}
                    onClick={handleTestAdvancedScript}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {testingScript ? 'Running...' : 'Run Test'}
                  </button>
                </div>
                <input
                  type="text"
                  value={testExpr}
                  onChange={(e) => setTestExpr(e.target.value)}
                  placeholder="e.g. customCheck(25) or format('Result: {0}', calcDiscount(100, 20))"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
                {testResult && (
                  <div
                    className={`rounded-lg border px-3.5 py-2.5 font-mono text-xs ${
                      testResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {testResult.ok
                      ? `Result (${testResult.durationMs ?? 0} ms): ${JSON.stringify(testResult.result)}`
                      : `Error: ${testResult.error}`}
                  </div>
                )}
              </div>

              {scriptVersions.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <History className="h-4 w-4 text-slate-500" />
                    Script Version History
                  </div>
                  <div className="space-y-2">
                    {scriptVersions.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-indigo-700">v{v.versionNumber}</span>{' '}
                          <span className="text-slate-700">{v.changeNote}</span>
                          <span className="ml-2 text-slate-400">
                            {v.createdByName || ''} · {new Date(v.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setAdvancedScript(v.script)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Load into Editor
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <h2 className="text-base font-semibold text-slate-900">{t('questionnaires.title')}</h2>
              {questionnaires.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  {t('questionnaires.empty')}
                </div>
              ) : (
                <div className="space-y-3">
                  {questionnaires.map((q) => (
                    <div
                      key={q.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                    >
                      <div>
                        <Link
                          href={`/questionnaires/${q.id}`}
                          className="text-base font-semibold text-slate-900 hover:text-indigo-600"
                        >
                          {q.title}
                        </Link>
                        <p className="mt-1 text-xs text-slate-500">
                          {q.description || t('common.noDescription')}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                            Latest: v{q.latestVersion} ({q.latestStatus})
                          </span>
                          {q.liveVersion && (
                            <span className="rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                              Live: v{q.liveVersion}
                            </span>
                          )}
                          <span className="text-slate-500">{q.responseCount} responses</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {q.primarySlug && (
                          <Link
                            href={`/s/${q.primarySlug}`}
                            target="_blank"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {t('questionnaires.openForm')}
                          </Link>
                        )}
                        <Link
                          href={`/questionnaires/${q.id}`}
                          className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          {t('questionnaires.openStudio')}
                        </Link>
                        {canEdit && (
                          <button
                            type="button"
                            disabled={deletingQId === q.id}
                            onClick={() => handleDeleteQuestionnaire(q)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {deletingQId === q.id ? t('common.deleting') : t('questionnaires.delete')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Users className="h-4 w-4 text-slate-500" />
                {t('projects.teamTitle')}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                {members.length === 0 && (
                  <div className="text-xs text-slate-500">No additional project members.</div>
                )}
                {members.map((m) => (
                  <div
                    key={m.id}
                    className="border-b border-slate-100 pb-2 last:border-0 last:pb-0 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-slate-800">{m.name}</div>
                        <div className="text-xs text-slate-500">{m.email}</div>
                      </div>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {m.role.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          m.canEditData
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        Response data edit: {m.canEditData ? 'Allowed' : 'View only'}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          disabled={updatingMemberId === m.userId}
                          onClick={() => void handleToggleCanEditData(m)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          title="Allow or revoke editing collected answers and reverting Data Log changes"
                        >
                          {updatingMemberId === m.userId
                            ? 'Updating...'
                            : m.canEditData
                              ? 'Revoke edit data'
                              : 'Allow edit data'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                <p className="text-[11px] text-slate-400">
                  Data edit permission controls who can edit collected answers and revert Data Log
                  changes in the Responses and Data Cleaning pages.
                </p>
              </div>
            </div>
          </div>
          )}
        </div>
      )}

      {showNewQ && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleCreateQuestionnaire}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-semibold text-slate-900">{t('questionnaires.modalTitle')}</h2>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('questionnaires.titleLabel')}
              </label>
              <input
                type="text"
                required
                value={qTitle}
                onChange={(e) => setQTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('projects.descriptionLabel')}
              </label>
              <textarea
                rows={3}
                value={qDesc}
                onChange={(e) => setQDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewQ(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                {t('common.create')}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
