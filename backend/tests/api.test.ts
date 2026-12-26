import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';

let db: AppDatabase;
let server: http.Server;
let baseUrl: string;

async function reqJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (res.status === 204 ? {} : await res.json()) as T;
  return { status: res.status, data };
}

describe('SurveySystem Phase 1 API', () => {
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
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('checks health endpoint', async () => {
    const res = await reqJson<{ status: string; database: string }>('/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
    assert.equal(res.data.database, 'ready');
  });

  it('enforces auth and RBAC roles across users and projects', async () => {
    const viewerLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'viewer@surveysystem.local', password: 'Viewer@12345' },
    });
    assert.equal(viewerLogin.status, 200);

    // Viewer cannot access Super Admin users list
    const usersRes = await reqJson('/users', { token: viewerLogin.data.token });
    assert.equal(usersRes.status, 403);

    // Viewer cannot create a project
    const createProj = await reqJson('/projects', {
      method: 'POST',
      token: viewerLogin.data.token,
      body: { name: 'Forbidden Project' },
    });
    assert.equal(createProj.status, 403);
  });

  it('allows PM to create project, design questionnaire, publish v1, and collect responses', async () => {
    const pmLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'pm@surveysystem.local', password: 'Manager@12345' },
    });
    assert.equal(pmLogin.status, 200);
    const pmToken = pmLogin.data.token;

    const projRes = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Field Health Survey', description: 'Phase 1 test project' },
    });
    assert.equal(projRes.status, 201);

    const qRes = await reqJson<{ id: string }>(`/projects/${projRes.data.id}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Clinic Intake Form' },
    });
    assert.equal(qRes.status, 201);
    const questionnaireId = qRes.data.id;

    // Save draft with conditional question
    const draftRes = await reqJson<{ versionNumber: number }>(`/questionnaires/${questionnaireId}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: {
        sections: [
          {
            id: 'sec_1',
            title: 'Basics',
            questions: [
              {
                stableId: 'q_age',
                code: 'Q1',
                type: 'NUMBER',
                label: 'Respondent Age',
                required: true,
                validation: { min: 18, max: 120 },
              },
              {
                stableId: 'q_has_symptom',
                code: 'Q2',
                type: 'YES_NO',
                label: 'Any symptoms?',
                required: true,
              },
              {
                stableId: 'q_symptom_note',
                code: 'Q3',
                type: 'SHORT_TEXT',
                label: 'Describe symptom',
                required: true,
                condition: { questionStableId: 'q_has_symptom', operator: 'equals', value: 'YES' },
              },
            ],
          },
        ],
      },
    });
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.data.versionNumber, 1);

    // Publish v1
    const pubRes = await reqJson<{ versionNumber: number; link: { slug: string } }>(
      `/questionnaires/${questionnaireId}/publish`,
      {
        method: 'POST',
        token: pmToken,
        body: { changeNote: 'Initial publish' },
      }
    );
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.data.versionNumber, 1);
    const slug = pubRes.data.link.slug;

    // Public fetch
    const pubGet = await reqJson<{ survey: { title: string } }>(`/public/surveys/${slug}`);
    assert.equal(pubGet.status, 200);
    assert.equal(pubGet.data.survey.title, 'Clinic Intake Form');

    // Honeypot rejection
    const botSubmit = await reqJson(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: { answers: { q_age: 25, q_has_symptom: 'NO' }, website: 'http://spam.example' },
    });
    assert.equal(botSubmit.status, 400);

    // Validation rejection (age < 18)
    const invalidSubmit = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${slug}/responses`,
      {
        method: 'POST',
        body: { answers: { q_age: 12, q_has_symptom: 'NO' } },
      }
    );
    assert.equal(invalidSubmit.status, 422);
    assert.ok(invalidSubmit.data.fieldErrors.q_age);

    // Valid submit (Q3 hidden because Q2 = NO, so not required)
    const validSubmit = await reqJson<{ responseId: string }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: { q_age: 34, q_has_symptom: 'NO' },
        startedAt: new Date(Date.now() - 5000).toISOString(),
      },
    });
    assert.equal(validSubmit.status, 201);

    // Copy-on-write: editing after publish creates v2 DRAFT while v1 stays live
    const v2Draft = await reqJson<{ versionNumber: number; status: string }>(
      `/questionnaires/${questionnaireId}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          sections: [
            {
              id: 'sec_1',
              title: 'Basics Updated',
              questions: [
                {
                  stableId: 'q_age',
                  code: 'Q1',
                  type: 'NUMBER',
                  label: 'Respondent Age',
                  required: true,
                  validation: { min: 18, max: 120 },
                },
              ],
            },
          ],
        },
      }
    );
    assert.equal(v2Draft.status, 200);
    assert.equal(v2Draft.data.versionNumber, 2);
    assert.equal(v2Draft.data.status, 'DRAFT');

    // List and inspect responses
    const respList = await reqJson<{ items: { id: string; versionNumber: number }[]; total: number }>(
      `/questionnaires/${questionnaireId}/responses`,
      { token: pmToken }
    );
    assert.equal(respList.status, 200);
    assert.equal(respList.data.total, 1);
    assert.equal(respList.data.items[0].versionNumber, 1);

    const detail = await reqJson<{ answers: { questionCode: string; textValue: string }[] }>(
      `/responses/${respList.data.items[0].id}`,
      { token: pmToken }
    );
    assert.equal(detail.status, 200);
    assert.equal(detail.data.answers.length, 2);

    // Flag response
    const flagRes = await reqJson<{ isFlagged: boolean }>(
      `/responses/${respList.data.items[0].id}/flag`,
      {
        method: 'PATCH',
        token: pmToken,
        body: { isFlagged: true, flagReason: 'Duplicate check' },
      }
    );
    assert.equal(flagRes.status, 200);
    assert.equal(flagRes.data.isFlagged, true);
  });

  it('supports validation scripts, loop control scripts, specify, exclusive, grids, file uploads, analytics, and excel/spss exports', async () => {
    const pmLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'pm@surveysystem.local', password: 'Manager@12345' },
    });
    const pmToken = pmLogin.data.token;

    const projRes = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Advanced Features Study' },
    });
    assert.equal(projRes.status, 201);

    const qRes = await reqJson<{ id: string }>(`/projects/${projRes.data.id}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Advanced Survey' },
    });
    assert.equal(qRes.status, 201);
    const questionnaireId = qRes.data.id;

    const draftRes = await reqJson(`/questionnaires/${questionnaireId}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: {
        sections: [
          {
            id: 'sec_adv',
            title: 'All Advanced Features',
            questions: [
              {
                stableId: 'q_brands',
                code: 'Q1',
                type: 'MULTIPLE_CHOICE',
                label: 'Which brands have you used?',
                required: true,
                options: [
                  { id: 'b1', label: 'Brand A', code: 1 },
                  { id: 'b2', label: 'Brand B', code: 2, allowSpecify: true },
                  { id: 'b_none', label: 'None of the above', code: 99, isExclusive: true },
                ],
              },
              {
                stableId: 'q_fav_brand',
                code: 'Q2',
                type: 'SINGLE_CHOICE',
                label: 'Favorite brand among those selected?',
                required: true,
                options: [
                  { id: 'b1', label: 'Brand A', code: 1 },
                  { id: 'b2', label: 'Brand B', code: 2 },
                ],
                controlScript:
                  'loop(opt in options) { if (Q1 contains opt.code) { showOption(opt.code); } else { hideOption(opt.code); } }',
              },
              {
                stableId: 'q_trigger',
                code: 'Q3',
                type: 'SINGLE_CHOICE',
                label: 'Trigger option',
                required: true,
                options: [
                  { id: 't1', label: 'Trigger On', code: 1 },
                  { id: 't2', label: 'Trigger Off', code: 2 },
                ],
              },
              {
                stableId: 'q_val_target',
                code: 'Q4',
                type: 'NUMBER',
                label: 'Score when Q3=1',
                required: true,
                validation: {
                  customScript:
                    'if Q3=1 { if (this < 50) { error("Must be >= 50 when Q3=1"); } } else {}',
                },
              },
              {
                stableId: 'q_grid_single',
                code: 'Q5',
                type: 'GRID_SINGLE',
                label: 'Rate each aspect',
                required: true,
                gridRows: [
                  { id: 'r1', label: 'Speed', code: 1 },
                  { id: 'r2', label: 'Quality', code: 2 },
                ],
                gridColumns: [
                  { id: 'c1', label: 'Low', code: 1 },
                  { id: 'c2', label: 'High', code: 2 },
                ],
              },
              {
                stableId: 'q_grid_multi',
                code: 'Q6',
                type: 'GRID_MULTI',
                label: 'Check issues per area',
                required: true,
                gridRows: [{ id: 'gr1', label: 'App', code: 1 }],
                gridColumns: [
                  { id: 'gc1', label: 'Crash', code: 1 },
                  { id: 'gc2', label: 'No issues', code: 99, isExclusive: true },
                ],
              },
              {
                stableId: 'q_media',
                code: 'Q7',
                type: 'FILE_UPLOAD',
                label: 'Upload photo',
                required: true,
                validation: { acceptTypes: ['image', 'video'], maxFileSizeMb: 10, maxFiles: 2 },
              },
            ],
          },
        ],
      },
    });
    assert.equal(draftRes.status, 200);

    const pubRes = await reqJson<{ link: { slug: string } }>(
      `/questionnaires/${questionnaireId}/publish`,
      { method: 'POST', token: pmToken, body: { changeNote: 'Advanced v1' } }
    );
    assert.equal(pubRes.status, 200);
    const slug = pubRes.data.link.slug;

    // Fetch public survey (records 1 page view)
    const pubGet = await reqJson(`/public/surveys/${slug}`);
    assert.equal(pubGet.status, 200);

    // Upload a sample photo file
    const uploadRes = await fetch(`${baseUrl}/public/surveys/${slug}/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-File-Name': 'receipt.png',
        'X-Question-Stable-Id': 'q_media',
      },
      body: Buffer.from('fake-png-bytes'),
    });
    assert.equal(uploadRes.status, 201);
    const uploadedFile = (await uploadRes.json()) as { fileId: string; url: string };
    assert.ok(uploadedFile.fileId);

    // Download uploaded file back
    const mediaFetch = await fetch(`${baseUrl}/public/uploads/${uploadedFile.fileId}`);
    assert.equal(mediaFetch.status, 200);

    // 1. Exclusive option violation should fail
    const exclFail = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_brands: ['b1', 'b_none'],
            q_fav_brand: 'b1',
            q_trigger: 't2',
            q_val_target: 10,
            q_grid_single: { values: { r1: 'c1', r2: 'c2' } },
            q_grid_multi: { values: { gr1: ['gc2'] } },
            q_media: [uploadedFile],
          },
        },
      }
    );
    assert.equal(exclFail.status, 422);
    assert.ok(exclFail.data.fieldErrors.q_brands);

    // 2. Specify missing + loop-hidden option + validation script failure
    const scriptFail = await reqJson<{ fieldErrors: Record<string, string> }>(
      `/public/surveys/${slug}/responses`,
      {
        method: 'POST',
        body: {
          answers: {
            q_brands: { value: ['b2'], specifyTexts: {} }, // missing specify text for b2
            q_fav_brand: 'b1', // b1 was hidden by loop controlScript because Q1 only selected b2!
            q_trigger: 't1', // Q3 = 1
            q_val_target: 20, // < 50 -> fails validation script
            q_grid_single: { values: { r1: 'c1', r2: 'c2' } },
            q_grid_multi: { values: { gr1: ['gc1', 'gc2'] } }, // exclusive violation in grid_multi
            q_media: [uploadedFile],
          },
        },
      }
    );
    assert.equal(scriptFail.status, 422);
    assert.ok(scriptFail.data.fieldErrors.q_brands);
    assert.ok(scriptFail.data.fieldErrors.q_fav_brand);
    assert.ok(scriptFail.data.fieldErrors.q_val_target);
    assert.ok(scriptFail.data.fieldErrors.q_grid_multi);

    // 3. Valid submission
    const validRes = await reqJson<{ responseId: string }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_brands: { value: ['b2'], specifyTexts: { b2: 'Acme Corp' } },
          q_fav_brand: 'b2',
          q_trigger: 't1',
          q_val_target: 75,
          q_grid_single: { values: { r1: 'c2', r2: 'c1' } },
          q_grid_multi: { values: { gr1: ['gc2'] } },
          q_media: [uploadedFile],
        },
      },
    });
    assert.equal(validRes.status, 201);

    // 4. Analytics (page views + sample size got)
    const analyticsRes = await reqJson<{
      pageViews: number;
      totalResponses: number;
      completedResponses: number;
    }>(`/questionnaires/${questionnaireId}/analytics`, { token: pmToken });
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.data.pageViews, 1);
    assert.equal(analyticsRes.data.totalResponses, 1);
    assert.equal(analyticsRes.data.completedResponses, 1);

    // 5. Excel (.xlsx), SPSS CSV, and SPSS Syntax (.sps) downloads
    const xlsxRes = await fetch(`${baseUrl}/questionnaires/${questionnaireId}/export?format=xlsx`, {
      headers: { Authorization: `Bearer ${pmToken}` },
    });
    assert.equal(xlsxRes.status, 200);
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBuf.slice(0, 2).toString('utf-8'), 'PK'); // ZIP/XLSX signature

    const spssCsvRes = await fetch(
      `${baseUrl}/questionnaires/${questionnaireId}/export?format=spss_csv`,
      { headers: { Authorization: `Bearer ${pmToken}` } }
    );
    assert.equal(spssCsvRes.status, 200);
    const spssCsvText = await spssCsvRes.text();
    assert.ok(spssCsvText.includes('Q1_2_spec'));
    assert.ok(spssCsvText.includes('Acme Corp'));

    const spssSpsRes = await fetch(
      `${baseUrl}/questionnaires/${questionnaireId}/export?format=spss_sps`,
      { headers: { Authorization: `Bearer ${pmToken}` } }
    );
    assert.equal(spssSpsRes.status, 200);
    const spssSpsText = await spssSpsRes.text();
    assert.ok(spssSpsText.includes('VARIABLE LABELS'));
    assert.ok(spssSpsText.includes('VALUE LABELS'));
  });

  it('supports multilingual definitions and deleting questionnaires and projects with responses', async () => {
    const pmLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'pm@surveysystem.local', password: 'Manager@12345' },
    });
    const viewerLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'viewer@surveysystem.local', password: 'Viewer@12345' },
    });
    const pmToken = pmLogin.data.token;
    const viewerToken = viewerLogin.data.token;

    // Create project
    const projRes = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Multilingual Delete Test Project', description: 'Testing delete & i18n' },
    });
    assert.equal(projRes.status, 201);
    const projectId = projRes.data.id;

    // Create two questionnaires
    const q1Res = await reqJson<{ id: string }>(`/projects/${projectId}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Survey One' },
    });
    assert.equal(q1Res.status, 201);
    const q1Id = q1Res.data.id;

    const q2Res = await reqJson<{ id: string }>(`/projects/${projectId}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Survey Two' },
    });
    assert.equal(q2Res.status, 201);
    const q2Id = q2Res.data.id;

    // Save multilingual draft for Survey One (en, km, zh, ko)
    const draftRes = await reqJson<{ definition: { supportedLanguages?: string[] } }>(
      `/questionnaires/${q1Id}/draft`,
      {
        method: 'PUT',
        token: pmToken,
        body: {
          defaultLanguage: 'en',
          supportedLanguages: ['en', 'km', 'zh', 'ko'],
          titleTranslations: {
            km: 'ការស្ទង់មតិទី១',
            zh: '问卷一',
            ko: '설문조사 1',
          },
          sections: [
            {
              id: 'sec_lang',
              title: 'General',
              translations: {
                km: { title: 'ទូទៅ' },
                zh: { title: '基本信息' },
                ko: { title: '일반 정보' },
              },
              questions: [
                {
                  stableId: 'q_lang_choice',
                  code: 'Q1',
                  type: 'SINGLE_CHOICE',
                  label: 'How satisfied are you?',
                  required: true,
                  translations: {
                    km: { label: 'តើអ្នកពេញចិត្តកម្រិតណា?' },
                    zh: { label: '您的满意度如何？' },
                    ko: { label: '얼마나 만족하십니까?' },
                  },
                  options: [
                    {
                      id: 'opt_1',
                      label: 'Satisfied',
                      code: 1,
                      translations: { km: 'ពេញចិត្ត', zh: '满意', ko: '만족' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      }
    );
    assert.equal(draftRes.status, 200);
    assert.deepEqual(draftRes.data.definition.supportedLanguages, ['en', 'km', 'zh', 'ko']);

    // Publish and submit a response in Khmer ('km') so answers & responses exist before delete
    const pubRes = await reqJson<{ link: { slug: string } }>(`/questionnaires/${q1Id}/publish`, {
      method: 'POST',
      token: pmToken,
      body: { changeNote: 'Multilingual v1' },
    });
    assert.equal(pubRes.status, 200);
    const slug = pubRes.data.link.slug;

    // Trigger page view + submit response
    const viewRes = await reqJson(`/public/surveys/${slug}`);
    assert.equal(viewRes.status, 200);

    const submitRes = await reqJson(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: { answers: { q_lang_choice: 'opt_1' }, language: 'km' },
    });
    assert.equal(submitRes.status, 201);

    // Viewer cannot delete questionnaire or project
    const viewerDelQ = await reqJson(`/questionnaires/${q1Id}`, {
      method: 'DELETE',
      token: viewerToken,
    });
    assert.equal(viewerDelQ.status, 403);

    const viewerDelP = await reqJson(`/projects/${projectId}`, {
      method: 'DELETE',
      token: viewerToken,
    });
    assert.equal(viewerDelP.status, 403);

    // PM can delete Survey One even with responses, answers, links, and views
    const delQ1 = await reqJson(`/questionnaires/${q1Id}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(delQ1.status, 204);

    const getDeletedQ1 = await reqJson(`/questionnaires/${q1Id}`, { token: pmToken });
    assert.equal(getDeletedQ1.status, 404);

    // PM can delete the entire project (cascading Survey Two as well)
    const delProj = await reqJson(`/projects/${projectId}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(delProj.status, 204);

    const getDeletedProj = await reqJson(`/projects/${projectId}`, { token: pmToken });
    assert.equal(getDeletedProj.status, 404);

    const getCascadedQ2 = await reqJson(`/questionnaires/${q2Id}`, { token: pmToken });
    assert.equal(getCascadedQ2.status, 404);
  });

  it('supports question scoring (pass/fail), distribution modes (DRAFT/TEST/PRODUCTION), and segment quotas', async () => {
    const pmLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'pm@surveysystem.local', password: 'Manager@12345' },
    });
    const pmToken = pmLogin.data.token;

    const projRes = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Quiz & Quota Project' },
    });
    assert.equal(projRes.status, 201);

    const qRes = await reqJson<{ id: string }>(`/projects/${projRes.data.id}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: 'Scored Demographic Survey' },
    });
    assert.equal(qRes.status, 201);
    const questionnaireId = qRes.data.id;

    // Save draft with scoring + demographic questions (Gender, Age, Location, Knowledge)
    const draftRes = await reqJson(`/questionnaires/${questionnaireId}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: {
        scoring: {
          enabled: true,
          passingScore: 10,
          showScoreOnComplete: true,
          passMessage: 'Congratulations, you passed!',
          failMessage: 'Sorry, please try again.',
        },
        sections: [
          {
            id: 'sec_demo',
            title: 'Demographics & Quiz',
            questions: [
              {
                stableId: 'q_gender',
                code: 'Q_GENDER',
                type: 'SINGLE_CHOICE',
                label: 'Gender',
                required: true,
                options: [
                  { id: 'g_f', label: 'Female', code: 1, points: 0 },
                  { id: 'g_m', label: 'Male', code: 2, points: 0 },
                ],
              },
              {
                stableId: 'q_location',
                code: 'Q_LOC',
                type: 'DROPDOWN',
                label: 'Location',
                required: true,
                options: [
                  { id: 'loc_pp', label: 'Phnom Penh', code: 1, points: 0 },
                  { id: 'loc_sr', label: 'Siem Reap', code: 2, points: 0 },
                ],
              },
              {
                stableId: 'q_quiz_1',
                code: 'Q_QUIZ1',
                type: 'SINGLE_CHOICE',
                label: 'Capital of Cambodia?',
                required: true,
                options: [
                  { id: 'c_pp', label: 'Phnom Penh', code: 1, points: 10 },
                  { id: 'c_kps', label: 'Sihanoukville', code: 2, points: 0 },
                ],
              },
              {
                stableId: 'q_quiz_yn',
                code: 'Q_QUIZ2',
                type: 'YES_NO',
                label: 'Is 2 + 2 = 4?',
                required: true,
                scoring: { yesPoints: 5, noPoints: 0 },
              },
            ],
          },
        ],
      },
    });
    assert.equal(draftRes.status, 200);

    // 1. Create a link in DRAFT mode (before publishing)
    const linkCreateRes = await reqJson<{ link: { id: string; slug: string; mode: string } }>(
      `/questionnaires/${questionnaireId}/links`,
      {
        method: 'POST',
        token: pmToken,
        body: { name: 'Primary Web Link', mode: 'DRAFT' },
      }
    );
    assert.equal(linkCreateRes.status, 201);
    const { id: linkId, slug } = linkCreateRes.data.link;
    assert.equal(linkCreateRes.data.link.mode, 'DRAFT');

    // Public access blocked in DRAFT mode
    const draftGet = await reqJson<{ code: string }>(`/public/surveys/${slug}`);
    assert.equal(draftGet.status, 403);
    assert.equal(draftGet.data.code, 'LINK_DRAFT');

    // 2. Switch link to TEST mode -> serves draft even before publishing, marks isTest = true
    const testPatch = await reqJson<{ link: { mode: string } }>(`/links/${linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: { mode: 'TEST' },
    });
    assert.equal(testPatch.status, 200);
    assert.equal(testPatch.data.link.mode, 'TEST');

    const testGet = await reqJson<{ survey: { mode: string } }>(`/public/surveys/${slug}`);
    assert.equal(testGet.status, 200);
    assert.equal(testGet.data.survey.mode, 'TEST');

    const testSubmit = await reqJson<{
      mode: string;
      scoring: { score: number; maxScore: number; passingScore: number; passed: boolean };
    }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'g_f',
          q_location: 'loc_pp',
          q_quiz_1: 'c_pp',
          q_quiz_yn: 'YES',
        },
      },
    });
    assert.equal(testSubmit.status, 201);
    assert.equal(testSubmit.data.mode, 'TEST');
    assert.deepEqual(testSubmit.data.scoring, {
      enabled: true,
      score: 15,
      maxScore: 15,
      passingScore: 10,
      passed: true,
    });

    // 3. Publish and configure segment quota (Female max 1) + PRODUCTION mode
    const pubRes = await reqJson(`/questionnaires/${questionnaireId}/publish`, {
      method: 'POST',
      token: pmToken,
      body: { changeNote: 'Launch v1' },
    });
    assert.equal(pubRes.status, 200);

    const prodPatch = await reqJson(`/links/${linkId}`, {
      method: 'PATCH',
      token: pmToken,
      body: {
        mode: 'PRODUCTION',
        quotas: [
          {
            id: 'quota_female',
            name: 'Female Quota',
            questionStableId: 'q_gender',
            operator: 'equals',
            value: 'g_f',
            maxResponses: 1,
            isActive: true,
          },
        ],
      },
    });
    assert.equal(prodPatch.status, 200);

    // 1st Female production submission succeeds (Test submission did NOT consume production quota!)
    const prodFemale1 = await reqJson<{
      scoring: { score: number; maxScore: number; passed: boolean };
    }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'g_f',
          q_location: 'loc_pp',
          q_quiz_1: 'c_kps',
          q_quiz_yn: 'YES',
        },
      },
    });
    assert.equal(prodFemale1.status, 201);
    assert.equal(prodFemale1.data.scoring.score, 5);
    assert.equal(prodFemale1.data.scoring.maxScore, 15);
    assert.equal(prodFemale1.data.scoring.passed, false);

    // Check-quota & 2nd Female submission are blocked by segment quota
    const quotaCheckFail = await reqJson<{ code: string }>(`/public/surveys/${slug}/check-quota`, {
      method: 'POST',
      body: { answers: { q_gender: 'g_f' } },
    });
    assert.equal(quotaCheckFail.status, 403);
    assert.equal(quotaCheckFail.data.code, 'SEGMENT_QUOTA_REACHED');

    const prodFemale2 = await reqJson<{ code: string }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'g_f',
          q_location: 'loc_sr',
          q_quiz_1: 'c_pp',
          q_quiz_yn: 'YES',
        },
      },
    });
    assert.equal(prodFemale2.status, 403);
    assert.equal(prodFemale2.data.code, 'SEGMENT_QUOTA_REACHED');

    // Male submission still succeeds
    const prodMale = await reqJson(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_gender: 'g_m',
          q_location: 'loc_sr',
          q_quiz_1: 'c_pp',
          q_quiz_yn: 'YES',
        },
      },
    });
    assert.equal(prodMale.status, 201);

    // Analytics counts only production responses (2), and reports 1 test response
    const analytics = await reqJson<{ totalResponses: number; testResponses: number }>(
      `/questionnaires/${questionnaireId}/analytics`,
      { token: pmToken }
    );
    assert.equal(analytics.status, 200);
    assert.equal(analytics.data.totalResponses, 2);
    assert.equal(analytics.data.testResponses, 1);

    // Clear test responses works without touching production
    const clearTest = await reqJson<{ deletedCount: number }>(
      `/questionnaires/${questionnaireId}/test-responses`,
      { method: 'DELETE', token: pmToken }
    );
    assert.equal(clearTest.status, 200);
    assert.equal(clearTest.data.deletedCount, 1);

    // CSV export includes Score, Max Score, Result columns
    const csvRes = await fetch(`${baseUrl}/questionnaires/${questionnaireId}/export?format=csv`, {
      headers: { Authorization: `Bearer ${pmToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Score,Max Score,Result'));
    assert.ok(csvText.includes('PASS'));
    assert.ok(csvText.includes('FAIL'));

    // Viewer cannot delete link, PM can delete link while preserving collected responses
    const viewerLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'viewer@surveysystem.local', password: 'Viewer@12345' },
    });
    const viewerDelLink = await reqJson(`/links/${linkId}`, {
      method: 'DELETE',
      token: viewerLogin.data.token,
    });
    assert.equal(viewerDelLink.status, 403);

    const delLink = await reqJson(`/links/${linkId}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(delLink.status, 204);

    const linksAfter = await reqJson<{ items: unknown[] }>(
      `/questionnaires/${questionnaireId}/links`,
      { token: pmToken }
    );
    assert.equal(linksAfter.status, 200);
    assert.equal(linksAfter.data.items.length, 0);

    const respAfter = await reqJson<{ total: number }>(
      `/questionnaires/${questionnaireId}/responses`,
      { token: pmToken }
    );
    assert.equal(respAfter.status, 200);
    assert.equal(respAfter.data.total, 2);
  });
});
