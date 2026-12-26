'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, LocateFixed, Minus, Plus } from 'lucide-react';

export interface GpsValue {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  capturedAt?: string;
  mode?: 'auto' | 'manual';
}

interface GpsMapInputProps {
  value: unknown;
  onChange: (value: GpsValue | null) => void;
  mode?: 'auto' | 'manual';
  defaultLat?: number | null;
  defaultLng?: number | null;
  zoom?: number | null;
  accuracyLimit?: number | null;
  requireAccuracy?: boolean;
  disabled?: boolean;
}

const TILE_SIZE = 256;
const MAP_W = 360;
const MAP_H = 240;

function asGps(value: unknown): GpsValue | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const lat = Number(obj.latitude);
  const lng = Number(obj.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    latitude: lat,
    longitude: lng,
    accuracy: obj.accuracy === undefined || obj.accuracy === null ? null : Number(obj.accuracy),
    capturedAt: typeof obj.capturedAt === 'string' ? obj.capturedAt : undefined,
    mode: obj.mode === 'auto' || obj.mode === 'manual' ? obj.mode : undefined,
  };
}

function lngToWorldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * TILE_SIZE * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  const y = Math.log(Math.tan(Math.PI / 4 + rad / 2));
  return (1 - y / Math.PI) / 2 * TILE_SIZE * Math.pow(2, zoom);
}

function worldXToLng(x: number, zoom: number): number {
  return (x / (TILE_SIZE * Math.pow(2, zoom))) * 360 - 180;
}

