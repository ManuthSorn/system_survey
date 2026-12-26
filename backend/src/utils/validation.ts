import { z } from 'zod';
import {
  QuestionCondition,
  QuestionDef,
  QuestionnaireDefinition,
  ScriptLibraryContext,
  ValidationSeverity,
} from '../types/survey';
import {
  buildLoopEnv,
  evaluateConditionGroup,
  evaluateControlScript,
  evaluateSectionScript,
  evaluateSectionState,
  evaluateValidationRules,
  evaluateValidationScript,
  flattenQuestions,
  getAnswerForIteration,
  resolveLoopItems,
  ScriptControlResult,
  wrapLoopAnswers,
} from './surveyScript';

export const ValidationRuleSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(150).optional(),
  severity: z.enum(['HARD', 'SOFT']).default('HARD'),
  script: z.string().max(20000),
  message: z.string().max(1000).default(''),
  messageHtml: z.string().max(700000).optional(),
  messageTranslations: z.record(z.string().max(1000)).optional(),
  messageTranslationsHtml: z.record(z.string().max(700000)).optional(),
});

export const QuestionOptionSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(300),
  labelHtml: z.string().max(700000).optional(),
  code: z.number().int().min(0).max(99999),
  points: z.number().min(-10000).max(10000).nullable().optional(),
  allowSpecify: z.boolean().optional().default(false),
  specifyPlaceholder: z.string().max(200).optional().default(''),
  isExclusive: z.boolean().optional().default(false),
  imageUrl: z.string().max(700000).nullable().optional(),
  imageName: z.string().max(255).nullable().optional(),
  translations: z.record(z.string().max(300)).optional(),
  translationsHtml: z.record(z.string().max(700000)).optional(),
});

export const QuestionScoringSchema = z
  .object({
    points: z.number().min(-10000).max(10000).nullable().optional(),
    correctAnswer: z.string().max(300).nullable().optional(),
    yesPoints: z.number().min(-10000).max(10000).nullable().optional(),
    noPoints: z.number().min(-10000).max(10000).nullable().optional(),
  })
  .optional();

export const SurveyScoringSchema = z
  .object({
    enabled: z.boolean().default(false),
    passingScore: z.number().min(0).max(100000).nullable().optional(),
    showScoreOnComplete: z.boolean().optional().default(true),
    passMessage: z.string().max(500).optional(),
    failMessage: z.string().max(500).optional(),
    passMessageHtml: z.string().max(700000).optional(),
    failMessageHtml: z.string().max(700000).optional(),
  })
  .optional();

export const QuestionValidationSchema = z
  .object({
    min: z.number().nullable().optional(),
    max: z.number().nullable().optional(),
    minLength: z.number().int().min(0).nullable().optional(),
    maxLength: z.number().int().min(1).nullable().optional(),
    pattern: z.string().max(300).nullable().optional(),
    customScript: z.string().max(20000).nullable().optional(),
    customErrorMessage: z.string().max(500).nullable().optional(),
    customErrorMessageHtml: z.string().max(700000).nullable().optional(),
    customErrorSeverity: z.enum(['HARD', 'SOFT']).optional(),
    customErrorTranslations: z.record(z.string().max(500)).optional(),
    customErrorTranslationsHtml: z.record(z.string().max(700000)).optional(),
    rules: z.array(ValidationRuleSchema).optional(),
    acceptTypes: z.array(z.enum(['image', 'video', 'audio', 'document'])).optional(),
    maxFileSizeMb: z.number().min(1).max(200).nullable().optional(),
    maxFiles: z.number().int().min(1).max(10).nullable().optional(),
  })
  .optional();

export const ConditionOperatorSchema = z.enum([
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'greater_than',
  'less_than',
  'greater_or_equal',
  'less_or_equal',
  'is_empty',
  'is_not_empty',
]);

export const QuestionConditionSchema = z
  .object({
    questionStableId: z.string().min(1),
    operator: ConditionOperatorSchema,
    value: z.string(),
  })
  .nullable()
  .optional();

export const ConditionGroupSchema = z
  .object({
    rules: z.array(
      z.object({
        id: z.string().min(1).max(100),
        questionStableId: z.string().max(100),
        operator: ConditionOperatorSchema,
        value: z.string(),
        connector: z.enum(['AND', 'OR']).optional(),
      })
    ),
  })
  .nullable()
  .optional();

export const SpecialAnswerSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(200),
  labelHtml: z.string().max(700000).optional(),
  code: z.string().min(1).max(40),
  translations: z.record(z.string().max(200)).optional(),
  translationsHtml: z.record(z.string().max(700000)).optional(),
});

export const HeatmapZoneSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(200),
  code: z.number().int().min(0).max(99999).optional(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
  isExclusive: z.boolean().optional(),
});

export const LoopConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    source: z.enum(['fixed', 'question', 'maOptions', 'code']).default('fixed'),
    fixedCount: z.number().int().min(0).max(500).nullable().optional(),
    questionStableId: z.string().max(100).nullable().optional(),
    code: z.string().max(20000).nullable().optional(),
    maxIterations: z.number().int().min(1).max(500).nullable().optional(),
  })
  .nullable()
  .optional();

