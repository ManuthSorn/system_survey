import { API_BASE } from './api';
import { QuestionnaireDefinition } from './types';
import { collectRichTextHtmlStrings, extractRichHtmlImageSources } from './richText';

const DB_NAME = 'surveysystem_offline_v1';
const DB_VERSION = 1;
const STORE_SURVEYS = 'surveys';
const STORE_MEDIA = 'media';
const STORE_QUEUE = 'submissions';

export interface QueuedSubmission {
  id: string;
  slug: string;
  accessCode?: string;
  payload: unknown;
  createdAt: string;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SURVEYS)) {
          db.createObjectStore(STORE_SURVEYS, { keyPath: 'slug' });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA, { keyPath: 'url' });
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut(storeName: string, value: unknown): Promise<void> {
  return openOfflineDb().then((db) => {
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  });
}

function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  return openOfflineDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  });
}

function idbGetAll<T>(storeName: string): Promise<T[]> {
  return openOfflineDb().then((db) => {
    if (!db) return [];
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => resolve([]);
    });
  });
}

function idbDelete(storeName: string, key: string): Promise<void> {
  return openOfflineDb().then((db) => {
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  });
}

export function resolveApiMediaUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return url;
  const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
  return `${origin}${url}`;
}

export function collectOptionImageUrls(definition: QuestionnaireDefinition): string[] {
  const urls = new Set<string>();
  for (const sec of definition.sections) {
    for (const q of sec.questions) {
      if (q.yesImageUrl) urls.add(q.yesImageUrl);
      if (q.noImageUrl) urls.add(q.noImageUrl);
      for (const opt of [...(q.options || []), ...(q.gridRows || []), ...(q.gridColumns || [])]) {
        if (opt.imageUrl) urls.add(opt.imageUrl);
      }
    }
  }
  for (const html of collectRichTextHtmlStrings(definition)) {
    for (const src of extractRichHtmlImageSources(html)) {
      if (src && !src.startsWith('data:') && !src.startsWith('blob:')) urls.add(src);
    }
  }
  return Array.from(urls);
}

export async function cacheSurveyAndMediaOffline(slug: string, surveyPayload: unknown, definition: QuestionnaireDefinition): Promise<void> {
  await idbPut(STORE_SURVEYS, { slug, survey: surveyPayload, cachedAt: new Date().toISOString() });

  const urls = collectOptionImageUrls(definition);
  for (const rawUrl of urls) {
    if (rawUrl.startsWith('data:')) continue;
    try {
      const existing = await idbGet<{ url: string; dataUrl: string }>(STORE_MEDIA, rawUrl);
      if (existing?.dataUrl) continue;

      const full = resolveApiMediaUrl(rawUrl);
      const res = await fetch(full);
      if (!res.ok) continue;
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
      if (dataUrl) {
        await idbPut(STORE_MEDIA, { url: rawUrl, dataUrl });
      }
    } catch {
      // Ignore individual media fetch error when offline
    }
  }
}

export async function cacheSingleMediaDataUrl(url: string, dataUrl: string): Promise<void> {
  if (!url || !dataUrl) return;
  await idbPut(STORE_MEDIA, { url, dataUrl });
}

export async function getCachedMediaDataUrl(url: string): Promise<string | null> {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return url;
  const row = await idbGet<{ url: string; dataUrl: string }>(STORE_MEDIA, url);
  return row?.dataUrl ?? null;
}

export async function getCachedSurveyOffline<T>(slug: string): Promise<T | null> {
  const row = await idbGet<{ slug: string; survey: T }>(STORE_SURVEYS, slug);
  return row?.survey ?? null;
}

export async function enqueueOfflineSubmission(item: QueuedSubmission): Promise<void> {
  await idbPut(STORE_QUEUE, item);
}

export async function getPendingOfflineCount(slug?: string): Promise<number> {
  const all = await idbGetAll<QueuedSubmission>(STORE_QUEUE);
  return slug ? all.filter((x) => x.slug === slug).length : all.length;
}

export async function syncPendingOfflineSubmissions(slug?: string): Promise<{ synced: number; failed: number }> {
  const all = await idbGetAll<QueuedSubmission>(STORE_QUEUE);
  const targets = slug ? all.filter((x) => x.slug === slug) : all;
  let synced = 0;
  let failed = 0;

  for (const item of targets) {
    try {
      const res = await fetch(`${API_BASE}/public/surveys/${item.slug}/responses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(item.accessCode ? { 'x-survey-access-code': item.accessCode } : {}),
        },
        body: JSON.stringify(item.payload),
      });
      if (res.ok || res.status === 422 || res.status === 403) {
        // Remove synced (or permanently rejected) queued item
        await idbDelete(STORE_QUEUE, item.id);
        if (res.ok) synced++;
        else failed++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }

  return { synced, failed };
}

export function registerOfflineServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // Ignore SW registration failure in unsupported contexts
  });
}
