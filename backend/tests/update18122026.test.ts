import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';
import { evaluateControlScript } from '../src/utils/surveyScript';
import { validateSurveySubmission } from '../src/utils/validation';
import type { QuestionDef, QuestionnaireDefinition } from '../src/types/survey';

let db: AppDatabase;
let server: http.Server;
let baseUrl: string;
let pmToken = '';
let adminToken = '';
let viewerToken = '';
let viewerId = '';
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
  title = 'Update Test Survey'
): Promise<{ projectId: string; questionnaireId: string; linkId: string; slug: string }> {
  seq += 1;
  const proj = await reqJson<{ id: string }>('/projects', {
    method: 'POST',
    token: pmToken,
    body: { name: `Update 18122026 Project ${seq}`, description: 'Feature verification' },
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

describe('Update_18122026 feature suite', () => {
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
    adminToken = await login('admin@surveysystem.local', 'Admin@12345');
    viewerToken = await login('viewer@surveysystem.local', 'Viewer@12345');
    const users = await reqJson<{ items: Array<{ id: string; email: string }> }>(
      '/users?search=viewer@surveysystem.local',
      { token: adminToken }
    );
    viewerId = users.data.items[0]?.id || '';
    assert.ok(viewerId, 'viewer seed user must exist');
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('1-3: exclusive options, special answers, date modes and hidden chapters', async () => {
    const definition: QuestionnaireDefinition = {
      sections: [
        {
          id: 'sec_main',
          title: 'Main',
          questions: [
            {
              stableId: 'q_ma',
              code: 'Q_MA',
              type: 'MULTIPLE_CHOICE',
              label: 'Brands used',
              required: true,
              options: [
                { id: 'a', label: 'Brand A', code: 1 },
                { id: 'b', label: 'Brand B', code: 2 },
                { id: 'none', label: 'None of the above', code: 9, isExclusive: true },
              ],
            },
            {
              stableId: 'q_num',
              code: 'Q_NUM',
              type: 'NUMBER',
              label: 'Monthly spend',
              required: true,
              validation: { min: 1, max: 10 },
              specialAnswers: [{ id: 'sp_dk', label: "Don't know", code: 'DK' }],
            },
            {
              stableId: 'q_text',
              code: 'Q_TEXT',
              type: 'SHORT_TEXT',
              label: 'Comments',
              required: true,
              specialAnswers: [{ id: 'sp_ref', label: 'Refused', code: 'REF' }],
            },
            {
              stableId: 'q_date',
              code: 'Q_DATE',
              type: 'DATE',
              label: 'Interview date & time',
              required: true,
              dateMode: 'datetime',
              dateDefault: 'now',
              dateMin: '2026-01-01T00:00',
              dateMax: '2026-12-31T23:59',
            },
          ],
          startScript: null,
          endScript: null,
          validationScript: null,
          validationRules: [],
          condition: null,
          controlScript: null,
        } as never,
        {
          id: 'sec_hidden',
          title: 'Hidden chapter',
          questions: [
            {
              stableId: 'q_hidden',
              code: 'Q_HIDDEN',
              type: 'SHORT_TEXT',
              label: 'Should never be asked',
              required: true,
            },
          ],
          conditionMode: 'code',
          visibilityScript: 'return false;',
        } as never,
        {
          id: 'sec_loop',
          title: 'Household members',
          questions: [
            {
              stableId: 'q_loop',
              code: 'Q_LOOP',
              type: 'SHORT_TEXT',
              label: 'Member {0} name',
              required: true,
            },
          ],
          loop: { enabled: true, source: 'fixed', fixedCount: 2 },
        } as never,
      ],
    };

    const survey = await createPublishedSurvey(definition, 'Exclusive Special Date Loop');

    // Exclusive MA option cannot be combined with another option
    const exclConflict = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_ma: ['a', 'none'],
            q_num: 5,
            q_text: 'ok',
            q_date: '2026-12-21T10:30:00',
            q_loop: { __loop: ['Ann', 'Bob'] },
          },
        },
      }
    );
    assert.equal(exclConflict.status, 422);
    assert.ok(exclConflict.data.fieldErrors.q_ma);

    // Required validation fails for missing answers and missing loop iterations,
    // but NOT for the question inside the hidden chapter.
    const missing = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_ma: ['a'],
            q_loop: { __loop: ['Ann'] },
          },
        },
      }
    );
    assert.equal(missing.status, 422);
    assert.ok(missing.data.fieldErrors.q_num);
    assert.ok(missing.data.fieldErrors.q_text);
    assert.ok(missing.data.fieldErrors.q_date);
    assert.ok(missing.data.fieldErrors['q_loop#2']);
    assert.equal(missing.data.fieldErrors.q_hidden, undefined);

    // Invalid datetime format is rejected
    const badDate = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_ma: ['none'],
            q_num: { special: 'DK' },
            q_text: { special: 'REF' },
            q_date: '21-12-2026',
            q_loop: { __loop: ['Ann', 'Bob'] },
          },
        },
      }
    );
    assert.equal(badDate.status, 422);
    assert.ok(badDate.data.fieldErrors.q_date);

    // Special answers skip validation (min/max and required text), exclusive alone is valid,
    // datetime is normalized consistently, and fixed loop stores __loop values.
    const ok = await reqJson<{ responseId: string; status: string }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_ma: ['none'],
            q_num: { special: 'DK' },
            q_text: { special: 'REF' },
            q_date: '2026-12-21T10:30:00',
            q_loop: { __loop: ['Ann', 'Bob'] },
          },
        },
      }
    );
    assert.equal(ok.status, 201);
    assert.equal(ok.data.status, 'COMPLETED');

    const detail = await reqJson<{
      answers: Array<{ questionStableId: string; value: unknown; textValue: string | null }>;
    }>(`/responses/${ok.data.responseId}`, { token: pmToken });
    assert.equal(detail.status, 200);
    const byQ = new Map(detail.data.answers.map((a) => [a.questionStableId, a]));
    assert.equal(byQ.has('q_hidden'), false);
    assert.deepEqual(byQ.get('q_ma')?.value, ['none']);
    assert.equal((byQ.get('q_num')?.value as { special?: string }).special, 'DK');
    assert.equal(byQ.get('q_num')?.textValue, "Don't know");
    assert.equal((byQ.get('q_text')?.value as { special?: string }).special, 'REF');
    assert.equal(byQ.get('q_date')?.textValue, '2026-12-21T10:30');
    assert.deepEqual(byQ.get('q_loop')?.value, { __loop: ['Ann', 'Bob'] });
    assert.ok(byQ.get('q_loop')?.textValue?.includes('#1: Ann'));
    assert.ok(byQ.get('q_loop')?.textValue?.includes('#2: Bob'));
  });

  it('4-5: flow-control functions, statuses, skip/goToEnd/submit and button overrides', async () => {
    const definition: QuestionnaireDefinition = {
      sections: [
        {
          id: 'sec_flow',
          title: 'Flow',
          questions: [
            {
              stableId: 'q_screen',
              code: 'Q_SCREEN',
              type: 'SINGLE_CHOICE',
              label: 'Eligible?',
              required: true,
              options: [
                { id: 'yes', label: 'Yes', code: 1 },
                { id: 'no', label: 'No', code: 2 },
              ],
            },
            {
              stableId: 'q_screen_reason',
              code: 'Q_SCREEN_REASON',
              type: 'NUMBER',
              label: 'Reason code',
              required: true,
              controlScript: 'if (Q_SCREEN = "yes") { terminate("SCREEN_OUT", "Not eligible"); }',
            },
            {
              stableId: 'q_skip_from',
              code: 'Q_SKIP_FROM',
              type: 'NUMBER',
              label: 'Skip origin',
              required: true,
              controlScript: 'skip(Q_SKIP_TARGET);',
            },
            {
              stableId: 'q_between',
              code: 'Q_BETWEEN',
              type: 'SHORT_TEXT',
              label: 'Skipped middle question',
              required: true,
            },
            {
              stableId: 'q_skip_target',
              code: 'Q_SKIP_TARGET',
              type: 'SHORT_TEXT',
              label: 'Skip destination',
              required: true,
            },
            {
              stableId: 'q_skip_current',
              code: 'Q_SKIP_CURRENT',
              type: 'SHORT_TEXT',
              label: 'Skipped by skipCurrent',
              required: true,
              controlScript: 'skipCurrent();',
            },
            {
              stableId: 'q_goto',
              code: 'Q_GOTO',
              type: 'SHORT_TEXT',
              label: 'Jumps to end',
              required: true,
              controlScript: 'if (Q_SCREEN = "no") { goToEnd(); }',
            },
            {
              stableId: 'q_after',
              code: 'Q_AFTER',
              type: 'SHORT_TEXT',
              label: 'After goToEnd',
              required: true,
            },
          ],
          startScript: null,
          endScript: null,
          validationScript: null,
          validationRules: [],
          condition: null,
          controlScript: null,
        } as never,
      ],
    };

    const survey = await createPublishedSurvey(definition, 'Flow Control');

    // terminate() -> 201 with TERMINATED status/reason even though later required questions are missing
    const term = await reqJson<{
      responseId: string;
      status: string;
      terminated: boolean;
      terminationReason: string;
    }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: { answers: { q_screen: 'yes', q_screen_reason: 5 } },
    });
    assert.equal(term.status, 201);
    assert.equal(term.data.status, 'TERMINATED');
    assert.equal(term.data.terminated, true);
    assert.equal(term.data.terminationReason, 'SCREEN_OUT');

    const list = await reqJson<{ items: Array<{ id: string; status: string; terminationReason?: string }> }>(
      `/questionnaires/${survey.questionnaireId}/responses`,
      { token: pmToken }
    );
    assert.equal(list.status, 200);
    const listed = list.data.items.find((r) => r.id === term.data.responseId);
    assert.equal(listed?.status, 'TERMINATED');
    assert.equal(listed?.terminationReason, 'SCREEN_OUT');

    // skip(Q_SKIP_TARGET) skips Q_BETWEEN, skipCurrent skips q_skip_current, goToEnd skips q_after
    const completed = await reqJson<{ status: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_screen: 'no',
          q_screen_reason: 10,
          q_skip_from: 1,
          q_skip_target: 'arrived',
          q_goto: 'anything',
        },
      },
    });
    assert.equal(completed.status, 201);
    assert.equal(completed.data.status, 'COMPLETED');

    // submit() acts as finish-and-submit (completed, not terminated) and skips later required questions
    const submitDef: QuestionnaireDefinition = {
      sections: [
        {
          id: 'sec_submit',
          title: 'Submit flow',
          questions: [
            {
              stableId: 'q_a',
              code: 'Q_A',
              type: 'NUMBER',
              label: 'A',
              required: true,
              controlScript: 'submit();',
            },
            {
              stableId: 'q_b',
              code: 'Q_B',
              type: 'SHORT_TEXT',
              label: 'B',
              required: true,
            },
          ],
          startScript: null,
          endScript: null,
          validationScript: null,
          validationRules: [],
          condition: null,
          controlScript: null,
        } as never,
      ],
    };
    const res = validateSurveySubmission(submitDef, { q_a: 5 });
    assert.equal(Object.keys(res.errors).length, 0);
    assert.equal(res.terminated, null);
    assert.ok(res.normalized.some((n) => n.questionStableId === 'q_a'));

    // Button control functions return overrides
    const allQuestions: QuestionDef[] = [
      {
        stableId: 'q_btn',
        code: 'Q_BTN',
        type: 'SHORT_TEXT',
        label: 'Buttons',
        required: false,
        controlScript: 'hideBack(); hideNext(); return true;',
      } as QuestionDef,
    ];
    const hideRes = evaluateControlScript(allQuestions[0], allQuestions, {});
    assert.equal(hideRes.visible, true);
    assert.equal(hideRes.buttonOverrides.back, 'hide');
    assert.equal(hideRes.buttonOverrides.next, 'hide');

    const showQ = {
      ...allQuestions[0],
      controlScript: 'showBack(); showNext(); return true;',
    } as QuestionDef;
    const showRes = evaluateControlScript(showQ, [showQ], {});
    assert.equal(showRes.buttonOverrides.back, 'show');
    assert.equal(showRes.buttonOverrides.next, 'show');
  });

  it('8: loops from previous answer, MA options, code and piping', async () => {
    const definition: QuestionnaireDefinition = {
      sections: [
        {
          id: 'sec_src',
          title: 'Sources',
          questions: [
            {
              stableId: 'q_count',
              code: 'Q_COUNT',
              type: 'NUMBER',
              label: 'Household size',
              required: true,
            },
            {
              stableId: 'q_items',
              code: 'Q_ITEMS',
              type: 'MULTIPLE_CHOICE',
              label: 'Items owned',
              required: false,
              options: [
                { id: 'tv', label: 'TV', code: 1 },
                { id: 'fan', label: 'Fan', code: 2 },
                { id: 'bike', label: 'Bike', code: 3 },
              ],
            },
          ],
          startScript: null,
          endScript: null,
          validationScript: null,
          validationRules: [],
          condition: null,
          controlScript: null,
        } as never,
        {
          id: 'sec_loopprev',
          title: 'Loop by previous answer',
          questions: [
            {
              stableId: 'q_person',
              code: 'Q_PERSON',
              type: 'SHORT_TEXT',
              label: 'Person {0} (index {1})',
              required: true,
            },
          ],
          loop: {
            enabled: true,
            source: 'question',
            questionStableId: 'q_count',
            maxIterations: 10,
          },
        } as never,
        {
          id: 'sec_loopma',
          title: 'Loop by MA options',
          questions: [
            {
              stableId: 'q_itemnote',
              code: 'Q_ITEMNOTE',
              type: 'SHORT_TEXT',
              label: 'Notes for {0}',
              required: true,
            },
          ],
          loop: {
            enabled: true,
            source: 'maOptions',
            questionStableId: 'q_items',
          },
        } as never,
        {
          id: 'sec_loopcode',
          title: 'Loop by code',
          questions: [
            {
              stableId: 'q_codeitem',
              code: 'Q_CODEITEM',
              type: 'NUMBER',
              label: 'Score {0}',
              required: true,
            },
          ],
          loop: {
            enabled: true,
            source: 'code',
            code: 'return [10, 20, 30];',
          },
        } as never,
      ],
    };
    const survey = await createPublishedSurvey(definition, 'Loop Sources');

    const missing = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      { method: 'POST', body: { answers: { q_count: 2, q_items: ['tv', 'bike'] } } }
    );
    assert.equal(missing.status, 422);
    assert.ok(missing.data.fieldErrors['q_person#2']);
    assert.ok(missing.data.fieldErrors['q_itemnote#2']);
    assert.ok(missing.data.fieldErrors['q_codeitem#3']);

    const ok = await reqJson<{ responseId: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_count: 2,
          q_items: ['tv', 'bike'],
          q_person: { __loop: ['Sok', 'Dara'] },
          q_itemnote: { __loop: ['TV note', 'Bike note'] },
          q_codeitem: { __loop: [1, 2, 3] },
        },
      },
    });
    assert.equal(ok.status, 201);

    const detail = await reqJson<{ answers: Array<{ questionStableId: string; value: unknown }> }>(
      `/responses/${ok.data.responseId}`,
      { token: pmToken }
    );
    const byQ = new Map(detail.data.answers.map((a) => [a.questionStableId, a.value]));
    assert.deepEqual(byQ.get('q_person'), { __loop: ['Sok', 'Dara'] });
    assert.deepEqual(byQ.get('q_itemnote'), { __loop: ['TV note', 'Bike note'] });
    assert.deepEqual(byQ.get('q_codeitem'), { __loop: [1, 2, 3] });

    // Export includes loop data in a single row
    const csvRes = await fetch(`${baseUrl}/questionnaires/${survey.questionnaireId}/export?format=csv`, {
      headers: { Authorization: `Bearer ${pmToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csv = await csvRes.text();
    assert.ok(csv.includes('Sok'));
    assert.ok(csv.includes('Bike note'));
  });

  it('11-12: code validation blocks save and variable rename updates all references', async () => {
    seq += 1;
    const proj = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: `Rename Validation Project ${seq}` },
    });
    assert.equal(proj.status, 201);
    const q = await reqJson<{ id: string }>(`/projects/${proj.data.id}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Rename Validation Survey' },
    });
    assert.equal(q.status, 201);
    const qid = q.data.id;

    // Syntax error blocks save and reports line number
    const syntaxDraft = await reqJson<{ error: string; issues: Array<{ line?: number; message: string }> }>(
      `/questionnaires/${qid}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          sections: [
            {
              id: 'sec1',
              title: 'Intro',
              questions: [
                { stableId: 'q1', code: 'Q1', type: 'SHORT_TEXT', label: 'Name', required: true },
                {
                  stableId: 'q2',
                  code: 'Q2',
                  type: 'YES_NO',
                  label: 'Trigger',
                  required: false,
                  controlScript: 'if (Q1 = "x") {\n  return false;\n',
                },
              ],
            },
          ],
        },
      }
    );
    assert.equal(syntaxDraft.status, 422);
    assert.ok(Array.isArray(syntaxDraft.data.issues) && syntaxDraft.data.issues.length > 0);
    assert.ok(syntaxDraft.data.issues.some((i) => typeof i.line === 'number'));

    // Unknown variable / unknown function blocks save
    const unknownDraft = await reqJson<{ issues: Array<{ message: string }> }>(
      `/questionnaires/${qid}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          sections: [
            {
              id: 'sec1',
              title: 'Intro',
              questions: [
                { stableId: 'q1', code: 'Q1', type: 'SHORT_TEXT', label: 'Name', required: true },
                {
                  stableId: 'q2',
                  code: 'Q2',
                  type: 'YES_NO',
                  label: 'Trigger',
                  required: false,
                  controlScript: 'if (Q_MISSING > 1) { noSuchFn(); }',
                },
              ],
            },
          ],
        },
      }
    );
    assert.equal(unknownDraft.status, 422);
    assert.ok(
      unknownDraft.data.issues.some(
        (i) => /Q_MISSING/i.test(i.message) || /unknown/i.test(i.message)
      )
    );

    // Duplicate variable names are blocked
    const dupDraft = await reqJson<{ issues: Array<{ message: string }> }>(
      `/questionnaires/${qid}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          sections: [
            {
              id: 'sec1',
              title: 'Intro',
              questions: [
                { stableId: 'q1', code: 'Q1', type: 'SHORT_TEXT', label: 'Name', required: true },
                { stableId: 'q2', code: 'q1', type: 'YES_NO', label: 'Duplicate', required: false },
              ],
            },
          ],
        },
      }
    );
    assert.equal(dupDraft.status, 422);
    assert.ok(dupDraft.data.issues.some((i) => /duplicate/i.test(i.message)));

    // Project private script references Q1
    const scriptPut = await reqJson(`/projects/${proj.data.id}/advanced-script`, {
      method: 'PUT',
      token: pmToken,
      body: {
        script: 'function checkQ1() { return Q1 != ""; }',
        changeNote: 'Initial private functions',
      },
    });
    assert.equal(scriptPut.status, 200, `script save failed: ${JSON.stringify(scriptPut.data)}`);

    const baseDefinition = {
      sections: [
        {
          id: 'sec1',
          title: 'Intro {Q1}',
          description: 'Value of {Q1}',
          startScript: 'if (Q1 = "x") { setVar("seen", 1); }',
          questions: [
            { stableId: 'q1', code: 'Q1', type: 'SHORT_TEXT', label: 'Name', required: true },
            {
              stableId: 'q2',
              code: 'Q2',
              type: 'YES_NO',
              label: 'Earlier you said {Q1}',
              required: false,
              controlScript: 'if (Q1 = "x") { showNext(); }',
              validation: { customScript: 'if (Q1 = "x") { error("No x allowed"); }' },
            },
            {
              stableId: 'q3',
              code: 'Q3',
              type: 'SHORT_TEXT',
              label: 'Piped {Q1}',
              required: false,
            },
          ],
        },
      ],
    };
    const validDraft = await reqJson(`/questionnaires/${qid}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: baseDefinition,
    });
    assert.equal(validDraft.status, 200);

    // Rename Q1 -> Q_AGE; all references update and are persisted
    const renamed = await reqJson<{
      definition: QuestionnaireDefinition;
      oldCode: string;
      newCode: string;
      changes: Array<{ description: string }>;
      projectScriptChanges: Array<{ description: string }>;
    }>(`/questionnaires/${qid}/rename-variable`, {
      method: 'POST',
      token: pmToken,
      body: { definition: baseDefinition, stableId: 'q1', newCode: 'Q_AGE' },
    });
    assert.equal(renamed.status, 200, `rename failed: ${JSON.stringify(renamed.data)}`);
    assert.equal(renamed.data.oldCode, 'Q1');
    assert.equal(renamed.data.newCode, 'Q_AGE');
    assert.ok(renamed.data.changes.length >= 3);
    assert.ok(renamed.data.projectScriptChanges.length >= 1);

    const renamedDef = renamed.data.definition;
    const sec = renamedDef.sections[0];
    assert.equal(sec.title, 'Intro {Q_AGE}');
    assert.equal(sec.description, 'Value of {Q_AGE}');
    assert.equal(sec.startScript?.includes('Q_AGE'), true);
    assert.equal(sec.startScript?.includes('Q1'), false);
    const rq1 = sec.questions.find((x) => x.stableId === 'q1')!;
    const rq2 = sec.questions.find((x) => x.stableId === 'q2')!;
    const rq3 = sec.questions.find((x) => x.stableId === 'q3')!;
    assert.equal(rq1.code, 'Q_AGE');
    assert.ok(rq2.label.includes('{Q_AGE}'));
    assert.equal(rq2.controlScript?.includes('Q_AGE'), true);
    assert.equal(rq2.controlScript?.includes('Q1'), false);
    assert.equal(rq2.validation?.customScript?.includes('Q_AGE'), true);
    assert.ok(rq3.label.includes('{Q_AGE}'));

    const scriptAfter = await reqJson<{ advancedScript: string }>(
      `/projects/${proj.data.id}/advanced-script`,
      { token: pmToken }
    );
    assert.ok(scriptAfter.data.advancedScript.includes('Q_AGE'));
    assert.equal(/\bQ1\b/.test(scriptAfter.data.advancedScript), false);

    const detailAfter = await reqJson<{ versions: Array<{ definition: QuestionnaireDefinition }> }>(
      `/questionnaires/${qid}`,
      { token: pmToken }
    );
    assert.equal(detailAfter.data.versions[0].definition.sections[0].questions[0].code, 'Q_AGE');

    // Renaming to an existing variable name is blocked
    const dupRename = await reqJson<{ error: string; issues?: unknown[] }>(
      `/questionnaires/${qid}/rename-variable`,
      {
        method: 'POST',
        token: pmToken,
        body: { definition: renamedDef, stableId: 'q1', newCode: 'Q2' },
      }
    );
    assert.equal(dupRename.status, 422);
    assert.ok(/duplicate/i.test(dupRename.data.error));
  });

  it('6-7-10: GPS, photo heatmap, data cleaning outputs, edit logs, revert and permissions', async () => {
    const definition: QuestionnaireDefinition = {
      sections: [
        {
          id: 'sec_data',
          title: 'Data collection',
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
              type: 'SINGLE_CHOICE',
              label: 'Age group',
              required: true,
              options: [
                { id: 'young', label: 'Young', code: 1 },
                { id: 'old', label: 'Old', code: 2 },
              ],
            },
            {
              stableId: 'q_gps',
              code: 'Q_GPS',
              type: 'GPS',
              label: 'Location',
              required: true,
              gpsMode: 'manual',
              gpsRequireAccuracy: true,
              gpsAccuracyLimit: 50,
            },
            {
              stableId: 'q_heat',
              code: 'Q_HEAT',
              type: 'PHOTO_HEATMAP',
              label: 'Tap damage areas',
              required: true,
              heatmapImageUrl: 'data:image/png;base64,iVBORw0KGgo=',
              heatmapImageName: 'damage.png',
              heatmapMinPoints: 1,
              heatmapZones: [
                { id: 'z1', label: 'Zone 1', x: 0, y: 0, width: 0.5, height: 0.5 },
              ],
            },
          ],
          startScript: null,
          endScript: null,
          validationScript: null,
          validationRules: [],
          condition: null,
          controlScript: null,
        } as never,
      ],
    };

    const survey = await createPublishedSurvey(definition, 'GPS Heatmap Cleaning');
    const quotaPatch = await reqJson(`/links/${survey.linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: {
        mode: 'PRODUCTION',
        quotas: [
          {
            id: 'quota_f',
            name: 'Female target',
            questionStableId: 'q_gender',
            operator: 'equals',
            value: 'f',
            maxResponses: 2,
            isActive: true,
          },
        ],
      },
    });
    assert.equal(quotaPatch.status, 200);

    // GPS accuracy over limit is rejected
    const gpsFail = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_gender: 'f',
            q_age: 'young',
            q_gps: { latitude: 11.5, longitude: 104.9, accuracy: 200, mode: 'manual' },
            q_heat: { points: [{ x: 0.2, y: 0.2 }] },
          },
        },
      }
    );
    assert.equal(gpsFail.status, 422);
    assert.ok(gpsFail.data.fieldErrors.q_gps);

    // Missing heatmap points rejected (min 1 / required)
    const heatFail = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${survey.slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_gender: 'f',
            q_age: 'young',
            q_gps: { latitude: 11.5, longitude: 104.9, accuracy: 20, mode: 'manual' },
            q_heat: { points: [] },
          },
        },
      }
    );
    assert.equal(heatFail.status, 422);
    assert.ok(heatFail.data.fieldErrors.q_heat);

    const sub1 = await reqJson<{ responseId: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'f',
          q_age: 'young',
          q_gps: { latitude: 11.5, longitude: 104.9, accuracy: 20, mode: 'manual' },
          q_heat: { points: [{ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }] },
        },
      },
    });
    assert.equal(sub1.status, 201);
    const sub2 = await reqJson<{ responseId: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'm',
          q_age: 'young',
          q_gps: { latitude: 11.6, longitude: 104.8, accuracy: 15, mode: 'manual' },
          q_heat: {
            points: [
              { x: 0.2, y: 0.2, zoneId: 'z1', zoneLabel: 'Zone 1' },
              { x: 0.8, y: 0.8 },
            ],
          },
        },
      },
    });
    assert.equal(sub2.status, 201);
    const sub3 = await reqJson<{ responseId: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'm',
          q_age: 'old',
          q_gps: { latitude: 11.7, longitude: 104.7, accuracy: 30, mode: 'manual' },
          q_heat: { points: [{ x: 0.8, y: 0.8 }] },
        },
      },
    });
    assert.equal(sub3.status, 201);

    // GPS/heatmap values persisted in response detail
    const respDetail = await reqJson<{
      answers: Array<{ questionStableId: string; value: unknown; textValue: string | null }>;
    }>(`/responses/${sub1.data.responseId}`, { token: pmToken });
    const gpsAns = respDetail.data.answers.find((a) => a.questionStableId === 'q_gps');
    assert.equal((gpsAns?.value as { latitude?: number }).latitude, 11.5);
    assert.equal((gpsAns?.value as { accuracy?: number }).accuracy, 20);
    assert.ok(gpsAns?.textValue?.includes('11.5'));
    const heatAns = respDetail.data.answers.find((a) => a.questionStableId === 'q_heat');
    assert.equal(((heatAns?.value as { points?: unknown[] }).points || []).length, 2);

    // Cross-table counts / percentages with filters
    const cross = await reqJson<{
      rowCategories: Array<{ key: string; label: string }>;
      colCategories: Array<{ key: string; label: string }>;
      counts: number[][];
      rowPercent: number[][];
      colPercent: number[][];
      grandTotal: number;
      totalResponses: number;
    }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?row=q_gender&col=q_age`,
      { token: pmToken }
    );
    assert.equal(cross.status, 200);
    assert.equal(cross.data.totalResponses, 3);
    assert.equal(cross.data.grandTotal, 3);
    const rowIdx = new Map(cross.data.rowCategories.map((c, i) => [c.key, i]));
    const colIdx = new Map(cross.data.colCategories.map((c, i) => [c.key, i]));
    const womenIdx = rowIdx.get('opt:f')!;
    const menIdx = rowIdx.get('opt:m')!;
    const youngIdx = colIdx.get('opt:young')!;
    const oldIdx = colIdx.get('opt:old')!;
    assert.equal(cross.data.counts[womenIdx][youngIdx], 1);
    assert.equal(cross.data.counts[menIdx][youngIdx], 1);
    assert.equal(cross.data.counts[menIdx][oldIdx], 1);
    assert.equal(cross.data.rowPercent[womenIdx][youngIdx], 100);
    assert.equal(cross.data.colPercent[menIdx][youngIdx], 50);

    // Status filter exercises SQL parameter binding (was previously duplicated placeholder)
    const crossTerminated = await reqJson<{ totalResponses: number }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?row=q_gender&col=q_age&status=TERMINATED`,
      { token: pmToken }
    );
    assert.equal(crossTerminated.status, 200);
    assert.equal(crossTerminated.data.totalResponses, 0);

    const filtered = await reqJson<{ totalResponses: number }>(
      `/questionnaires/${survey.questionnaireId}/data/crosstab?row=q_gender&col=q_age&questionFilters=${encodeURIComponent(
        JSON.stringify([{ questionStableId: 'q_gender', operator: 'equals', value: 'm' }])
      )}`,
      { token: pmToken }
    );
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.totalResponses, 2);

    const breakdown = await reqJson<{
      totalResponses: number;
      answeredResponses: number;
      missingResponses: number;
      categories: Array<{ key: string; count: number; percent: number }>;
      splits: Array<{ category: { key: string }; count: number; distribution: Array<{ key: string; count: number }> }>;
    }>(`/questionnaires/${survey.questionnaireId}/data/breakdown?question=q_gender&by=q_age`, {
      token: pmToken,
    });
    assert.equal(breakdown.status, 200);
    assert.equal(breakdown.data.totalResponses, 3);
    assert.equal(breakdown.data.answeredResponses, 3);
    const fCat = breakdown.data.categories.find((c) => c.key === 'opt:f');
    assert.equal(fCat?.count, 1);
    assert.equal(breakdown.data.splits.length, 3); // Young, Old + Missing category
    assert.ok(breakdown.data.splits.some((sp) => sp.category.key === '__NA__' && sp.count === 0));

    const quota = await reqJson<{
      rules: Array<{ id: string; target: number; achieved: number; remaining: number; percent: number }>;
    }>(`/questionnaires/${survey.questionnaireId}/data/quota?question=q_gender&by=q_age`, {
      token: pmToken,
    });
    assert.equal(quota.status, 200);
    const rule = quota.data.rules.find((r) => r.id === 'quota_f');
    assert.ok(rule);
    assert.equal(rule?.target, 2);
    assert.equal(rule?.achieved, 1);
    assert.equal(rule?.remaining, 1);
    assert.equal(rule?.percent, 50);

    const heat = await reqJson<{
      totalPoints: number;
      responseCount: number;
      points: Array<{ x: number; y: number; count: number; zoneId?: string }>;
      zones: Array<{ id: string }>;
      imageUrl: string | null;
    }>(`/questionnaires/${survey.questionnaireId}/data/heatmap?question=q_heat`, {
      token: pmToken,
    });
    assert.equal(heat.status, 200);
    assert.equal(heat.data.totalPoints, 5);
    assert.equal(heat.data.responseCount, 3);
    assert.equal(heat.data.zones.length, 1);
    assert.ok(heat.data.imageUrl);
    const aggregated = heat.data.points.find((p) => p.x === 0.8 && p.y === 0.8);
    assert.equal(aggregated?.count, 2);
    // Points inside zone z1 are auto-tagged by server normalization: sub1 (2 taps) + sub2 (1 tap)
    const zoned = heat.data.points.find((p) => p.zoneId === 'z1');
    assert.equal(zoned?.count, 3);

    // Data cleaning exports (CSV + XLSX) for all views
    for (const viewQuery of [
      'view=crosstab&row=q_gender&col=q_age',
      'view=breakdown&question=q_gender&by=q_age',
      'view=quota',
      'view=heatmap&question=q_heat',
    ]) {
      const csvRes = await fetch(
        `${baseUrl}/questionnaires/${survey.questionnaireId}/data/export?${viewQuery}&format=csv`,
        { headers: { Authorization: `Bearer ${pmToken}` } }
      );
      assert.equal(csvRes.status, 200, `csv export failed for ${viewQuery}`);
      const csvText = await csvRes.text();
      assert.ok(csvText.length > 10);
      const xlsxRes = await fetch(
        `${baseUrl}/questionnaires/${survey.questionnaireId}/data/export?${viewQuery}&format=xlsx`,
        { headers: { Authorization: `Bearer ${pmToken}` } }
      );
      assert.equal(xlsxRes.status, 200, `xlsx export failed for ${viewQuery}`);
      const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
      assert.equal(xlsxBuf.slice(0, 2).toString('utf-8'), 'PK');
    }

    // Edit answer + Data Log + revert
    const edit = await reqJson<{
      answer: { value: unknown; textValue: string | null };
      log: { id: string; oldValue: unknown; newValue: unknown; reason: string };
    }>(`/responses/${sub1.data.responseId}/answers/q_age`, {
      method: 'PATCH',
      token: pmToken,
      body: { value: 'old', reason: 'Corrected at follow-up' },
    });
    assert.equal(edit.status, 200, `edit failed: ${JSON.stringify(edit.data)}`);
    assert.equal(edit.data.answer.value, 'old');
    assert.equal(edit.data.log.oldValue, 'young');
    assert.equal(edit.data.log.newValue, 'old');
    assert.equal(edit.data.log.reason, 'Corrected at follow-up');

    const afterEdit = await reqJson<{ answers: Array<{ questionStableId: string; value: unknown; textValue: string | null }> }>(
      `/responses/${sub1.data.responseId}`,
      { token: pmToken }
    );
    const editedAns = afterEdit.data.answers.find((a) => a.questionStableId === 'q_age');
    assert.equal(editedAns?.value, 'old');
    assert.equal(editedAns?.textValue, 'Old');

    const perCaseLogs = await reqJson<{
      items: Array<{ id: string; questionStableId: string; changedBy: string; changedByName: string; reason: string }>;
      total: number;
    }>(
      `/responses/${sub1.data.responseId}/edit-logs?questionStableId=q_age&userId=${
        (
          await reqJson<{ user: { id: string } }>('/auth/me', { token: pmToken })
        ).data.user.id
      }`,
      { token: pmToken }
    );
    assert.equal(perCaseLogs.status, 200);
    assert.equal(perCaseLogs.data.total, 1);
    assert.equal(perCaseLogs.data.items[0].changedByName, 'Alex Manager');

    // Permission control: viewer is not a project member -> 403
    const viewerEditDenied = await reqJson(`/responses/${sub1.data.responseId}/answers/q_age`, {
      method: 'PATCH',
      token: viewerToken,
      body: { value: 'young', reason: 'No permission' },
    });
    assert.equal(viewerEditDenied.status, 403);

    const addMember = await reqJson(
      `/projects/${survey.projectId}/members`,
      {
        method: 'POST',
        token: pmToken,
        body: { userId: viewerId, role: 'VIEWER', canEditData: false },
      }
    );
    assert.equal(addMember.status, 200);

    const viewerDetail = await reqJson<{ canEditData?: boolean }>(
      `/questionnaires/${survey.questionnaireId}`,
      { token: viewerToken }
    );
    assert.equal(viewerDetail.status, 200);
    assert.equal(viewerDetail.data.canEditData, false);

    const viewerEditStillDenied = await reqJson(`/responses/${sub1.data.responseId}/answers/q_age`, {
      method: 'PATCH',
      token: viewerToken,
      body: { value: 'young', reason: 'Still no permission' },
    });
    assert.equal(viewerEditStillDenied.status, 403);

    // Grant explicit data-edit permission to the viewer
    const grant = await reqJson(
      `/projects/${survey.projectId}/members`,
      {
        method: 'POST',
        token: pmToken,
        body: { userId: viewerId, role: 'VIEWER', canEditData: true },
      }
    );
    assert.equal(grant.status, 200);
    const viewerDetail2 = await reqJson<{ canEditData?: boolean }>(
      `/questionnaires/${survey.questionnaireId}`,
      { token: viewerToken }
    );
    assert.equal(viewerDetail2.data.canEditData, true);

    const viewerEditAllowed = await reqJson(`/responses/${sub1.data.responseId}/answers/q_age`, {
      method: 'PATCH',
      token: viewerToken,
      body: { value: 'old', reason: 'Data cleaner edit' },
    });
    assert.equal(viewerEditAllowed.status, 200);

    // Revert the first PM edit -> restores 'young'
    const revert = await reqJson<{
      answer: { value: unknown; textValue: string | null };
      log: { isRevert: boolean; revertedLogId: string };
    }>(`/responses/${sub1.data.responseId}/edit-logs/${edit.data.log.id}/revert`, {
      method: 'POST',
      token: pmToken,
      body: { reason: 'Undo correction' },
    });
    assert.equal(revert.status, 200, `revert failed: ${JSON.stringify(revert.data)}`);
    assert.equal(revert.data.answer.value, 'young');
    assert.equal(revert.data.answer.textValue, 'Young');
    assert.equal(revert.data.log.isRevert, true);
    assert.equal(revert.data.log.revertedLogId, edit.data.log.id);

    const logsAfterRevert = await reqJson<{ items: Array<{ isRevert: boolean; revertedLogId: string | null }>; total: number }>(
      `/responses/${sub1.data.responseId}/edit-logs`,
      { token: pmToken }
    );
    assert.equal(logsAfterRevert.data.total, 3);
    assert.ok(logsAfterRevert.data.items.some((l) => l.isRevert && l.revertedLogId === edit.data.log.id));

    // Questionnaire-wide Data Log with filters + actors/questions metadata
    const qLogs = await reqJson<{
      items: Array<{ responseId: string; questionCode: string; questionLabel: string }>;
      total: number;
      actors: Array<{ userId: string; name: string }>;
      questions: Array<{ stableId: string; code: string }>;
    }>(
      `/questionnaires/${survey.questionnaireId}/edit-logs?questionStableId=q_age&dateFrom=2020-01-01&dateTo=2099-12-31`,
      { token: pmToken }
    );
    assert.equal(qLogs.status, 200);
    assert.equal(qLogs.data.total, 3);
    assert.ok(qLogs.data.items.every((l) => l.responseId === sub1.data.responseId));
    assert.ok(qLogs.data.actors.length >= 2);
    assert.ok(qLogs.data.questions.some((x) => x.code === 'Q_AGE'));
  });

  it('persists chapter tree with multiple sub-chapters and keeps them working as pages', async () => {
    const sectionBase = {
      description: '',
      startScript: null,
      endScript: null,
      validationScript: null,
      validationRules: [],
    };
    const definition: QuestionnaireDefinition = {
      sections: [
        {
          ...sectionBase,
          id: 'sec_root',
          title: 'Root Chapter',
          parentId: null,
          questions: [
            {
              stableId: 'q_root',
              code: 'Q_ROOT',
              type: 'SHORT_TEXT',
              label: 'Root question',
              required: true,
            },
          ],
        } as never,
        {
          ...sectionBase,
          id: 'sec_sub_1',
          title: 'Sub-chapter 1',
          parentId: 'sec_root',
          questions: [
            {
              stableId: 'q_sub_1',
              code: 'Q_SUB_1',
              type: 'SHORT_TEXT',
              label: 'Sub 1 question',
              required: true,
            },
          ],
        } as never,
        {
          ...sectionBase,
          id: 'sec_sub_2',
          title: 'Sub-chapter 2',
          parentId: 'sec_root',
          questions: [
            {
              stableId: 'q_sub_2',
              code: 'Q_SUB_2',
              type: 'SHORT_TEXT',
              label: 'Sub 2 question',
              required: true,
            },
          ],
        } as never,
        {
          ...sectionBase,
          id: 'sec_other',
          title: 'Second Chapter',
          parentId: null,
          questions: [
            {
              stableId: 'q_other',
              code: 'Q_OTHER',
              type: 'SHORT_TEXT',
              label: 'Second chapter question',
              required: true,
            },
          ],
        } as never,
      ],
    };

    const survey = await createPublishedSurvey(definition, 'Chapter Tree');
    const detail = await reqJson<{
      versions: Array<{ status: string; definition: QuestionnaireDefinition }>;
    }>(`/questionnaires/${survey.questionnaireId}`, { token: pmToken });
    assert.equal(detail.status, 200);
    const published = detail.data.versions.find((v) => v.status === 'PUBLISHED');
    assert.ok(published, 'published version must exist');
    const sections = published!.definition.sections;
    assert.equal(sections.find((s) => s.id === 'sec_sub_1')?.parentId, 'sec_root');
    assert.equal(sections.find((s) => s.id === 'sec_sub_2')?.parentId, 'sec_root');
    assert.equal(sections.find((s) => s.id === 'sec_root')?.parentId, null);
    assert.equal(
      sections.filter((s) => s.parentId === 'sec_root').length,
      2,
      'multiple sub-chapters under one chapter must persist'
    );

    const submit = await reqJson<{ status: string }>(`/public/surveys/${survey.slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_root: 'r',
          q_sub_1: 'a',
          q_sub_2: 'b',
          q_other: 'c',
        },
      },
    });
    assert.equal(submit.status, 201);
    assert.equal(submit.data.status, 'COMPLETED');

    const draftUpdate = await reqJson<{ definition: QuestionnaireDefinition }>(
      `/questionnaires/${survey.questionnaireId}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          ...definition,
          sections: [
            ...definition.sections,
            {
              ...sectionBase,
              id: 'sec_sub_3',
              title: 'Sub-chapter 3',
              parentId: 'sec_root',
              questions: [],
            },
          ],
        },
      }
    );
    assert.equal(draftUpdate.status, 200);
    assert.equal(
      draftUpdate.data.definition.sections.filter((s) => s.parentId === 'sec_root').length,
      3
    );
  });
});
