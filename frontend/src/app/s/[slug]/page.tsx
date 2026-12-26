'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { LanguageSelector } from '@/components/LanguageSelector';
import { SurveyRenderer } from '@/components/SurveyRenderer';
import { ApiError, apiFetch } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import {
  cacheSurveyAndMediaOffline,
  enqueueOfflineSubmission,
  getCachedSurveyOffline,
  getPendingOfflineCount,
  registerOfflineServiceWorker,
  syncPendingOfflineSubmissions,
} from '@/lib/offlineCache';
import {
  DistributionMode,
  QuestionnaireDefinition,
  ScoringResult,
  ScriptLibraryContext,
} from '@/lib/types';
import type { ResolvedTemplate } from '@/lib/templateModel';

interface PublicSurveyPayload {
  questionnaireId: string;
  title: string;
  description: string;
  thankYouMessage: string;
  redirectUrl: string | null;
  versionId: string;
  versionNumber: number;
  mode?: DistributionMode;
  singleResponsePerDevice: boolean;
  definition: QuestionnaireDefinition;
  scriptLibrary?: ScriptLibraryContext;
  template?: ResolvedTemplate | null;
}

interface PublicSurveyResponse {
  survey: PublicSurveyPayload;
}

function isNetworkFailure(err: unknown): boolean {
  // ApiError means the server responded; anything else from fetch is a connectivity problem.
  return !(err instanceof ApiError);
}

export default function PublicSurveyPage() {
  return (
    <div className="survey-light">
      <PublicSurveyContent />
    </div>
  );
}

function PublicSurveyContent() {
  const params = useParams<{ slug: string }>();
  const { t } = useLanguage();
  const slug = params.slug;

  const [survey, setSurvey] = useState<PublicSurveyPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const refreshPendingCount = useCallback(async () => {
    setPendingCount(await getPendingOfflineCount(slug));
  }, [slug]);

  const loadSurvey = useCallback(
    async (code?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<PublicSurveyResponse>(`/public/surveys/${slug}`, {
          auth: false,
          headers: code ? { 'x-survey-access-code': code } : undefined,
        });
        setSurvey(res.survey);
        setOfflineMode(false);
        setNeedsCode(false);
        if (
          res.survey.singleResponsePerDevice &&
          typeof window !== 'undefined' &&
          localStorage.getItem(`surveysystem_completed_${slug}`)
        ) {
          setAlreadySubmitted(true);
        }
        // Cache the survey definition, script library and option photos for offline use.
        cacheSurveyAndMediaOffline(slug, res.survey, res.survey.definition).catch(() => {
          // ignore storage/quota errors
        });
      } catch (err: unknown) {
        if (err instanceof ApiError && err.code === 'ACCESS_CODE_REQUIRED') {
          setNeedsCode(true);
          if (code) setError('Invalid access code.');
        } else if (isNetworkFailure(err) && !code) {
          // Offline: fall back to the previously cached copy of this survey.
          const cached = await getCachedSurveyOffline<PublicSurveyPayload>(slug);
          if (cached) {
            setSurvey(cached);
            setOfflineMode(true);
            setNeedsCode(false);
          } else {
            setError('You are offline and this survey has not been saved on this device yet.');
          }
        } else {
          setError((err as { message?: string }).message || 'Unable to load survey.');
        }
      } finally {
        setLoading(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    registerOfflineServiceWorker();
    loadSurvey();
    refreshPendingCount();
  }, [loadSurvey, refreshPendingCount]);

  // Sync queued offline submissions whenever the device comes back online.
  useEffect(() => {
    const sync = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const result = await syncPendingOfflineSubmissions(slug);
      if (result.synced > 0) {
        await refreshPendingCount();
      }
    };
    window.addEventListener('online', sync);
    sync();
    return () => window.removeEventListener('online', sync);
  }, [slug, refreshPendingCount]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        {t('survey.loading')}
      </div>
    );
  }

  if (needsCode) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadSurvey(accessCode);
          }}
          className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <Lock className="h-4 w-4 text-indigo-600" />
              {t('survey.protectedTitle')}
            </div>
            <LanguageSelector compact />
          </div>
          <p className="text-xs text-slate-600">{t('survey.protectedDesc')}</p>
          <input
            type="password"
            required
            value={accessCode}
            onChange={(e) => setAccessCode(e.target.value)}
            placeholder={t('survey.accessCodePlaceholder')}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button
            type="submit"
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            {t('survey.continue')}
          </button>
        </form>
      </div>
    );
  }

  if (error || !survey) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">{t('survey.unavailable')}</h1>
          <p className="mt-2 text-sm text-slate-600">{error || 'This survey could not be found.'}</p>
        </div>
      </div>
    );
  }

  if (alreadySubmitted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">{t('survey.alreadySubmitted')}</h1>
          <p className="mt-2 text-sm text-slate-600">{t('survey.alreadySubmittedDesc')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      {(offlineMode || pendingCount > 0) && (
        <div className="mx-auto mb-4 max-w-2xl rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
          {offlineMode
            ? 'Offline mode — using the copy saved on this device. Answers will be sent automatically when you are back online.'
            : `${pendingCount} response(s) waiting to sync.`}
        </div>
      )}
      <SurveyRenderer
        title={survey.title}
        description={survey.description}
        definition={survey.definition}
        scriptLibrary={survey.scriptLibrary}
        template={survey.template || null}
        thankYouMessage={survey.thankYouMessage}
        redirectUrl={survey.redirectUrl}
        surveyMode={survey.mode || 'PRODUCTION'}
        slug={slug}
        accessCode={accessCode}
        storageKey={`surveysystem_draft_${slug}_v${survey.versionNumber}`}
        onSubmit={async (payload) => {
          try {
            const res = await apiFetch<{
              thankYouMessage?: string;
              redirectUrl?: string | null;
              scoring?: ScoringResult | null;
              passMessage?: string | null;
              failMessage?: string | null;
            }>(`/public/surveys/${slug}/responses`, {
              method: 'POST',
              auth: false,
              headers: accessCode ? { 'x-survey-access-code': accessCode } : undefined,
              body: JSON.stringify(payload),
            });
            if (survey.singleResponsePerDevice && typeof window !== 'undefined') {
              localStorage.setItem(`surveysystem_completed_${slug}`, '1');
            }
            return res;
          } catch (err) {
            if (isNetworkFailure(err)) {
              // Queue the response locally and let it sync when connectivity returns.
              await enqueueOfflineSubmission({
                id:
                  typeof crypto !== 'undefined' && crypto.randomUUID
                    ? crypto.randomUUID()
                    : `offline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                slug,
                accessCode: accessCode || undefined,
                payload,
                createdAt: new Date().toISOString(),
              });
              refreshPendingCount();
              return { savedOffline: true };
            }
            throw err;
          }
        }}
      />
    </div>
  );
}
