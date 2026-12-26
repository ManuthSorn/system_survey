'use client';

import { useRef } from 'react';
import { Crosshair, Trash2 } from 'lucide-react';
import { resolveApiMediaUrl } from '@/lib/offlineCache';
import { HeatmapZone } from '@/lib/types';

export interface HeatmapPoint {
  x: number;
  y: number;
  zoneId?: string;
  zoneLabel?: string;
}

interface PhotoHeatmapInputProps {
  imageUrl: string | null | undefined;
  value: unknown;
  onChange: (value: { points: HeatmapPoint[] }) => void;
  zones?: HeatmapZone[];
  maxPoints?: number | null;
  minPoints?: number | null;
  disabled?: boolean;
}

function normalizePoints(value: unknown): HeatmapPoint[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const obj = value as Record<string, unknown>;
  const raw = Array.isArray(obj.points) ? obj.points : Array.isArray(value) ? value : [];
  const pts: HeatmapPoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const x = Number(rec.x);
    const y = Number(rec.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push({
      x,
      y,
      ...(rec.zoneId ? { zoneId: String(rec.zoneId) } : {}),
      ...(rec.zoneLabel ? { zoneLabel: String(rec.zoneLabel) } : {}),
    });
  }
  return pts;
}

function displayImageUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return url;
  return resolveApiMediaUrl(url);
}

export function PhotoHeatmapInput({
  imageUrl,
  value,
  onChange,
  zones = [],
  maxPoints,
  minPoints,
  disabled = false,
}: PhotoHeatmapInputProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const points = normalizePoints(value);
  const src = displayImageUrl(imageUrl);

  const addPoint = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (maxPoints != null && points.length >= maxPoints) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const rawX = (e.clientX - rect.left) / rect.width;
    const rawY = (e.clientY - rect.top) / rect.height;
    const x = Math.round(Math.max(0, Math.min(1, rawX)) * 10000) / 10000;
    const y = Math.round(Math.max(0, Math.min(1, rawY)) * 10000) / 10000;
    const zone = zones.find((z) => x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height);
    const next = [
      ...points,
      {
        x,
        y,
        ...(zone ? { zoneId: zone.id, zoneLabel: zone.label } : {}),
      },
    ];
    onChange({ points: next });
  };

  const removePoint = (idx: number) => {
    if (disabled) return;
    onChange({ points: points.filter((_, i) => i !== idx) });
  };

  if (!src) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
        No photo has been configured for this heatmap question.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        onClick={addPoint}
        className={`relative inline-block max-w-full overflow-hidden rounded-lg border border-slate-300 bg-slate-100 ${
          disabled ? 'cursor-default' : 'cursor-crosshair'
        }`}
      >
        <img
          src={src}
          alt="Heatmap photo"
          draggable={false}
          className="block max-h-[420px] w-auto max-w-full select-none"
        />
        <div className="pointer-events-none absolute inset-0">
          {zones.map((zone) => (
            <div
              key={zone.id}
              className="absolute border border-dashed border-indigo-500/70 bg-indigo-500/5"
              style={{
                left: `${zone.x * 100}%`,
                top: `${zone.y * 100}%`,
                width: `${zone.width * 100}%`,
                height: `${zone.height * 100}%`,
              }}
            >
              <span className="absolute left-0 top-0 -translate-y-full bg-indigo-600/85 px-1 text-[9px] font-semibold text-white">
                {zone.label}
              </span>
            </div>
          ))}
          {points.map((pt, idx) => (
            <div
              key={`${pt.x}_${pt.y}_${idx}`}
              className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-rose-600 text-[9px] font-bold text-white shadow"
              style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
            >
              {idx + 1}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        <span>
          {points.length} point{points.length === 1 ? '' : 's'} selected
          {minPoints != null ? ` · min ${minPoints}` : ''}
          {maxPoints != null ? ` · max ${maxPoints}` : ''}
        </span>
        {!disabled && (
          <span className="inline-flex items-center gap-1 text-slate-400">
            <Crosshair className="h-3 w-3" />
            Tap/click the photo to add a point
          </span>
        )}
      </div>

      {points.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {points.map((pt, idx) => (
            <span
              key={`${pt.x}_${pt.y}_${idx}`}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600"
            >
              #{idx + 1} ({Math.round(pt.x * 100)}%, {Math.round(pt.y * 100)}%)
              {pt.zoneLabel ? ` · ${pt.zoneLabel}` : ''}
              {!disabled && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removePoint(idx);
                  }}
                  className="text-slate-400 hover:text-rose-600"
                  title="Remove point"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
