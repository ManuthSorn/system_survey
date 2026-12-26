import type { QuestionDef, QuestionnaireDefinition } from './types';
import { extractScriptQuestionRefs, flattenQuestions } from './surveyScript';

/**
 * Move one or more questions into `targetSectionId` at `insertIndex`.
 *
 * The moved questions keep their original relative order (survey order), and
 * their full question objects are preserved so answers, logic, validation,
 * scripts and collected responses stay attached to the same stableId.
 *
 * `insertIndex` is an index in the target section's question list *before*
 * the move. When omitted the questions are appended to the end of the target
 * section. Returns null when the move is a no-op or invalid.
 */
export function moveQuestionsInDefinition(
  definition: QuestionnaireDefinition,
  stableIds: string[],
  targetSectionId: string,
  insertIndex?: number
): QuestionnaireDefinition | null {
  const idSet = new Set(stableIds);
  if (idSet.size === 0) return null;

  const target = definition.sections.find((s) => s.id === targetSectionId);
  if (!target) return null;

  const ordered: QuestionDef[] = [];
  for (const sec of definition.sections) {
    for (const q of sec.questions) {
      if (idSet.has(q.stableId)) ordered.push(q);
    }
  }
  if (ordered.length === 0) return null;

  const targetOriginal = target.questions;
  const rawInsert = insertIndex === undefined ? targetOriginal.length : insertIndex;
  const clampedInsert = Math.max(0, Math.min(rawInsert, targetOriginal.length));
  const removedBefore = targetOriginal
    .slice(0, clampedInsert)
    .filter((q) => idSet.has(q.stableId)).length;
  const adjusted = Math.max(0, clampedInsert - removedBefore);

  const nextSections = definition.sections.map((sec) => {
    const remaining = sec.questions.filter((q) => !idSet.has(q.stableId));
    if (sec.id === targetSectionId) {
      const questions = [...remaining];
      questions.splice(Math.min(adjusted, questions.length), 0, ...ordered);
      return { ...sec, questions };
    }
    return remaining.length === sec.questions.length ? sec : { ...sec, questions: remaining };
  });

  if (JSON.stringify(nextSections) === JSON.stringify(definition.sections)) return null;
  return { ...definition, sections: nextSections };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find places in the questionnaire definition that reference any of the given
 * questions (show/hide logic, scripts, validation and inline piping).
 * Used by the delete confirmation dialog to warn before deleting questions.
 */
export function findQuestionUsages(
  definition: QuestionnaireDefinition,
  stableIds: string[]
): string[] {
  const ids = new Set(stableIds);
  if (ids.size === 0) return [];

  const allQuestions = flattenQuestions(definition);
  const deletedCodes = allQuestions
    .filter((q) => ids.has(q.stableId))
    .map((q) => q.code)
    .filter(Boolean);
  const pipingRegexes = deletedCodes.map(
    (code) => new RegExp(`\\{${escapeRegExp(code)}(?=\\s*[.}])`, 'i')
  );

  const usages = new Set<string>();
  const scriptRefsDeleted = (script: string | null | undefined) =>
    extractScriptQuestionRefs(script, allQuestions).some((ref) => ids.has(ref.stableId));
  const textUsesDeleted = (text: string | null | undefined) =>
    Boolean(text && text.includes('{') && pipingRegexes.some((re) => re.test(text)));

  for (const sec of definition.sections) {
    if (scriptRefsDeleted(sec.startScript)) {
      usages.add(`Section "${sec.title}" Start Script`);
    }
    if (scriptRefsDeleted(sec.endScript)) {
      usages.add(`Section "${sec.title}" End Script`);
    }
    if (scriptRefsDeleted(sec.validationScript)) {
      usages.add(`Section "${sec.title}" Validation Script`);
    }
    for (const rule of sec.validationRules || []) {
      if (scriptRefsDeleted(rule.script)) {
        usages.add(`Section "${sec.title}" Validation Rule`);
      }
    }
    if (scriptRefsDeleted(sec.visibilityScript)) {
      usages.add(`Section "${sec.title}" Show/Hide Script`);
    }
    const sectionConditionIds = [
      sec.condition?.questionStableId,
      ...(sec.conditionGroup?.rules || []).map((r) => r.questionStableId),
    ].filter(Boolean) as string[];
    if (sectionConditionIds.some((id) => ids.has(id))) {
      usages.add(`Section "${sec.title}" Show/Hide condition`);
    }
    if (textUsesDeleted(sec.title) || textUsesDeleted(sec.description)) {
      usages.add(`Section "${sec.title}" text piping`);
    }

    for (const q of sec.questions) {
      if (ids.has(q.stableId)) continue;
      const conditionIds = [
        q.condition?.questionStableId,
        ...(q.conditionGroup?.rules || []).map((r) => r.questionStableId),
      ].filter(Boolean) as string[];
      if (conditionIds.some((id) => ids.has(id))) {
        usages.add(`Show/Hide logic in ${q.code}`);
      }
      if (scriptRefsDeleted(q.controlScript)) {
        usages.add(`Control script in ${q.code}`);
      }
      if (scriptRefsDeleted(q.validation?.customScript)) {
        usages.add(`Validation script in ${q.code}`);
      }
      for (const rule of q.validation?.rules || []) {
        if (scriptRefsDeleted(rule.script)) {
          usages.add(`Validation rule in ${q.code}`);
        }
      }
      if (textUsesDeleted(q.label) || textUsesDeleted(q.helpText) || textUsesDeleted(q.placeholder)) {
        usages.add(`Piping in ${q.code}`);
      }
      if ((q.options || []).some((opt) => textUsesDeleted(opt.label))) {
        usages.add(`Piping in ${q.code} options`);
      }
      if ((q.gridRows || []).some((opt) => textUsesDeleted(opt.label))) {
        usages.add(`Piping in ${q.code} rows`);
      }
      if ((q.gridColumns || []).some((opt) => textUsesDeleted(opt.label))) {
        usages.add(`Piping in ${q.code} columns`);
      }
    }
  }

  return Array.from(usages);
}
