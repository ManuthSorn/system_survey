import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectOutOfOrderReferences,
  evaluateConditionGroup,
  evaluateControlScript,
  formatPipedTemplate,
  runScriptTest,
  simpleRulesToCode,
} from '../src/utils/surveyScript';
import { validateSurveySubmission } from '../src/utils/validation';
import type { ConditionGroup, QuestionDef, QuestionnaireDefinition } from '../src/types/survey';

function run(script: string, extra: Partial<Parameters<typeof runScriptTest>[0]> = {}) {
  const r = runScriptTest({ script: '', testExpression: script, ...extra });
  assert.ok(r.ok, `script failed: ${r.error}\n${script}`);
  return r.result;
}

const questions: QuestionDef[] = [
  {
    stableId: 'q1',
    code: 'Q1',
    type: 'SINGLE_CHOICE',
    label: 'Gender',
    required: true,
    options: [
      { id: 'o1', label: 'Male', code: 1 },
      { id: 'o2', label: 'Female', code: 2 },
    ],
  },
  { stableId: 'q2', code: 'Q2', type: 'NUMBER', label: 'Age', required: true },
  {
    stableId: 'q3',
    code: 'Q3',
    type: 'MULTIPLE_CHOICE',
    label: 'Brands',
    required: false,
    options: [
      { id: 'b1', label: 'A', code: 1 },
      { id: 'b2', label: 'B', code: 2 },
      { id: 'b3', label: 'C', code: 3 },
    ],
  },
  { stableId: 'q4', code: 'Q4', type: 'SHORT_TEXT', label: 'Name', required: false },
] as QuestionDef[];
const answers = { q1: 'o2', q2: 34, q3: ['b1', 'b3'], q4: 'Ana' };

function visible(script: string): boolean {
  const q = { ...questions[3], stableId: 'x', code: 'X', controlScript: script };
  return evaluateControlScript(q, questions, answers).visible;
}