function worldYToLat(y: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * Math.pow(2, zoom));
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function GpsMapInput({
  value,
  onChange,
  mode = 'manual',
  defaultLat,
  defaultLng,
  zoom: initialZoom,
  accuracyLimit,
  requireAccuracy,
  disabled = false,
}: GpsMapInputProps) {
  const gps = asGps(value);
  const [zoom, setZoom] = useState<number>(() =>
    Math.max(1, Math.min(19, Number(initialZoom ?? (gps ? 15 : 3)) || 3))
  );
  const [center, setCenter] = useState<{ lat: number; lng: number }>(() => ({
    lat: gps?.latitude ?? (defaultLat != null ? Number(defaultLat) : 11.5564),
    lng: gps?.longitude ?? (defaultLng != null ? Number(defaultLng) : 104.9282),
  }));
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const autoTried = useRef(false);

  useEffect(() => {
    if (!gps) return;
    setCenter({ lat: gps.latitude, lng: gps.longitude });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gps?.latitude, gps?.longitude]);

  const captureLocation = useCallback(
    (silent = false) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        if (!silent) setStatusMsg('Geolocation is not available on this device/browser.');
        return;
      }
      setLocating(true);
      setStatusMsg(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const next: GpsValue = {
            latitude: Math.round(pos.coords.latitude * 1e6) / 1e6,
            longitude: Math.round(pos.coords.longitude * 1e6) / 1e6,
            accuracy:
              typeof pos.coords.accuracy === 'number'
                ? Math.round(pos.coords.accuracy * 10) / 10
                : null,
            capturedAt: new Date().toISOString(),
            mode: 'auto',
          };
          onChange(next);
          setCenter({ lat: next.latitude, lng: next.longitude });
          setZoom((z) => Math.max(z, 15));
          setLocating(false);
        },
        (err) => {
          if (!silent) {
            setStatusMsg(err.message || 'Could not capture current location.');
          }
          setLocating(false);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    },
    [onChange]
  );

  useEffect(() => {
    if (mode !== 'auto' || autoTried.current || disabled) return;
    if (gps) return;
    autoTried.current = true;
    captureLocation(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, disabled]);

  const tiles = useMemo(() => {
    const worldSize = TILE_SIZE * Math.pow(2, zoom);
    const centerX = lngToWorldX(center.lng, zoom);
    const centerY = latToWorldY(center.lat, zoom);
    const topLeftX = centerX - MAP_W / 2;
    const topLeftY = centerY - MAP_H / 2;
    const minTileX = Math.floor(topLeftX / TILE_SIZE);
    const maxTileX = Math.floor((topLeftX + MAP_W) / TILE_SIZE);
    const minTileY = Math.floor(topLeftY / TILE_SIZE);
    const maxTileY = Math.floor((topLeftY + MAP_H) / TILE_SIZE);
    const count = Math.pow(2, zoom);
    const list: Array<{ key: string; src: string; left: number; top: number }> = [];
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        if (ty < 0 || ty >= count) continue;
        const wrappedX = ((tx % count) + count) % count;
        list.push({
          key: `${tx}_${ty}`,
          src: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          left: tx * TILE_SIZE - topLeftX,
          top: ty * TILE_SIZE - topLeftY,
        });
      }
    }
    const pinLeft = gps ? lngToWorldX(gps.longitude, zoom) - topLeftX : null;
    const pinTop = gps ? latToWorldY(gps.latitude, zoom) - topLeftY : null;
    return { list, pinLeft, pinTop, worldSize };
  }, [center, zoom, gps]);

  const handleMapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || mode !== 'manual') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const centerX = lngToWorldX(center.lng, zoom);
    const centerY = latToWorldY(center.lat, zoom);
    const worldX = centerX - MAP_W / 2 + clickX;
    const worldY = centerY - MAP_H / 2 + clickY;
    const lng = Math.round(worldXToLng(worldX, zoom) * 1e6) / 1e6;
    const lat = Math.round(worldYToLat(worldY, zoom) * 1e6) / 1e6;
    onChange({
      latitude: lat,
      longitude: lng,
      accuracy: gps?.accuracy ?? null,
      capturedAt: new Date().toISOString(),
      mode: 'manual',
    });
  };

  const acc = gps?.accuracy;
  const accuracyWarning =
    requireAccuracy && accuracyLimit != null && acc != null && acc > accuracyLimit
      ? `Accuracy ${Math.round(acc)} m is worse than the required ${accuracyLimit} m.`
      : null;

  return (
    <div className="space-y-2">
      <div
        className="relative overflow-hidden rounded-lg border border-slate-300 bg-slate-100 select-none"
        style={{ width: MAP_W, height: MAP_H, maxWidth: '100%' }}
        onClick={handleMapClick}
      >
        {tiles.list.map((t) => (
          <img
            key={t.key}
            src={t.src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none"
            style={{ left: t.left, top: t.top, width: TILE_SIZE, height: TILE_SIZE }}
          />
        ))}
        {tiles.pinLeft !== null && tiles.pinTop !== null && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full"
            style={{ left: tiles.pinLeft, top: tiles.pinTop }}
          >
            <div className="relative flex flex-col items-center">
              <div className="h-4 w-4 rounded-full border-2 border-white bg-rose-600 shadow" />
              <div className="h-3 w-0.5 bg-rose-600" />
            </div>
          </div>
        )}
        <div className="absolute right-1.5 top-1.5 z-20 flex flex-col gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              setZoom((z) => Math.min(19, z + 1));
            }}
            className="rounded bg-white/90 p-1 text-slate-700 shadow hover:bg-white disabled:opacity-40"
            title="Zoom in"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              setZoom((z) => Math.max(1, z - 1));
            }}
            className="rounded bg-white/90 p-1 text-slate-700 shadow hover:bg-white disabled:opacity-40"
            title="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="absolute bottom-0 right-0 z-20 bg-white/80 px-1 text-[9px] text-slate-500">
          © OpenStreetMap contributors
        </div>
        {mode === 'manual' && !disabled && (
          <div className="pointer-events-none absolute bottom-1.5 left-1.5 z-20 rounded bg-white/85 px-1.5 py-0.5 text-[10px] text-slate-600">
            <Crosshair className="mr-1 inline h-3 w-3" />
            Click the map to drop / move the pin
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || locating}
          onClick={() => captureLocation(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
        >
          <LocateFixed className="h-3.5 w-3.5" />
          {locating ? 'Locating...' : mode === 'auto' ? 'Capture device location' : 'Use my location'}
        </button>
        {gps && (
          <span className="text-[11px] text-slate-500">
            {gps.latitude.toFixed(6)}, {gps.longitude.toFixed(6)}
            {acc != null ? ` (±${Math.round(acc)} m)` : ''}
          </span>
        )}
        {!gps && !statusMsg && (
          <span className="text-[11px] text-slate-400">No location selected yet.</span>
        )}
      </div>

      {statusMsg && <p className="text-[11px] font-medium text-amber-700">{statusMsg}</p>}
      {accuracyWarning && <p className="text-[11px] font-medium text-rose-600">{accuracyWarning}</p>}

      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] font-medium text-slate-600">
          Latitude
          <input
            type="number"
            step="any"
            disabled={disabled || mode === 'auto'}
            value={gps ? gps.latitude : ''}
            onChange={(e) => {
              const lat = Number(e.target.value);
              if (!Number.isFinite(lat)) return;
              onChange({
                latitude: lat,
                longitude: gps?.longitude ?? 0,
                accuracy: gps?.accuracy ?? null,
                capturedAt: new Date().toISOString(),
                mode: 'manual',
              });
            }}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
        </label>
        <label className="text-[11px] font-medium text-slate-600">
          Longitude
          <input
            type="number"
            step="any"
            disabled={disabled || mode === 'auto'}
            value={gps ? gps.longitude : ''}
            onChange={(e) => {
              const lng = Number(e.target.value);
              if (!Number.isFinite(lng)) return;
              onChange({
                latitude: gps?.latitude ?? 0,
                longitude: lng,
                accuracy: gps?.accuracy ?? null,
                capturedAt: new Date().toISOString(),
                mode: 'manual',
              });
            }}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
        </label>
      </div>
    </div>
  );
}
