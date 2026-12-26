import { QuestionDef, QuestionnaireDefinition, ScoringResult } from '../types/survey';

function unwrapAnswerValue(raw: unknown): unknown {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && 'value' in raw) {
    return (raw as { value: unknown }).value;
  }
  return raw;
}

function scoreQuestion(q: QuestionDef, rawVal: unknown): { earned: number; max: number } {
  const val = unwrapAnswerValue(rawVal);

  switch (q.type) {
    case 'SINGLE_CHOICE':
    case 'DROPDOWN': {
      const opts = q.options ?? [];
      const max = opts.reduce((m, o) => Math.max(m, Number(o.points ?? 0)), 0);
      if (val === undefined || val === null || val === '') return { earned: 0, max };
      const chosen = opts.find((o) => o.id === String(val));
      return { earned: Number(chosen?.points ?? 0), max };
    }

    case 'MULTIPLE_CHOICE': {
      const opts = q.options ?? [];
      const max = opts.reduce((sum, o) => sum + Math.max(0, Number(o.points ?? 0)), 0);
      const selected = Array.isArray(val) ? val.map(String) : [];
      const earned = selected.reduce((sum, id) => {
        const opt = opts.find((o) => o.id === id);
        return sum + Number(opt?.points ?? 0);
      }, 0);
      return { earned, max };
    }

    case 'YES_NO': {
      const yesPts = Number(q.scoring?.yesPoints ?? 0);
      const noPts = Number(q.scoring?.noPoints ?? 0);
      const max = Math.max(0, yesPts, noPts);
      const str = typeof val === 'string' ? val.toUpperCase() : '';
      const earned = str === 'YES' ? yesPts : str === 'NO' ? noPts : 0;
      return { earned, max };
    }

    case 'NUMBER':
    case 'RATING': {
      const max = Math.max(0, Number(q.scoring?.points ?? 0));
      const expected = q.scoring?.correctAnswer?.trim();
      if (!max || !expected || val === undefined || val === null || val === '') {
        return { earned: 0, max };
      }
      const isMatch = Number.isFinite(Number(val)) && Number(val) === Number(expected);
      return { earned: isMatch ? max : 0, max };
    }

    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'DATE': {
      const max = Math.max(0, Number(q.scoring?.points ?? 0));
      const expected = q.scoring?.correctAnswer?.trim();
      if (!max || !expected || val === undefined || val === null) {
        return { earned: 0, max };
      }
      const isMatch = String(val).trim().toLowerCase() === expected.toLowerCase();
      return { earned: isMatch ? max : 0, max };
    }

    default:
      return { earned: 0, max: 0 };
  }
}

export function evaluateSurveyScore(
  definition: QuestionnaireDefinition,
  answers: Record<string, unknown>
): ScoringResult | null {
  const cfg = definition.scoring;
  if (!cfg?.enabled) return null;

  let score = 0;
  let maxScore = 0;

  for (const section of definition.sections) {
    for (const q of section.questions) {
      if (q.type === 'NOTE') continue;
      const res = scoreQuestion(q, answers[q.stableId]);
      score += res.earned;
      maxScore += res.max;
    }
  }

  const passingScore = cfg.passingScore ?? null;
  const passed = passingScore !== null ? score >= passingScore : null;

  return {
    enabled: true,
    score: Math.round(score * 100) / 100,
    maxScore: Math.round(maxScore * 100) / 100,
    passingScore,
    passed,
  };
}