describe('Survey script engine', () => {
  it('supports if / else if / else and and/or/not', () => {
    assert.equal(run('let x = 5; if (x > 10) { return "big"; } else if (x > 3) { return "mid"; } else { return "small"; }'), 'mid');
    assert.equal(run('return (1 < 2 and not (3 > 4)) or false;'), true);
    assert.equal(run('return (1 < 2 && !(3 > 4)) || false;'), true);
    assert.equal(run('let a = 3, b = 4; return (a == 3 and b == 4) or (a > 10 and not b);'), true);
  });

  it('treats statement-level `=` as assignment and conditional `=` as equality', () => {
    assert.equal(run('let r = 0; r = 5; return r;'), 5);
    assert.deepEqual(run('let o = {a: 1}; o.a = 2; let arr = [1, 2]; arr[0] = 9; return [o.a, arr[0]];'), [2, 9]);
    assert.equal(visible('if (Q1 = 2) { return true; } return false;'), true);
    assert.equal(visible('if (Q1 = 1) { return true; } return false;'), false);
    assert.equal(visible('return Q2 = 34;'), true);
    assert.equal(visible('let ok = false; if (Q2 >= 18) { ok = true; } return ok;'), true);
  });

  it('supports for, while, foreach, break and continue', () => {
    assert.equal(run('let s = 0; for (let i = 0; i < 5; i++) { s += i; } return s;'), 10);
    assert.equal(run('let s = 0; for (let i = 0; i < 5; i = i + 1) { s = s + i; } return s;'), 10);
    assert.equal(run('let i = 0; while (i < 3) { i++; } return i;'), 3);
    assert.equal(run('let s = 0; foreach (v in [1,2,4]) { s += v; } return s;'), 7);
    assert.equal(run('let s = 0; for (let v of [1,2,4]) { s += v; } return s;'), 7);
    assert.equal(run('let s = 0; for (let i = 0; i < 10; i++) { if (i == 2) { continue; } if (i == 5) { break; } s += i; } return s;'), 8);
    assert.equal(visible('let n = 0; foreach (c in Q3) { n = n + 1; } return n == 2;'), true);
  });

  it('guards against infinite loops', () => {
    const r = runScriptTest({ script: '', testExpression: 'while (true) { }' });
    assert.equal(r.ok, false);
  });

  it('supports try / catch / finally', () => {
    assert.equal(run('try { throw "boom"; } catch (e) { return "caught:" + e; }'), 'caught:boom');
    assert.equal(run('try { let a = undefinedFn(1); } catch (e) { return "ok"; } return "no";'), 'ok');
    assert.equal(run('let r = ""; try { r = "a"; } finally { r += "b"; } return r;'), 'ab');
  });

  it('supports filter, map, length, contains on simple and nested arrays', () => {
    const nested = '[[1,2,3],[4,5,6],[112],[1234]]';
    assert.deepEqual(run('return [1,2,3,4].filter(x => x > 2);'), [3, 4]);
    assert.deepEqual(run('return filter([1,2,3,4], function(x) { return x % 2 == 0; });'), [2, 4]);
    assert.deepEqual(run('return [1,2,3].map(x => x * 2);'), [2, 4, 6]);
    assert.deepEqual(run('return map([1,2,3], x => x + 1);'), [2, 3, 4]);
    assert.equal(run(`return length(${nested});`), 4);
    assert.equal(run('return [1,2,4].length;'), 3);
    assert.equal(run('return contains([1,2,4], 4);'), true);
    assert.equal(run('return [1,2,4].contains(3);'), false);
    assert.equal(run('return [1,2,4] contains 2;'), true);
    assert.equal(run(`return contains(${nested}, [4,5,6]);`), true);
    assert.equal(run(`let a = ${nested}; return a[1][2] + a[3][0];`), 1240);
    assert.deepEqual(run(`return ${nested}.filter(r => r.length > 1).map(r => r[0]);`), [1, 4]);
    assert.equal(visible('return contains(Q3, 3);'), true);
    assert.equal(visible('return Q3.contains(2);'), false);
  });

  it('supports {0}, {1} text piping', () => {
    assert.equal(formatPipedTemplate('Hello {0}, you are {1}', ['Ana', 30]), 'Hello Ana, you are 30');
    assert.equal(run('return format("Hello {0}, you are {1}", "Ana", 30);'), 'Hello Ana, you are 30');
    assert.equal(run('return "Hello {0}, you are {1}".format("Ana", 30);'), 'Hello Ana, you are 30');
    assert.equal(
      run('return format("Hello {0}, you are {1}", Q4, Q2);', { answers, allQuestions: questions }),
      'Hello Ana, you are 34'
    );
  });

  it('supports custom functions, recursion and arrow functions', () => {
    assert.equal(run('function sq(x) { return x * x; } return sq(4);'), 16);
    assert.equal(run('function f(n) { if (n <= 1) { return 1; } return n * f(n - 1); } return f(5);'), 120);
    assert.equal(run('let add = (a, b) => a + b; return add(2, 3);'), 5);
  });

  it('gives private (project) functions priority over public functions with the same name', () => {
    const library = {
      publicFunctions: [{ name: 'greet', params: ['n'], code: 'function greet(n) { return "public " + n; }' }],
      privateScript: 'function greet(n) { return "private " + n; }',
    };
    assert.equal(run('return greet("x");', { library }), 'private x');
    assert.equal(
      run('return greet("x");', { library: { publicFunctions: library.publicFunctions } }),
      'public x'
    );
  });

  it('keeps simple-mode rules and their auto-converted code in agreement', () => {
    const groups: ConditionGroup[] = [
      {
        rules: [
          { id: 'r1', questionStableId: 'q1', operator: 'equals', value: 'o2' },
          { id: 'r2', questionStableId: 'q2', operator: 'greater_or_equal', value: '18', connector: 'AND' },
        ],
      },
      {
        rules: [
          { id: 'r1', questionStableId: 'q1', operator: 'equals', value: 'o1' },
          { id: 'r2', questionStableId: 'q3', operator: 'contains', value: 'b3', connector: 'OR' },
          { id: 'r3', questionStableId: 'q2', operator: 'less_than', value: '30', connector: 'AND' },
        ],
      },
      { rules: [{ id: 'r1', questionStableId: 'q3', operator: 'not_contains', value: 'b2' }] },
      { rules: [{ id: 'r1', questionStableId: 'q4', operator: 'equals', value: 'Ana' }] },
      { rules: [{ id: 'r1', questionStableId: 'q4', operator: 'is_empty', value: '' }] },
    ];
    for (const g of groups) {
      const simple = evaluateConditionGroup(g, null, answers, questions);
      const code = simpleRulesToCode(g, null, questions);
      assert.equal(visible(code), simple, `mismatch for:\n${code}`);
    }
  });
});

