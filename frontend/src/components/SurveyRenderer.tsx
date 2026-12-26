'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { API_BASE } from '@/lib/api';
import {
  isValidLanguageCode,
  LanguageCode,
  pickTranslation,
  translate,
  useLanguage,
} from '@/lib/i18n';
import {
  pickLocalizedRich,
  pickRichPair,
  resolveSystemTextOverride,
} from '@/lib/richText';
import { getCachedMediaDataUrl, resolveApiMediaUrl } from '@/lib/offlineCache';
import { evaluateSurveyScore } from '@/lib/scoring';
import {
  isQuestionVisible,
  validateSectionWithRules,
} from '@/lib/surveyLogic';
import {
  buildLoopEnv,
  evaluateSectionScript,
  evaluateSectionState,
  resolveLoopItems,
  resolvePipedText,
  ScriptControlResult,
  SectionScriptResult,
} from '@/lib/surveyScript';
import {
  ButtonOverrides,
  DistributionMode,
  FileAcceptCategory,
  FlowAction,
  QuestionDef,
  QuestionnaireDefinition,
  QuestionOption,
  ScoringResult,
  ScriptLibraryContext,
  UploadedFileRef,
} from '@/lib/types';
import {
  composeCss,
  getTemplateRuntimeAttributes,
  getTemplateRuntimeStyle,
  ResolvedTemplate,
  resolveTemplateSnapshot,
  TEMPLATE_BASE_CSS,
} from '@/lib/templateModel';
import { LanguageSelector } from './LanguageSelector';
import { TemplateSandbox } from './TemplateSandbox';
import { GpsMapInput } from './GpsMapInput';
import { PhotoHeatmapInput } from './PhotoHeatmapInput';
import { RichText } from './RichText';

interface SurveySubmitResponse {
  thankYouMessage?: string;
  redirectUrl?: string | null;
  scoring?: ScoringResult | null;
  passMessage?: string | null;
  failMessage?: string | null;
  savedOffline?: boolean;
  terminationMessage?: string | null;
}

interface SurveyRendererProps {
  title: string;
  description?: string;
  definition: QuestionnaireDefinition;
  scriptLibrary?: ScriptLibraryContext;
  thankYouMessage?: string;
  redirectUrl?: string | null;
  previewMode?: boolean;
  surveyMode?: DistributionMode;
  storageKey?: string;
  slug?: string;
  accessCode?: string;
  template?: ResolvedTemplate | null;
  previewDevice?: 'web' | 'tablet' | 'phone';
  onSubmit?: (payload: {
    answers: Record<string, unknown>;
    startedAt: string;
    website: string;
    language: LanguageCode;
    status?: 'COMPLETED' | 'PARTIAL' | 'TERMINATED';
    terminationReason?: string;
    terminationMessage?: string;
  }) => Promise<SurveySubmitResponse | void>;
}

function applyIdOrder<T extends { id: string }>(items: T[], order?: string[]): T[] {
  if (!order || order.length === 0) return items;
  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const item = byId.get(id);
    if (item && !seen.has(id)) {
      ordered.push(item);
      seen.add(id);
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) ordered.push(item);
  }
  return ordered;
}

function getOrderedOptions(
  optsInput: QuestionOption[],
  randomize: boolean | undefined,
  seed: number,
  hiddenIds?: Set<string>,
  explicitOrder?: string[]
) {
  const visible = hiddenIds ? optsInput.filter((o) => !hiddenIds.has(o.id)) : [...optsInput];
  const withScriptOrder = applyIdOrder(visible, explicitOrder);
  // Script-driven randomization (RandomAnswer) is authoritative over the legacy
  // question-level randomizeOptions flag so the requested excluded positions stay fixed.
  if (explicitOrder && explicitOrder.length > 0) return withScriptOrder;
  if (!randomize || withScriptOrder.length <= 1) return withScriptOrder;
  return withScriptOrder
    .map((opt, idx) => ({ opt, sort: Math.sin(seed + idx * 17 + opt.code) }))
    .sort((a, b) => a.sort - b.sort)
    .map((x) => x.opt);
}

function getAcceptAttribute(categories?: FileAcceptCategory[]): string {
  const cats = categories && categories.length > 0 ? categories : ['image', 'video'];
  const tokens: string[] = [];
  for (const c of cats) {
    if (c === 'image') tokens.push('image/*');
    if (c === 'video') tokens.push('video/*');
    if (c === 'audio') tokens.push('audio/*');
    if (c === 'document') tokens.push('.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv');
  }
  return tokens.join(',');
}

