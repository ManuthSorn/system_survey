import {
  buildLoopEnv,
  evaluateConditionGroup,
  evaluateControlScript,
  evaluateSectionScript,
  evaluateSectionState,
  evaluateValidationRules,
  evaluateValidationScript,
  resolveLoopItems,
  ScriptControlResult,
} from './surveyScript';
import {
  QuestionCondition,
  QuestionDef,
  ScriptLibraryContext,
  SectionDef,
  ValidationSeverity,
} from './types';

export interface ValidationOutcomeDetail {
  errors: Record<string, string>;
  warnings: Record<string, string[]>;
  sectionErrors: string[];
  sectionWarnings: string[];
  /** Rich HTML mirrors aligned with errors/warnings/section* strings. */
  errorsHtml?: Record<string, string>;
  warningsHtml?: Record<string, string[]>;
  sectionErrorsHtml?: string[];
  sectionWarningsHtml?: string[];
}

export function evaluateCondition(
  condition: QuestionCondition | null | undefined,
  answers: Record<string, unknown>,
  allQuestions?: QuestionDef[]
): boolean {
  return evaluateConditionGroup(null, condition, answers, allQuestions);
}

function emptyControl(visible: boolean): ScriptControlResult {
  return {
    visible,
    hiddenOptionIds: new Set(),
    hiddenRowIds: new Set(),
    hiddenColumnIds: new Set(),
    flow: null,
    buttonOverrides: {},
  };
}

export function evaluateSectionRuleVisibility(
  section: SectionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>
): boolean {
  if (section.conditionMode === 'code') return true;
  const hasRule =
    Boolean(section.condition?.questionStableId) ||
    Boolean(section.conditionGroup?.rules && section.conditionGroup.rules.length > 0);
  if (!hasRule) return true;
  return evaluateConditionGroup(section.conditionGroup, section.condition, answers, allQuestions);
}

export function getSpecialAnswer(
  q: QuestionDef,
  rawVal: unknown
): { code: string; label: string } | null {
  if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) return null;
  const obj = rawVal as Record<string, unknown>;
  if (typeof obj.special !== 'string' || !obj.special) return null;
  const list = q.specialAnswers || [];
  const matched = list.find((a) => a.code === obj.special || a.id === obj.special);
  if (!matched) return null;
  return { code: matched.code, label: matched.label };
}

export function isSpecialAnswerSelected(q: QuestionDef, rawVal: unknown): boolean {
  return getSpecialAnswer(q, rawVal) !== null;
}

export function isQuestionVisible(
  q: QuestionDef,
  answers: Record<string, unknown>,
  allQuestions: QuestionDef[],
  library?: ScriptLibraryContext,
  env?: Record<string, unknown>,
  sectionHiddenIds?: Set<string>,
  sectionShownIds?: Set<string>,
  randomSeed?: number | string
): { visible: boolean; control: ScriptControlResult } {
  if (q.hidden) {
    return { visible: false, control: emptyControl(false) };
  }
  if (sectionHiddenIds?.has(q.stableId)) {
    return { visible: false, control: emptyControl(false) };
  }
  // A Section Start script can explicitly show a question, overriding its own rule.
  const forceShown = Boolean(sectionShownIds?.has(q.stableId));

  if (q.conditionMode !== 'code') {
    if (!forceShown && !evaluateConditionGroup(q.conditionGroup, q.condition, answers, allQuestions)) {
      return { visible: false, control: emptyControl(false) };
    }
  }

  // Simple mode is fully described by its condition rows, so any leftover
  // controlScript from a previous Code Mode session must not hide the question.
  const control =
    q.conditionMode === 'simple'
      ? emptyControl(true)
      : evaluateControlScript(q, allQuestions, answers, library, env, randomSeed);

  return { visible: forceShown || control.visible, control };
}