export const QuestionSchema = z.object({
  stableId: z.string().min(1).max(100),
  code: z.string().min(1).max(50),
  type: z.enum([
    'SHORT_TEXT',
    'LONG_TEXT',
    'NUMBER',
    'SINGLE_CHOICE',
    'MULTIPLE_CHOICE',
    'DROPDOWN',
    'YES_NO',
    'RATING',
    'DATE',
    'GRID_SINGLE',
    'GRID_MULTI',
    'FILE_UPLOAD',
    'GPS',
    'PHOTO_HEATMAP',
    'NOTE',
  ]),
  label: z.string().min(1).max(1000),
  labelHtml: z.string().max(700000).optional(),
  helpText: z.string().max(1000).optional().default(''),
  helpTextHtml: z.string().max(700000).optional(),
  placeholder: z.string().max(300).optional().default(''),
  required: z.boolean().default(false),
  hidden: z.boolean().optional().default(false),
  allowOther: z.boolean().optional().default(false),
  randomizeOptions: z.boolean().optional().default(false),
  options: z.array(QuestionOptionSchema).optional().default([]),
  gridRows: z.array(QuestionOptionSchema).optional().default([]),
  gridColumns: z.array(QuestionOptionSchema).optional().default([]),
  yesImageUrl: z.string().max(700000).nullable().optional(),
  noImageUrl: z.string().max(700000).nullable().optional(),
  validation: QuestionValidationSchema,
  condition: QuestionConditionSchema,
  conditionMode: z.enum(['simple', 'code']).optional(),
  conditionGroup: ConditionGroupSchema,
  controlScript: z.string().max(20000).nullable().optional(),
  scoring: QuestionScoringSchema,
  specialAnswers: z.array(SpecialAnswerSchema).max(30).optional(),
  dateMode: z.enum(['date', 'time', 'datetime']).optional(),
  dateMin: z.string().max(40).nullable().optional(),
  dateMax: z.string().max(40).nullable().optional(),
  dateDefault: z.enum(['none', 'today', 'now']).optional(),
  gpsMode: z.enum(['auto', 'manual']).optional(),
  gpsAccuracyLimit: z.number().min(0).max(1000000).nullable().optional(),
  gpsRequireAccuracy: z.boolean().optional(),
  gpsDefaultLat: z.number().min(-90).max(90).nullable().optional(),
  gpsDefaultLng: z.number().min(-180).max(180).nullable().optional(),
  gpsZoom: z.number().min(1).max(20).nullable().optional(),
  heatmapImageUrl: z.string().max(2000000).nullable().optional(),
  heatmapImageName: z.string().max(255).nullable().optional(),
  heatmapZones: z.array(HeatmapZoneSchema).max(60).optional(),
  heatmapMaxPoints: z.number().int().min(1).max(50).nullable().optional(),
  heatmapMinPoints: z.number().int().min(0).max(50).nullable().optional(),
  translations: z
    .record(
      z.object({
        label: z.string().max(1000).optional(),
        labelHtml: z.string().max(700000).optional(),
        helpText: z.string().max(1000).optional(),
        helpTextHtml: z.string().max(700000).optional(),
        placeholder: z.string().max(300).optional(),
      })
    )
    .optional(),
});

export const SectionSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(200),
  titleHtml: z.string().max(700000).optional(),
  description: z.string().max(1000).optional().default(''),
  descriptionHtml: z.string().max(700000).optional(),
  parentId: z.string().max(100).nullable().optional(),
  questions: z.array(QuestionSchema),
  startScript: z.string().max(20000).nullable().optional(),
  endScript: z.string().max(20000).nullable().optional(),
  validationScript: z.string().max(20000).nullable().optional(),
  validationRules: z.array(ValidationRuleSchema).optional(),
  condition: QuestionConditionSchema,
  conditionMode: z.enum(['simple', 'code']).optional(),
  conditionGroup: ConditionGroupSchema,
  visibilityScript: z.string().max(20000).nullable().optional(),
  loop: LoopConfigSchema,
  translations: z
    .record(
      z.object({
        title: z.string().max(200).optional(),
        titleHtml: z.string().max(700000).optional(),
        description: z.string().max(1000).optional(),
        descriptionHtml: z.string().max(700000).optional(),
      })
    )
    .optional(),
});

export const RichTextOverrideSchema = z.object({
  text: z.string().max(2000).optional(),
  html: z.string().max(700000).optional(),
  translations: z.record(z.string().max(2000)).optional(),
  translationsHtml: z.record(z.string().max(700000)).optional(),
});

export const QuestionnaireDefinitionSchema = z.object({
  defaultLanguage: z.string().max(20).optional(),
  supportedLanguages: z.array(z.string().max(20)).optional(),
  titleHtml: z.string().max(700000).optional(),
  descriptionHtml: z.string().max(700000).optional(),
  thankYouHtml: z.string().max(700000).optional(),
  titleTranslations: z.record(z.string().max(200)).optional(),
  descriptionTranslations: z.record(z.string().max(1000)).optional(),
  thankYouTranslations: z.record(z.string().max(1000)).optional(),
  titleTranslationsHtml: z.record(z.string().max(700000)).optional(),
  descriptionTranslationsHtml: z.record(z.string().max(700000)).optional(),
  thankYouTranslationsHtml: z.record(z.string().max(700000)).optional(),
  systemText: z.record(z.string(), RichTextOverrideSchema).optional(),
  scoring: SurveyScoringSchema,
  sections: z.array(SectionSchema).min(1),
});

export function evaluateCondition(
  condition: QuestionCondition | null | undefined,
  answers: Record<string, unknown>
): boolean {
  return evaluateConditionGroup(null, condition, answers);
}

export interface NormalizedAnswer {
  questionStableId: string;
  valueJson: unknown;
  textValue: string | null;
  numericValue: number | null;
}

export interface SoftValidationWarning {
  key: string;
  message: string;
  severity: ValidationSeverity;
}

export interface SubmissionValidationResult {
  errors: Record<string, string>;
  softWarnings: SoftValidationWarning[];
  normalized: NormalizedAnswer[];
  terminated: { reason: string; message?: string } | null;
  hiddenQuestionIds: string[];
}

export interface SubmissionValidationOptions {
  library?: ScriptLibraryContext;
  language?: string;
  /** Collect hidden/not-asked questions as "not applicable" entries (default true). */
  includeNotApplicable?: boolean;
}

function getSpecialAnswer(q: QuestionDef, rawVal: unknown): { code: string; label: string } | null {
  if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) return null;
  const obj = rawVal as Record<string, unknown>;
  if (typeof obj.special !== 'string' || !obj.special) return null;
  const list = q.specialAnswers || [];
  const matched = list.find((a) => a.code === obj.special || a.id === obj.special);
  if (!matched) return null;
  return { code: matched.code, label: matched.label };
}

/** Empty control result used when normalizing an edited answer outside the interview flow. */
function emptyControlResult(): ScriptControlResult {
  return {
    visible: true,
    hiddenOptionIds: new Set<string>(),
    hiddenRowIds: new Set<string>(),
    hiddenColumnIds: new Set<string>(),
    flow: null,
    buttonOverrides: {},
  };
}

/**
 * Normalize/validate a value for data-cleaning edits. Required is ignored because a
 * data cleaner is allowed to clear an answer, and option visibility filters are ignored
 * so any configured answer can be selected.
 */
export function normalizeAnswerForEdit(
  q: QuestionDef,
  rawVal: unknown
): { error?: string; normalized?: NormalizedAnswer; isEmpty?: boolean } {
  if (isEmptyAnswer(q, rawVal)) return { isEmpty: true };
  const res = validateSingleQuestion({ ...q, required: false }, rawVal, emptyControlResult());
  if (res.error) return { error: res.error };
  return { normalized: res.normalized };
}

interface FlowSimulationResult {
  skippedQuestionKeys: Set<string>;
  skippedSectionIds: Set<string>;
  terminated: { reason: string; message?: string } | null;
  stopSectionIdx: number | null;
}