export function SurveyRenderer({
  title,
  description,
  definition,
  scriptLibrary,
  thankYouMessage = 'Thank you for completing this survey.',
  redirectUrl,
  previewMode = false,
  surveyMode = 'PRODUCTION',
  storageKey,
  slug,
  accessCode,
  template,
  previewDevice,
  onSubmit,
}: SurveyRendererProps) {
  const resolvedTemplate = useMemo(() => resolveTemplateSnapshot(template), [template]);
  const templateModel = resolvedTemplate?.model || null;
  const templateCss = useMemo(() => {
    if (!resolvedTemplate) return '';
    // Escape any closing </style> sequence so custom CSS or model text cannot
    // break out of the injected style element and inject markup/scripts.
    return `${TEMPLATE_BASE_CSS}\n${composeCss(resolvedTemplate.model, resolvedTemplate.customCss)}`.replace(
      /<\/style/gi,
      '<\\/style'
    );
  }, [resolvedTemplate]);
  const templateAttrs = useMemo(
    () => (templateModel ? getTemplateRuntimeAttributes(templateModel) : null),
    [templateModel]
  );
  const templateStyle = useMemo(
    () => (templateModel ? (getTemplateRuntimeStyle(templateModel) as CSSProperties) : undefined),
    [templateModel]
  );
  const resolveAssetUrl = (url: string | null | undefined) => {
    if (!url) return '';
    if (url.startsWith('/api/v1/') && typeof window !== 'undefined' && API_BASE) {
      try {
        const origin = new URL(API_BASE, window.location.origin).origin;
        return `${origin}${url}`;
      } catch {
        return url;
      }
    }
    return url;
  };
  const { language: globalLanguage, setLanguage: setGlobalLanguage } = useLanguage();
  const allowedLanguages =
    definition.supportedLanguages && definition.supportedLanguages.length > 0
      ? definition.supportedLanguages
      : undefined;
  const initialLang: LanguageCode = isValidLanguageCode(definition.defaultLanguage)
    ? definition.defaultLanguage
    : globalLanguage;
  const [surveyLang, setSurveyLang] = useState<LanguageCode>(initialLang);

  const tr = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(surveyLang, key, vars);

  const handleSurveyLangChange = (next: LanguageCode) => {
    setSurveyLang(next);
    setGlobalLanguage(next);
  };

  const richTitle = pickLocalizedRich({
    html: definition.titleHtml,
    plain: title,
    translations: definition.titleTranslations,
    translationsHtml: definition.titleTranslationsHtml,
    language: surveyLang,
  });
  const richDescription = pickLocalizedRich({
    html: definition.descriptionHtml,
    plain: description || '',
    translations: definition.descriptionTranslations,
    translationsHtml: definition.descriptionTranslationsHtml,
    language: surveyLang,
  });
  const richThankYou = pickLocalizedRich({
    html: definition.thankYouHtml,
    plain: thankYouMessage || '',
    translations: definition.thankYouTranslations,
    translationsHtml: definition.thankYouTranslationsHtml,
    language: surveyLang,
  });
  const localizedTitle =
    richTitle.plain || pickTranslation(title, definition.titleTranslations, surveyLang);
  const localizedDescription =
    richDescription.plain ||
    pickTranslation(description, definition.descriptionTranslations, surveyLang);
  const localizedThankYou =
    richThankYou.plain || pickTranslation(thankYouMessage, definition.thankYouTranslations, surveyLang);
  const requiredSystemOverride = resolveSystemTextOverride(
    definition.systemText,
    'required',
    surveyLang
  );

  const sections = definition.sections;
  const allQuestions = useMemo(() => sections.flatMap((s) => s.questions), [sections]);

  const [sectionIdx, setSectionIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [fieldErrorsHtml, setFieldErrorsHtml] = useState<Record<string, string>>({});
  const [fieldWarnings, setFieldWarnings] = useState<Record<string, string[]>>({});
  const [fieldWarningsHtml, setFieldWarningsHtml] = useState<Record<string, string[]>>({});
  const [sectionErrors, setSectionErrors] = useState<string[]>([]);
  const [sectionErrorsHtml, setSectionErrorsHtml] = useState<string[]>([]);
  const [sectionWarnings, setSectionWarnings] = useState<string[]>([]);
  const [sectionWarningsHtml, setSectionWarningsHtml] = useState<string[]>([]);
  const [softWarningsAck, setSoftWarningsAck] = useState(false);
  const [savedOfflineMsg, setSavedOfflineMsg] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [completionMessage, setCompletionMessage] = useState(localizedThankYou);
  const [completionMessageHtml, setCompletionMessageHtml] = useState(richThankYou.html);
  const [completionRedirect, setCompletionRedirect] = useState(redirectUrl);
  const [completionScoring, setCompletionScoring] = useState<ScoringResult | null>(null);
  const [completionScoreNote, setCompletionScoreNote] = useState<string | null>(null);
  const [completionScoreNoteHtml, setCompletionScoreNoteHtml] = useState<string>('');
  const [startedAt] = useState(() => new Date().toISOString());
  const [honeypot, setHoneypot] = useState('');
  const [sessionSeed, setSessionSeed] = useState<number>(() => {
    if (storageKey && !previewMode && typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (typeof parsed.seed === 'number' && Number.isFinite(parsed.seed)) {
            return parsed.seed;
          }
        }
      } catch {
        // ignore corrupted saved draft
      }
    }
    return Math.floor(Math.random() * 1000000000);
  });
  const [sectionEnv, setSectionEnv] = useState<Record<string, unknown>>({});
  const [loopIdx, setLoopIdx] = useState(0);
  const dateDefaultsApplied = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!storageKey || previewMode) return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.answers) setAnswers(parsed.answers);
        if (typeof parsed.sectionIdx === 'number' && parsed.sectionIdx < sections.length) {
          setSectionIdx(parsed.sectionIdx);
        }
        if (typeof parsed.seed === 'number' && Number.isFinite(parsed.seed)) {
          setSessionSeed(parsed.seed);
        }
      }
    } catch {
      // ignore corrupted saved draft
    }
  }, [storageKey, previewMode, sections.length]);

  useEffect(() => {
    if (!storageKey || previewMode || completed) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ answers, sectionIdx, seed: sessionSeed }));
    } catch {
      // ignore storage quota errors
    }
  }, [answers, sectionIdx, sessionSeed, storageKey, previewMode, completed]);

  const currentSection = sections[sectionIdx] || sections[0];

  const currentSectionStart = useMemo<SectionScriptResult & { ruleHidden?: boolean }>(() => {
    if (!currentSection) {
      return {
        visible: true,
        hiddenQuestionIds: new Set<string>(),
        shownQuestionIds: new Set<string>(),
        updatedAnswers: {} as Record<string, unknown>,
        env: sectionEnv,
        errors: [] as Array<{ severity: 'HARD' | 'SOFT'; message: string }>,
        flow: null,
        buttonOverrides: {},
        randomizations: {},
        ruleHidden: false,
      };
    }
    return evaluateSectionState(
      currentSection,
      allQuestions,
      answers,
      sectionEnv,
      scriptLibrary,
      sessionSeed
    );
  }, [currentSection, allQuestions, answers, sectionEnv, scriptLibrary, sessionSeed]);

  const effectiveEnv = currentSectionStart.env;

  const loopEnabled = Boolean(currentSection?.loop?.enabled);
  const loopItems = useMemo(() => {
    if (!loopEnabled || !currentSection?.loop) return [];
    return resolveLoopItems(currentSection.loop, allQuestions, answers, scriptLibrary, effectiveEnv).items;
  }, [loopEnabled, currentSection, allQuestions, answers, scriptLibrary, effectiveEnv]);
  const iterationCount = loopEnabled ? Math.max(1, loopItems.length) : 1;
  const safeLoopIdx = Math.max(0, Math.min(loopIdx, iterationCount - 1));
  const loopEnv = loopEnabled ? buildLoopEnv(loopItems, safeLoopIdx, effectiveEnv) : effectiveEnv;

  // Iteration-scoped answers view. For looped chapters data is stored as { __loop: [...] }
  // (one entry per iteration), matching the server/export data layout.
  const currentAnswers = useMemo(() => {
    if (!loopEnabled || !currentSection) return answers;
    const merged: Record<string, unknown> = { ...answers };
    for (const q of currentSection.questions) {
      const raw = answers[q.stableId];
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && '__loop' in (raw as Record<string, unknown>)) {
        const arr = (raw as { __loop?: unknown[] }).__loop || [];
        if (arr[safeLoopIdx] !== undefined) merged[q.stableId] = arr[safeLoopIdx];
        else delete merged[q.stableId];
      } else if (raw !== undefined && iterationCount === 1) {
        merged[q.stableId] = raw;
      } else {
        delete merged[q.stableId];
      }
    }
    return merged;
  }, [answers, loopEnabled, currentSection, safeLoopIdx, iterationCount]);

  const resolveRenderToken = (token: string) =>
    resolvePipedText(token, allQuestions, currentAnswers, loopEnv);

  const renderSystemLabel = (key: string, fallback: string) => {
    const override = resolveSystemTextOverride(definition.systemText, key, surveyLang);
    if (!override) return fallback;
    return (
      <RichText
        as="span"
        inline
        html={override.html}
        text={override.plain}
        resolveToken={resolveRenderToken}
      />
    );
  };

  const clearValidationState = () => {
    setFieldErrors({});
    setFieldErrorsHtml({});
    setFieldWarnings({});
    setFieldWarningsHtml({});
    setSectionErrors([]);
    setSectionErrorsHtml([]);
    setSectionWarnings([]);
    setSectionWarningsHtml([]);
  };

  useEffect(() => {
    setLoopIdx(0);
  }, [sectionIdx]);

  const progressPct = useMemo(() => {
    if (sections.length === 0) return 0;
    return Math.round(((sectionIdx + 1) / sections.length) * 100);
  }, [sectionIdx, sections.length]);

  const updateAnswer = (stableId: string, val: unknown) => {
    if (loopEnabled && currentSection) {
      setAnswers((prev) => {
        const raw = prev[stableId];
        let arr: unknown[];
        if (raw && typeof raw === 'object' && !Array.isArray(raw) && '__loop' in (raw as Record<string, unknown>)) {
          arr = [...(((raw as { __loop?: unknown[] }).__loop) || [])];
        } else if (raw !== undefined && iterationCount === 1) {
          arr = [raw];
        } else {
          arr = [];
        }
        arr[safeLoopIdx] = val;
        return { ...prev, [stableId]: { __loop: arr } };
      });
    } else {
      setAnswers((prev) => ({ ...prev, [stableId]: val }));
    }
    setSoftWarningsAck(false);
    if (fieldErrors[stableId]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[stableId];
        return next;
      });
      setFieldErrorsHtml((prev) => {
        const next = { ...prev };
        delete next[stableId];
        return next;
      });
    }
    if (fieldWarnings[stableId]) {
      setFieldWarnings((prev) => {
        const next = { ...prev };
        delete next[stableId];
        return next;
      });
      setFieldWarningsHtml((prev) => {
        const next = { ...prev };
        delete next[stableId];
        return next;
      });
    }
  };

  const findNextVisibleSectionIdx = (fromIdx: number, dir: 1 | -1, curAnswers: Record<string, unknown>, curEnv: Record<string, unknown>): number => {
    let idx = fromIdx + dir;
    while (idx >= 0 && idx < sections.length) {
      const sec = sections[idx];
      const st = evaluateSectionState(sec, allQuestions, curAnswers, curEnv, scriptLibrary, sessionSeed);
      if (st.visible) return idx;
      idx += dir;
    }
    return -1;
  };

  const hasMoreVisibleSections = useMemo(
    () => findNextVisibleSectionIdx(sectionIdx, 1, answers, effectiveEnv) !== -1,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sectionIdx, sections, answers, effectiveEnv, scriptLibrary, sessionSeed]
  );

  // If a Section Start script hides the current section, skip forward to the next
  // visible section. If none remain, this is the end of the flow.
  useEffect(() => {
    if (!currentSection || completed) return;
    if (currentSectionStart.visible) return;
    const nextIdx = findNextVisibleSectionIdx(sectionIdx, 1, answers, effectiveEnv);
    if (nextIdx !== -1) {
      setSectionIdx(nextIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSectionStart.visible, sectionIdx, completed, currentSection]);

  // Apply answers set programmatically by the Section Start script (setAnswer(...)).
  useEffect(() => {
    const updates = currentSectionStart.updatedAnswers;
    const keys = Object.keys(updates);
    if (keys.length === 0) return;
    setAnswers((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const k of keys) {
        if (JSON.stringify(prev[k]) !== JSON.stringify(updates[k])) {
          next[k] = updates[k];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentSectionStart.updatedAnswers]);

  // Apply date defaults (today / now) once when a date question first becomes visible.
  useEffect(() => {
    if (!currentSection || currentSectionStart.ruleHidden) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    for (const q of currentSection.questions) {
      if (q.type !== 'DATE' || !q.dateDefault || q.dateDefault === 'none') continue;
      const key = `${sectionIdx}:${safeLoopIdx}:${q.stableId}`;
      if (dateDefaultsApplied.current.has(key)) continue;
      dateDefaultsApplied.current.add(key);
      const existing = currentAnswers[q.stableId];
      if (existing !== undefined && existing !== null && existing !== '') continue;
      const now = new Date();
      const datePart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const timePart = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const mode = q.dateMode || 'date';
      const def =
        q.dateDefault === 'today' || mode === 'date'
          ? datePart
          : mode === 'time'
            ? timePart
            : `${datePart}T${timePart}`;
      updateAnswer(q.stableId, def);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSection, sectionIdx, safeLoopIdx, currentAnswers, currentSectionStart.ruleHidden]);

  const collectPageState = () => {
    const overrides: ButtonOverrides = { ...currentSectionStart.buttonOverrides };
    const flows: FlowAction[] = [];
    const skipCurrentIds = new Set<string>();
    const randomizations: Record<string, { optionOrder?: string[]; columnOrder?: string[] }> = {};
    if (currentSectionStart.flow) flows.push(currentSectionStart.flow);
    if (currentSection && currentSectionStart.visible) {
      for (const q of currentSection.questions) {
        if (q.type === 'NOTE') continue;
        const vis = isQuestionVisible(
          q,
          currentAnswers,
          allQuestions,
          scriptLibrary,
          loopEnv,
          currentSectionStart.hiddenQuestionIds,
          currentSectionStart.shownQuestionIds,
          sessionSeed
        );
        if (vis.control.randomizations) {
          for (const [targetStableId, rnd] of Object.entries(vis.control.randomizations)) {
            randomizations[targetStableId] = {
              ...randomizations[targetStableId],
              ...rnd,
            };
          }
        }
        if (!vis.visible) continue;
        const bo = vis.control.buttonOverrides || {};
        if (bo.back) overrides.back = bo.back;
        if (bo.next) overrides.next = bo.next;
        if (vis.control.flow) {
          if (vis.control.flow.action === 'skipCurrent') {
            skipCurrentIds.add(q.stableId);
          } else {
            flows.push(vis.control.flow);
          }
        }
      }
    }
    return { overrides, flows, skipCurrentIds, randomizations };
  };

  const pageState = collectPageState();
  const pageButtonOverrides = pageState.overrides;

  const jumpToQuestion = (targetStableId?: string, targetCode?: string): boolean => {
    const targetQ = allQuestions.find((q) =>
      targetStableId
        ? q.stableId === targetStableId
        : targetCode
          ? q.code.toLowerCase() === targetCode.toLowerCase()
          : false
    );
    if (!targetQ) return false;
    const targetSectionIdx = sections.findIndex((s) =>
      s.questions.some((q) => q.stableId === targetQ.stableId)
    );
    if (targetSectionIdx === -1) return false;
    clearValidationState();
    setSoftWarningsAck(false);
    setSectionIdx(targetSectionIdx);
    setLoopIdx(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  };

  const performFlow = async (
    flow: FlowAction | null | undefined,
    submitAnswers: Record<string, unknown>
  ): Promise<boolean> => {
    if (!flow) return false;
    if (flow.action === 'skip') {
      return jumpToQuestion(flow.targetStableId, flow.targetCode);
    }
    if (flow.action === 'skipCurrent') return false;
    if (flow.action === 'terminate') {
      await finishSurveyWithAnswers(submitAnswers, {
        status: 'TERMINATED',
        terminationReason: flow.reason || 'TERMINATED',
        terminationMessage: flow.message,
      });
      return true;
    }
    if (flow.action === 'goToEnd' || flow.action === 'submit') {
      await finishSurveyWithAnswers(submitAnswers, { status: 'COMPLETED' });
      return true;
    }
    return false;
  };

  const performPageFlows = async (
    flows: FlowAction[],
    submitAnswers: Record<string, unknown>
  ): Promise<boolean> => {
    for (const f of flows) {
      const handled = await performFlow(f, submitAnswers);
      if (handled) return true;
    }
    return false;
  };

  const validateCurrentPage = (
    allowSoftOverride: boolean,
    skipCurrentIds: Set<string>,
    runSectionLevel: boolean
  ) => {
    if (!currentSection) return { ok: false, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    if (!currentSectionStart.visible) {
      return { ok: true, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }

    const validationSection = {
      ...currentSection,
      questions: currentSection.questions.filter((q) => !skipCurrentIds.has(q.stableId)),
      ...(runSectionLevel ? {} : { validationScript: null, validationRules: [] }),
    };
    const outcome = validateSectionWithRules(validationSection, currentAnswers, allQuestions, {
      library: scriptLibrary,
      env: loopEnv,
      language: surveyLang,
      sectionHiddenIds: currentSectionStart.hiddenQuestionIds,
      sectionShownIds: currentSectionStart.shownQuestionIds,
      randomSeed: sessionSeed,
    });

    setFieldErrors(outcome.errors);
    setFieldErrorsHtml(outcome.errorsHtml || {});
    setFieldWarnings(outcome.warnings);
    setFieldWarningsHtml(outcome.warningsHtml || {});
    setSectionErrors(outcome.sectionErrors);
    setSectionErrorsHtml(
      (outcome.sectionErrorsHtml || []).length === outcome.sectionErrors.length
        ? outcome.sectionErrorsHtml || []
        : outcome.sectionErrors.map((_, i) => outcome.sectionErrorsHtml?.[i] || '')
    );
    setSectionWarnings(outcome.sectionWarnings);
    setSectionWarningsHtml(
      (outcome.sectionWarningsHtml || []).length === outcome.sectionWarnings.length
        ? outcome.sectionWarningsHtml || []
        : outcome.sectionWarnings.map((_, i) => outcome.sectionWarningsHtml?.[i] || '')
    );

    const hasHard =
      Object.keys(outcome.errors).length > 0 || outcome.sectionErrors.length > 0;
    if (hasHard) {
      return { ok: false, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }

    const hasSoft =
      Object.keys(outcome.warnings).length > 0 || outcome.sectionWarnings.length > 0;
    if (hasSoft && !allowSoftOverride && !softWarningsAck) {
      return { ok: false, softBlocked: true, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }

    if (!runSectionLevel) {
      return { ok: true, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }

    // Run Section End Script on the final iteration/page of the chapter
    const endRes = evaluateSectionScript(
      currentSection.endScript,
      currentSection,
      allQuestions,
      currentAnswers,
      loopEnv,
      scriptLibrary,
      sessionSeed
    );

    const endHard = endRes.errors.filter((e) => e.severity === 'HARD').map((e) => e.message);
    const endSoft = endRes.errors.filter((e) => e.severity === 'SOFT').map((e) => e.message);
    if (endHard.length > 0) {
      setSectionErrors((prev) => [...prev, ...endHard]);
      setSectionErrorsHtml((prev) => [...prev, ...endHard.map(() => '')]);
      return { ok: false, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }
    if (endSoft.length > 0 && !allowSoftOverride && !softWarningsAck) {
      setSectionWarnings((prev) => [...prev, ...endSoft]);
      setSectionWarningsHtml((prev) => [...prev, ...endSoft.map(() => '')]);
      return { ok: false, softBlocked: true, nextAnswers: answers, nextEnv: effectiveEnv, endFlow: null };
    }

    const nextAnswers =
      Object.keys(endRes.updatedAnswers).length > 0
        ? { ...answers, ...endRes.updatedAnswers }
        : answers;
    if (Object.keys(endRes.updatedAnswers).length > 0) {
      setAnswers(nextAnswers);
    }
    setSectionEnv(endRes.env);

    return { ok: true, nextAnswers, nextEnv: endRes.env, endFlow: endRes.flow };
  };

  const handleNext = async (allowSoftOverride = false) => {
    if (!currentSection) return;
    const page = collectPageState();
    if (await performPageFlows(page.flows, currentAnswers)) return;

    const isLastIteration = !loopEnabled || safeLoopIdx >= iterationCount - 1;
    const check = validateCurrentPage(allowSoftOverride, page.skipCurrentIds, isLastIteration);
    if (!check.ok) return;

    if (!isLastIteration) {
      setSubmitError(null);
      clearValidationState();
      setSoftWarningsAck(false);
      setLoopIdx(safeLoopIdx + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (check.endFlow) {
      const handled = await performFlow(check.endFlow, check.nextAnswers);
      if (handled) return;
    }

    setSubmitError(null);

    if (!previewMode && slug && surveyMode === 'PRODUCTION') {
      try {
        const res = await fetch(`${API_BASE}/public/surveys/${slug}/check-quota`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessCode ? { 'x-survey-access-code': accessCode } : {}),
          },
          body: JSON.stringify({ answers: check.nextAnswers }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setSubmitError(data.error || 'Survey quota has been reached for this segment.');
          return;
        }
      } catch {
        // Ignore transient network errors on pre-check; final submit enforces server-side
      }
    }

    clearValidationState();
    setSoftWarningsAck(false);
    const nextIdx = findNextVisibleSectionIdx(sectionIdx, 1, check.nextAnswers, check.nextEnv);
    if (nextIdx !== -1) {
      setSectionIdx(nextIdx);
      setLoopIdx(0);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyCompletionScoreNote = (passed: boolean, fallbackPlain?: string | null) => {
    const scoring = definition.scoring;
    setCompletionScoreNote(
      passed
        ? scoring?.passMessage || fallbackPlain || null
        : scoring?.failMessage || fallbackPlain || null
    );
    setCompletionScoreNoteHtml(
      passed ? scoring?.passMessageHtml || '' : scoring?.failMessageHtml || ''
    );
  };

  const finishSurveyWithAnswers = async (
    finalAnswers: Record<string, unknown>,
    meta?: {
      status?: 'COMPLETED' | 'PARTIAL' | 'TERMINATED';
      terminationReason?: string;
      terminationMessage?: string;
    }
  ) => {
    if (previewMode) {
      const localScore = evaluateSurveyScore(definition, finalAnswers);
      setCompletionScoring(localScore);
      if (meta?.terminationMessage) {
        setCompletionMessage(meta.terminationMessage);
        setCompletionMessageHtml('');
      }
      if (localScore && localScore.passed !== null) {
        applyCompletionScoreNote(localScore.passed);
      } else {
        setCompletionScoreNote(null);
        setCompletionScoreNoteHtml('');
      }
      setCompleted(true);
      return;
    }

    if (!onSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await onSubmit({
        answers: finalAnswers,
        startedAt,
        website: honeypot,
        language: surveyLang,
        ...(meta?.status ? { status: meta.status } : {}),
        ...(meta?.terminationReason ? { terminationReason: meta.terminationReason } : {}),
        ...(meta?.terminationMessage ? { terminationMessage: meta.terminationMessage } : {}),
      });
      if (storageKey) {
        localStorage.removeItem(storageKey);
      }
      if (res?.savedOffline) {
        setSavedOfflineMsg(true);
        setCompletionMessage('Saved offline on this device. Your response will sync automatically when online.');
        setCompletionMessageHtml('');
        setCompleted(true);
        return;
      }
      if (meta?.terminationMessage || res?.terminationMessage) {
        setCompletionMessage(meta?.terminationMessage || res?.terminationMessage || localizedThankYou);
        setCompletionMessageHtml('');
      } else if (richThankYou.html || definition.thankYouTranslations?.[surveyLang]?.trim()) {
        setCompletionMessage(richThankYou.plain || localizedThankYou);
        setCompletionMessageHtml(richThankYou.html);
      } else if (res?.thankYouMessage) {
        setCompletionMessage(res.thankYouMessage);
        setCompletionMessageHtml('');
      } else {
        setCompletionMessage(localizedThankYou);
        setCompletionMessageHtml(richThankYou.html);
      }
      if (res?.redirectUrl !== undefined) setCompletionRedirect(res.redirectUrl);
      if (res?.scoring) {
        setCompletionScoring(res.scoring);
        if (res.scoring.passed !== null) {
          applyCompletionScoreNote(
            res.scoring.passed,
            res.scoring.passed ? res.passMessage || null : res.failMessage || null
          );
        }
      }
      setCompleted(true);
    } catch (err: unknown) {
      const errorObj = err as { message?: string; fieldErrors?: Record<string, string> };
      if (errorObj.fieldErrors) {
        setFieldErrors(errorObj.fieldErrors);
        setFieldErrorsHtml({});
      }
      setSubmitError(errorObj.message || 'Failed to submit survey.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitSurveyNow = async (allowSoftOverride = false) => {
    if (!currentSection) return;
    const page = collectPageState();
    if (await performPageFlows(page.flows, currentAnswers)) return;

    const check = validateCurrentPage(allowSoftOverride, page.skipCurrentIds, true);
    if (!check.ok) return;

    if (check.endFlow) {
      const handled = await performFlow(check.endFlow, check.nextAnswers);
      if (handled) return;
    }

    await finishSurveyWithAnswers(check.nextAnswers);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitSurveyNow(false);
  };

  if (completed) {
    const showScore = Boolean(
      completionScoring?.enabled && definition.scoring?.showScoreOnComplete !== false
    );
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-600" />
        <h2 className="text-2xl font-semibold text-slate-900">{tr('survey.recorded')}</h2>
        <RichText
          as="div"
          html={completionMessageHtml}
          text={completionMessage}
          resolveToken={resolveRenderToken}
          className="mt-2 text-slate-600"
        />

        {showScore && completionScoring && (
          <div className="mx-auto mt-6 max-w-md rounded-xl border border-slate-200 bg-slate-50 p-5 text-center space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {tr('survey.scoreTitle')}
            </div>
            <div className="text-3xl font-bold text-slate-900">
              {completionScoring.score} / {completionScoring.maxScore}
            </div>
            {completionScoring.passingScore !== null && (
              <div className="text-xs text-slate-500">
                {tr('survey.passingScore', { score: completionScoring.passingScore })}
              </div>
            )}
            {completionScoring.passed !== null && (
              <div className="pt-1">
                <span
                  className={`inline-block rounded-full px-4 py-1 text-sm font-bold ${
                    completionScoring.passed
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {completionScoring.passed ? tr('survey.passed') : tr('survey.failed')}
                </span>
              </div>
            )}
            {(completionScoreNote || completionScoreNoteHtml) && (
              <RichText
                as="div"
                html={completionScoreNoteHtml}
                text={completionScoreNote || ''}
                resolveToken={resolveRenderToken}
                className="pt-1 text-sm font-medium text-slate-700"
              />
            )}
          </div>
        )}

        {completionRedirect && (
          <a
            href={completionRedirect}
            className="mt-5 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            {tr('survey.continue')}
          </a>
        )}
        {previewMode && (
          <div className="mt-6">
            <button
              type="button"
              onClick={() => {
                setCompleted(false);
                setSectionIdx(0);
                setAnswers({});
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" />
              {tr('survey.restartPreview')}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!currentSection) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500">
        {tr('survey.noSections')}
      </div>
    );
  }

  const sectionTrans = currentSection.translations?.[surveyLang];
  const richSectionTitle = pickRichPair({
    html: currentSection.titleHtml,
    plain: currentSection.title,
    translationHtml: sectionTrans?.titleHtml,
    translationPlain: sectionTrans?.title,
  });
  const richSectionDesc = pickRichPair({
    html: currentSection.descriptionHtml,
    plain: currentSection.description,
    translationHtml: sectionTrans?.descriptionHtml,
    translationPlain: sectionTrans?.description,
  });
  const pipedSectionTitle = resolvePipedText(richSectionTitle.plain, allQuestions, currentAnswers, loopEnv);
  const pipedSectionDesc = resolvePipedText(richSectionDesc.plain, allQuestions, currentAnswers, loopEnv);
  const isLastLoopIteration = !loopEnabled || safeLoopIdx >= iterationCount - 1;
  const showNextButton = hasMoreVisibleSections || !isLastLoopIteration;
  const showBackButton =
    pageButtonOverrides.back !== 'hide' && (templateModel ? templateModel.layout.showBackButton : true);
  const showNextOverride = pageButtonOverrides.next !== 'hide';
  const templateShowNext = templateModel ? templateModel.layout.showNextButton : true;

  return (
    <>
      {templateCss && <style dangerouslySetInnerHTML={{ __html: templateCss }} />}
      {resolvedTemplate && templateModel && (
        <TemplateSandbox model={templateModel} customJs={resolvedTemplate.customJs} />
      )}
      <form
        onSubmit={handleSubmit}
        {...(templateAttrs || {})}
        style={templateStyle}
        className={`${templateModel ? 'sv-root ' : ''}mx-auto ${templateModel ? '' : 'max-w-2xl '}space-y-6`}
      >
      {previewMode && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <Info className="h-4 w-4 shrink-0" />
          <span>{tr('survey.previewBanner')}</span>
        </div>
      )}
      {!previewMode && surveyMode === 'TEST' && (
        <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-800">
          <Info className="h-4 w-4 shrink-0" />
          <span>{tr('survey.testModeBanner')}</span>
        </div>
      )}

      {(!templateModel || templateModel.layout.showHeader) && (
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sv-header">
        {templateModel?.logo?.url && (
          <div className="sv-logo-wrap mb-4">
            <img
              className="sv-logo h-12 w-auto max-w-full object-contain"
              src={resolveAssetUrl(templateModel.logo.url)}
              alt="Logo"
            />
          </div>
        )}
        <div className="flex w-full flex-wrap items-start justify-between gap-3">
          <div>
            <RichText
              as="h1"
              html={richTitle.html}
              text={localizedTitle}
              resolveToken={resolveRenderToken}
              className="text-2xl font-bold text-slate-900 sv-title"
            />
            {(richDescription.html || localizedDescription) && (
              <RichText
                as="div"
                html={richDescription.html}
                text={localizedDescription}
                resolveToken={resolveRenderToken}
                className="mt-1.5 text-sm text-slate-600 sv-description"
              />
            )}
          </div>
          <LanguageSelector
            compact
            value={surveyLang}
            onChange={handleSurveyLangChange}
            allowedCodes={allowedLanguages}
          />
        </div>

        {(!templateModel || templateModel.layout.showProgressBar) && (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-500">
            <span>
              {tr('survey.sectionProgress', {
                current: sectionIdx + 1,
                total: sections.length,
                title: pipedSectionTitle,
              })}
              {loopEnabled && (
                <span className="ml-2 text-indigo-600">
                  Iteration {safeLoopIdx + 1} of {iterationCount}
                </span>
              )}
            </span>
            <span>{progressPct}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 sv-progress-track">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all sv-progress-bar"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
        )}
      </div>
      )}

      <div className="space-y-4 sv-content">
        {(richSectionTitle.html || richSectionDesc.html || pipedSectionDesc) && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 sv-section">
            {richSectionTitle.html && (
              <RichText
                as="div"
                html={richSectionTitle.html}
                text={pipedSectionTitle}
                resolveToken={resolveRenderToken}
                className="font-semibold text-slate-800 sv-section-title"
              />
            )}
            {(richSectionDesc.html || pipedSectionDesc) && (
              <RichText
                as="div"
                html={richSectionDesc.html}
                text={pipedSectionDesc}
                resolveToken={resolveRenderToken}
                className={richSectionTitle.html ? 'mt-1' : ''}
              />
            )}
          </div>
        )}

        <div className="space-y-4 sv-questions">

        {currentSectionStart.visible && currentSection.questions.map((q) => {
          const visibility = isQuestionVisible(
            q,
            currentAnswers,
            allQuestions,
            scriptLibrary,
            loopEnv,
            currentSectionStart.hiddenQuestionIds,
            currentSectionStart.shownQuestionIds,
            sessionSeed
          );
          if (!visibility.visible) return null;
          const control = visibility.control;
          const controlRnd = control.randomizations?.[q.stableId];
          const sectionRnd = currentSectionStart.randomizations?.[q.stableId];
          const pageRnd = pageState.randomizations[q.stableId];
          const optionOrder =
            control.optionOrder ??
            controlRnd?.optionOrder ??
            sectionRnd?.optionOrder ??
            pageRnd?.optionOrder;
          const columnOrder =
            control.columnOrder ??
            controlRnd?.columnOrder ??
            sectionRnd?.columnOrder ??
            pageRnd?.columnOrder;

          const error = fieldErrors[q.stableId];
          const warnings = fieldWarnings[q.stableId] || [];
          const val = currentAnswers[q.stableId];
          const qTrans = q.translations?.[surveyLang];
          const qLabelRich = pickRichPair({
            html: q.labelHtml,
            plain: q.label,
            translationHtml: qTrans?.labelHtml,
            translationPlain: qTrans?.label,
          });
          const qHelpRich = pickRichPair({
            html: q.helpTextHtml,
            plain: q.helpText,
            translationHtml: qTrans?.helpTextHtml,
            translationPlain: qTrans?.helpText,
          });
          const qLabel = resolvePipedText(qLabelRich.plain, allQuestions, currentAnswers, loopEnv);
          const qHelp = resolvePipedText(qHelpRich.plain, allQuestions, currentAnswers, loopEnv);
          const qPlaceholder = resolvePipedText(
            qTrans?.placeholder?.trim() || q.placeholder || '',
            allQuestions,
            currentAnswers,
            loopEnv
          );
          const localizeRichOption = (o: QuestionOption): QuestionOption => {
            const rich = pickLocalizedRich({
              html: o.labelHtml,
              plain: o.label,
              translations: o.translations,
              translationsHtml: o.translationsHtml,
              language: surveyLang,
            });
            return {
              ...o,
              label: resolvePipedText(rich.plain, allQuestions, currentAnswers, loopEnv),
              labelHtml: rich.html,
            };
          };
          const localizedQuestion: QuestionDef = {
            ...q,
            label: qLabel,
            labelHtml: qLabelRich.html,
            helpText: qHelp,
            helpTextHtml: qHelpRich.html,
            placeholder: qPlaceholder,
            options: q.options?.map(localizeRichOption),
            gridRows: q.gridRows?.map(localizeRichOption),
            gridColumns: q.gridColumns?.map(localizeRichOption),
            specialAnswers: q.specialAnswers?.map((sa) => {
              const rich = pickLocalizedRich({
                html: sa.labelHtml,
                plain: sa.label,
                translations: sa.translations,
                translationsHtml: sa.translationsHtml,
                language: surveyLang,
              });
              return {
                ...sa,
                label: resolvePipedText(rich.plain, allQuestions, currentAnswers, loopEnv),
                labelHtml: rich.html,
              };
            }),
          };
          const errorHtml = fieldErrorsHtml[q.stableId] || '';
          const warningHtmlList = fieldWarningsHtml[q.stableId] || [];

          if (q.type === 'NOTE') {
            return (
              <div
                key={q.stableId}
                className="sv-question rounded-xl border border-indigo-100 bg-indigo-50/70 p-5 text-sm text-slate-700"
              >
                <RichText
                  as="div"
                  html={qLabelRich.html}
                  text={qLabel}
                  resolveToken={resolveRenderToken}
                  className="font-medium text-indigo-950 sv-question-label"
                />
                {(qHelpRich.html || qHelp) && (
                  <RichText
                    as="div"
                    html={qHelpRich.html}
                    text={qHelp}
                    resolveToken={resolveRenderToken}
                    className="mt-1 text-slate-600 sv-help"
                  />
                )}
              </div>
            );
          }

          return (
            <div
              key={q.stableId}
              className={`sv-question rounded-xl border bg-white p-5 shadow-sm ${
                error ? 'border-rose-400' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start gap-1.5 text-base font-medium text-slate-900 sv-question-label">
                <span className="mt-0.5 shrink-0 text-xs font-semibold text-slate-400">{q.code}</span>
                <RichText
                  as="div"
                  html={qLabelRich.html}
                  text={qLabel}
                  resolveToken={resolveRenderToken}
                  className="min-w-0"
                />
                {q.required && <span className="ml-0.5 shrink-0 text-rose-500">*</span>}
              </div>
              {(qHelpRich.html || qHelp) && (
                <RichText
                  as="div"
                  html={qHelpRich.html}
                  text={qHelp}
                  resolveToken={resolveRenderToken}
                  className="mt-1 text-xs text-slate-500 sv-help"
                />
              )}

              <div className="mt-3">
                <QuestionInput
                  q={localizedQuestion}
                  val={val}
                  onChange={(v) => updateAnswer(q.stableId, v)}
                  seed={sessionSeed}
                  control={control}
                  previewMode={previewMode}
                  slug={slug}
                  accessCode={accessCode}
                  lang={surveyLang}
                  onOpenImage={setLightboxUrl}
                  optionOrder={optionOrder}
                  columnOrder={columnOrder}
                  resolveToken={resolveRenderToken}
                />
              </div>

              {error && (
                <div className="mt-2 text-xs font-medium text-rose-600 sv-error">
                  {error === 'This question is required.' && requiredSystemOverride && !errorHtml ? (
                    <RichText
                      as="span"
                      html={errorHtml || requiredSystemOverride.html}
                      text={requiredSystemOverride.plain}
                      resolveToken={resolveRenderToken}
                    />
                  ) : (
                    <RichText
                      as="span"
                      html={errorHtml}
                      text={error}
                      resolveToken={resolveRenderToken}
                    />
                  )}
                </div>
              )}
              {warnings.length > 0 && (
                <div className="mt-2 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  {warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-xs font-medium text-amber-800">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <RichText
                        as="span"
                        html={warningHtmlList[i] || ''}
                        text={w}
                        resolveToken={resolveRenderToken}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        </div>
      </div>

      {(sectionWarnings.length > 0 || Object.values(fieldWarnings).some((w) => w.length > 0)) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-2">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{tr('survey.softWarningTitle')}</span>
          </div>
          <ul className="list-disc pl-6 space-y-0.5 text-xs">
            {sectionWarnings.map((w, i) => (
              <li key={`section-${i}`}>
                <RichText
                  as="span"
                  html={sectionWarningsHtml[i] || ''}
                  text={w}
                  resolveToken={resolveRenderToken}
                />
              </li>
            ))}
            {Object.entries(fieldWarnings).flatMap(([stableId, list]) =>
              list.map((w, i) => (
                <li key={`field-${stableId}-${i}`}>
                  <RichText
                    as="span"
                    html={fieldWarningsHtml[stableId]?.[i] || ''}
                    text={w}
                    resolveToken={resolveRenderToken}
                  />
                </li>
              ))
            )}
          </ul>
          <button
            type="button"
            onClick={() => {
              if (showNextButton) {
                void handleNext(true);
              } else {
                void submitSurveyNow(true);
              }
            }}
            className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            {tr('survey.continueAnyway')}
          </button>
        </div>
      )}

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-slate-700 hover:bg-white"
            aria-label="Close image"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Option photo"
            className="max-h-[85vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Honeypot anti-spam field */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        className="hidden"
        aria-hidden="true"
      />

      {sectionErrors.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 space-y-1">
          {sectionErrors.map((msg, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <RichText
                as="span"
                html={sectionErrorsHtml[i] || ''}
                text={msg}
                resolveToken={resolveRenderToken}
              />
            </div>
          ))}
        </div>
      )}

      {submitError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {submitError}
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        {showBackButton ? (
          <button
            type="button"
            onClick={() => {
              if (loopEnabled && safeLoopIdx > 0) {
                setFieldErrors({});
                setFieldErrorsHtml({});
                setFieldWarnings({});
                setFieldWarningsHtml({});
                setLoopIdx(safeLoopIdx - 1);
              } else {
                const prev = findNextVisibleSectionIdx(sectionIdx, -1, answers, effectiveEnv);
                if (prev !== -1) {
                  setSectionIdx(prev);
                  setLoopIdx(0);
                }
              }
              setSoftWarningsAck(false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            disabled={sectionIdx === 0 && !(loopEnabled && safeLoopIdx > 0)}
            className="sv-btn sv-btn-back inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            {renderSystemLabel(
              'back',
              templateModel?.layout.backLabel?.trim() || tr('common.previous')
            )}
          </button>
        ) : (
          <span />
        )}

        {!showNextOverride ? (
          <span />
        ) : showNextButton ? (
          templateShowNext ? (
            <button
              type="button"
              onClick={() => {
                void handleNext(false);
              }}
              className="sv-btn sv-btn-next inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
            >
              {renderSystemLabel(
                'next',
                templateModel?.layout.nextLabel?.trim() || tr('common.next')
              )}
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <span />
          )
        ) : (
          <button
            type="submit"
            disabled={submitting}
            className="sv-btn sv-btn-next rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting
              ? renderSystemLabel('submitting', tr('survey.submitting'))
              : renderSystemLabel(
                  'submit',
                  templateModel?.layout.submitLabel?.trim() || tr('survey.submit')
                )}
          </button>
        )}
      </div>
      {templateModel?.layout.showFooter && (
        <div className="sv-footer text-xs text-slate-500">
          {templateModel.layout.footerText}
        </div>
      )}
    </form>
    </>
  );
}

function OptionImage({
  url,
  alt,
  className,
  onOpen,
}: {
  url: string;
  alt: string;
  className?: string;
  onOpen?: (url: string) => void;
}) {
  const [src, setSrc] = useState<string>(() => resolveApiMediaUrl(url));

  useEffect(() => {
    let cancelled = false;
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) {
      setSrc(url);
      return;
    }
    setSrc(resolveApiMediaUrl(url));
    // Prefer the offline-cached copy when available (works without network)
    getCachedMediaDataUrl(url)
      .then((cached) => {
        if (!cancelled && cached) setSrc(cached);
      })
      .catch(() => {
        // ignore cache lookup errors
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <button
      type="button"
      disabled={!onOpen}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (onOpen) onOpen(src);
      }}
      className={`block ${onOpen ? 'cursor-zoom-in' : 'cursor-default'}`}
      title={onOpen ? 'View larger' : undefined}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className={className}
        onError={() => {
          if (src !== resolveApiMediaUrl(url)) setSrc(resolveApiMediaUrl(url));
        }}
      />
    </button>
  );
}

function QuestionInput({
  q,
  val,
  onChange,
  seed,
  control,
  previewMode,
  slug,
  accessCode,
  lang,
  onOpenImage,
  optionOrder,
  columnOrder,
  resolveToken,
}: {
  q: QuestionDef;
  val: unknown;
  onChange: (val: unknown) => void;
  seed: number;
  control: ScriptControlResult;
  previewMode: boolean;
  slug?: string;
  accessCode?: string;
  lang: LanguageCode;
  onOpenImage: (url: string) => void;
  optionOrder?: string[];
  columnOrder?: string[];
  resolveToken?: (token: string) => string;
}) {
  const tr = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const inputCls =
    'sv-input w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500';

  const specialList = q.specialAnswers || [];
  const specialSelected =
    val && typeof val === 'object' && !Array.isArray(val) && typeof (val as Record<string, unknown>).special === 'string'
      ? String((val as Record<string, unknown>).special)
      : null;
  const specialUi =
    specialList.length > 0 ? (
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-slate-500">Special answer:</span>
        {specialList.map((sa) => (
          <button
            key={sa.id}
            type="button"
            onClick={() => onChange(specialSelected === sa.code ? '' : { special: sa.code })}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
              specialSelected === sa.code
                ? 'border-amber-500 bg-amber-100 text-amber-800'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <RichText
              as="span"
              inline
              html={sa.labelHtml}
              text={sa.label}
              resolveToken={resolveToken}
            />
          </button>
        ))}
      </div>
    ) : null;

  switch (q.type) {
    case 'SHORT_TEXT':
      return (
        <div>
          {specialUi}
          <input
            type="text"
            disabled={Boolean(specialSelected)}
            value={specialSelected ? '' : typeof val === 'string' ? val : ''}
            placeholder={q.placeholder || tr('survey.yourAnswer')}
            onChange={(e) => onChange(e.target.value)}
            className={`${inputCls} ${specialSelected ? 'cursor-not-allowed bg-slate-100 opacity-60' : ''}`}
          />
        </div>
      );

    case 'LONG_TEXT':
      return (
        <div>
          {specialUi}
          <textarea
            rows={4}
            disabled={Boolean(specialSelected)}
            value={specialSelected ? '' : typeof val === 'string' ? val : ''}
            placeholder={q.placeholder || tr('survey.detailedAnswer')}
            onChange={(e) => onChange(e.target.value)}
            className={`${inputCls} ${specialSelected ? 'cursor-not-allowed bg-slate-100 opacity-60' : ''}`}
          />
        </div>
      );

    case 'NUMBER':
      return (
        <div>
          {specialUi}
          <input
            type="number"
            step="any"
            disabled={Boolean(specialSelected)}
            value={specialSelected ? '' : val !== undefined && val !== null ? String(val) : ''}
            placeholder={q.placeholder || '0'}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            className={`${inputCls} ${specialSelected ? 'cursor-not-allowed bg-slate-100 opacity-60' : ''}`}
          />
        </div>
      );

    case 'DATE': {
      const mode = q.dateMode || 'date';
      const inputType = mode === 'time' ? 'time' : mode === 'datetime' ? 'datetime-local' : 'date';
      const rawStr = typeof val === 'string' ? val : '';
      const inputValue =
        mode === 'datetime' && rawStr.length > 16 ? rawStr.slice(0, 16) : rawStr;
      return (
        <input
          type={inputType}
          value={inputValue}
          min={q.dateMin && mode !== 'time' ? q.dateMin : undefined}
          max={q.dateMax && mode !== 'time' ? q.dateMax : undefined}
          minLength={undefined}
          onChange={(e) => onChange(e.target.value)}
          className={inputCls}
        />
      );
    }

    case 'GPS':
      return (
        <GpsMapInput
          value={val}
          onChange={(v) => onChange(v)}
          mode={q.gpsMode || 'auto'}
          defaultLat={q.gpsDefaultLat}
          defaultLng={q.gpsDefaultLng}
          zoom={q.gpsZoom}
          accuracyLimit={q.gpsAccuracyLimit}
          requireAccuracy={q.gpsRequireAccuracy}
        />
      );

    case 'PHOTO_HEATMAP':
      return (
        <PhotoHeatmapInput
          imageUrl={q.heatmapImageUrl}
          value={val}
          onChange={(v) => onChange(v)}
          zones={q.heatmapZones}
          maxPoints={q.heatmapMaxPoints}
          minPoints={q.heatmapMinPoints}
        />
      );

    case 'YES_NO':
      return (
        <div className="flex gap-3">
          {(['YES', 'NO'] as const).map((opt) => {
            const optImg = opt === 'YES' ? q.yesImageUrl : q.noImageUrl;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => onChange(opt)}
                className={`flex flex-1 flex-col items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition ${
                  val === opt
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {optImg && (
                  <OptionImage
                    url={optImg}
                    alt={opt === 'YES' ? tr('common.yes') : tr('common.no')}
                    className="h-24 w-full max-w-[160px] rounded-md object-cover"
                    onOpen={onOpenImage}
                  />
                )}
                <span>{opt === 'YES' ? tr('common.yes') : tr('common.no')}</span>
              </button>
            );
          })}
        </div>
      );

    case 'RATING': {
      const min = q.validation?.min ?? 1;
      const max = q.validation?.max ?? 5;
      const scores = Array.from({ length: Math.max(1, max - min + 1) }, (_, i) => min + i);
      return (
        <div className="flex flex-wrap gap-2">
          {scores.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              className={`h-10 w-10 rounded-lg border text-sm font-semibold transition ${
                val === n
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      );
    }

    case 'DROPDOWN': {
      const opts = getOrderedOptions(q.options || [], q.randomizeOptions, seed, control.hiddenOptionIds, optionOrder);
      const valObj = typeof val === 'object' && val !== null ? (val as Record<string, unknown>) : null;
      const selected = valObj ? String(valObj.value ?? '') : String(val ?? '');
      const otherText = valObj ? String(valObj.otherText ?? '') : '';
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};
      const selectedOpt = opts.find((o) => o.id === selected);

      return (
        <div className="space-y-2">
          <select
            value={selected}
            onChange={(e) => {
              const v = e.target.value;
              const opt = opts.find((o) => o.id === v);
              if (v === '__OTHER__') {
                onChange({ value: '__OTHER__', otherText: '' });
              } else if (opt?.allowSpecify) {
                onChange({ value: v, specifyTexts: { [v]: specifyTexts[v] || '' } });
              } else {
                onChange(v);
              }
            }}
            className={inputCls}
          >
            <option value="">{tr('survey.selectOption')}</option>
            {opts.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
            {q.allowOther && <option value="__OTHER__">{tr('survey.otherOption')}</option>}
          </select>
          {selected === '__OTHER__' && (
            <input
              type="text"
              value={otherText}
              placeholder={tr('survey.specifyPlaceholder')}
              onChange={(e) => onChange({ value: '__OTHER__', otherText: e.target.value })}
              className={inputCls}
            />
          )}
          {selectedOpt?.allowSpecify && (
            <input
              type="text"
              value={specifyTexts[selectedOpt.id] || ''}
              placeholder={selectedOpt.specifyPlaceholder || `Specify ${selectedOpt.label}...`}
              onChange={(e) =>
                onChange({
                  value: selectedOpt.id,
                  specifyTexts: { ...specifyTexts, [selectedOpt.id]: e.target.value },
                })
              }
              className={inputCls}
            />
          )}
          {selectedOpt?.imageUrl && (
            <OptionImage
              url={selectedOpt.imageUrl}
              alt={selectedOpt.label}
              className="max-h-48 rounded-lg border border-slate-200 object-contain"
              onOpen={onOpenImage}
            />
          )}
        </div>
      );
    }

    case 'SINGLE_CHOICE': {
      const opts = getOrderedOptions(q.options || [], q.randomizeOptions, seed, control.hiddenOptionIds, optionOrder);
      const valObj = typeof val === 'object' && val !== null ? (val as Record<string, unknown>) : null;
      const selected = valObj ? String(valObj.value ?? '') : String(val ?? '');
      const otherText = valObj ? String(valObj.otherText ?? '') : '';
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};

      return (
        <div className="sv-options space-y-2">
          {opts.map((o) => {
            const isChecked = selected === o.id;
            return (
              <div
                key={o.id}
                className="sv-option space-y-2 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50"
              >
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="radio"
                    name={q.stableId}
                    checked={isChecked}
                    onChange={() => {
                      if (o.allowSpecify) {
                        onChange({ value: o.id, specifyTexts: { [o.id]: specifyTexts[o.id] || '' } });
                      } else {
                        onChange(o.id);
                      }
                    }}
                    className="h-4 w-4 text-indigo-600"
                  />
                  <RichText
                    as="span"
                    inline
                    html={o.labelHtml}
                    text={o.label}
                    resolveToken={resolveToken}
                    className="text-sm text-slate-800"
                  />
                </label>
                {o.imageUrl && (
                  <OptionImage
                    url={o.imageUrl}
                    alt={o.label}
                    className="max-h-44 rounded-md border border-slate-200 object-contain"
                    onOpen={onOpenImage}
                  />
                )}
                {isChecked && o.allowSpecify && (
                  <input
                    type="text"
                    value={specifyTexts[o.id] || ''}
                    placeholder={o.specifyPlaceholder || 'Please specify...'}
                    onChange={(e) =>
                      onChange({
                        value: o.id,
                        specifyTexts: { ...specifyTexts, [o.id]: e.target.value },
                      })
                    }
                    className={inputCls}
                  />
                )}
              </div>
            );
          })}
          {q.allowOther && (
            <div className="sv-option space-y-2 rounded-lg border border-slate-200 px-3 py-2.5">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="radio"
                  name={q.stableId}
                  checked={selected === '__OTHER__'}
                  onChange={() => onChange({ value: '__OTHER__', otherText })}
                  className="h-4 w-4 text-indigo-600"
                />
                <span className="text-sm text-slate-800">{tr('survey.otherOption')}</span>
              </label>
              {selected === '__OTHER__' && (
                <input
                  type="text"
                  value={otherText}
                  placeholder={tr('survey.specifyPlaceholder')}
                  onChange={(e) => onChange({ value: '__OTHER__', otherText: e.target.value })}
                  className={inputCls}
                />
              )}
            </div>
          )}
        </div>
      );
    }

    case 'MULTIPLE_CHOICE': {
      const opts = getOrderedOptions(q.options || [], q.randomizeOptions, seed, control.hiddenOptionIds, optionOrder);
      const valObj =
        typeof val === 'object' && val !== null && !Array.isArray(val)
          ? (val as {
              value?: string[];
              otherText?: string;
              specifyTexts?: Record<string, string>;
            })
          : null;
      const selectedArr = valObj ? valObj.value ?? [] : Array.isArray(val) ? (val as string[]) : [];
      const otherText = valObj?.otherText ?? '';
      const specifyTexts = valObj?.specifyTexts ?? {};

      const exclusiveIds = new Set(opts.filter((o) => o.isExclusive).map((o) => o.id));

      const emitMulti = (
        nextArr: string[],
        nextOther: string,
        nextSpec: Record<string, string>
      ) => {
        // Keep only specify texts that belong to currently selected options so
        // clearing a selection (or an exclusive option) discards stale text.
        const cleanSpec: Record<string, string> = {};
        let hasSpec = false;
        for (const id of nextArr) {
          const opt = opts.find((o) => o.id === id);
          if (opt?.allowSpecify) {
            hasSpec = true;
            cleanSpec[id] = nextSpec[id] ?? '';
          }
        }
        if (nextArr.includes('__OTHER__') || hasSpec) {
          onChange({
            value: nextArr,
            ...(nextArr.includes('__OTHER__') ? { otherText: nextOther } : {}),
            ...(hasSpec ? { specifyTexts: cleanSpec } : {}),
          });
        } else {
          onChange(nextArr);
        }
      };

      const toggleOption = (id: string) => {
        const exists = selectedArr.includes(id);
        let nextArr: string[];
        if (exists) {
          nextArr = selectedArr.filter((x) => x !== id);
        } else if (exclusiveIds.has(id)) {
          // Exclusive option clears all other options
          nextArr = [id];
        } else {
          // Non-exclusive option clears any selected exclusive options
          nextArr = [...selectedArr.filter((x) => !exclusiveIds.has(x)), id];
        }
        emitMulti(nextArr, otherText, specifyTexts);
      };

      return (
        <div className="sv-options space-y-2">
          {opts.map((o) => {
            const isChecked = selectedArr.includes(o.id);
            return (
              <div
                key={o.id}
                className="sv-option space-y-2 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50"
              >
                <label className="flex cursor-pointer items-center justify-between gap-2.5">
                  <span className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleOption(o.id)}
                      className="h-4 w-4 rounded text-indigo-600"
                    />
                    <RichText
                      as="span"
                      inline
                      html={o.labelHtml}
                      text={o.label}
                      resolveToken={resolveToken}
                      className="text-sm text-slate-800"
                    />
                  </span>
                  {o.isExclusive && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                      Exclusive
                    </span>
                  )}
                </label>
                {o.imageUrl && (
                  <OptionImage
                    url={o.imageUrl}
                    alt={o.label}
                    className="max-h-44 rounded-md border border-slate-200 object-contain"
                    onOpen={onOpenImage}
                  />
                )}
                {isChecked && o.allowSpecify && (
                  <input
                    type="text"
                    value={specifyTexts[o.id] || ''}
                    placeholder={o.specifyPlaceholder || 'Please specify...'}
                    onChange={(e) =>
                      emitMulti(selectedArr, otherText, {
                        ...specifyTexts,
                        [o.id]: e.target.value,
                      })
                    }
                    className={inputCls}
                  />
                )}
              </div>
            );
          })}
          {q.allowOther && (
            <div className="sv-option space-y-2 rounded-lg border border-slate-200 px-3 py-2.5">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={selectedArr.includes('__OTHER__')}
                  onChange={() => toggleOption('__OTHER__')}
                  className="h-4 w-4 rounded text-indigo-600"
                />
                <span className="text-sm text-slate-800">{tr('survey.otherOption')}</span>
              </label>
              {selectedArr.includes('__OTHER__') && (
                <input
                  type="text"
                  value={otherText}
                  placeholder={tr('survey.specifyPlaceholder')}
                  onChange={(e) => emitMulti(selectedArr, e.target.value, specifyTexts)}
                  className={inputCls}
                />
              )}
            </div>
          )}
        </div>
      );
    }

    case 'GRID_SINGLE':
    case 'GRID_MULTI': {
      const isMulti = q.type === 'GRID_MULTI';
      const rows = (q.gridRows || []).filter((r) => !control.hiddenRowIds.has(r.id));
      const cols = applyIdOrder(
        (q.gridColumns || []).filter((c) => !control.hiddenColumnIds.has(c.id)),
        columnOrder
      );
      const exclusiveColIds = new Set(cols.filter((c) => c.isExclusive).map((c) => c.id));

      const valObj =
        typeof val === 'object' && val !== null && !Array.isArray(val)
          ? (val as { values?: Record<string, string | string[]>; specifyTexts?: Record<string, string> })
          : null;
      const gridValues = valObj?.values || {};
      const specifyTexts = valObj?.specifyTexts || {};

      const setGrid = (
        nextValues: Record<string, string | string[]>,
        nextSpec: Record<string, string>
      ) => {
        // Grid specify texts are keyed "<rowId>:<columnId>"; discard entries for
        // cells that are no longer selected (cleared/exclusive rows).
        const activeCells = new Set<string>();
        for (const [rid, raw] of Object.entries(nextValues)) {
          const ids = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
          for (const cid of ids) activeCells.add(`${rid}:${cid}`);
        }
        const cleanSpec: Record<string, string> = {};
        for (const [key, text] of Object.entries(nextSpec)) {
          if (activeCells.has(key)) cleanSpec[key] = text;
        }
        onChange(
          Object.keys(cleanSpec).length > 0
            ? { values: nextValues, specifyTexts: cleanSpec }
            : { values: nextValues }
        );
      };

      return (
        <div className="sv-grid overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[460px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Item</th>
                {cols.map((c) => (
                  <th key={c.id} className="px-3 py-2.5 text-center">
                    {c.imageUrl && (
                      <OptionImage
                        url={c.imageUrl}
                        alt={c.label}
                        className="mx-auto mb-1 max-h-24 rounded border border-slate-200 object-contain"
                        onOpen={onOpenImage}
                      />
                    )}
                    <RichText
                      as="span"
                      inline
                      html={c.labelHtml}
                      text={c.label}
                      resolveToken={resolveToken}
                    />
                    {c.isExclusive && (
                      <div className="text-[10px] font-normal text-slate-400">(Exclusive)</div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const rowVal = gridValues[r.id];
                const selectedCols = isMulti
                  ? Array.isArray(rowVal)
                    ? rowVal
                    : []
                  : rowVal
                    ? [String(rowVal)]
                    : [];

                const specifyColsSelected = cols.filter(
                  (c) => c.allowSpecify && selectedCols.includes(c.id)
                );

                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 font-medium text-slate-800">
                      <RichText
                        as="div"
                        inline
                        html={r.labelHtml}
                        text={r.label}
                        resolveToken={resolveToken}
                      />
                      {r.imageUrl && (
                        <OptionImage
                          url={r.imageUrl}
                          alt={r.label}
                          className="mt-1.5 max-h-28 rounded border border-slate-200 object-contain"
                          onOpen={onOpenImage}
                        />
                      )}
                      {specifyColsSelected.map((c) => {
                        const key = `${r.id}:${c.id}`;
                        return (
                          <input
                            key={key}
                            type="text"
                            value={specifyTexts[key] || ''}
                            placeholder={c.specifyPlaceholder || `Specify ${c.label}...`}
                            onChange={(e) =>
                              setGrid(gridValues, { ...specifyTexts, [key]: e.target.value })
                            }
                            className="mt-1.5 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        );
                      })}
                    </td>
                    {cols.map((c) => {
                      const checked = selectedCols.includes(c.id);
                      return (
                        <td key={c.id} className="px-3 py-3 text-center">
                          <input
                            type={isMulti ? 'checkbox' : 'radio'}
                            name={isMulti ? undefined : `${q.stableId}_${r.id}`}
                            checked={checked}
                            onChange={() => {
                              if (!isMulti) {
                                setGrid({ ...gridValues, [r.id]: c.id }, specifyTexts);
                              } else {
                                let nextRow: string[];
                                if (checked) {
                                  nextRow = selectedCols.filter((x) => x !== c.id);
                                } else if (exclusiveColIds.has(c.id)) {
                                  nextRow = [c.id];
                                } else {
                                  nextRow = [
                                    ...selectedCols.filter((x) => !exclusiveColIds.has(x)),
                                    c.id,
                                  ];
                                }
                                setGrid({ ...gridValues, [r.id]: nextRow }, specifyTexts);
                              }
                            }}
                            className={`h-4 w-4 text-indigo-600 ${isMulti ? 'rounded' : ''}`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    case 'FILE_UPLOAD': {
      const files = Array.isArray(val) ? (val as UploadedFileRef[]) : [];
      const maxFiles = q.validation?.maxFiles ?? 3;
      const maxMb = q.validation?.maxFileSizeMb ?? 25;
      const acceptAttr = getAcceptAttribute(q.validation?.acceptTypes);

      const handleFilesSelected = async (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;
        setUploadError(null);

        const remaining = Math.max(0, maxFiles - files.length);
        const toUpload = Array.from(fileList).slice(0, remaining);
        if (toUpload.length === 0) {
          setUploadError(`Maximum ${maxFiles} file(s) allowed.`);
          return;
        }

        setUploading(true);
        try {
          const uploaded: UploadedFileRef[] = [];
          for (const file of toUpload) {
            if (file.size > maxMb * 1024 * 1024) {
              throw new Error(`"${file.name}" exceeds max file size (${maxMb} MB).`);
            }
            if (previewMode || !slug) {
              uploaded.push({
                fileId: `preview_${Math.random().toString(36).slice(2, 9)}`,
                originalName: file.name,
                mimeType: file.type || 'application/octet-stream',
                sizeBytes: file.size,
                url: URL.createObjectURL(file),
              });
            } else {
              const res = await fetch(`${API_BASE}/public/surveys/${slug}/upload`, {
                method: 'POST',
                headers: {
                  'Content-Type': file.type || 'application/octet-stream',
                  'X-File-Name': encodeURIComponent(file.name),
                  'X-Question-Stable-Id': q.stableId,
                  ...(accessCode ? { 'x-survey-access-code': accessCode } : {}),
                },
                body: file,
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                throw new Error(data.error || `Upload failed (${res.status})`);
              }
              uploaded.push(data as UploadedFileRef);
            }
          }
          onChange([...files, ...uploaded]);
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : 'Upload failed.');
        } finally {
          setUploading(false);
        }
      };

      const resolveMediaSrc = (url: string) => {
        if (url.startsWith('blob:') || url.startsWith('http')) return url;
        const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
        return `${origin}${url}`;
      };

      return (
        <div className="space-y-3">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center hover:border-indigo-400 hover:bg-indigo-50/40">
            <Upload className="mb-2 h-6 w-6 text-indigo-600" />
            <span className="text-sm font-medium text-slate-700">
              {uploading ? tr('survey.uploading') : tr('survey.uploadPrompt')}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              {tr('survey.uploadHint', { maxFiles, maxMb })}
            </span>
            <input
              type="file"
              accept={acceptAttr}
              multiple={maxFiles > 1}
              disabled={uploading || files.length >= maxFiles}
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>

          {uploadError && <p className="text-xs font-medium text-rose-600">{uploadError}</p>}

          {files.length > 0 && (
            <div className="space-y-2">
              {files.map((f) => {
                const src = resolveMediaSrc(f.url);
                return (
                  <div
                    key={f.fileId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                  >
                    <div className="flex items-center gap-3 overflow-hidden">
                      {f.mimeType.startsWith('image/') ? (
                        <img
                          src={src}
                          alt={f.originalName}
                          className="h-12 w-12 rounded object-cover"
                        />
                      ) : f.mimeType.startsWith('video/') ? (
                        <video src={src} className="h-12 w-16 rounded object-cover" controls />
                      ) : (
                        <FileText className="h-8 w-8 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-slate-800">
                          {f.originalName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {(f.sizeBytes / 1024).toFixed(1)} KB · {f.mimeType}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChange(files.filter((x) => x.fileId !== f.fileId))}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Remove file"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    default:
      return null;
  }
}