export function validateQuestionAnswer(
  q: QuestionDef,
  rawVal: unknown,
  allQuestions: QuestionDef[] = [],
  answers: Record<string, unknown> = {},
  control?: ScriptControlResult,
  library?: ScriptLibraryContext,
  env?: Record<string, unknown>,
  language?: string,
  randomSeed?: number | string
): { error: string | null; warnings: string[]; errorHtml?: string; warningsHtml?: string[] } {
  if (q.type === 'NOTE') return { error: null, warnings: [] };

  const ctrl = control || evaluateControlScript(q, allQuestions, answers, library, env, randomSeed);
  if (!ctrl.visible) return { error: null, warnings: [] };

  const warnings: string[] = [];

  const valObj =
    typeof rawVal === 'object' && rawVal !== null && !Array.isArray(rawVal)
      ? (rawVal as {
          value?: unknown;
          otherText?: string;
          specifyTexts?: Record<string, string>;
          values?: Record<string, unknown>;
        })
      : null;

  const special = getSpecialAnswer(q, rawVal);
  if (special) {
    // Special answer selected: validation is skipped
    return { error: null, warnings: [] };
  }

  const innerVal = valObj && 'value' in valObj ? valObj.value : rawVal;

  let isEmpty = false;
  if (innerVal === undefined || innerVal === null) {
    isEmpty = true;
  } else if (typeof innerVal === 'string') {
    isEmpty = innerVal.trim() === '';
  } else if (Array.isArray(innerVal)) {
    isEmpty = innerVal.length === 0;
  } else if (q.type === 'GPS' && typeof innerVal === 'object' && innerVal !== null) {
    const g = innerVal as Record<string, unknown>;
    isEmpty = g.latitude === undefined || g.latitude === null || g.longitude === undefined || g.longitude === null;
  } else if (q.type === 'PHOTO_HEATMAP' && typeof innerVal === 'object' && innerVal !== null) {
    const h = innerVal as Record<string, unknown>;
    isEmpty = !Array.isArray(h.points) || h.points.length === 0;
  } else if (
    (q.type === 'GRID_SINGLE' || q.type === 'GRID_MULTI') &&
    typeof innerVal === 'object'
  ) {
    const gridVals =
      valObj && 'values' in valObj && valObj.values ? valObj.values : (innerVal as Record<string, unknown>);
    const visibleRows = (q.gridRows || []).filter((r) => !ctrl.hiddenRowIds.has(r.id));
    isEmpty = visibleRows.every((r) => {
      const v = gridVals[r.id];
      return Array.isArray(v) ? v.length === 0 : v === undefined || v === null || v === '';
    });
  }

  const warningsHtml: string[] = [];
  const runScriptAndRules = (): {
    error: string | null;
    warnings: string[];
    errorHtml?: string;
    warningsHtml?: string[];
  } => {
    const scriptCheck = evaluateValidationScript(q, allQuestions, answers, library, env, language);
    if (!scriptCheck.valid) {
      const msg = scriptCheck.error || 'Answer failed custom validation.';
      if (scriptCheck.severity === 'SOFT') {
        warnings.push(msg);
        warningsHtml.push(scriptCheck.html || '');
      } else {
        return {
          error: msg,
          errorHtml: scriptCheck.html,
          warnings,
          warningsHtml,
        };
      }
    }

    const ruleFindings = evaluateValidationRules(q.validation?.rules, {
      question: q,
      allQuestions,
      answers,
      library,
      env,
      language,
    });
    for (const f of ruleFindings) {
      if (f.severity === 'SOFT') {
        warnings.push(f.message);
        warningsHtml.push(f.html || '');
      } else {
        return { error: f.message, errorHtml: f.html, warnings, warningsHtml };
      }
    }

    return { error: null, warnings, warningsHtml };
  };

  if (isEmpty) {
    if (q.required) return { error: 'This question is required.', warnings };
    return runScriptAndRules();
  }

  if (q.type === 'DATE') {
    const str = String(innerVal).trim();
    const mode = q.dateMode || 'date';
    if (mode === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return { error: 'Please enter a valid date (YYYY-MM-DD).', warnings };
      if (q.dateMin && str < q.dateMin) return { error: `Date must be on or after ${q.dateMin}.`, warnings };
      if (q.dateMax && str > q.dateMax) return { error: `Date must be on or before ${q.dateMax}.`, warnings };
    } else if (mode === 'time') {
      if (!/^\d{2}:\d{2}$/.test(str)) return { error: 'Please enter a valid time (HH:MM).', warnings };
      const [hh, mm] = str.split(':').map(Number);
      if (hh > 23 || mm > 59) return { error: 'Please enter a valid time (HH:MM).', warnings };
      if (q.dateMin && str < q.dateMin) return { error: `Time must be on or after ${q.dateMin}.`, warnings };
      if (q.dateMax && str > q.dateMax) return { error: `Time must be on or before ${q.dateMax}.`, warnings };
    } else {
      const m = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/);
      if (!m) return { error: 'Please enter a valid date and time.', warnings };
      const norm = `${m[1]}T${m[2]}`;
      if (q.dateMin && norm < q.dateMin.replace(' ', 'T').slice(0, 16)) {
        return { error: `Date/time must be on or after ${q.dateMin}.`, warnings };
      }
      if (q.dateMax && norm > q.dateMax.replace(' ', 'T').slice(0, 16)) {
        return { error: `Date/time must be on or before ${q.dateMax}.`, warnings };
      }
    }
    return runScriptAndRules();
  }

  if (q.type === 'SHORT_TEXT' || q.type === 'LONG_TEXT') {
    const str = String(innerVal).trim();
    if (q.validation?.minLength != null && str.length < q.validation.minLength) {
      return { error: `Minimum length is ${q.validation.minLength} characters.`, warnings };
    }
    if (q.validation?.maxLength != null && str.length > q.validation.maxLength) {
      return { error: `Maximum length is ${q.validation.maxLength} characters.`, warnings };
    }
    if (q.validation?.pattern) {
      try {
        if (!new RegExp(q.validation.pattern).test(str)) {
          return { error: 'Answer does not match the required pattern.', warnings };
        }
      } catch {
        // Ignore malformed author regex
      }
    }
  }

  if (q.type === 'NUMBER' || q.type === 'RATING') {
    const num = Number(innerVal);
    if (!Number.isFinite(num)) return { error: 'Please enter a valid number.', warnings };
    const min = q.type === 'RATING' ? q.validation?.min ?? 1 : q.validation?.min;
    const max = q.type === 'RATING' ? q.validation?.max ?? 5 : q.validation?.max;
    if (min != null && num < min) return { error: `Minimum value is ${min}.`, warnings };
    if (max != null && num > max) return { error: `Maximum value is ${max}.`, warnings };
  }

  if (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN') {
    const selected = String(innerVal);
    if (selected === '__OTHER__' && !valObj?.otherText?.trim()) {
      return { error: 'Please specify your "Other" answer.', warnings };
    }
    const matched = (q.options || []).find((o) => o.id === selected);
    if (matched?.allowSpecify && !valObj?.specifyTexts?.[selected]?.trim()) {
      return { error: `Please specify details for "${matched.label}".`, warnings };
    }
  }

  if (q.type === 'MULTIPLE_CHOICE' && Array.isArray(innerVal)) {
    const selectedArr = innerVal.map(String);
    if (selectedArr.includes('__OTHER__') && !valObj?.otherText?.trim()) {
      return { error: 'Please specify your "Other" answer.', warnings };
    }
    const exclusiveOpt = (q.options || []).find((o) => o.isExclusive && selectedArr.includes(o.id));
    if (exclusiveOpt && selectedArr.length > 1) {
      return {
        error: `"${exclusiveOpt.label}" is exclusive and cannot be combined with other options.`,
        warnings,
      };
    }
    for (const id of selectedArr) {
      const opt = (q.options || []).find((o) => o.id === id);
      if (opt?.allowSpecify && !valObj?.specifyTexts?.[id]?.trim()) {
        return { error: `Please specify details for "${opt.label}".`, warnings };
      }
    }
  }

  if (q.type === 'GRID_SINGLE') {
    const visibleRows = (q.gridRows || []).filter((r) => !ctrl.hiddenRowIds.has(r.id));
    const visibleCols = (q.gridColumns || []).filter((c) => !ctrl.hiddenColumnIds.has(c.id));
    const gridVals = (valObj?.values ?? (innerVal as Record<string, unknown>)) || {};
    const specifyTexts = valObj?.specifyTexts || {};

    for (const row of visibleRows) {
      const chosen = gridVals[row.id];
      if (!chosen) {
        if (q.required) return { error: `Please select an answer for "${row.label}".`, warnings };
        continue;
      }
      const col = visibleCols.find((c) => c.id === String(chosen));
      if (!col) {
        return { error: `Invalid column selection for "${row.label}".`, warnings };
      }
      if (col.allowSpecify && !specifyTexts[`${row.id}:${col.id}`]?.trim()) {
        return { error: `Please specify details for "${row.label}" - "${col.label}".`, warnings };
      }
    }
  }

  if (q.type === 'GRID_MULTI') {
    const visibleRows = (q.gridRows || []).filter((r) => !ctrl.hiddenRowIds.has(r.id));
    const visibleCols = (q.gridColumns || []).filter((c) => !ctrl.hiddenColumnIds.has(c.id));
    const gridVals = (valObj?.values ?? (innerVal as Record<string, unknown>)) || {};
    const specifyTexts = valObj?.specifyTexts || {};

    for (const row of visibleRows) {
      const chosenRaw = gridVals[row.id];
      const chosenArr = Array.isArray(chosenRaw) ? chosenRaw.map(String) : [];
      if (chosenArr.length === 0) {
        if (q.required) return { error: `Please select at least one answer for "${row.label}".`, warnings };
        continue;
      }
      const exclusiveCol = visibleCols.find((c) => c.isExclusive && chosenArr.includes(c.id));
      if (exclusiveCol && chosenArr.length > 1) {
        return { error: `"${exclusiveCol.label}" in "${row.label}" is exclusive.`, warnings };
      }
      for (const colId of chosenArr) {
        const col = visibleCols.find((c) => c.id === colId);
        if (col?.allowSpecify && !specifyTexts[`${row.id}:${col.id}`]?.trim()) {
          return { error: `Please specify details for "${row.label}" - "${col.label}".`, warnings };
        }
      }
    }
  }

  if (q.type === 'GPS') {
    const g = (typeof innerVal === 'object' && innerVal !== null ? innerVal : {}) as Record<string, unknown>;
    const lat = Number(g.latitude);
    const lng = Number(g.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return { error: 'Latitude must be a number between -90 and 90.', warnings };
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      return { error: 'Longitude must be a number between -180 and 180.', warnings };
    }
    const acc = g.accuracy === undefined || g.accuracy === null || g.accuracy === '' ? null : Number(g.accuracy);
    const limit = q.gpsAccuracyLimit ?? null;
    if (q.gpsRequireAccuracy) {
      if (acc === null || !Number.isFinite(acc)) {
        return { error: 'GPS accuracy could not be determined. Please capture your location again.', warnings };
      }
      if (limit != null && acc > limit) {
        return {
          error: `GPS accuracy is too low (${Math.round(acc)} m). Required accuracy: ${limit} m or better.`,
          warnings,
        };
      }
    }
    return runScriptAndRules();
  }

  if (q.type === 'PHOTO_HEATMAP') {
    const h = (typeof innerVal === 'object' && innerVal !== null ? innerVal : {}) as Record<string, unknown>;
    const pts = Array.isArray(h.points) ? (h.points as Array<Record<string, unknown>>) : [];
    if (pts.length === 0) {
      if (q.required) return { error: 'Please tap at least one point on the photo.', warnings };
      return runScriptAndRules();
    }
    if (q.heatmapMinPoints != null && pts.length < q.heatmapMinPoints) {
      return { error: `Please select at least ${q.heatmapMinPoints} point(s) on the photo.`, warnings };
    }
    if (q.heatmapMaxPoints != null && pts.length > q.heatmapMaxPoints) {
      return { error: `Please select at most ${q.heatmapMaxPoints} point(s) on the photo.`, warnings };
    }
    for (const pt of pts) {
      const x = Number(pt?.x);
      const y = Number(pt?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return { error: 'Heatmap point coordinates must be between 0 and 1.', warnings };
      }
    }
    return runScriptAndRules();
  }

  if (q.type === 'FILE_UPLOAD') {
    const files = Array.isArray(innerVal) ? innerVal : [innerVal];
    const maxFiles = q.validation?.maxFiles ?? 5;
    if (files.length > maxFiles) {
      return { error: `Maximum ${maxFiles} file(s) allowed.`, warnings };
    }
  }

  return runScriptAndRules();
}

