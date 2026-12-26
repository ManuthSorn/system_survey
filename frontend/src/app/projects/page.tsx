'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Braces, FolderPlus, Search, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, getStoredUser } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { AuthUser, ProjectSummary } from '@/lib/types';

export default function ProjectsPage() {
  const { t } = useLanguage();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    setUser(getStoredUser());
  }, []);

  const canCreate = user?.role === 'SUPER_ADMIN' || user?.role === 'PROJECT_MANAGER';

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '12',
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(search ? { search } : {}),
      });
      const res = await apiFetch<{ items: ProjectSummary[]; total: number }>(
        `/projects?${qs.toString()}`
      );
      setProjects(res.items);
      setTotal(res.total);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, search]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      await apiFetch('/projects', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description: newDesc }),
      });
      setNewName('');
      setNewDesc('');
      setShowCreate(false);
      await loadProjects();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to create project');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProject = async (e: React.MouseEvent, project: ProjectSummary) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(t('projects.deleteConfirm', { name: project.name }))) return;
    setDeletingId(project.id);
    setError(null);
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'DELETE' });
      await loadProjects();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete project');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('projects.title')}</h1>
            <p className="text-sm text-slate-500">{t('projects.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/public-functions"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Braces className="h-4 w-4 text-indigo-600" />
              Public Functions
            </Link>
            {canCreate && (
              <button
                onClick={() => setShowCreate(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <FolderPlus className="h-4 w-4" />
                {t('projects.newProject')}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder={t('projects.searchPlaceholder')}
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('projects.allStatuses')}</option>
            <option value="ACTIVE">{t('projects.active')}</option>
            <option value="ARCHIVED">{t('projects.archived')}</option>
          </select>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">{t('projects.loading')}</div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {t('projects.noneFound')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const canDelete = p.myRole === 'SUPER_ADMIN' || p.myRole === 'PROJECT_MANAGER';
              return (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow"
                >
                  <Link href={`/projects/${p.id}`} className="block flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-lg font-semibold text-slate-900">{p.name}</h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          p.status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">
                      {p.description || t('common.noDescription')}
                    </p>
                  </Link>
                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
                    <div className="flex items-center gap-3">
                      <span>{t('projects.questionnairesCount', { count: p.questionnaireCount })}</span>
                      <span>{t('projects.responsesCount', { count: p.responseCount })}</span>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingId === p.id}
                        onClick={(e) => handleDeleteProject(e, p)}
                        title={t('common.delete')}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {deletingId === p.id ? t('common.deleting') : t('common.delete')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {total > 12 && (
          <div className="flex items-center justify-between text-sm text-slate-600">
            <span>
              Page {page} of {Math.ceil(total / 12)}
            </span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded border border-slate-300 bg-white px-3 py-1 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                disabled={page * 12 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-slate-300 bg-white px-3 py-1 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-semibold text-slate-900">{t('projects.createTitle')}</h2>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('projects.nameLabel')}
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t('projects.descriptionLabel')}
              </label>
              <textarea
                rows={3}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {creating ? t('common.creating') : t('common.create')}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