/**
 * Executes section/question scripts once to determine which questions are skipped or
 * not asked because of flow-control calls (skip / skipCurrent / goToEnd / terminate /
 * submit). The regular validation pass then ignores those questions so required
 * questions that were intentionally bypassed do not block the submission.
 */
function simulateSurveyFlow(
  definition: QuestionnaireDefinition,
  rawAnswers: Record<string, unknown>,
  library?: ScriptLibraryContext
): FlowSimulationResult {
  const allQuestions = flattenQuestions(definition);
  const ordered = allQuestions.filter((q) => q.type !== 'NOTE');
  const orderIndex = new Map(ordered.map((q, i) => [q.stableId, i]));
  const sectionIndexByQuestion = new Map<string, number>();
  for (let si = 0; si < definition.sections.length; si++) {
    for (const q of definition.sections[si].questions) sectionIndexByQuestion.set(q.stableId, si);
  }

  const skippedQuestionKeys = new Set<string>();
  const skippedSectionIds = new Set<string>();
  const workingAnswers: Record<string, unknown> = { ...rawAnswers };
  let env: Record<string, unknown> = {};
  let terminated: { reason: string; message?: string } | null = null;
  let stopSectionIdx: number | null = null;

  const markQuestion = (q: QuestionDef, iter0?: number) => {
    if (q.type === 'NOTE') return;
    skippedQuestionKeys.add(iter0 === undefined ? q.stableId : `${q.stableId}#${iter0 + 1}`);
  };
  const isSkipped = (q: QuestionDef, iter0: number) =>
    skippedQuestionKeys.has(q.stableId) || skippedQuestionKeys.has(`${q.stableId}#${iter0 + 1}`);

  const markSections = (fromSectionIdx: number, toSectionIdxExclusive: number) => {
    for (let si = fromSectionIdx; si < toSectionIdxExclusive; si++) {
      const sec = definition.sections[si];
      if (!sec) continue;
      skippedSectionIds.add(sec.id);
      for (const q of sec.questions) markQuestion(q);
    }
  };

  const markRange = (
    fromStableId: string | undefined,
    toStableId: string | undefined,
    iter0: number | undefined,
    abortSections: boolean,
    keepFrom = false
  ) => {
    const fromIdx = fromStableId ? orderIndex.get(fromStableId) : undefined;
    if (fromIdx === undefined) return;
    const targetIdx = toStableId ? orderIndex.get(toStableId) : undefined;
    const endIdx = targetIdx !== undefined && targetIdx > fromIdx ? targetIdx : ordered.length;
    const startIdx = keepFrom ? fromIdx + 1 : fromIdx;
    for (let i = startIdx; i < endIdx; i++) markQuestion(ordered[i], iter0);

    const fromSectionIdx = sectionIndexByQuestion.get(fromStableId!) ?? 0;
    if (toStableId) {
      const toSectionIdx = sectionIndexByQuestion.get(toStableId);
      if (toSectionIdx !== undefined && toSectionIdx > fromSectionIdx) {
        // Sections before the target must not run their scripts or validation.
        markSections(abortSections ? fromSectionIdx : fromSectionIdx + 1, toSectionIdx);
      }
    }
  };

  const firstQuestionOfSection = (sectionIdx: number): QuestionDef | undefined =>
    definition.sections[sectionIdx]?.questions.find((q) => q.type !== 'NOTE');

  const nextQuestionAfterSection = (sectionIdx: number): QuestionDef | undefined => {
    for (let si = sectionIdx + 1; si < definition.sections.length; si++) {
      const q = firstQuestionOfSection(si);
      if (q) return q;
    }
    return undefined;
  };

  const handleFlow = (
    flow: ScriptControlResult['flow'],
    source: 'section-start' | 'question' | 'section-validation' | 'section-end',
    sectionIdx: number,
    question?: QuestionDef,
    iter0?: number
  ) => {
    if (!flow) return;
    const currentQ = question;
    const fromForStop = (): string | undefined => {
      if (source === 'question') return currentQ?.stableId;
      if (source === 'section-start') return firstQuestionOfSection(sectionIdx)?.stableId;
      return nextQuestionAfterSection(sectionIdx)?.stableId;
    };

    if (flow.action === 'terminate') {
      terminated = { reason: flow.reason || 'TERMINATED', message: flow.message };
      if (source === 'section-validation' || source === 'section-end') {
        markSections(sectionIdx + 1, definition.sections.length);
      } else {
        const from = fromForStop();
        // A question-level flow keeps the answer on the question that triggered it.
        if (from) markRange(from, undefined, iter0, false, source === 'question');
        stopSectionIdx = sectionIdx;
      }
      return;
    }

    if (flow.action === 'goToEnd' || flow.action === 'submit') {
      if (source === 'section-validation' || source === 'section-end') {
        markSections(sectionIdx + 1, definition.sections.length);
      } else {
        const from = fromForStop();
        // goToEnd / submit triggered on a question keeps that question's answer and
        // skips only the remaining questions.
        if (from) markRange(from, undefined, iter0, false, source === 'question');
        stopSectionIdx = sectionIdx;
      }
      return;
    }

    if (flow.action === 'skipCurrent') {
      if (currentQ) markQuestion(currentQ, iter0);
      return;
    }

    if (flow.action === 'skip') {
      const target = flow.targetStableId;
      if (source === 'question' && currentQ) {
        if (!target) {
          markQuestion(currentQ, iter0);
          return;
        }
        // skip(target) keeps the current answer and skips the questions in between.
        markRange(currentQ.stableId, target, iter0, false, true);
        return;
      }
      if (source === 'section-start') {
        const from = firstQuestionOfSection(sectionIdx)?.stableId;
        if (from && target) markRange(from, target, iter0, true);
        else if (from) markRange(from, undefined, iter0, false);
        return;
      }
      const from = nextQuestionAfterSection(sectionIdx)?.stableId;
      if (from && target) markRange(from, target, iter0, true);
    }
  };

  for (let sIdx = 0; sIdx < definition.sections.length; sIdx++) {
    if (stopSectionIdx !== null) break;
    const section = definition.sections[sIdx];
    if (skippedSectionIds.has(section.id)) continue;

    const stateRes = evaluateSectionState(section, allQuestions, workingAnswers, env, library);
    if (!stateRes.visible) continue;
    env = stateRes.env;
    Object.assign(workingAnswers, stateRes.updatedAnswers);
    handleFlow(stateRes.flow, 'section-start', sIdx);
    if (stopSectionIdx !== null) break;

    const loopItems = section.loop?.enabled
      ? resolveLoopItems(section.loop, allQuestions, workingAnswers, library, env).items
      : [null];
    const iterationCount = Math.max(1, loopItems.length);
    const isLoop = Boolean(section.loop?.enabled);

    for (let iter0 = 0; iter0 < iterationCount && stopSectionIdx === null; iter0++) {
      const iterEnv = isLoop ? buildLoopEnv(loopItems, iter0, env) : env;
      const iterAnswers: Record<string, unknown> = { ...workingAnswers };
      if (isLoop) {
        for (const q of section.questions) {
          if (q.type === 'NOTE') continue;
          const rawContainer = workingAnswers[q.stableId];
          let perIterVal: unknown;
          if (
            rawContainer &&
            typeof rawContainer === 'object' &&
            !Array.isArray(rawContainer) &&
            '__loop' in (rawContainer as Record<string, unknown>)
          ) {
            perIterVal = ((rawContainer as { __loop?: unknown[] }).__loop || [])[iter0];
          } else if (rawContainer !== undefined && iterationCount === 1) {
            perIterVal = rawContainer;
          }
          if (perIterVal !== undefined) iterAnswers[q.stableId] = perIterVal;
          else delete iterAnswers[q.stableId];
        }
      }

      for (const q of section.questions) {
        if (q.type === 'NOTE' || q.hidden || isSkipped(q, iter0)) continue;
        const forceShown = stateRes.shownQuestionIds.has(q.stableId);
        if (q.conditionMode !== 'code' && !forceShown) {
          if (!evaluateConditionGroup(q.conditionGroup, q.condition, iterAnswers, allQuestions)) continue;
        }
        const control: ScriptControlResult =
          q.conditionMode === 'simple'
            ? emptyControlResult()
            : evaluateControlScript(q, allQuestions, iterAnswers, library, iterEnv);
        if (!control.visible && !forceShown) continue;
        handleFlow(control.flow, 'question', sIdx, q, iter0);
        if (stopSectionIdx !== null) break;
      }
    }
    if (stopSectionIdx !== null) break;

    if (section.validationScript?.trim()) {
      const valRes = evaluateSectionScript(
        section.validationScript,
        section,
        allQuestions,
        workingAnswers,
        env,
        library
      );
      env = valRes.env;
      Object.assign(workingAnswers, valRes.updatedAnswers);
      handleFlow(valRes.flow, 'section-validation', sIdx);
      if (stopSectionIdx !== null) break;
    }

    const endRes = evaluateSectionScript(
      section.endScript,
      section,
      allQuestions,
      workingAnswers,
      env,
      library
    );
    env = endRes.env;
    Object.assign(workingAnswers, endRes.updatedAnswers);
    handleFlow(endRes.flow, 'section-end', sIdx);
  }

  return { skippedQuestionKeys, skippedSectionIds, terminated, stopSectionIdx };
}

