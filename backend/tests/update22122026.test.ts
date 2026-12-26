import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';
import {
  computeRandomizedOrderIds,
  evaluateControlScript,
  evaluateSectionState,
  validateDefinitionScripts,
  validateScript,
} from '../src/utils/surveyScript';
import type { QuestionDef, QuestionnaireDefinition } from '../src/types/survey';
import {
  expandTreeSelection,
  getSectionSelectionState,
  getSectionSubtreeIds,
  selectSectionSubtree,
  summarizeTreeSelection,
  toggleQuestionSelection,
  toggleSectionSelection,
} from '../../frontend/src/lib/treeSelection';
import { validateQuestionAnswer } from '../../frontend/src/lib/surveyLogic';

let db: AppDatabase;
let server: http.Server;
let baseUrl: string;
let pmToken = '';
let seq = 0;

async function reqJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (res.status === 204 ? {} : await res.json()) as T;
  return { status: res.status, data };
}

async function login(email: string, password: string): Promise<string> {
  const res = await reqJson<{ token: string }>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `login failed for ${email}`);
  return res.data.token;
}

async function createPublishedSurvey(
  definition: QuestionnaireDefinition,
  title = 'Update 22122026 Survey'
): Promise<{ projectId: string; questionnaireId: string; linkId: string; slug: string }> {
  seq += 1;
  const proj = await reqJson<{ id: string }>('/projects', {
    method: 'POST',
    token: pmToken,
    body: { name: `Update 22122026 Project ${seq}`, description: 'Feature verification' },
  });
  assert.equal(proj.status, 201);
  const q = await reqJson<{ id: string }>(`/projects/${proj.data.id}/questionnaires`, {
    method: 'POST',
    token: pmToken,
    body: { title: `${title} ${seq}` },
  });
  assert.equal(q.status, 201);
  const draft = await reqJson(`/questionnaires/${q.data.id}/draft`, {
    method: 'PUT',
    token: pmToken,
    body: definition,
  });
  assert.equal(draft.status, 200, `draft failed: ${JSON.stringify(draft.data)}`);
  const pub = await reqJson<{ link: { id: string; slug: string } }>(
    `/questionnaires/${q.data.id}/publish`,
    { method: 'POST', token: pmToken, body: { changeNote: 'Initial publish' } }
  );
  assert.equal(pub.status, 200, `publish failed: ${JSON.stringify(pub.data)}`);
  return {
    projectId: proj.data.id,
    questionnaireId: q.data.id,
    linkId: pub.data.link.id,
    slug: pub.data.link.slug,
  };
}

function makeSection(section: Record<string, unknown>) {
  return {
    startScript: null,
    endScript: null,
    validationScript: null,
    validationRules: [],
    condition: null,
    controlScript: null,
    ...section,
  } as never;
}