describe('Survey logic integration (show/hide modes and section scripts)', () => {
  const makeDef = (sections: QuestionnaireDefinition['sections']): QuestionnaireDefinition => ({
    sections,
  });

  it('ignores a leftover code script after switching a question to Simple mode', () => {
    const def = makeDef([
      {
        id: 's1',
        title: 'Section 1',
        questions: [
          {
            stableId: 'qa',
            code: 'Q1',
            type: 'SINGLE_CHOICE',
            label: 'A',
            required: true,
            options: [
              { id: 'o1', label: 'One', code: 1 },
              { id: 'o2', label: 'Two', code: 2 },
            ],
          },
          {
            stableId: 'qb',
            code: 'Q2',
            type: 'SHORT_TEXT',
            label: 'B',
            required: true,
            conditionMode: 'simple',
            conditionGroup: { rules: [{ id: 'r1', questionStableId: 'qa', operator: 'equals', value: 'o1' }] },
            controlScript: 'hide();',
          },
        ],
      },
    ]);

    // Condition is true -> Q2 must be visible and validated even though the old script says hide().
    const visibleRes = validateSurveySubmission(def, { qa: 'o1', qb: 'hello' });
    assert.equal(Object.keys(visibleRes.errors).length, 0);
    assert.ok(visibleRes.normalized.some((n) => n.questionStableId === 'qb'));

    // Condition is false -> Q2 is hidden and its required check is skipped.
    const hiddenRes = validateSurveySubmission(def, { qa: 'o2' });
    assert.equal(Object.keys(hiddenRes.errors).length, 0);
  });

  it('does not report out-of-order warnings for a stale control script in Simple mode', () => {
    const def = makeDef([
      {
        id: 's1',
        title: 'Section 1',
        questions: [
          {
            stableId: 'qa',
            code: 'Q1',
            type: 'SHORT_TEXT',
            label: 'A',
            required: false,
            conditionMode: 'simple',
            controlScript: 'if (Q2 == "x") { show(); }',
          },
          { stableId: 'qb', code: 'Q2', type: 'SHORT_TEXT', label: 'B', required: false },
        ],
      },
    ]);
    const warnings = detectOutOfOrderReferences(def);
    assert.equal(warnings.length, 0);
  });

  it('Section Start showQuestion() overrides the question own show/hide rule', () => {
    const def = makeDef([
      {
        id: 's1',
        title: 'Section 1',
        startScript: 'showQuestion("Q2");',
        questions: [
          { stableId: 'qa', code: 'Q1', type: 'SHORT_TEXT', label: 'A', required: true },
          {
            stableId: 'qb',
            code: 'Q2',
            type: 'SHORT_TEXT',
            label: 'B',
            required: true,
            conditionGroup: { rules: [{ id: 'r1', questionStableId: 'qa', operator: 'equals', value: 'yes' }] },
          },
        ],
      },
    ]);
    const res = validateSurveySubmission(def, { qa: 'no' });
    assert.ok(res.errors.qb, 'Q2 should be validated because the section script showed it');
  });

  it('Section Start hide() skips the whole section during validation', () => {
    const def = makeDef([
      {
        id: 's1',
        title: 'Section 1',
        startScript: 'hide();',
        questions: [{ stableId: 'qa', code: 'Q1', type: 'SHORT_TEXT', label: 'A', required: true }],
      },
    ]);
    const res = validateSurveySubmission(def, {});
    assert.equal(Object.keys(res.errors).length, 0);
    assert.equal(res.normalized.length, 0);
  });

  it('Section Start setAnswer() fills an answer used by later validation', () => {
    const def = makeDef([
      {
        id: 's1',
        title: 'Section 1',
        startScript: 'setAnswer("Q2", "auto");',
        questions: [
          { stableId: 'qa', code: 'Q1', type: 'SHORT_TEXT', label: 'A', required: false },
          { stableId: 'qb', code: 'Q2', type: 'SHORT_TEXT', label: 'B', required: true },
        ],
      },
    ]);
    const res = validateSurveySubmission(def, { qa: 'x' });
    assert.equal(Object.keys(res.errors).length, 0);
    assert.equal(res.normalized.find((n) => n.questionStableId === 'qb')?.textValue, 'auto');
  });
});