export function validateSurveySubmission(
  definition: QuestionnaireDefinition,
  rawAnswers: Record<string, unknown>,
  options?: SubmissionValidationOptions
): SubmissionValidationResult {
  const errors: Record<string, string> = {};
  const softWarnings: SoftValidationWarning[] = [];
  const normalized: NormalizedAnswer[] = [];
  const hiddenQuestionIds: string[] = [];
  const allQuestions = flattenQuestions(definition);
  const workingAnswers: Record<string, unknown> = { ...rawAnswers };
  let env: Record<string, unknown> = {};
  const flowSim = simulateSurveyFlow(definition, rawAnswers, options?.library);
  let terminated = flowSim.terminated;
  const skippedKeys = flowSim.skippedQuestionKeys;
  const skippedSections = flowSim.skippedSectionIds;
  const isSkippedKey = (stableId: string, iter0?: number) =>
    skippedKeys.has(stableId) ||
    (iter0 !== undefined && skippedKeys.has(`${stableId}#${iter0 + 1}`));

  const recordHidden = (q: QuestionDef) => {
    if (!hiddenQuestionIds.includes(q.stableId)) hiddenQuestionIds.push(q.stableId);
  };

  for (let sIdx = 0; sIdx < definition.sections.length; sIdx++) {
    const section = definition.sections[sIdx];
    if (flowSim.stopSectionIdx !== null && sIdx > flowSim.stopSectionIdx) break;
    if (skippedSections.has(section.id)) {
      for (const q of section.questions) {
        if (q.type !== 'NOTE') recordHidden(q);
      }
      continue;
    }

    // Chapter show/hide rule + Start script
    const stateRes = evaluateSectionState(
      section,
      allQuestions,
      workingAnswers,
      env,
      options?.library
    );
    if (!stateRes.visible) {
      // Hidden chapter: all questions inside are not asked (no validation, recorded as not applicable)
      for (const q of section.questions) {
        if (q.type !== 'NOTE') recordHidden(q);
      }
      continue;
    }
    env = stateRes.env;
    Object.assign(workingAnswers, stateRes.updatedAnswers);
    const startRes = stateRes;

    // Resolve chapter loop
    const loopItems = section.loop?.enabled
      ? resolveLoopItems(section.loop, allQuestions, workingAnswers, options?.library, env).items
      : [null];
    const iterationCount = Math.max(1, loopItems.length);
    const isLoop = Boolean(section.loop?.enabled);

    // Results per question per iteration
    const questionNormResults: Record<string, Array<NormalizedAnswer | undefined>> = {};
    const perIterationErrors: string[] = [];

    for (let iter0 = 0; iter0 < iterationCount; iter0++) {
      const iterBaseEnv = isLoop ? buildLoopEnv(loopItems, iter0, env) : env;

      // Build iteration-scoped answers view for looped questions in this section
      const iterAnswers: Record<string, unknown> = { ...workingAnswers };
      if (isLoop) {
        for (const q of section.questions) {
          if (q.type === 'NOTE') continue;
          const rawContainer = workingAnswers[q.stableId];
          let perIterVal: unknown;
          if (
            rawContainer &&
            typeof rawContainer === 'object' &&
            !Array.isArray(rawContainer) &&
            '__loop' in (rawContainer as Record<string, unknown>)
          ) {
            perIterVal = ((rawContainer as { __loop?: unknown[] }).__loop || [])[iter0];
          } else if (rawContainer !== undefined && iterationCount === 1) {
            perIterVal = rawContainer;
          }
          if (perIterVal !== undefined) {
            iterAnswers[q.stableId] = perIterVal;
          } else {
            delete iterAnswers[q.stableId];
          }
        }
      }

      // 2. Validate each visible question in section (per iteration)
      let iterFlow: typeof startRes.flow = null;
      for (const q of section.questions) {
        if (q.type === 'NOTE') continue;
        if (q.hidden) {
          const rawVal = iterAnswers[q.stableId];
          if (!isEmptyAnswer(q, rawVal)) {
            const res = validateSingleQuestion({ ...q, required: false }, rawVal, emptyControlResult());
            if (res.normalized) {
              if (isLoop) {
                if (!questionNormResults[q.stableId]) questionNormResults[q.stableId] = [];
                questionNormResults[q.stableId][iter0] = res.normalized;
              } else {
                normalized.push(res.normalized);
              }
            }
          } else if (iter0 === 0 && !isLoop) {
            recordHidden(q);
          }
          continue;
        }
        if (isSkippedKey(q.stableId, iter0)) {
          recordHidden(q);
          continue;
        }
        if (startRes.hiddenQuestionIds.has(q.stableId)) {
          if (iter0 === 0 && !isLoop) recordHidden(q);
          continue;
        }
        if (isLoop && iter0 > 0 && !startRes.hiddenQuestionIds.has(q.stableId)) {
          // hidden by question rule is re-evaluated below per iteration
        }

        // A Section Start script can explicitly show a question, overriding its own rule.
        const forceShown = startRes.shownQuestionIds.has(q.stableId);

        if (q.conditionMode !== 'code' && !forceShown) {
          if (!evaluateConditionGroup(q.conditionGroup, q.condition, iterAnswers, allQuestions)) {
            if (iter0 === 0 && !isLoop) recordHidden(q);
            continue;
          }
        }

        // Simple mode is fully described by its condition rows; any leftover
        // controlScript from a previous Code Mode session must not hide the question.
        const control: ScriptControlResult =
          q.conditionMode === 'simple'
            ? {
                visible: true,
                hiddenOptionIds: new Set<string>(),
                hiddenRowIds: new Set<string>(),
                hiddenColumnIds: new Set<string>(),
                flow: null,
                buttonOverrides: {},
              }
            : evaluateControlScript(q, allQuestions, iterAnswers, options?.library, iterBaseEnv);
        if (!control.visible && !forceShown) {
          if (iter0 === 0 && !isLoop) recordHidden(q);
          continue;
        }

        const rawVal = iterAnswers[q.stableId];
        const special = getSpecialAnswer(q, rawVal);
        let result: { error?: string; normalized?: NormalizedAnswer };
        if (special) {
          // Special answer selected: skip input validation, save with its own code
          result = {
            normalized: {
              questionStableId: q.stableId,
              valueJson: { special: special.code, label: special.label },
              textValue: special.label,
              numericValue: null,
            },
          };
        } else {
          result = validateSingleQuestion(q, rawVal, control);
        }

        const errKey = isLoop ? `${q.stableId}#${iter0 + 1}` : q.stableId;
        const errSuffix = isLoop ? ` [iteration ${iter0 + 1}]` : '';
        if (result.error) {
          errors[errKey] = `${result.error}${errSuffix}`;
          continue;
        }

        if (!special) {
          // Check customScript (supports HARD and SOFT via warn() / severity)
          const scriptCheck = evaluateValidationScript(
            q,
            allQuestions,
            iterAnswers,
            options?.library,
            iterBaseEnv,
            options?.language
          );
          if (!scriptCheck.valid) {
            const msg = scriptCheck.error || 'Custom validation failed.';
            if (scriptCheck.severity === 'SOFT') {
              softWarnings.push({ key: errKey, message: msg, severity: 'SOFT' });
            } else {
              errors[errKey] = msg;
              continue;
            }
          }

          // Check multi-rule ValidationRules (Soft / Hard + per-language messages)
          const ruleFindings = evaluateValidationRules(q.validation?.rules, {
            question: q,
            section,
            allQuestions,
            answers: iterAnswers,
            library: options?.library,
            env: iterBaseEnv,
            language: options?.language,
          });
          let hasHardRuleErr = false;
          for (const f of ruleFindings) {
            if (f.severity === 'SOFT') {
              softWarnings.push({ key: errKey, message: f.message, severity: 'SOFT' });
            } else {
              errors[errKey] = f.message;
              hasHardRuleErr = true;
              break;
            }
          }
          if (hasHardRuleErr) continue;
        }

        if (result.normalized) {
          if (isLoop) {
            if (!questionNormResults[q.stableId]) questionNormResults[q.stableId] = [];
            questionNormResults[q.stableId][iter0] = result.normalized;
          } else {
            normalized.push(result.normalized);
          }
        }
      }

      if (iterFlow) break;
      if (flowSim.stopSectionIdx === sIdx) break;
    }

    // Collect loop-normalized values into one answer per question (numbered / __loop)
    if (isLoop) {
      for (const q of section.questions) {
        const arr = questionNormResults[q.stableId];
        if (!arr) continue;
        const filled = arr.slice(0, iterationCount);
        if (filled.every((x) => x === undefined)) continue;
        const first = filled.find((x) => x !== undefined);
        const valueJson = {
          __loop: filled.map((x) => (x ? x.valueJson : null)),
        };
        const textParts = filled.map((x, i) => `#${i + 1}: ${x?.textValue ?? ''}`);
        normalized.push({
          questionStableId: q.stableId,
          valueJson,
          textValue: textParts.join(' | '),
          numericValue: first?.numericValue ?? null,
        });
      }
    }

    if (flowSim.stopSectionIdx === sIdx) break;

    // 3. Section-level Validation script & rules
    const secErrKeyFor = (id: string) => `__section_${id}`;
    const runSectionValidation = (): boolean => {
      let failedHard = false;
      if (section.validationScript?.trim()) {
        const secScriptRes = evaluateSectionScript(
          section.validationScript,
          section,
          allQuestions,
          workingAnswers,
          env,
          options?.library
        );
        for (const e of secScriptRes.errors) {
          if (e.severity === 'SOFT') {
            softWarnings.push({ key: secErrKeyFor(section.id), message: e.message, severity: 'SOFT' });
          } else {
            errors[secErrKeyFor(section.id)] = e.message;
            failedHard = true;
          }
        }
        if (secScriptRes.flow?.action === 'terminate') {
          terminated = { reason: secScriptRes.flow.reason || 'TERMINATED', message: secScriptRes.flow.message };
        }
      }
      const secFindings = evaluateValidationRules(section.validationRules, {
        section,
        allQuestions,
        answers: workingAnswers,
        library: options?.library,
        env,
        language: options?.language,
      });
      for (const f of secFindings) {
        if (f.severity === 'SOFT') {
          softWarnings.push({ key: secErrKeyFor(section.id), message: f.message, severity: 'SOFT' });
        } else {
          errors[secErrKeyFor(section.id)] = f.message;
          failedHard = true;
        }
      }
      return failedHard;
    };
    runSectionValidation();
    if (flowSim.stopSectionIdx === sIdx) break;

    // 4. Section End script
    const endRes = evaluateSectionScript(
      section.endScript,
      section,
      allQuestions,
      workingAnswers,
      env,
      options?.library
    );
    env = endRes.env;
    Object.assign(workingAnswers, endRes.updatedAnswers);
    for (const [updatedStableId, updatedVal] of Object.entries(endRes.updatedAnswers)) {
      const targetQ = allQuestions.find((item) => item.stableId === updatedStableId);
      if (!targetQ || targetQ.type === 'NOTE' || isEmptyAnswer(targetQ, updatedVal)) continue;
      const res = validateSingleQuestion(
        targetQ.hidden ? { ...targetQ, required: false } : targetQ,
        updatedVal,
        emptyControlResult()
      );
      if (res.normalized) {
        const idx = normalized.findIndex((n) => n.questionStableId === updatedStableId);
        if (idx >= 0) normalized[idx] = res.normalized;
        else normalized.push(res.normalized);
      }
    }
    for (const e of endRes.errors) {
      if (e.severity === 'SOFT') {
        softWarnings.push({ key: `__section_${section.id}`, message: e.message, severity: 'SOFT' });
      } else {
        errors[`__section_${section.id}`] = e.message;
      }
    }
    if (flowSim.stopSectionIdx === sIdx) break;
  }

  return { errors, softWarnings, normalized, terminated, hiddenQuestionIds };
}