export function validateSectionWithRules(
  section: SectionDef,
  answers: Record<string, unknown>,
  allQuestions: QuestionDef[] = section.questions,
  options?: {
    library?: ScriptLibraryContext;
    env?: Record<string, unknown>;
    language?: string;
    sectionHiddenIds?: Set<string>;
    sectionShownIds?: Set<string>;
    randomSeed?: number | string;
    loopIteration?: { items: unknown[]; index0: number };
  }
): ValidationOutcomeDetail {
  const errors: Record<string, string> = {};
  const warnings: Record<string, string[]> = {};
  const sectionErrors: string[] = [];
  const sectionWarnings: string[] = [];
  const errorsHtml: Record<string, string> = {};
  const warningsHtml: Record<string, string[]> = {};
  const sectionErrorsHtml: string[] = [];
  const sectionWarningsHtml: string[] = [];

  // Chapter show/hide rule: a hidden chapter skips validation for all its questions
  if (!evaluateSectionRuleVisibility(section, allQuestions, answers)) {
    return { errors, warnings, sectionErrors, sectionWarnings };
  }

  const loop = options?.loopIteration;
  if (loop) {
    // Validate each iteration separately, reading iteration-scoped answers
    for (let i = 0; i < Math.max(1, loop.items.length); i++) {
      const iterAnswers: Record<string, unknown> = { ...answers };
      for (const q of section.questions) {
        const rawContainer = answers[q.stableId];
        if (
          rawContainer &&
          typeof rawContainer === 'object' &&
          !Array.isArray(rawContainer) &&
          '__loop' in (rawContainer as Record<string, unknown>)
        ) {
          const val = ((rawContainer as { __loop?: unknown[] }).__loop || [])[i];
          if (val !== undefined) iterAnswers[q.stableId] = val;
          else delete iterAnswers[q.stableId];
        }
      }
      const iterEnv = buildLoopEnv(loop.items, i, options?.env || {});
      const outcome = validateSectionWithRules(section, iterAnswers, allQuestions, {
        ...options,
        env: iterEnv,
        loopIteration: undefined,
      });
      for (const [k, v] of Object.entries(outcome.errors)) {
        errors[`${k}#${i + 1}`] = `${v} [iteration ${i + 1}]`;
        const html = outcome.errorsHtml?.[k];
        if (html) errorsHtml[`${k}#${i + 1}`] = `${html} <em>[iteration ${i + 1}]</em>`;
      }
      for (const [k, v] of Object.entries(outcome.warnings)) {
        warnings[`${k}#${i + 1}`] = v;
        if (outcome.warningsHtml?.[k]?.some(Boolean)) {
          warningsHtml[`${k}#${i + 1}`] = outcome.warningsHtml[k];
        }
      }
      if (i === 0) {
        sectionErrors.push(...outcome.sectionErrors);
        sectionWarnings.push(...outcome.sectionWarnings);
        if (outcome.sectionErrorsHtml?.length) {
          sectionErrorsHtml.push(...outcome.sectionErrorsHtml);
        } else {
          outcome.sectionErrors.forEach(() => sectionErrorsHtml.push(''));
        }
        if (outcome.sectionWarningsHtml?.length) {
          sectionWarningsHtml.push(...outcome.sectionWarningsHtml);
        } else {
          outcome.sectionWarnings.forEach(() => sectionWarningsHtml.push(''));
        }
      }
    }
    return {
      errors,
      warnings,
      sectionErrors,
      sectionWarnings,
      errorsHtml,
      warningsHtml,
      sectionErrorsHtml,
      sectionWarningsHtml,
    };
  }

  for (const q of section.questions) {
    const vis = isQuestionVisible(
      q,
      answers,
      allQuestions,
      options?.library,
      options?.env,
      options?.sectionHiddenIds,
      options?.sectionShownIds,
      options?.randomSeed
    );
    if (!vis.visible) continue;

    const res = validateQuestionAnswer(
      q,
      answers[q.stableId],
      allQuestions,
      answers,
      vis.control,
      options?.library,
      options?.env,
      options?.language,
      options?.randomSeed
    );
    if (res.error) {
      errors[q.stableId] = res.error;
      if (res.errorHtml) errorsHtml[q.stableId] = res.errorHtml;
    }
    if (res.warnings.length > 0) {
      warnings[q.stableId] = res.warnings;
      if (res.warningsHtml?.some(Boolean)) warningsHtml[q.stableId] = res.warningsHtml;
    }
  }

  if (section.validationScript?.trim()) {
    const secScriptRes = evaluateSectionScript(
      section.validationScript,
      section,
      allQuestions,
      answers,
      options?.env || {},
      options?.library,
      options?.randomSeed
    );
    for (const e of secScriptRes.errors) {
      if (e.severity === 'SOFT') {
        sectionWarnings.push(e.message);
        sectionWarningsHtml.push('');
      } else {
        sectionErrors.push(e.message);
        sectionErrorsHtml.push('');
      }
    }
  }

  const secFindings = evaluateValidationRules(section.validationRules, {
    section,
    allQuestions,
    answers,
    library: options?.library,
    env: options?.env,
    language: options?.language,
  });
  for (const f of secFindings) {
    if (f.severity === 'SOFT') {
      sectionWarnings.push(f.message);
      sectionWarningsHtml.push(f.html || '');
    } else {
      sectionErrors.push(f.message);
      sectionErrorsHtml.push(f.html || '');
    }
  }

  return {
    errors,
    warnings,
    sectionErrors,
    sectionWarnings,
    errorsHtml,
    warningsHtml,
    sectionErrorsHtml,
    sectionWarningsHtml,
  };
}

export function validateSectionAnswers(
  section: SectionDef,
  answers: Record<string, unknown>,
  allQuestions: QuestionDef[] = section.questions
): Record<string, string> {
  return validateSectionWithRules(section, answers, allQuestions).errors;
}
