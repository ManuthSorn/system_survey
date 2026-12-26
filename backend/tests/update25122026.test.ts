import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';
import type { QuestionnaireDefinition } from '../src/types/survey';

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
  const text = res.status === 204 ? '' : await res.text();
  let data: T;
  try {
    data = (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error(`Non-JSON response ${res.status} for ${options.method || 'GET'} ${path}: ${text.slice(0, 500)}`);
  }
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

function makeDefinition(): QuestionnaireDefinition {
  return {
    sections: [
      {
        id: 'sec_main',
        title: 'Main',
        description: '',
        questions: [
          {
            stableId: 'q_gender',
            code: 'Q_GENDER',
            type: 'SINGLE_CHOICE',
            label: 'Gender',
            required: true,
            options: [
              { id: 'm', label: 'Male', code: 1 },
              { id: 'f', label: 'Female', code: 2 },
            ],
          },
          {
            stableId: 'q_age',
            code: 'Q_AGE',
            type: 'NUMBER',
            label: 'Age',
            required: true,
          },
          {
            stableId: 'q_region',
            code: 'Q_REGION',
            type: 'SINGLE_CHOICE',
            label: 'Region',
            required: true,
            options: [
              { id: 'north', label: 'North', code: 1 },
              { id: 'south', label: 'South', code: 2 },
            ],
          },
          {
            stableId: 'q_interest',
            code: 'Q_INTEREST',
            type: 'MULTIPLE_CHOICE',
            label: 'Interests',
            required: true,
            options: [
              { id: 'a', label: 'Alpha', code: 1 },
              { id: 'b', label: 'Beta', code: 2 },
              { id: 'c', label: 'Gamma', code: 3 },
            ],
          },
        ],
        startScript: null,
        endScript: null,
        validationScript: null,
        validationRules: [],
        condition: null,
        controlScript: null,
      },
    ],
  } as never;
}

async function createPublishedSurvey(
  definition: QuestionnaireDefinition,
  title = 'Update 25122026 Survey'
): Promise<{ projectId: string; questionnaireId: string; linkId: string; slug: string }> {
  seq += 1;
  const proj = await reqJson<{ id: string }>('/projects', {
    method: 'POST',
    token: pmToken,
    body: { name: `Update 25122026 Project ${seq}`, description: 'Feature verification' },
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

async function submit(slug: string, answers: Record<string, unknown>) {
  return reqJson<{ responseId?: string; error?: string; code?: string }>(
    `/public/surveys/${slug}/responses`,
    { method: 'POST', body: { answers } }
  );
}

describe('Update_25122026 multi-question analysis & quota suite', () => {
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

  it('multi-question crosstab, MA counting, subtotals, saved tables CRUD and breakdown', async () => {
    const survey = await createPublishedSurvey(makeDefinition());
    const patch = await reqJson(`/links/${survey.linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: { mode: 'PRODUCTION' },
    });
    assert.equal(patch.status, 200);

    const responses = [
      { q_gender: 'f', q_age: 22, q_region: 'north', q_interest: ['a', 'b'] },
      { q_gender: 'm', q_age: 30, q_region: 'north', q_interest: ['b'] },
      { q_gender: 'f', q_age: 40, q_region: 'south', q_interest: ['a', 'c'] },
      { q_gender: 'm', q_age: 19, q_region: 'south', q_interest: ['c'] },
    ];
    for (const answers of responses) {
      const res = await submit(survey.slug, answers);
      assert.equal(res.status, 201, `submit failed: ${JSON.stringify(res.data)}`);
    }

    // 3-question combination: rows = gender + age, cols = region
    const cross = await reqJson<{
      rowDimensions: Array<{ stableId: string }>;
      colDimensions: Array<{ stableId: string }>;
      rowNodes: Array<{
        key: string;
        label: string;
        depth: number;
        isSubtotal: boolean;
        count: number;
        dimensionStableId: string;
      }>;
      colNodes: Array<{ key: string; label: string; count: number }>;
      matrix: number[][];
      matrixTotalPercent: number[][];
      totalResponses: number;
      grandTotal: number;
    }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?rows=q_gender,q_age&cols=q_region`,
      { token: pmToken }
    );
    assert.equal(cross.status, 200, JSON.stringify(cross.data));
    assert.equal(cross.data.rowDimensions.length, 2);
    assert.equal(cross.data.colDimensions.length, 1);
    assert.equal(cross.data.totalResponses, 4);
    assert.equal(cross.data.grandTotal, 4);

    const genderSub = cross.data.rowNodes.find(
      (n) => n.dimensionStableId === 'q_gender' && n.label === 'Female' && n.isSubtotal
    );
    assert.ok(genderSub, 'expected Female subtotal row');
    assert.equal(genderSub?.count, 2);
    const northIdx = cross.data.colNodes.findIndex((n) => n.label === 'North');
    const southIdx = cross.data.colNodes.findIndex((n) => n.label === 'South');
    assert.ok(northIdx >= 0 && southIdx >= 0);
    const femaleRowIdx = cross.data.rowNodes.findIndex((n) => n.key === genderSub?.key);
    assert.equal(cross.data.matrix[femaleRowIdx][northIdx], 1);
    assert.equal(cross.data.matrix[femaleRowIdx][southIdx], 1);

    const age22 = cross.data.rowNodes.find(
      (n) =>
        n.dimensionStableId === 'q_age' &&
        n.label === '22' &&
        n.key.startsWith(`${genderSub?.key}\u0001`)
    );
    assert.ok(age22, 'expected nested age row');
    assert.equal(age22?.depth, 1);
    const age22Idx = cross.data.rowNodes.findIndex((n) => n.key === age22?.key);
    assert.equal(cross.data.matrix[age22Idx][northIdx], 1);
    assert.equal(cross.data.matrix[age22Idx][southIdx], 0);

    // MA question: respondent counted in every selected option, percentages based on respondents
    const maCross = await reqJson<{
      rowNodes: Array<{ label: string; count: number }>;
      colNodes: Array<{ label: string; count: number }>;
      matrix: number[][];
      matrixTotalPercent: number[][];
      totalResponses: number;
    }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?rows=q_interest&cols=q_region`,
      { token: pmToken }
    );
    assert.equal(maCross.status, 200, JSON.stringify(maCross.data));
    assert.equal(maCross.data.totalResponses, 4);
    const alphaIdx = maCross.data.rowNodes.findIndex((n) => n.label === 'Alpha');
    const betaIdx = maCross.data.rowNodes.findIndex((n) => n.label === 'Beta');
    const gammaIdx = maCross.data.rowNodes.findIndex((n) => n.label === 'Gamma');
    const maNorth = maCross.data.colNodes.findIndex((n) => n.label === 'North');
    const maSouth = maCross.data.colNodes.findIndex((n) => n.label === 'South');
    assert.equal(maCross.data.matrix[alphaIdx][maNorth], 1);
    assert.equal(maCross.data.matrix[alphaIdx][maSouth], 1);
    assert.equal(maCross.data.matrix[betaIdx][maNorth], 2);
    assert.equal(maCross.data.matrix[betaIdx][maSouth], 0);
    assert.equal(maCross.data.matrix[gammaIdx][maNorth], 0);
    assert.equal(maCross.data.matrix[gammaIdx][maSouth], 2);
    // Sum of row totals (6) exceeds respondent count (4)
    const rowTotalSum = maCross.data.rowNodes.reduce((sum, n) => sum + n.count, 0);
    assert.equal(rowTotalSum, 6);
    assert.equal(maCross.data.matrixTotalPercent[betaIdx][maNorth], 50);

    // Saved cross-table CRUD
    const created = await reqJson<{
      table: { id: string; name: string; rowQuestions: string[]; colQuestions: string[] };
    }>(`/questionnaires/${survey.questionnaireId}/data/tables`, {
      method: 'POST',
      token: pmToken,
      body: {
        kind: 'CROSSTAB',
        name: 'Gender × Age × Region',
        config: { rowQuestions: ['q_gender', 'q_age'], colQuestions: ['q_region'] },
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const tableId = created.data.table.id;
    assert.deepEqual(created.data.table.rowQuestions, ['q_gender', 'q_age']);

    const list = await reqJson<{ items: Array<{ id: string }> }>(
      `/questionnaires/${survey.questionnaireId}/data/tables?kind=CROSSTAB`,
      { token: pmToken }
    );
    assert.equal(list.status, 200);
    assert.equal(list.data.items.length, 1);

    const renamed = await reqJson<{ table: { name: string; colQuestions: string[] } }>(
      `/data/tables/${tableId}`,
      {
        method: 'PATCH',
        token: pmToken,
        body: {
          name: 'Renamed Cross-table',
          config: { rowQuestions: ['q_gender', 'q_age'], colQuestions: ['q_region', 'q_interest'] },
        },
      }
    );
    assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
    assert.equal(renamed.data.table.name, 'Renamed Cross-table');
    assert.deepEqual(renamed.data.table.colQuestions, ['q_region', 'q_interest']);

    const byTable = await reqJson<{ totalResponses: number; rowDimensions: unknown[] }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?tableId=${tableId}`,
      { token: pmToken }
    );
    assert.equal(byTable.status, 200);
    assert.equal(byTable.data.totalResponses, 4);
    assert.equal(byTable.data.rowDimensions.length, 2);

    const dup = await reqJson<{ table: { id: string; name: string } }>(
      `/data/tables/${tableId}/duplicate`,
      { method: 'POST', token: pmToken, body: {} }
    );
    assert.equal(dup.status, 201);
    assert.notEqual(dup.data.table.id, tableId);
    assert.ok(dup.data.table.name.includes('copy'));

    const del = await reqJson(`/data/tables/${dup.data.table.id}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(del.status, 204);

    // Multi-question breakdown with MA target
    const breakdown = await reqJson<{
      totalResponses: number;
      categories: Array<{ label: string; count: number; percent: number }>;
      splitDimensions: Array<{ stableId: string }>;
      splits: Array<{
        label: string;
        count: number;
        depth: number;
        isSubtotal: boolean;
        distribution: Array<{ label: string; count: number; percent: number }>;
      }>;
    }>(
      `/questionnaires/${survey.questionnaireId}/data/breakdown?question=q_interest&by=q_gender,q_region`,
      { token: pmToken }
    );
    assert.equal(breakdown.status, 200, JSON.stringify(breakdown.data));
    assert.equal(breakdown.data.splitDimensions.length, 2);
    const alphaCat = breakdown.data.categories.find((c) => c.label === 'Alpha');
    assert.equal(alphaCat?.count, 2);
    assert.equal(alphaCat?.percent, 50);
    const femaleSplit = breakdown.data.splits.find(
      (s) => s.label === 'Female' && s.isSubtotal
    );
    assert.ok(femaleSplit, 'expected Female subtotal split');
    assert.equal(femaleSplit?.count, 2);
    const splitAlpha = femaleSplit?.distribution.find((d) => d.label === 'Alpha');
    assert.equal(splitAlpha?.count, 2);
    assert.equal(splitAlpha?.percent, 100);
    const splitBeta = femaleSplit?.distribution.find((d) => d.label === 'Beta');
    assert.equal(splitBeta?.count, 1);
    assert.equal(splitBeta?.percent, 50);

    // Saved breakdown table
    const bdTable = await reqJson<{ table: { id: string } }>(
      `/questionnaires/${survey.questionnaireId}/data/tables`,
      {
        method: 'POST',
        token: pmToken,
        body: {
          kind: 'BREAKDOWN',
          name: 'Interest by Gender and Region',
          config: { questionStableId: 'q_interest', splitBy: ['q_gender', 'q_region'] },
        },
      }
    );
    assert.equal(bdTable.status, 201, JSON.stringify(bdTable.data));
    const bdByTable = await reqJson<{ splitDimensions: unknown[] }>(
      `/questionnaires/${survey.questionnaireId}/data/breakdown?tableId=${bdTable.data.table.id}`,
      { token: pmToken }
    );
    assert.equal(bdByTable.status, 200);
    assert.equal(bdByTable.data.splitDimensions.length, 2);
  });

  it('multi-question quota with numeric ranges, MA unique respondents, enforcement and option/question sync', async () => {
    const definition = makeDefinition();
    const survey = await createPublishedSurvey(definition, 'Composite Quota Survey');
    const patch = await reqJson(`/links/${survey.linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: { mode: 'PRODUCTION' },
    });
    assert.equal(patch.status, 200);

    const responses = [
      { q_gender: 'f', q_age: 22, q_region: 'north', q_interest: ['a', 'b'] },
      { q_gender: 'm', q_age: 30, q_region: 'north', q_interest: ['b'] },
      { q_gender: 'f', q_age: 40, q_region: 'south', q_interest: ['a', 'c'] },
      { q_gender: 'm', q_age: 19, q_region: 'south', q_interest: ['c'] },
    ];
    for (const answers of responses) {
      const res = await submit(survey.slug, answers);
      assert.equal(res.status, 201, `submit failed: ${JSON.stringify(res.data)}`);
    }

    // Configure dimensions: gender, age ranges, MA interests
    const cfg1 = await reqJson<{
      link: {
        quotaConfig: {
          dimensions: Array<{ questionStableId: string; categories?: Array<{ value: string; label: string }> }>;
          cells: Array<{ values: Record<string, string>; target: number; label: string; completed: number }>;
          uniqueRespondents: number;
          totalCompleted: number;
          totalTarget: number;
        };
      };
    }>(`/links/${survey.linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: {
        quotaConfig: {
          dimensions: [
            { questionStableId: 'q_gender', optionIds: ['f', 'm'] },
            {
              questionStableId: 'q_age',
              ranges: [
                { id: 'r_young', min: 18, max: 25 },
                { id: 'r_mid', min: 26, max: 35 },
                { id: 'r_old', min: 36, max: null },
              ],
            },
            { questionStableId: 'q_interest', optionIds: ['a', 'b', 'c'] },
          ],
          cells: [],
        },
      },
    });
    assert.equal(cfg1.status, 200, JSON.stringify(cfg1.data));
    const generated = cfg1.data.link.quotaConfig;
    assert.equal(generated.dimensions.length, 3);
    assert.equal(generated.cells.length, 18); // 2 * 3 * 3
    const ageDim = generated.dimensions.find((d) => d.questionStableId === 'q_age');
    assert.deepEqual(
      ageDim?.categories?.map((c) => c.label),
      ['18–25', '26–35', '36+']
    );

    // Set targets on selected cells
    const targets: Record<string, number> = {
      'q_age=r_young|q_gender=f|q_interest=a': 1,
      'q_age=r_mid|q_gender=m|q_interest=b': 1,
      'q_age=r_old|q_gender=f|q_interest=c': 2,
    };
    const cellsWithTargets = generated.cells.map((cell) => {
      const key = Object.keys(cell.values)
        .sort()
        .map((k) => `${k}=${cell.values[k]}`)
        .join('|');
      return { values: cell.values, target: targets[key] ?? 0 };
    });
    const cfg2 = await reqJson<{
      link: {
        quotaConfig: {
          cells: Array<{
            values: Record<string, string>;
            target: number;
            completed: number;
            remaining: number;
            percent: number;
            isFull: boolean;
            label: string;
          }>;
          uniqueRespondents: number;
          totalCompleted: number;
          totalTarget: number;
        };
      };
    }>(`/links/${survey.linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: {
        quotaConfig: {
          dimensions: generated.dimensions.map((d) => ({
            questionStableId: d.questionStableId,
            ...(d.questionStableId === 'q_age'
              ? {
                  ranges: [
                    { id: 'r_young', min: 18, max: 25 },
                    { id: 'r_mid', min: 26, max: 35 },
                    { id: 'r_old', min: 36, max: null },
                  ],
                }
              : { optionIds: d.categories?.map((c) => c.value) || [] }),
          })),
          cells: cellsWithTargets,
        },
      },
    });
    assert.equal(cfg2.status, 200, JSON.stringify(cfg2.data));
    const qc = cfg2.data.link.quotaConfig;
    assert.equal(qc.totalTarget, 4);
    assert.equal(qc.uniqueRespondents, 4);
    // r1 matches a & b, r2 matches b, r3 matches a & c, r4 matches c => 6 cell hits
    assert.equal(qc.totalCompleted, 6);
    const youngFemaleA = qc.cells.find(
      (c) =>
        c.values.q_gender === 'f' &&
        c.values.q_age === 'r_young' &&
        c.values.q_interest === 'a'
    );
    assert.equal(youngFemaleA?.target, 1);
    assert.equal(youngFemaleA?.completed, 1);
    assert.equal(youngFemaleA?.remaining, 0);
    assert.equal(youngFemaleA?.percent, 100);
    assert.equal(youngFemaleA?.isFull, true);
    assert.ok(youngFemaleA?.label.includes('18–25'));

    // Quota progress endpoint exposes composite cells
    const quotaData = await reqJson<{
      quotaConfigs: Array<{
        linkId: string;
        cells: Array<{ id: string; completed: number; target: number }>;
        uniqueRespondents: number;
      }>;
    }>(`/questionnaires/${survey.questionnaireId}/data/quota`, { token: pmToken });
    assert.equal(quotaData.status, 200);
    assert.equal(quotaData.data.quotaConfigs.length, 1);
    assert.equal(quotaData.data.quotaConfigs[0].uniqueRespondents, 4);
    assert.equal(quotaData.data.quotaConfigs[0].cells.length, 18);

    // Enforcement: cell m / 26-35 / b is full (1/1)
    const blocked = await submit(survey.slug, {
      q_gender: 'm',
      q_age: 30,
      q_region: 'north',
      q_interest: ['b'],
    });
    assert.equal(blocked.status, 403, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'QUOTA_REACHED');

    const precheck = await reqJson<{ code?: string }>(
      `/public/surveys/${survey.slug}/check-quota`,
      {
        method: 'POST',
        body: {
          answers: { q_gender: 'm', q_age: 30, q_region: 'north', q_interest: ['b'] },
        },
      }
    );
    assert.equal(precheck.status, 403);
    assert.equal(precheck.data.code, 'QUOTA_REACHED');

    // A different cell (not full) is accepted
    const allowed = await submit(survey.slug, {
      q_gender: 'f',
      q_age: 40,
      q_region: 'south',
      q_interest: ['b'],
    });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.data));

    // Rename option label and delete option 'c' + delete question q_region in draft
    const nextDef = makeDefinition();
    const interestQ = nextDef.sections[0].questions.find((q) => q.stableId === 'q_interest')!;
    interestQ.options = [
      { id: 'a', label: 'Alpha Renamed', code: 1 },
      { id: 'b', label: 'Beta', code: 2 },
    ];
    nextDef.sections[0].questions = nextDef.sections[0].questions.filter(
      (q) => q.stableId !== 'q_region'
    );
    const draft = await reqJson(`/questionnaires/${survey.questionnaireId}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: nextDef,
    });
    assert.equal(draft.status, 200, JSON.stringify(draft.data));

    const linksAfter = await reqJson<{
      items: Array<{
        id: string;
        quotaConfig: {
          dimensions: Array<{ questionStableId: string; categories?: Array<{ value: string; label: string }> }>;
          cells: Array<{
            values: Record<string, string>;
            target: number;
            label: string;
            valueLabels: Record<string, string>;
          }>;
        };
      }>;
    }>(`/questionnaires/${survey.questionnaireId}/links`, { token: pmToken });
    assert.equal(linksAfter.status, 200);
    const afterCfg = linksAfter.data.items.find((l) => l.id === survey.linkId)!.quotaConfig;
    const interestDim = afterCfg.dimensions.find((d) => d.questionStableId === 'q_interest');
    assert.deepEqual(
      interestDim?.categories?.map((c) => c.value),
      ['a', 'b']
    );
    assert.equal(afterCfg.cells.length, 12); // 2 * 3 * 2
    const renamedCell = afterCfg.cells.find(
      (c) => c.values.q_interest === 'a' && c.values.q_gender === 'f' && c.values.q_age === 'r_young'
    );
    assert.ok(renamedCell);
    assert.equal(renamedCell?.target, 1, 'target preserved after option deletion');
    assert.ok(renamedCell?.label.includes('Alpha Renamed'));
    assert.equal(renamedCell?.valueLabels.q_interest, 'Alpha Renamed');
    assert.equal(
      afterCfg.cells.some((c) => c.values.q_interest === 'c'),
      false,
      'deleted option cells removed'
    );
  });

  it('prunes saved analysis tables when questions are deleted', async () => {
    const survey = await createPublishedSurvey(makeDefinition(), 'Prune Analysis Survey');
    const t1 = await reqJson<{ table: { id: string } }>(
      `/questionnaires/${survey.questionnaireId}/data/tables`,
      {
        method: 'POST',
        token: pmToken,
        body: {
          kind: 'CROSSTAB',
          name: 'Region only column',
          config: { rowQuestions: ['q_gender'], colQuestions: ['q_region'] },
        },
      }
    );
    assert.equal(t1.status, 201);
    const t2 = await reqJson<{ table: { id: string } }>(
      `/questionnaires/${survey.questionnaireId}/data/tables`,
      {
        method: 'POST',
        token: pmToken,
        body: {
          kind: 'CROSSTAB',
          name: 'Region and interest columns',
          config: { rowQuestions: ['q_gender'], colQuestions: ['q_region', 'q_interest'] },
        },
      }
    );
    assert.equal(t2.status, 201);
    const bd = await reqJson<{ table: { id: string } }>(
      `/questionnaires/${survey.questionnaireId}/data/tables`,
      {
        method: 'POST',
        token: pmToken,
        body: {
          kind: 'BREAKDOWN',
          name: 'Breakdown with region split',
          config: { questionStableId: 'q_gender', splitBy: ['q_region', 'q_interest'] },
        },
      }
    );
    assert.equal(bd.status, 201);

    const nextDef = makeDefinition();
    nextDef.sections[0].questions = nextDef.sections[0].questions.filter(
      (q) => q.stableId !== 'q_region'
    );
    const draft = await reqJson(`/questionnaires/${survey.questionnaireId}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: nextDef,
    });
    assert.equal(draft.status, 200, JSON.stringify(draft.data));

    const tables = await reqJson<{
      items: Array<{ id: string; kind: string; colQuestions: string[]; splitBy: string[] }>;
    }>(`/questionnaires/${survey.questionnaireId}/data/tables`, { token: pmToken });
    assert.equal(tables.status, 200);
    const ids = tables.data.items.map((t) => t.id);
    assert.equal(ids.includes(t1.data.table.id), false, 'table with no remaining columns deleted');
    const keptCross = tables.data.items.find((t) => t.id === t2.data.table.id);
    assert.ok(keptCross);
    assert.deepEqual(keptCross?.colQuestions, ['q_interest']);
    const keptBd = tables.data.items.find((t) => t.id === bd.data.table.id);
    assert.ok(keptBd);
    assert.deepEqual(keptBd?.splitBy, ['q_interest']);
  });
});
