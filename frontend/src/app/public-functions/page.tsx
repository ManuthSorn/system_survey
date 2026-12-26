'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Braces,
  History,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CodeEditor } from '@/components/CodeEditor';
import { apiFetch, getStoredUser } from '@/lib/api';
import { AuthUser, PublicFunctionRecord, PublicFunctionVersion } from '@/lib/types';

const DEFAULT_FN_CODE = `function calcDiscount(price, pct) {
  if (price <= 0) {
    return 0;
  }
  return price * (1 - pct / 100);
}`;

export default function PublicFunctionsPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [functions, setFunctions] = useState<PublicFunctionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [paramsText, setParamsText] = useState('');
  const [description, setDescription] = useState('');
  const [code, setCode] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [changeNote, setChangeNote] = useState('');

  // Versions & test runner
  const [versions, setVersions] = useState<PublicFunctionVersion[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [testArgsJson, setTestArgsJson] = useState('[100, 15]');
  const [testExpr, setTestExpr] = useState('');
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    result?: unknown;
    error?: string;
    durationMs?: number;
  } | null>(null);
  const [testing, setTesting] = useState(false);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setUser(getStoredUser());
  }, []);

  const canEdit = user?.role === 'SUPER_ADMIN' || user?.role === 'PROJECT_MANAGER';

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: PublicFunctionRecord[] }>('/public-functions');
      setFunctions(res.items);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load public functions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await apiFetch<{
        func: PublicFunctionRecord;
        versions: PublicFunctionVersion[];
      }>(`/public-functions/${id}`);
      const fn = res.func;
      setSelectedId(fn.id);
      setIsNew(false);
      setName(fn.name);
      setParamsText((fn.params || []).join(', '));
      setDescription(fn.description || '');
      setCode(fn.code);
      setIsActive(fn.isActive);
      setChangeNote('');
      setVersions(res.versions);
      setTestExpr(`${fn.name}(${(fn.params || []).map((_, i) => i + 1).join(', ')})`);
      setTestResult(null);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load function details');
    }
  }, []);

  const startNewFunction = () => {
    setSelectedId(null);
    setIsNew(true);
    setName('calcDiscount');
    setParamsText('price, pct');
    setDescription('Global helper usable across all projects');
    setCode(DEFAULT_FN_CODE);
    setIsActive(true);
    setChangeNote('Initial version');
    setVersions([]);
    setShowHistory(false);
    setTestArgsJson('[100, 15]');
    setTestExpr('calcDiscount(100, 15)');
    setTestResult(null);
    setBanner(null);
    setError(null);
  };

  const parsedParams = paramsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setBanner(null);
    try {
      if (isNew || !selectedId) {
        const res = await apiFetch<{ func: PublicFunctionRecord }>('/public-functions', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            params: parsedParams,
            description,
            code,
            isActive,
            changeNote: changeNote || 'Initial version',
          }),
        });
        setBanner(`Public function "${res.func.name}" created.`);
        await loadList();
        await loadDetail(res.func.id);
      } else {
        const res = await apiFetch<{ func: PublicFunctionRecord }>(`/public-functions/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            params: parsedParams,
            description,
            code,
            isActive,
            changeNote: changeNote || 'Updated function',
          }),
        });
        setBanner(`Updated "${res.func.name}" (v${res.func.currentVersion}).`);
        await loadList();
        await loadDetail(res.func.id);
      }
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to save public function');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (fn: PublicFunctionRecord) => {
    if (!confirm(`Delete public function "${fn.name}"? Projects calling it will fail to resolve it.`)) {
      return;
    }
    setError(null);
    setBanner(null);
    try {
      await apiFetch(`/public-functions/${fn.id}`, { method: 'DELETE' });
      setBanner(`Deleted "${fn.name}".`);
      if (selectedId === fn.id) {
        setSelectedId(null);
        setIsNew(false);
      }
      await loadList();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete function');
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await apiFetch<{ func: PublicFunctionRecord }>(
        `/public-functions/${selectedId}/restore/${versionId}`,
        { method: 'POST' }
      );
      setBanner(`Restored as v${res.func.currentVersion}.`);
      await loadList();
      await loadDetail(selectedId);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to restore version');
    }
  };

  const handleRunTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      let args: unknown[] = [];
      if (testArgsJson.trim()) {
        const parsed = JSON.parse(testArgsJson);
        args = Array.isArray(parsed) ? parsed : [parsed];
      }
      const res = await apiFetch<{
        ok: boolean;
        result?: unknown;
        error?: string;
        durationMs?: number;
      }>('/public-functions/test', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          params: parsedParams,
          code,
          args,
          testExpression: testExpr.trim() || undefined,
        }),
      });
      setTestResult(res);
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid JSON arguments or test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const filteredFunctions = functions.filter((f) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return f.name.toLowerCase().includes(q) || f.description.toLowerCase().includes(q);
  });

  const libraryPreview = {
    publicFunctions: functions.map((f) => ({
      name: f.name,
      params: f.params,
      code: f.code,
      isActive: f.isActive,
    })),
  };

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Public Functions (Global)</h1>
            <p className="text-sm text-slate-500">
              Shared script functions available across all projects. If a project defines a Private Function with the same name, the Private Function takes priority.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={startNewFunction}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              New Public Function
            </button>
          )}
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

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Function List */}
          <div className="space-y-3 lg:col-span-4">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search functions..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
              {loading ? (
                <div className="p-6 text-center text-sm text-slate-500">Loading...</div>
              ) : filteredFunctions.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No public functions yet. Click &quot;New Public Function&quot; to create one.
                </div>
              ) : (
                filteredFunctions.map((fn) => {
                  const isSel = selectedId === fn.id && !isNew;
                  return (
                    <div
                      key={fn.id}
                      onClick={() => loadDetail(fn.id)}
                      className={`cursor-pointer p-3.5 transition ${
                        isSel ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-semibold text-slate-900">
                              {fn.name}({(fn.params || []).join(', ')})
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              v{fn.currentVersion}
                            </span>
                            {!fn.isActive && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Disabled
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-xs text-slate-500">
                            {fn.description || 'No description'}
                          </p>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(fn);
                            }}
                            title="Delete function"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Editor, Test Runner, Version History */}
          <div className="lg:col-span-8">
            {!isNew && !selectedId ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 space-y-3">
                <Braces className="mx-auto h-10 w-10 text-slate-300" />
                <p>Select a public function from the left or create a new one.</p>
              </div>
            ) : (
              <div className="space-y-4">
                <form
                  onSubmit={handleSave}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-base font-semibold text-slate-900">
                      {isNew ? 'Create Public Function' : `Edit ${name}`}
                    </h2>
                    <div className="flex items-center gap-2">
                      {!isNew && (
                        <button
                          type="button"
                          onClick={() => setShowHistory((v) => !v)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <History className="h-3.5 w-3.5" />
                          History ({versions.length})
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {saving ? 'Saving...' : isNew ? 'Create Function' : 'Save New Version'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Function Name</label>
                      <input
                        type="text"
                        required
                        disabled={!canEdit}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. calcBMI"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Parameters (comma-separated)
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={paramsText}
                        onChange={(e) => setParamsText(e.target.value)}
                        placeholder="e.g. weightKg, heightCm"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600">Description</label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="What does this function do?"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                      />
                    </div>
                    <div className="flex items-end pb-1.5">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={isActive}
                          onChange={(e) => setIsActive(e.target.checked)}
                          className="h-4 w-4 rounded text-indigo-600"
                        />
                        Active (available to projects)
                      </label>
                    </div>
                  </div>

                  <CodeEditor
                    label="Function Code"
                    value={code}
                    onChange={setCode}
                    disabled={!canEdit}
                    rows={9}
                    scriptLibrary={libraryPreview}
                    placeholder={'function myFunc(a, b) {\n  return a + b;\n}'}
                    helperHint="Supports full SurveyScript: function declarations, if/else if/else, loops (for/while/foreach), try/catch, nested arrays, filter/map/contains, format('{0}', x)."
                  />

                  {canEdit && (
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Change Note (for version history)
                      </label>
                      <input
                        type="text"
                        value={changeNote}
                        onChange={(e) => setChangeNote(e.target.value)}
                        placeholder="Describe what changed in this version..."
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                    </div>
                  )}
                </form>

                {/* Basic Test Runner */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">Test Function</h3>
                    <button
                      type="button"
                      disabled={testing}
                      onClick={handleRunTest}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {testing ? 'Running...' : 'Run Test'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Test Expression (optional, overrides args)
                      </label>
                      <input
                        type="text"
                        value={testExpr}
                        onChange={(e) => setTestExpr(e.target.value)}
                        placeholder={`${name || 'fn'}(100, 15)`}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Arguments JSON Array (when expression is empty)
                      </label>
                      <input
                        type="text"
                        value={testArgsJson}
                        onChange={(e) => setTestArgsJson(e.target.value)}
                        placeholder='[100, 15]'
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                  </div>

                  {testResult && (
                    <div
                      className={`rounded-lg border px-3.5 py-2.5 font-mono text-xs ${
                        testResult.ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-rose-200 bg-rose-50 text-rose-800'
                      }`}
                    >
                      {testResult.ok ? (
                        <div>
                          <div className="font-semibold text-emerald-700">
                            Result ({testResult.durationMs ?? 0} ms):
                          </div>
                          <pre className="mt-1 whitespace-pre-wrap">
                            {JSON.stringify(testResult.result, null, 2)}
                          </pre>
                        </div>
                      ) : (
                        <div>Error: {testResult.error}</div>
                      )}
                    </div>
                  )}
                </div>

                {/* Version History */}
                {showHistory && versions.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">Version History</h3>
                    <div className="space-y-2">
                      {versions.map((v) => (
                        <div
                          key={v.id}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="rounded bg-indigo-100 px-2 py-0.5 font-semibold text-indigo-800">
                                v{v.versionNumber}
                              </span>
                              <span className="font-medium text-slate-700">{v.changeNote}</span>
                              <span className="text-slate-400">
                                by {v.createdByName || 'Unknown'} ·{' '}
                                {new Date(v.createdAt).toLocaleString()}
                              </span>
                            </div>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleRestoreVersion(v.id)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Restore
                              </button>
                            )}
                          </div>
                          <pre className="overflow-x-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-200">
                            {v.code}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
