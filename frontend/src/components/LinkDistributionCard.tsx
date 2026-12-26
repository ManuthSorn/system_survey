'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Lock, Shield, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { DistributionLink, DistributionMode } from '@/lib/types';

interface LinkDistributionCardProps {
  link: DistributionLink;
  canEdit: boolean;
  copiedSlug: string | null;
  onCopy: (link: DistributionLink) => void;
  onUpdated: () => Promise<void>;
}

const DISTRIBUTION_MODES: {
  id: DistributionMode;
  title: string;
  description: string;
  badgeCls: string;
  ringCls: string;
}[] = [
  {
    id: 'DRAFT',
    title: '1. Draft',
    description: 'Link is staged and closed to respondents.',
    badgeCls: 'bg-slate-100 text-slate-700',
    ringCls: 'border-slate-500 bg-slate-50 text-slate-900',
  },
  {
    id: 'TEST',
    title: '2. Test Mode',
    description: 'Open for QA testing. Uses draft/live version without affecting Production quotas.',
    badgeCls: 'bg-sky-50 text-sky-700',
    ringCls: 'border-sky-500 bg-sky-50 text-sky-950',
  },
  {
    id: 'PRODUCTION',
    title: '3. Production Mode',
    description: 'Live public collection using the published version and active quotas.',
    badgeCls: 'bg-emerald-50 text-emerald-700',
    ringCls: 'border-emerald-500 bg-emerald-50 text-emerald-950',
  },
];

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LinkDistributionCard({
  link,
  canEdit,
  copiedSlug,
  onCopy,
  onUpdated,
}: LinkDistributionCardProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [singlePerDevice, setSinglePerDevice] = useState(link.singleResponsePerDevice);
  const [collectIp, setCollectIp] = useState(link.collectIp);
  const [openAt, setOpenAt] = useState(toDatetimeLocal(link.openAt));
  const [closeAt, setCloseAt] = useState(toDatetimeLocal(link.closeAt));
  const [accessCode, setAccessCode] = useState('');

  useEffect(() => {
    setSinglePerDevice(link.singleResponsePerDevice);
    setCollectIp(link.collectIp);
    setOpenAt(toDatetimeLocal(link.openAt));
    setCloseAt(toDatetimeLocal(link.closeAt));
  }, [link.singleResponsePerDevice, link.collectIp, link.openAt, link.closeAt]);

  const localUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/s/${link.slug}` : link.publicUrl;

  const activeModeMeta =
    DISTRIBUTION_MODES.find((m) => m.id === link.mode) || DISTRIBUTION_MODES[0];

  const patchLink = async (payload: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/links/${link.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await onUpdated();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to update distribution settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOptions = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = {
      singleResponsePerDevice: singlePerDevice,
      collectIp,
      openAt: openAt ? new Date(openAt).toISOString() : null,
      closeAt: closeAt ? new Date(closeAt).toISOString() : null,
    };
    if (accessCode.trim() !== '') {
      payload.accessCode = accessCode.trim();
    }
    await patchLink(payload);
    setAccessCode('');
  };

  const handleDeleteLink = async () => {
    if (!confirm(`Delete survey link "/s/${link.slug}"? Collected responses will be kept, but this URL will stop working.`)) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/links/${link.id}`, { method: 'DELETE' });
      await onUpdated();
    } catch (err: unknown) {
      setError((err as { message?: string }).message || 'Failed to delete link');
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <div className="font-semibold text-slate-900">{link.name}</div>
          <div className="text-xs text-slate-500">Slug: /{link.slug}</div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${activeModeMeta.badgeCls}`}>
            {activeModeMeta.title}
          </span>
          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={handleDeleteLink}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Link
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Single-Select Radio Distribution Mode */}
      <fieldset className="space-y-2" disabled={!canEdit || saving}>
        <legend className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Distribution Mode
        </legend>
        <div className="space-y-2">
          {DISTRIBUTION_MODES.map((m) => {
            const checked = link.mode === m.id;
            return (
              <label
                key={m.id}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition ${
                  checked
                    ? m.ringCls
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                } ${!canEdit ? 'cursor-default opacity-80' : ''}`}
              >
                <input
                  type="radio"
                  name={`distribution_mode_${link.id}`}
                  value={m.id}
                  checked={checked}
                  disabled={!canEdit || saving}
                  onChange={() => patchLink({ mode: m.id })}
                  className="mt-0.5 h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="flex-1">
                  <div className="text-sm font-semibold">{m.title}</div>
                  <div className="text-xs text-slate-500">{m.description}</div>
                </div>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Shareable URL */}
      <div className="space-y-1.5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Survey Web Link
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={localUrl}
            className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700"
          />
          <button
            type="button"
            onClick={() => onCopy(link)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {copiedSlug === link.slug ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </button>
          <Link
            href={`/s/${link.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open
          </Link>
        </div>
      </div>

      {/* Collection Options */}
      {canEdit && (
        <form
          onSubmit={handleSaveOptions}
          className="space-y-3 border-t border-slate-100 pt-4 text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-500">
            <Shield className="h-3.5 w-3.5 text-indigo-600" />
            Access & Schedule Options
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Open At</label>
              <input
                type="datetime-local"
                value={openAt}
                onChange={(e) => setOpenAt(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Close At</label>
              <input
                type="datetime-local"
                value={closeAt}
                onChange={(e) => setCloseAt(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-slate-700">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={singlePerDevice}
                onChange={(e) => setSinglePerDevice(e.target.checked)}
                className="h-4 w-4 rounded text-indigo-600"
              />
              Single response per device
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={collectIp}
                onChange={(e) => setCollectIp(e.target.checked)}
                className="h-4 w-4 rounded text-indigo-600"
              />
              Collect respondent IP
            </label>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex-1 min-w-[180px]">
              <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
                <Lock className="h-3 w-3" />
                {link.hasAccessCode ? 'Update Access Code (currently set)' : 'Access Code (optional)'}
              </label>
              <div className="mt-0.5 flex items-center gap-1.5">
                <input
                  type="password"
                  placeholder={link.hasAccessCode ? 'Enter new code...' : 'No access code'}
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                {link.hasAccessCode && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => patchLink({ accessCode: null })}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Options'}
            </button>
          </div>
        </form>
      )}

      {/* QR Code */}
      <div className="flex items-center gap-4 border-t border-slate-100 pt-3">
        <img
          src={link.qrDataUrl}
          alt={`QR code for ${link.slug}`}
          className="h-20 w-20 rounded-lg border border-slate-200"
        />
        <div className="text-xs text-slate-500 space-y-1">
          <div>Scan QR code to open survey on mobile devices.</div>
          <div>IP collection: {link.collectIp ? 'Enabled' : 'Disabled'}</div>
          <div>Single response/device: {link.singleResponsePerDevice ? 'Enabled' : 'Disabled'}</div>
        </div>
      </div>
    </div>
  );
}