function isEmptyAnswer(q: QuestionDef, val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.special === 'string' && obj.special !== '') return false;
    if (q.type === 'GPS') {
      return obj.latitude === undefined || obj.latitude === null || obj.longitude === undefined || obj.longitude === null;
    }
    if (q.type === 'PHOTO_HEATMAP') {
      return !Array.isArray(obj.points) || obj.points.length === 0;
    }
    if ('value' in obj) {
      return isEmptyAnswer(q, obj.value);
    }
    if (q.type === 'GRID_SINGLE' || q.type === 'GRID_MULTI') {
      const gridVals =
        'values' in obj && typeof obj.values === 'object' && obj.values !== null
          ? (obj.values as Record<string, unknown>)
          : obj;
      const keys = Object.keys(gridVals).filter((k) => k !== 'specifyTexts');
      if (keys.length === 0) return true;
      return keys.every((k) => {
        const v = gridVals[k];
        return Array.isArray(v) ? v.length === 0 : v === undefined || v === null || v === '';
      });
    }
  }
  return false;
}

function validateDateValue(q: QuestionDef, str: string): { error?: string; normalizedValue?: string } {
  const mode = q.dateMode || 'date';
  const trimmed = str.trim();
  if (mode === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return { error: 'Please enter a valid date (YYYY-MM-DD).' };
    if (q.dateMin && trimmed < q.dateMin) return { error: `Date must be on or after ${q.dateMin}.` };
    if (q.dateMax && trimmed > q.dateMax) return { error: `Date must be on or before ${q.dateMax}.` };
    return { normalizedValue: trimmed };
  }
  if (mode === 'time') {
    if (!/^\d{2}:\d{2}$/.test(trimmed)) return { error: 'Please enter a valid time (HH:MM).' };
    const [h, m] = trimmed.split(':').map(Number);
    if (h > 23 || m > 59) return { error: 'Please enter a valid time (HH:MM).' };
    if (q.dateMin && trimmed < q.dateMin) return { error: `Time must be on or after ${q.dateMin}.` };
    if (q.dateMax && trimmed > q.dateMax) return { error: `Time must be on or before ${q.dateMax}.` };
    return { normalizedValue: trimmed };
  }
  // datetime: accept YYYY-MM-DDTHH:MM or with seconds, normalize to YYYY-MM-DDTHH:MM
  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  if (!m) return { error: 'Please enter a valid date and time.' };
  const normalized = `${m[1]}T${m[2]}`;
  if (q.dateMin && normalized < q.dateMin.replace(' ', 'T').slice(0, 16)) {
    return { error: `Date/time must be on or after ${q.dateMin}.` };
  }
  if (q.dateMax && normalized > q.dateMax.replace(' ', 'T').slice(0, 16)) {
    return { error: `Date/time must be on or before ${q.dateMax}.` };
  }
  return { normalizedValue: normalized };
}