describe('Update_22122026 feature suite', () => {
  before(async () => {
    db = createDatabase(':memory:');
    seedDatabase(db);
    const app = createApp(db);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        resolve();
      });
    });
    pmToken = await login('pm@surveysystem.local', 'Manager@12345');
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('1: cascading tree selection, indeterminate states, and bulk dedupe', () => {
    const sections = [
      {
        id: 'root',
        parentId: null,
        questions: [{ stableId: 'rq1' }, { stableId: 'rq2' }],
      },
      {
        id: 'sub',
        parentId: 'root',
        questions: [{ stableId: 'sq1' }],
      },
      {
        id: 'subsub',
        parentId: 'sub',
        questions: [{ stableId: 'ssq1' }],
      },
    ];

    const subtree = getSectionSubtreeIds(sections, 'root');
    assert.deepEqual(
      new Set(subtree),
      new Set(['root', 'rq1', 'rq2', 'sub', 'sq1', 'subsub', 'ssq1'])
    );

    // Selecting a chapter cascades to every sub-chapter and question at every level.
    let selected = selectSectionSubtree(sections, 'root');
    for (const id of ['root', 'sub', 'subsub']) {
      assert.equal(getSectionSelectionState(sections, selected, id), 'checked');
    }

    // Deselecting a fully selected chapter clears its whole subtree.
    selected = toggleSectionSelection(sections, selected, 'root');
    assert.equal(selected.size, 0);
    assert.equal(getSectionSelectionState(sections, selected, 'root'), 'unchecked');

    // Partial selections produce an indeterminate parent state instead of checking it.
    selected = selectSectionSubtree(sections, 'root');
    selected = toggleQuestionSelection(sections, selected, 'ssq1');
    assert.equal(getSectionSelectionState(sections, selected, 'root'), 'partial');
    assert.equal(getSectionSelectionState(sections, selected, 'sub'), 'partial');
    assert.equal(getSectionSelectionState(sections, selected, 'subsub'), 'unchecked');
    // Parent ids that are no longer fully selected are sanitized out of the set.
    assert.equal(selected.has('root'), false);
    assert.equal(selected.has('sub'), false);

    // Checking a partially selected chapter selects the complete subtree again.
    selected = toggleSectionSelection(sections, selected, 'root');
    for (const id of ['root', 'sub', 'subsub']) {
      assert.equal(getSectionSelectionState(sections, selected, id), 'checked');
    }

    // Deselecting only the sub-chapter keeps the root partial.
    selected = toggleSectionSelection(sections, selected, 'sub');
    assert.equal(getSectionSelectionState(sections, selected, 'root'), 'partial');
    assert.equal(getSectionSelectionState(sections, selected, 'sub'), 'unchecked');
    assert.equal(selected.has('sq1'), false);
    assert.equal(selected.has('ssq1'), false);
    assert.equal(selected.has('rq1'), true);

    // Shift-range expansion cascades section references and deduplicates everything.
    const expanded = expandTreeSelection(sections, ['root', 'root', 'sub']);
    assert.equal(expanded.size, 7);
    const summary = summarizeTreeSelection(sections, [
      'root',
      'rq1',
      'rq1',
      'rq2',
      'sub',
      'sq1',
      'subsub',
      'ssq1',
      'root',
    ]);
    assert.deepEqual(
      new Set(summary.selectedQuestionIds),
      new Set(['rq1', 'rq2', 'sq1', 'ssq1'])
    );
    assert.deepEqual(new Set(summary.selectedSectionIds), new Set(['root', 'sub', 'subsub']));
    assert.deepEqual(summary.selectedRootSectionIds, ['root']);
    assert.deepEqual(new Set(summary.selectedSubSectionIds), new Set(['sub', 'subsub']));
  });

  it('2: other specify and exclusive options for SA, MA, Grid SA and Grid MA', async () => {
    const option = (id: string, label: string, code: number, extra: Record<string, unknown> = {}) => ({
      id,
      label,
      code,
      ...extra,
    });

    const definition: QuestionnaireDefinition = {
      sections: [
        makeSection({
          id: 'sec_choice',
          title: 'Choice settings',
          questions: [
            {
              stableId: 'q_sa',
              code: 'Q_SA',
              type: 'SINGLE_CHOICE',
              label: 'Single answer',
              required: false,
              options: [
                option('sa_a', 'SA A', 1),
                option('sa_b', 'SA B', 2, { allowSpecify: true, specifyPlaceholder: 'Enter SA details' }),
                option('sa_none', 'None SA', 9, { isExclusive: true }),
              ],
            },
            {
              stableId: 'q_ma',
              code: 'Q_MA',
              type: 'MULTIPLE_CHOICE',
              label: 'Multiple answer',
              required: false,
              options: [
                option('ma_a', 'MA A', 1),
                option('ma_b', 'MA B', 2, { allowSpecify: true }),
                option('ma_none', 'None MA', 9, { isExclusive: true }),
              ],
            },
            {
              stableId: 'q_gs',
              code: 'Q_GS',
              type: 'GRID_SINGLE',
              label: 'Grid single',
              required: false,
              gridRows: [option('gs_r1', 'Row 1', 1), option('gs_r2', 'Row 2', 2)],
              gridColumns: [
                option('gs_c1', 'Col 1', 1),
                option('gs_c2', 'Col 2', 2, { allowSpecify: true }),
                option('gs_c9', 'None GS', 9, { isExclusive: true }),
              ],
            },
            {
              stableId: 'q_gm',
              code: 'Q_GM',
              type: 'GRID_MULTI',
              label: 'Grid multi',
              required: false,
              gridRows: [option('gm_r1', 'Row 1', 1), option('gm_r2', 'Row 2', 2)],
              gridColumns: [
                option('gm_c1', 'Col 1', 1),
                option('gm_c2', 'Col 2', 2, { allowSpecify: true }),
                option('gm_c9', 'None GM', 9, { isExclusive: true }),
              ],
            },
          ],
        }),
      ],
    };

    const survey = await createPublishedSurvey(definition, 'Other Specify Exclusive');
    const qList = definition.sections[0].questions;
    const qSa = qList[0];
    const qMa = qList[1];
    const qGs = qList[2];
    const qGm = qList[3];

    // Client-side validation mirrors the same rules for all four types.
    assert.ok(validateQuestionAnswer(qSa, { value: 'sa_b', specifyTexts: {} }, qList, {}).error);
    assert.equal(
      validateQuestionAnswer(
        qSa,
        { value: 'sa_b', specifyTexts: { sa_b: 'Custom SA' } },
        qList,
        {}
      ).error,
      null
    );
    assert.ok(
      validateQuestionAnswer(qMa, ['ma_a', 'ma_none'], qList, {}).error,
      'MA exclusive cannot be combined'
    );
    assert.equal(validateQuestionAnswer(qMa, ['ma_none'], qList, {}).error, null);
    assert.ok(
      validateQuestionAnswer(qMa, { value: ['ma_b'], specifyTexts: {} }, qList, {}).error
    );
    assert.equal(
      validateQuestionAnswer(
        qMa,
        { value: ['ma_b'], specifyTexts: { ma_b: 'Custom MA' } },
        qList,
        {}
      ).error,
      null
    );
    assert.ok(
      validateQuestionAnswer(
        qGs,
        { values: { gs_r1: 'gs_c2' }, specifyTexts: {} },
        qList,
        {}
      ).error
    );
    assert.equal(
      validateQuestionAnswer(
        qGs,
        { values: { gs_r1: 'gs_c2', gs_r2: 'gs_c9' }, specifyTexts: { 'gs_r1:gs_c2': 'GS text' } },
        qList,
        {}
      ).error,
      null
    );
    assert.ok(
      validateQuestionAnswer(
        qGm,
        { values: { gm_r1: ['gm_c9', 'gm_c1'] }, specifyTexts: {} },
        qList,
        {}
      ).error,
      'Grid MA exclusive cannot be combined within a row'
    );
    // Grid rules are independent per row: exclusive in row 1, regular choice in row 2 is valid.
    assert.equal(
      validateQuestionAnswer(
        qGm,
        { values: { gm_r1: ['gm_c9'], gm_r2: ['gm_c1'] }, specifyTexts: {} },
        qList,
        {}
      ).error,
      null
    );
    assert.ok(
      validateQuestionAnswer(
        qGm,
        { values: { gm_r1: ['gm_c2'] }, specifyTexts: {} },
        qList,
        {}
      ).error
    );
    assert.equal(
      validateQuestionAnswer(
        qGm,
        { values: { gm_r1: ['gm_c2'], gm_r2: ['gm_c9'] }, specifyTexts: { 'gm_r1:gm_c2': 'GM text' } },
        qList,
        {}
      ).error,
      null
    );

    // Server-side validation rejects missing specify text and exclusive conflicts.
    const endpoint = `/public/surveys/${survey.slug}/responses`;

    const saMissing = await reqJson<{ fieldErrors: Record<string, string> }>(endpoint, {
      method: 'POST',
      body: { answers: { q_sa: { value: 'sa_b', specifyTexts: {} } } },
    });
    assert.equal(saMissing.status, 422);
    assert.ok(saMissing.data.fieldErrors.q_sa);

    const maExclusiveConflict = await reqJson<{ fieldErrors: Record<string, string> }>(endpoint, {
      method: 'POST',
      body: { answers: { q_ma: ['ma_a', 'ma_none'] } },
    });
    assert.equal(maExclusiveConflict.status, 422);
    assert.ok(maExclusiveConflict.data.fieldErrors.q_ma);

    const gsMissingSpecify = await reqJson<{ fieldErrors: Record<string, string> }>(endpoint, {
      method: 'POST',
      body: { answers: { q_gs: { values: { gs_r1: 'gs_c2' }, specifyTexts: {} } } },
    });
    assert.equal(gsMissingSpecify.status, 422);
    assert.ok(gsMissingSpecify.data.fieldErrors.q_gs);

    const gmExclusiveConflict = await reqJson<{ fieldErrors: Record<string, string> }>(endpoint, {
      method: 'POST',
      body: { answers: { q_gm: { values: { gm_r1: ['gm_c9', 'gm_c1'] } } } },
    });
    assert.equal(gmExclusiveConflict.status, 422);
    assert.ok(gmExclusiveConflict.data.fieldErrors.q_gm);

    // Valid submission saves specify text with each response shape and allows per-row exclusivity.
    const submitted = await reqJson<{ responseId: string; status: string }>(endpoint, {
      method: 'POST',
      body: {
        answers: {
          q_sa: { value: 'sa_b', specifyTexts: { sa_b: 'Custom SA' } },
          q_ma: { value: ['ma_b'], specifyTexts: { ma_b: 'Custom MA' } },
          q_gs: {
            values: { gs_r1: 'gs_c2', gs_r2: 'gs_c9' },
            specifyTexts: { 'gs_r1:gs_c2': 'GS text' },
          },
          q_gm: {
            values: { gm_r1: ['gm_c9'], gm_r2: ['gm_c2'] },
            specifyTexts: { 'gm_r2:gm_c2': 'GM text' },
          },
        },
      },
    });
    assert.equal(submitted.status, 201);
    assert.equal(submitted.data.status, 'COMPLETED');

    const detail = await reqJson<{
      answers: Array<{ questionStableId: string; value: unknown; textValue: string | null }>;
    }>(`/responses/${submitted.data.responseId}`, { token: pmToken });
    assert.equal(detail.status, 200);
    const byQ = new Map(detail.data.answers.map((a) => [a.questionStableId, a]));
    assert.deepEqual(byQ.get('q_sa')?.value, {
      value: 'sa_b',
      specifyTexts: { sa_b: 'Custom SA' },
    });
    assert.deepEqual(byQ.get('q_ma')?.value, {
      value: ['ma_b'],
      specifyTexts: { ma_b: 'Custom MA' },
    });
    assert.deepEqual(byQ.get('q_gs')?.value, {
      values: { gs_r1: 'gs_c2', gs_r2: 'gs_c9' },
      specifyTexts: { 'gs_r1:gs_c2': 'GS text' },
    });
    assert.deepEqual(byQ.get('q_gm')?.value, {
      values: { gm_r1: ['gm_c9'], gm_r2: ['gm_c2'] },
      specifyTexts: { 'gm_r2:gm_c2': 'GM text' },
    });
    assert.ok(byQ.get('q_sa')?.textValue?.includes('Custom SA'));
    assert.ok(byQ.get('q_gs')?.textValue?.includes('GS text'));
    assert.ok(byQ.get('q_gm')?.textValue?.includes('GM text'));

    // Exclusive selections alone are valid for MA and Grid SA rows.
    const exclusiveOnly = await reqJson<{ status: string }>(endpoint, {
      method: 'POST',
      body: {
        answers: {
          q_ma: ['ma_none'],
          q_gs: { values: { gs_r1: 'gs_c9', gs_r2: 'gs_c1' } },
        },
      },
    });
    assert.equal(exclusiveOnly.status, 201);
  });

  it('3: RandomAnswer / RandomGridChoice, excluded codes, stability and validation', async () => {
    const options = [
      { id: 'o1', label: 'One', code: 1 },
      { id: 'o2', label: 'Two', code: 2 },
      { id: 'o3', label: 'Three', code: 3 },
      { id: 'o4', label: 'Four', code: 4 },
      { id: 'o97', label: 'Excluded 97', code: 97 },
      { id: 'o99', label: 'Excluded 99', code: 99 },
    ];
    const columns = [
      { id: 'c1', label: 'C1', code: 1 },
      { id: 'c2', label: 'C2', code: 2 },
      { id: 'c3', label: 'C3', code: 3 },
      { id: 'c4', label: 'C4', code: 4 },
      { id: 'c97', label: 'C97', code: 97 },
      { id: 'c99', label: 'C99', code: 99 },
    ];

    const def: QuestionDef[] = [
      {
        stableId: 'q_ans',
        code: 'Q_ANS',
        type: 'SINGLE_CHOICE',
        label: 'Answer options',
        required: false,
        options,
        controlScript: 'RandomAnswer("Q_ANS", [97, 99]); return true;',
      },
      {
        stableId: 'q_grid',
        code: 'Q_GRID',
        type: 'GRID_SINGLE',
        label: 'Grid columns',
        required: false,
        gridRows: [{ id: 'r1', label: 'Row 1', code: 1 }],
        gridColumns: columns,
        controlScript: 'RandomGridChoice("Q_GRID", [97, 99]); return true;',
      },
      {
        stableId: 'q_msa',
        code: 'Q_MSA',
        type: 'MULTIPLE_CHOICE',
        label: 'Multi options',
        required: false,
        options: options.map((o) => ({ ...o, id: `m_${o.id}` })),
      },
      {
        stableId: 'q_gma',
        code: 'Q_GMA',
        type: 'GRID_MULTI',
        label: 'Grid multi',
        required: false,
        gridRows: [{ id: 'r1', label: 'Row 1', code: 1 }],
        gridColumns: columns.map((c) => ({ ...c, id: `m_${c.id}` })),
      },
    ];

    // Deterministic shuffle keeps excluded codes at their original positions.
    const key = '42|q_ans|options';
    const order1 = computeRandomizedOrderIds(options, [97, 99], key);
    const order2 = computeRandomizedOrderIds(options, [97, 99], key);
    assert.deepEqual(order1, order2);
    assert.equal(order1.length, options.length);
    assert.equal(order1[4], 'o97');
    assert.equal(order1[5], 'o99');
    assert.deepEqual(new Set(order1.slice(0, 4)), new Set(['o1', 'o2', 'o3', 'o4']));
    const variations = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((seed) =>
        computeRandomizedOrderIds(options, [97, 99], `seed-${seed}|q_ans|options`).join(',')
      )
    );
    assert.ok(variations.size > 1, 'different respondent seeds should produce different orders');

    // Control script for SA/MA options.
    const control = evaluateControlScript(def[0], def, {}, undefined, undefined, 42);
    assert.equal(control.visible, true);
    assert.deepEqual(control.optionOrder, order1);
    assert.deepEqual(control.randomizations?.q_ans?.optionOrder, order1);

    // Stable across repeated evaluations (Back/Next and resume use the same seed).
    const controlAgain = evaluateControlScript(def[0], def, {}, undefined, undefined, 42);
    assert.deepEqual(controlAgain.optionOrder, order1);

    // `this` (bare or quoted) targets the current question without hard-coding its code.
    const thisAnswer = { ...def[0], controlScript: 'RandomAnswer(this, [97, 99]); return true;' };
    const thisAnswerRes = evaluateControlScript(thisAnswer, def, {}, undefined, undefined, 42);
    assert.deepEqual(thisAnswerRes.optionOrder, order1);
    const quotedThisAnswer = {
      ...def[0],
      controlScript: 'RandomAnswer("this", [97, 99]); return true;',
    };
    assert.deepEqual(
      evaluateControlScript(quotedThisAnswer, def, {}, undefined, undefined, 42).optionOrder,
      order1
    );
    const msa = { ...def[2], controlScript: 'RandomAnswer("Q_MSA", [97, 99]); return true;' };
    const msaControl = evaluateControlScript(msa, [msa], {}, undefined, undefined, 11);
    assert.equal(msaControl.optionOrder?.length, 6);
    assert.equal(msaControl.optionOrder?.[4], 'm_o97');
    assert.equal(msaControl.optionOrder?.[5], 'm_o99');

    // Control script for Grid SA / Grid MA columns.
    const gridControl = evaluateControlScript(def[1], def, {}, undefined, undefined, 42);
    assert.equal(gridControl.visible, true);
    assert.equal(gridControl.columnOrder?.length, 6);
    assert.equal(gridControl.columnOrder?.[4], 'c97');
    assert.equal(gridControl.columnOrder?.[5], 'c99');
    assert.deepEqual(
      new Set(gridControl.columnOrder?.slice(0, 4)),
      new Set(['c1', 'c2', 'c3', 'c4'])
    );
    const thisGrid = { ...def[1], controlScript: 'RandomGridChoice(this, [97, 99]); return true;' };
    assert.deepEqual(
      evaluateControlScript(thisGrid, def, {}, undefined, undefined, 42).columnOrder,
      gridControl.columnOrder
    );
    const gma = { ...def[3], controlScript: 'RandomGridChoice("Q_GMA", [97, 99]); return true;' };
    const gmaControl = evaluateControlScript(gma, [gma], {}, undefined, undefined, 13);
    const thisGridMulti = {
      ...def[3],
      controlScript: 'RandomGridChoice("this", [97, 99]); return true;',
    };
    assert.deepEqual(
      evaluateControlScript(thisGridMulti, [def[3]], {}, undefined, undefined, 13).columnOrder,
      gmaControl.columnOrder
    );
    assert.equal(gmaControl.columnOrder?.[4], 'm_c97');
    assert.equal(gmaControl.columnOrder?.[5], 'm_c99');

    // Cross-type calls are ignored safely.
    const wrongType = { ...def[1], controlScript: 'RandomAnswer("Q_GRID"); return true;' };
    const wrongTypeRes = evaluateControlScript(wrongType, [wrongType], {});
    assert.equal(wrongTypeRes.optionOrder, undefined);
    const wrongType2 = { ...def[0], controlScript: 'RandomGridChoice("Q_ANS"); return true;' };
    assert.equal(evaluateControlScript(wrongType2, [wrongType2], {}).columnOrder, undefined);

    // Section Start script can randomize multiple questions for the whole section.
    const section = makeSection({
      id: 'sec_rand',
      title: 'Random section',
      questions: [
        { ...def[0], controlScript: null },
        { ...def[1], controlScript: null },
      ],
      startScript: 'RandomAnswer("Q_ANS", [97, 99]); RandomGridChoice("Q_GRID", [97, 99]);',
    });
    const sectionAll = section.questions as QuestionDef[];
    const sectionState = evaluateSectionState(section, sectionAll, {}, {}, undefined, 42);
    assert.equal(sectionState.randomizations?.q_ans?.optionOrder?.[4], 'o97');
    assert.equal(sectionState.randomizations?.q_grid?.columnOrder?.[4], 'c97');
    const sectionStateAgain = evaluateSectionState(section, sectionAll, {}, {}, undefined, 42);
    assert.deepEqual(
      sectionStateAgain.randomizations?.q_ans?.optionOrder,
      sectionState.randomizations?.q_ans?.optionOrder
    );

    // Code editor validation recognizes both built-in functions (case-insensitive).
    const validScript = validateScript(
      'RandomAnswer("Q_ANS", [97, 99]);\nRandomGridChoice("Q_GRID", [97, 99]);',
      { questionCodes: ['Q_ANS', 'Q_GRID'] }
    );
    assert.equal(
      validateScript('RandomAnswer(this, [97, 99]);\nRandomGridChoice(this, [97, 99]);', {
        questionCodes: ['Q_ANS', 'Q_GRID'],
      }).valid,
      true
    );
    assert.equal(validScript.valid, true, JSON.stringify(validScript.errors));
    assert.equal(validScript.errors.length, 0);
    assert.equal(
      validateScript('randomanswer("Q_ANS"); randomgridchoice("Q_GRID");', {
        questionCodes: ['Q_ANS', 'Q_GRID'],
      }).valid,
      true
    );
    assert.equal(validateScript('randomBogus("Q_ANS");', { questionCodes: ['Q_ANS'] }).valid, false);

    const questionnaire: QuestionnaireDefinition = {
      sections: [
        makeSection({
          id: 'sec_answers',
          title: 'Answers',
          startScript:
            'RandomAnswer("Q_ANS", [97, 99]);\nRandomGridChoice("Q_GRID", [97, 99]);',
          questions: [
            { ...def[0], controlScript: 'RandomAnswer("Q_ANS", [97, 99]); return true;' },
            {
              ...def[1],
              controlScript: 'RandomGridChoice("Q_GRID", [97, 99]); return true;',
            },
          ],
        }),
      ],
    };
    const definitionIssues = validateDefinitionScripts(questionnaire);
    assert.equal(definitionIssues.length, 0, JSON.stringify(definitionIssues));

    // Draft save/publish accepts the functions, and saved answers still use option data
    // rather than a display position.
    const survey = await createPublishedSurvey(questionnaire, 'Randomization');
    const submit = await reqJson<{ responseId: string; status: string }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: { answers: { q_ans: 'o97', q_grid: { values: { r1: 'c99' } } } },
      }
    );
    assert.equal(submit.status, 201, JSON.stringify(submit.data));
    const detail = await reqJson<{
      answers: Array<{ questionStableId: string; value: unknown; numericValue?: number | null }>;
    }>(`/responses/${submit.data.responseId}`, { token: pmToken });
    const byQ = new Map(detail.data.answers.map((a) => [a.questionStableId, a]));
    assert.equal(byQ.get('q_ans')?.value, 'o97');
    assert.deepEqual(byQ.get('q_grid')?.value, { values: { r1: 'c99' } });
  });

  it('4: excluded codes keep their exact slots and chapter Show/Hide code can randomize', () => {
    const columns = [1, 2, 3, 4, 5, 6].map((code) => ({
      id: `c${code}`,
      label: `C${code}`,
      code,
    }));
    const order = computeRandomizedOrderIds(columns, [2, 3, 6], 'seed-mid');
    assert.equal(order.length, 6);
    // Excluded codes [2, 3, 6] stay at their original 1-based positions 2, 3, 6.
    assert.equal(order[1], 'c2');
    assert.equal(order[2], 'c3');
    assert.equal(order[5], 'c6');
    assert.deepEqual(
      new Set([order[0], order[3], order[4]]),
      new Set(['c1', 'c4', 'c5'])
    );

    const question = {
      stableId: 'q_vis',
      code: 'Q_VIS',
      type: 'SINGLE_CHOICE',
      label: 'Visibility randomized',
      required: false,
      conditionMode: 'simple',
      options: [
        { id: 'v1', label: 'One', code: 1 },
        { id: 'v2', label: 'Two', code: 2 },
        { id: 'v3', label: 'Three', code: 3 },
      ],
    } as QuestionDef;
    const section = makeSection({
      id: 'sec_vis',
      title: 'Visibility random',
      conditionMode: 'code',
      visibilityScript: 'RandomAnswer("Q_VIS", [2]);\nshow();',
      questions: [question],
    });
    const state = evaluateSectionState(section, [question], {}, {}, undefined, 99);
    assert.equal(state.visible, true);
    assert.equal(state.randomizations?.q_vis?.optionOrder?.length, 3);
    assert.equal(state.randomizations?.q_vis?.optionOrder?.[1], 'v2');
  });
});
