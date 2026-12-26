'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Download,
  ExternalLink,
  Palette,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, ApiError } from '@/lib/api';
import { createDefaultModel } from '@/lib/templateModel';

interface TemplateListItem {
  id: string;
  name: string;
  description: string;
  currentVersionNumber: number | null;
  createdByName: string | null;
  updatedAt: string;
  usage: { projects: number; questionnaires: number; projectNames: string[] };
}

export default function TemplatesPage() {
  const router = useRouter();
  const [items, setItems] = useState<TemplateListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: '100' });
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<{ items: TemplateListItem[]; total: number }>(
        `/templates?${qs.toString()}`
      );
      setItems(res.items);
      setTotal(res.total);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to load templates');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ template: { id: string } }>('/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim(),
          model: createDefaultModel(),
          customCss: '',
          customJs: '',
          changeNote: 'Initial version',
        }),
      });
      router.push(`/templates/${res.template.id}`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to create template');
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (item: TemplateListItem) => {
    setError(null);
    try {
      const res = await apiFetch<{ template: { id: string } }>(`/templates/${item.id}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      router.push(`/templates/${res.template.id}`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to duplicate template');
    }
  };

  const handleRename = async (item: TemplateListItem) => {
    const name = window.prompt('Template name', item.name);
    if (!name || !name.trim() || name.trim() === item.name) return;
    setError(null);
    try {
      await apiFetch(`/templates/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() }),
      });
      setBanner('Template renamed.');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to rename template');
    }
  };

  const handleDelete = async (item: TemplateListItem) => {
    const inUse = item.usage.projects > 0 || item.usage.questionnaires > 0;
    if (!confirm(`Delete template "${item.name}"? This cannot be undone.`)) return;
    setError(null);
    try {
      await apiFetch(`/templates/${item.id}`, { method: 'DELETE' });
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'TEMPLATE_IN_USE' && inUse) {
        if (!confirm('This template is in use. Detach it from projects/questionnaires and delete it? Published surveys keep their pinned version.')) return;
        try {
          await apiFetch(`/templates/${item.id}?detach=true`, { method: 'DELETE' });
        } catch (err2: unknown) {
          setError((err2 as { message?: string }).message || 'Failed to delete template');
          return;
        }
      } else {
        setError((err as { message?: string }).message || 'Failed to delete template');
        return;
      }
    }
    setBanner('Template deleted.');
    await load();
  };

  const handleExport = async (item: TemplateListItem) => {
    setError(null);
    try {
      const data = await apiFetch<Record<string, unknown>>(`/templates/${item.id}/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${item.name.replace(/[^a-z0-9_-]/gi, '_')}.template.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to export template');
    }
  };

  const handleImportFile = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await apiFetch<{ template: { id: string } }>('/templates/import', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      router.push(`/templates/${res.template.id}`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to import template (invalid JSON file?)');
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
              <Palette className="h-6 w-6 text-indigo-600" />
              Survey Templates
            </h1>
            <p className="text-sm text-slate-500">
              Create responsive survey designs, share them across projects, and customize with GUI or code.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Import
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              New Template
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search templates..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <span className="text-xs text-slate-500">{total} template(s)</span>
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

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading templates...</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            No templates yet. Create your first survey template or import one.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-lg font-semibold text-slate-900">{item.name}</h2>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      v{item.currentVersionNumber ?? 1}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">
                    {item.description || 'No description'}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="rounded bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                      {item.usage.projects} project(s)
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5">
                      {item.usage.questionnaires} survey(s)
                    </span>
                    {item.createdByName && <span>by {item.createdByName}</span>}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                  <Link
                    href={`/templates/${item.id}`}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Edit
                  </Link>
                  <button
                    type="button"
                    title="Rename"
                    onClick={() => void handleRename(item)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Duplicate"
                    onClick={() => void handleDuplicate(item)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Export"
                    onClick={() => void handleExport(item)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    onClick={() => void handleDelete(item)}
                    className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-2xl"
          >
            <h2 className="text-lg font-semibold text-slate-900">New Survey Template</h2>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Name</label>
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Description</label>
              <textarea
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {creating ? 'Creating...' : 'Create Template'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