function validateSingleQuestion(
  q: QuestionDef,
  rawVal: unknown,
  control: ScriptControlResult
): { error?: string; normalized?: NormalizedAnswer } {
  const special = getSpecialAnswer(q, rawVal);
  if (special) {
    return {
      normalized: {
        questionStableId: q.stableId,
        valueJson: { special: special.code, label: special.label },
        textValue: special.label,
        numericValue: null,
      },
    };
  }

  if (isEmptyAnswer(q, rawVal)) {
    if (q.required) {
      return { error: `"${q.label}" is required.` };
    }
    return {};
  }

  const valObj =
    typeof rawVal === 'object' && rawVal !== null && !Array.isArray(rawVal)
      ? (rawVal as Record<string, unknown>)
      : null;

  switch (q.type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'DATE': {
      if (q.type === 'DATE') {
        const rawStr = valObj && 'value' in valObj ? String(valObj.value ?? '') : String(rawVal ?? '');
        const dateRes = validateDateValue(q, rawStr);
        if (dateRes.error) return { error: dateRes.error };
        const normalizedVal = dateRes.normalizedValue!;
        return {
          normalized: {
            questionStableId: q.stableId,
            valueJson: normalizedVal,
            textValue: normalizedVal,
            numericValue: null,
          },
        };
      }
      const str = String(rawVal).trim();
      const v = q.validation;
      if (v?.minLength != null && str.length < v.minLength) {
        return { error: `Minimum length is ${v.minLength} characters.` };
      }
      if (v?.maxLength != null && str.length > v.maxLength) {
        return { error: `Maximum length is ${v.maxLength} characters.` };
      }
      if (v?.pattern) {
        try {
          const regex = new RegExp(v.pattern);
          if (!regex.test(str)) {
            return { error: 'Value does not match the required format.' };
          }
        } catch {
          // Ignore malformed regex from author config at runtime
        }
      }
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson: str,
          textValue: str,
          numericValue: null,
        },
      };
    }

    case 'NUMBER':
    case 'RATING': {
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(num)) {
        return { error: 'Please enter a valid number.' };
      }
      const min = q.type === 'RATING' ? q.validation?.min ?? 1 : q.validation?.min;
      const max = q.type === 'RATING' ? q.validation?.max ?? 5 : q.validation?.max;
      if (min != null && num < min) {
        return { error: `Value must be at least ${min}.` };
      }
      if (max != null && num > max) {
        return { error: `Value must be at most ${max}.` };
      }
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson: num,
          textValue: String(num),
          numericValue: num,
        },
      };
    }

    case 'YES_NO': {
      const str = String(rawVal).toUpperCase();
      if (str !== 'YES' && str !== 'NO') {
        return { error: 'Please choose Yes or No.' };
      }
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson: str,
          textValue: str,
          numericValue: str === 'YES' ? 1 : 0,
        },
      };
    }

    case 'SINGLE_CHOICE':
    case 'DROPDOWN': {
      const selected = valObj && 'value' in valObj ? String(valObj.value ?? '') : String(rawVal ?? '');
      const otherText = valObj?.otherText ? String(valObj.otherText).trim() : '';
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};

      const visibleOpts = (q.options ?? []).filter((o) => !control.hiddenOptionIds.has(o.id));
      const validIds = new Set(visibleOpts.map((o) => o.id));
      const isOther = q.allowOther && selected === '__OTHER__';

      if (!isOther && !validIds.has(selected)) {
        return { error: 'Invalid option selected.' };
      }
      if (isOther && !otherText) {
        return { error: 'Please specify a value for "Other".' };
      }

      const matchedOpt = visibleOpts.find((o) => o.id === selected);
      const specText = matchedOpt ? String(specifyTexts[matchedOpt.id] ?? '').trim() : '';
      if (matchedOpt?.allowSpecify && !specText) {
        return { error: `Please specify details for "${matchedOpt.label}".` };
      }

      const hasExtra = isOther || (matchedOpt?.allowSpecify && specText);
      const valueJson = isOther
        ? { value: '__OTHER__', otherText }
        : hasExtra
          ? { value: selected, specifyTexts: { [selected]: specText } }
          : selected;

      const textValue = isOther
        ? otherText
        : matchedOpt?.allowSpecify && specText
          ? `${matchedOpt.label}: ${specText}`
          : matchedOpt?.label ?? selected;

      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson,
          textValue,
          numericValue: matchedOpt ? matchedOpt.code : null,
        },
      };
    }

    case 'MULTIPLE_CHOICE': {
      const arr =
        valObj && Array.isArray(valObj.value)
          ? valObj.value.map(String)
          : Array.isArray(rawVal)
            ? rawVal.map(String)
            : null;
      if (!arr) {
        return { error: 'Expected a list of selected options.' };
      }
      const otherText = valObj?.otherText ? String(valObj.otherText).trim() : '';
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};

      const visibleOpts = (q.options ?? []).filter((o) => !control.hiddenOptionIds.has(o.id));
      const validIds = new Set(visibleOpts.map((o) => o.id));

      for (const item of arr) {
        if (item === '__OTHER__' && q.allowOther) continue;
        if (!validIds.has(item)) {
          return { error: 'Contains an invalid option.' };
        }
      }

      const selectedExclusive = visibleOpts.filter((o) => o.isExclusive && arr.includes(o.id));
      if (selectedExclusive.length > 0 && arr.length > 1) {
        return {
          error: `"${selectedExclusive[0].label}" is exclusive and cannot be combined with other answers.`,
        };
      }

      if (arr.includes('__OTHER__') && !otherText) {
        return { error: 'Please specify a value for "Other".' };
      }

      const cleanSpecify: Record<string, string> = {};
      for (const item of arr) {
        if (item === '__OTHER__') continue;
        const opt = visibleOpts.find((o) => o.id === item);
        if (opt?.allowSpecify) {
          const spec = String(specifyTexts[item] ?? '').trim();
          if (!spec) {
            return { error: `Please specify details for "${opt.label}".` };
          }
          cleanSpecify[item] = spec;
        }
      }

      const labels = arr.map((id) => {
        if (id === '__OTHER__') return otherText;
        const opt = visibleOpts.find((o) => o.id === id);
        if (!opt) return id;
        return cleanSpecify[id] ? `${opt.label}: ${cleanSpecify[id]}` : opt.label;
      });

      const hasSpecify = Object.keys(cleanSpecify).length > 0;
      const valueJson =
        otherText || hasSpecify
          ? {
              value: arr,
              ...(otherText ? { otherText } : {}),
              ...(hasSpecify ? { specifyTexts: cleanSpecify } : {}),
            }
          : arr;

      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson,
          textValue: labels.join('; '),
          numericValue: arr.length,
        },
      };
    }

    case 'GRID_SINGLE': {
      const visibleRows = (q.gridRows ?? []).filter((r) => !control.hiddenRowIds.has(r.id));
      const visibleCols = (q.gridColumns ?? []).filter((c) => !control.hiddenColumnIds.has(c.id));
      const validColIds = new Set(visibleCols.map((c) => c.id));

      const gridValues =
        valObj && 'values' in valObj && typeof valObj.values === 'object' && valObj.values !== null
          ? (valObj.values as Record<string, unknown>)
          : valObj || {};
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};

      const cleanValues: Record<string, string> = {};
      const cleanSpecify: Record<string, string> = {};
      const summaryParts: string[] = [];

      for (const row of visibleRows) {
        const chosen = gridValues[row.id];
        if (chosen === undefined || chosen === null || chosen === '') {
          if (q.required) {
            return { error: `Please select an answer for "${row.label}".` };
          }
          continue;
        }
        const colId = String(chosen);
        if (!validColIds.has(colId)) {
          return { error: `Invalid column selection for "${row.label}".` };
        }
        const col = visibleCols.find((c) => c.id === colId)!;
        cleanValues[row.id] = colId;

        if (col.allowSpecify) {
          const specKey = `${row.id}:${colId}`;
          const spec = String(specifyTexts[specKey] ?? '').trim();
          if (!spec) {
            return { error: `Please specify details for "${row.label}" - "${col.label}".` };
          }
          cleanSpecify[specKey] = spec;
          summaryParts.push(`${row.label}: ${col.label} (${spec})`);
        } else {
          summaryParts.push(`${row.label}: ${col.label}`);
        }
      }

      const valueJson =
        Object.keys(cleanSpecify).length > 0
          ? { values: cleanValues, specifyTexts: cleanSpecify }
          : { values: cleanValues };

      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson,
          textValue: summaryParts.join('; '),
          numericValue: Object.keys(cleanValues).length,
        },
      };
    }

    case 'GRID_MULTI': {
      const visibleRows = (q.gridRows ?? []).filter((r) => !control.hiddenRowIds.has(r.id));
      const visibleCols = (q.gridColumns ?? []).filter((c) => !control.hiddenColumnIds.has(c.id));
      const validColIds = new Set(visibleCols.map((c) => c.id));

      const gridValues =
        valObj && 'values' in valObj && typeof valObj.values === 'object' && valObj.values !== null
          ? (valObj.values as Record<string, unknown>)
          : valObj || {};
      const specifyTexts =
        valObj?.specifyTexts && typeof valObj.specifyTexts === 'object'
          ? (valObj.specifyTexts as Record<string, string>)
          : {};

      const cleanValues: Record<string, string[]> = {};
      const cleanSpecify: Record<string, string> = {};
      const summaryParts: string[] = [];
      let totalSelected = 0;

      for (const row of visibleRows) {
        const chosenRaw = gridValues[row.id];
        const chosenArr = Array.isArray(chosenRaw) ? chosenRaw.map(String) : [];
        if (chosenArr.length === 0) {
          if (q.required) {
            return { error: `Please select at least one answer for "${row.label}".` };
          }
          continue;
        }
        for (const colId of chosenArr) {
          if (!validColIds.has(colId)) {
            return { error: `Invalid column selection for "${row.label}".` };
          }
        }
        const exclusiveCol = visibleCols.find((c) => c.isExclusive && chosenArr.includes(c.id));
        if (exclusiveCol && chosenArr.length > 1) {
          return {
            error: `"${exclusiveCol.label}" in "${row.label}" is exclusive and cannot be combined with other choices.`,
          };
        }

        cleanValues[row.id] = chosenArr;
        totalSelected += chosenArr.length;

        const colLabels: string[] = [];
        for (const colId of chosenArr) {
          const col = visibleCols.find((c) => c.id === colId)!;
          if (col.allowSpecify) {
            const specKey = `${row.id}:${colId}`;
            const spec = String(specifyTexts[specKey] ?? '').trim();
            if (!spec) {
              return { error: `Please specify details for "${row.label}" - "${col.label}".` };
            }
            cleanSpecify[specKey] = spec;
            colLabels.push(`${col.label} (${spec})`);
          } else {
            colLabels.push(col.label);
          }
        }
        summaryParts.push(`${row.label}: ${colLabels.join(', ')}`);
      }

      const valueJson =
        Object.keys(cleanSpecify).length > 0
          ? { values: cleanValues, specifyTexts: cleanSpecify }
          : { values: cleanValues };

      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson,
          textValue: summaryParts.join('; '),
          numericValue: totalSelected,
        },
      };
    }

    case 'FILE_UPLOAD': {
      const files = Array.isArray(rawVal) ? rawVal : [rawVal];
      const maxFiles = q.validation?.maxFiles ?? 5;
      if (files.length > maxFiles) {
        return { error: `You can upload at most ${maxFiles} file(s).` };
      }
      const validFiles = files.filter(
        (f): f is Record<string, unknown> =>
          typeof f === 'object' && f !== null && 'fileId' in f && 'originalName' in f
      );
      if (validFiles.length !== files.length) {
        return { error: 'Invalid uploaded file reference.' };
      }
      const names = validFiles.map((f) => String(f.originalName));
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson: validFiles,
          textValue: names.join('; '),
          numericValue: validFiles.length,
        },
      };
    }

    case 'GPS': {
      const obj = valObj || {};
      const lat = Number(obj.latitude);
      const lng = Number(obj.longitude);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
        return { error: 'Latitude must be a number between -90 and 90.' };
      }
      if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
        return { error: 'Longitude must be a number between -180 and 180.' };
      }
      const rawAcc = obj.accuracy;
      const accuracy = rawAcc === undefined || rawAcc === null || rawAcc === '' ? null : Number(rawAcc);
      const limit = q.gpsAccuracyLimit ?? null;
      if (q.gpsRequireAccuracy) {
        if (accuracy === null || !Number.isFinite(accuracy)) {
          return { error: 'GPS accuracy could not be determined. Please capture your location again.' };
        }
        if (limit != null && accuracy > limit) {
          return {
            error: `GPS accuracy is too low (${Math.round(accuracy)} m). Required accuracy: ${limit} m or better.`,
          };
        }
      }
      const valueJson = {
        latitude: lat,
        longitude: lng,
        accuracy: accuracy !== null && Number.isFinite(accuracy) ? accuracy : null,
        ...(obj.capturedAt ? { capturedAt: String(obj.capturedAt) } : {}),
        ...(obj.mode ? { mode: String(obj.mode) } : {}),
      };
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson,
          textValue: `${lat}, ${lng}${valueJson.accuracy != null ? ` (±${Math.round(valueJson.accuracy)} m)` : ''}`,
          numericValue: lat,
        },
      };
    }

    case 'PHOTO_HEATMAP': {
      const obj = valObj || {};
      const ptsRaw = Array.isArray(obj.points) ? obj.points : [];
      if (ptsRaw.length === 0) {
        if (q.required) return { error: 'Please tap at least one point on the photo.' };
        return {};
      }
      const minPts = q.heatmapMinPoints ?? null;
      const maxPts = q.heatmapMaxPoints ?? null;
      if (minPts != null && ptsRaw.length < minPts) {
        return { error: `Please select at least ${minPts} point(s) on the photo.` };
      }
      if (maxPts != null && ptsRaw.length > maxPts) {
        return { error: `Please select at most ${maxPts} point(s) on the photo.` };
      }
      const zones = q.heatmapZones || [];
      const cleanPoints: Array<{ x: number; y: number; zoneId?: string; zoneLabel?: string }> = [];
      for (const pt of ptsRaw) {
        if (!pt || typeof pt !== 'object') return { error: 'Invalid heatmap point.' };
        const rec = pt as Record<string, unknown>;
        const x = Number(rec.x);
        const y = Number(rec.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
          return { error: 'Heatmap point coordinates must be between 0 and 1.' };
        }
        let zone = zones.find((z) => rec.zoneId && z.id === rec.zoneId);
        if (!zone && zones.length > 0) {
          zone = zones.find(
            (z) => x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height
          );
        }
        cleanPoints.push({
          x: Math.round(x * 10000) / 10000,
          y: Math.round(y * 10000) / 10000,
          ...(zone ? { zoneId: zone.id, zoneLabel: zone.label } : {}),
        });
      }
      const summary = cleanPoints
        .map((pt, i) => `#${i + 1} (${Math.round(pt.x * 100)}%, ${Math.round(pt.y * 100)}%)${pt.zoneLabel ? ` [${pt.zoneLabel}]` : ''}`)
        .join('; ');
      return {
        normalized: {
          questionStableId: q.stableId,
          valueJson: { points: cleanPoints },
          textValue: summary,
          numericValue: cleanPoints.length,
        },
      };
    }

    default:
      return {};
  }
}
