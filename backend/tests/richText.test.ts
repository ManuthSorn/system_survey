import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';
import {
  pickRichOverride,
  resolveSystemText,
  richHtmlToPlainText,
  sanitizeQuestionnaireDefinition,
  sanitizeRichHtml,
  stripRichText,
} from '../src/utils/richText';
import { buildCsvExport } from '../src/utils/exportBuilder';
import type { QuestionnaireDefinition } from '../src/types/survey';
import { evaluateValidationRules } from '../../frontend/src/lib/surveyScript';

let db: AppDatabase;
let server: http.Server;
let baseUrl: string;
let pmToken = '';
let seq = 0;

async function reqJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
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
  assert.equal(res.status, 200);
  return res.data.token;
}

function richDefinition(): QuestionnaireDefinition {
  return {
    defaultLanguage: 'en',
    supportedLanguages: ['en', 'km'],
    titleHtml: '<p><strong>Welcome</strong> <script>alert(1)</script></p>',
    descriptionHtml: '<p style="color:#dc2626;position:fixed">Intro text</p>',
    thankYouHtml: '<p><em>Thanks!</em></p>',
    titleTranslations: { km: 'សូមស្វាគមន៍' },
    titleTranslationsHtml: { km: '<p><span style="color:#16a34a">សូមស្វាគមន៍</span></p>' },
    descriptionTranslations: { km: 'ការណែនាំ' },
    descriptionTranslationsHtml: { km: '<p><u>ការណែនាំ</u></p>' },
    thankYouTranslations: { km: 'អរគុណ' },
    thankYouTranslationsHtml: { km: '<p><strong>អរគុណ</strong></p>' },
    systemText: {
      next: {
        text: 'Continue',
        html: '<p><strong>Continue</strong></p>',
        translations: { km: 'បន្ត' },
        translationsHtml: { km: '<p><span style="color:#4f46e5">បន្ត</span></p>' },
      },
      required: {
        text: 'Required',
        html: '<p><em>Required</em></p>',
      },
    },
    scoring: {
      enabled: true,
      passingScore: 1,
      showScoreOnComplete: true,
      passMessage: 'Passed',
      passMessageHtml: '<p><strong>Passed</strong></p>',
      failMessage: 'Failed',
      failMessageHtml: '<p><span style="color:#dc2626">Failed</span></p>',
    },
    sections: [
      {
        id: 'sec_1',
        title: 'Section',
        titleHtml: '<p><strong>Section</strong></p>',
        description: 'Description',
        descriptionHtml: '<p><em>Description</em></p>',
        translations: {
          km: {
            title: 'ផ្នែក',
            titleHtml: '<p><strong>ផ្នែក</strong></p>',
            description: 'ការពិពណ៌នា',
            descriptionHtml: '<p><u>ការពិពណ៌នា</u></p>',
          },
        },
        questions: [
          {
            stableId: 'q1',
            code: 'Q1',
            type: 'SINGLE_CHOICE',
            label: 'Question one',
            labelHtml:
              '<p><span style="color:#dc2626;font-family:\'Noto Sans Khmer\',sans-serif">Question</span> <strong>one</strong></p>',
            helpText: 'Help',
            helpTextHtml: '<p><em>Help</em></p>',
            required: true,
            translations: {
              km: {
                label: 'សំណួរ',
                labelHtml: '<p><strong>សំណួរ</strong></p>',
                helpText: 'ជំនួយ',
                helpTextHtml: '<p><u>ជំនួយ</u></p>',
              },
            },
            options: [
              {
                id: 'opt1',
                code: 1,
                label: 'Option A',
                labelHtml: '<p><strong>Option A</strong></p>',
                translations: { km: 'ជម្រើស A' },
                translationsHtml: { km: '<p><span style="color:#16a34a">ជម្រើស A</span></p>' },
              },
            ],
            gridRows: [
              {
                id: 'row1',
                code: 1,
                label: 'Row A',
                labelHtml: '<p><em>Row A</em></p>',
              },
            ],
            gridColumns: [
              {
                id: 'col1',
                code: 1,
                label: 'Col A',
                labelHtml: '<p><u>Col A</u></p>',
              },
            ],
            specialAnswers: [
              {
                id: 'sp1',
                code: 'DK',
                label: "Don't know",
                labelHtml: '<p><strong>Don\'t know</strong></p>',
                translations: { km: 'មិនដឹង' },
                translationsHtml: { km: '<p><em>មិនដឹង</em></p>' },
              },
            ],
            validation: {
              customErrorMessage: 'Custom error',
              customErrorMessageHtml: '<p><strong>Custom error</strong></p>',
              customErrorTranslations: { km: 'កំហុស' },
              customErrorTranslationsHtml: { km: '<p><u>កំហុស</u></p>' },
              rules: [
                {
                  id: 'rule1',
                  severity: 'HARD',
                  script: 'return false;',
                  message: 'Rule failed',
                  messageHtml: '<p><strong>Rule failed</strong></p>',
                  messageTranslations: { km: 'ច្បាប់បរាជ័យ' },
                  messageTranslationsHtml: { km: '<p><em>ច្បាប់បរាជ័យ</em></p>' },
                },
              ],
            },
          },
        ],
      },
    ],
  } as QuestionnaireDefinition;
}

describe('Rich text backend support', () => {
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

  it('sanitizes rich HTML and strips dangerous markup', () => {
    const clean = sanitizeRichHtml(
      `<p onclick="alert(1)" style="color:#dc2626;position:fixed;background-color:yellow">` +
        `<strong>Bold</strong> <script>alert(2)</script>` +
        `<a href="javascript:alert(3)">bad</a> ` +
        `<a href="https://example.com" onmouseover="alert(4)">good</a>` +
        `<img src="javascript:alert(5)" alt="bad">` +
        `<img src="https://cdn.example.com/a.png" onerror="alert(6)" alt="ok"></p>`
    );
    assert.ok(!/script/i.test(clean));
    assert.ok(!/onclick|onmouseover|onerror|position:fixed|javascript:/i.test(clean));
    assert.ok(clean.includes('color:#dc2626'));
    assert.ok(clean.includes('background-color:yellow'));
    assert.ok(clean.includes('<strong>Bold</strong>'));
    assert.ok(clean.includes('href="https://example.com"'));
    assert.ok(clean.includes('target="_blank"'));
    assert.ok(clean.includes('rel="noopener noreferrer nofollow"'));
    assert.ok(clean.includes('src="https://cdn.example.com/a.png"'));
    assert.ok(!clean.includes('alt="bad"'));
  });

  it('converts rich HTML to plain text and strips tags for exports', () => {
    assert.equal(
      richHtmlToPlainText('<p><strong>Hello</strong> <em>world</em></p><ul><li>One</li><li>Two</li></ul>'),
      'Hello world\n• One\n• Two'
    );
    assert.equal(stripRichText('<p><span style="color:red">Answer</span></p>'), 'Answer');
    assert.equal(stripRichText('5 < 10 is true'), '5 < 10 is true');
  });

  it('sanitizes definitions, syncs plain mirrors and removes empty HTML', () => {
    const def = sanitizeQuestionnaireDefinition(richDefinition());
    assert.ok(def.titleHtml?.includes('<strong>Welcome</strong>'));
    assert.ok(!def.titleHtml?.includes('script'));
    assert.ok(!def.descriptionHtml?.includes('position:fixed'));
    assert.ok(def.titleTranslations?.km.includes('សូមស្វាគមន៍'));
    assert.equal(def.systemText?.next?.text, 'Continue');
    assert.ok(def.systemText?.next?.html?.includes('<strong>Continue</strong>'));
    assert.equal(def.systemText?.next?.translations?.km, 'បន្ត');
    assert.equal(def.scoring?.passMessage, 'Passed');
    assert.ok(def.scoring?.passMessageHtml?.includes('<strong>Passed</strong>'));

    const sec = def.sections[0];
    assert.equal(sec.title, 'Section');
    assert.equal(sec.translations?.km.title, 'ផ្នែក');
    assert.equal(sec.translations?.km.titleHtml, '<p><strong>ផ្នែក</strong></p>');

    const q = sec.questions[0];
    assert.equal(q.label, 'Question one');
    assert.ok(q.labelHtml?.includes('Noto Sans Khmer'));
    assert.equal(q.helpText, 'Help');
    assert.equal(q.translations?.km.label, 'សំណួរ');
    assert.equal(q.translations?.km.labelHtml, '<p><strong>សំណួរ</strong></p>');

    const opt = q.options![0];
    assert.equal(opt.label, 'Option A');
    assert.equal(opt.labelHtml, '<p><strong>Option A</strong></p>');
    assert.equal(opt.translations?.km, 'ជម្រើស A');
    assert.ok(opt.translationsHtml?.km.includes('ជម្រើស A'));

    const sa = q.specialAnswers![0];
    assert.equal(sa.label, "Don't know");
    assert.equal(q.validation?.customErrorMessage, 'Custom error');
    assert.equal(q.validation?.rules?.[0].message, 'Rule failed');
    assert.ok(q.validation?.rules?.[0].messageHtml?.includes('<strong>Rule failed</strong>'));
    assert.equal(q.validation?.rules?.[0].messageTranslations?.km, 'ច្បាប់បរាជ័យ');

    // Empty HTML is removed and plain fallback retained.
    const cleaned = sanitizeQuestionnaireDefinition({
      ...def,
      titleHtml: '<script>bad()</script>',
      sections: [
        {
          ...sec,
          titleHtml: '',
          questions: [
            {
              ...q,
              helpTextHtml: '<p></p>',
              labelHtml: undefined,
            },
          ],
        },
      ],
    } as QuestionnaireDefinition);
    assert.equal(cleaned.titleHtml, undefined);
    assert.equal(cleaned.sections[0].titleHtml, undefined);
    assert.equal(cleaned.sections[0].questions[0].label, 'Question one');
    assert.equal(cleaned.sections[0].questions[0].helpTextHtml, undefined);
  });

  it('resolves localized system text overrides and validation HTML', () => {
    const def = sanitizeQuestionnaireDefinition(richDefinition());
    assert.deepEqual(pickRichOverride(def.systemText?.next, 'km', 'Next'), {
      plain: 'បន្ត',
      html: '<p><span style="color:#4f46e5">បន្ត</span></p>',
    });
    assert.equal(resolveSystemText(def.systemText, 'next', 'en')?.plain, 'Continue');
    assert.equal(resolveSystemText(def.systemText, 'required', 'en')?.html, '<p><em>Required</em></p>');
    assert.equal(resolveSystemText(def.systemText, 'submit', 'en'), null);

    const q = def.sections[0].questions[0];
    const findingsKm = evaluateValidationRules(q.validation?.rules, {
      question: q,
      allQuestions: [q],
      answers: {},
      language: 'km',
    });
    assert.equal(findingsKm.length, 1);
    assert.equal(findingsKm[0].message, 'ច្បាប់បរាជ័យ');
    assert.equal(findingsKm[0].html, '<p><em>ច្បាប់បរាជ័យ</em></p>');

    const findingsEn = evaluateValidationRules(q.validation?.rules, {
      question: q,
      allQuestions: [q],
      answers: {},
    });
    assert.equal(findingsEn[0].message, 'Rule failed');
    assert.equal(findingsEn[0].html, '<p><strong>Rule failed</strong></p>');
  });

  it('exports plain text without HTML tags', () => {
    const def = sanitizeQuestionnaireDefinition(richDefinition());
    const csv = buildCsvExport(
      [{ versionNumber: 1, definition: def }],
      [
        {
          id: 'r1',
          versionId: 'v1',
          versionNumber: 1,
          linkSlug: 'test',
          status: 'COMPLETED',
          isFlagged: false,
          flagReason: null,
          startedAt: '2026-12-24T00:00:00.000Z',
          submittedAt: '2026-12-24T00:01:00.000Z',
          durationSeconds: 60,
          metadata: {},
          answersByStableId: {
            q1: { value: 'opt1', textValue: null, numericValue: 1 },
          },
        },
      ],
      { mode: 'labels' }
    );
    assert.ok(csv.includes('Question one'));
    assert.ok(csv.includes('Option A'));
    assert.ok(!/<[a-z][\s\S]*>/i.test(csv));
  });

  it('round-trips sanitized rich text through draft, publish and public survey', async () => {
    seq += 1;
    const proj = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pmToken,
      body: { name: `Rich Text Project ${seq}`, description: 'Rich text verification' },
    });
    assert.equal(proj.status, 201);
    const q = await reqJson<{ id: string }>(`/projects/${proj.data.id}/questionnaires`, {
      method: 'POST',
      token: pmToken,
      body: { title: `Rich Text Survey ${seq}` },
    });
    assert.equal(q.status, 201);

    const malicious = richDefinition();
    malicious.sections[0].questions[0].labelHtml =
      '<p onmouseover="alert(1)"><strong>Safe</strong><script>alert(2)</script></p>';
    const draft = await reqJson<{ definition: QuestionnaireDefinition }>(
      `/questionnaires/${q.data.id}/draft`,
      { method: 'PUT', token: pmToken, body: malicious }
    );
    assert.equal(draft.status, 200, JSON.stringify(draft.data));
    const saved = draft.data.definition;
    assert.ok(saved.sections[0].questions[0].labelHtml?.includes('<strong>Safe</strong>'));
    assert.ok(!saved.sections[0].questions[0].labelHtml?.includes('script'));
    assert.ok(!saved.sections[0].questions[0].labelHtml?.includes('onmouseover'));
    assert.equal(saved.sections[0].questions[0].label, 'Safe');
    assert.equal(saved.titleTranslations?.km, 'សូមស្វាគមន៍');

    const pub = await reqJson<{ link: { slug: string } }>(
      `/questionnaires/${q.data.id}/publish`,
      { method: 'POST', token: pmToken, body: { changeNote: 'Initial publish' } }
    );
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    const publicRes = await reqJson<{ survey: { definition: QuestionnaireDefinition } }>(
      `/public/surveys/${pub.data.link.slug}`
    );
    assert.equal(publicRes.status, 200);
    const live = publicRes.data.survey.definition;
    assert.ok(live.sections[0].questions[0].labelHtml?.includes('<strong>Safe</strong>'));
    assert.equal(live.systemText?.next?.html, '<p><strong>Continue</strong></p>');
    assert.equal(live.scoring?.failMessageHtml, '<p><span style="color:#dc2626">Failed</span></p>');
    assert.ok(live.sections[0].questions[0].options![0].labelHtml?.includes('<strong>Option A</strong>'));
  });
});
