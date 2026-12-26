import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app';
import { AppDatabase, createDatabase } from '../src/db/database';
import { seedDatabase } from '../src/seed';
import {
  composeCss,
  composeJs,
  createDefaultModel,
  generateCss,
  generateJavaScript,
  getModelForPreview,
  normalizeTemplateModel,
  parseTemplateCss,
  parseTemplateJs,
  updateModelPath,
  validateCssSyntax,
  validateJsSyntax,
} from '../../frontend/src/lib/templateModel';

// ---------------------------------------------------------------------------
// Shared template model / two-way sync tests
// ---------------------------------------------------------------------------

describe('Survey template model two-way sync', () => {
  it('GUI button color updates generated CSS and CSS token edit updates GUI', () => {
    let model = createDefaultModel();
    model = updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#123456');
    const css = composeCss(model, '');
    assert.match(css, /--sv-color-button-primary-bg:\s*#123456;/);
    assert.match(css, /\.sv-btn-next\s*\{[^}]*background-color:\s*var\(--sv-color-button-primary-bg\)/);

    // Edit the CSS token value back and parse into the model.
    const edited = css.replace(
      '--sv-color-button-primary-bg: #123456;',
      '--sv-color-button-primary-bg: #abcdef;'
    );
    const parsed = parseTemplateCss(edited, model);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.model.colors.buttonPrimaryBg, '#abcdef');
    assert.equal(parsed.model.layout.contentWidth, model.layout.contentWidth);
    assert.match(generateCss(parsed.model), /--sv-color-button-primary-bg:\s*#abcdef;/);
  });

  it('CSS rule declaration edits (not just tokens) update the GUI model', () => {
    const model = createDefaultModel();
    const css = composeCss(model, '');
    const edited = css.replace(
      /(\.sv-btn-next\s*\{[^}]*background-color:\s*)var\(--sv-color-button-primary-bg\);/,
      '$1#0a0b0c;'
    );
    assert.notEqual(edited, css);
    const parsed = parseTemplateCss(edited, model);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.model.colors.buttonPrimaryBg, '#0a0b0c');
  });

  it('preserves custom CSS and device overrides across generate/parse cycles', () => {
    let model = createDefaultModel();
    model = updateModelPath(model, 'web', 'layout.contentWidth', 680);
    model = updateModelPath(model, 'web', 'components.buttonPrimary.borderRadius', 18);
    model = updateModelPath(model, 'tablet', 'layout.contentWidth', 600);
    model = updateModelPath(model, 'phone', 'colors.buttonPrimaryBg', '#ff5500');
    model = updateModelPath(model, 'phone', 'components.question.padding.left', 8);
    model = updateModelPath(model, 'web', 'background.type', 'gradient');
    model = updateModelPath(model, 'web', 'background.gradientAngle', 45);

    const customCss = [
      '.sv-root { box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12); }',
      '@media (min-width: 1200px) { .sv-title { letter-spacing: 1px; } }',
      '@keyframes sv-pulse { from { opacity: 0.8; } to { opacity: 1; } }',
    ].join('\n');

    const composed = composeCss(model, customCss);
    assert.match(composed, /@media \(min-width: 768px\) and \(max-width: 1023px\)/);
    assert.match(composed, /\[data-sv-preview-device="phone"\] \.sv-root/);

    const parsed = parseTemplateCss(composed, model);
    assert.deepEqual(parsed.errors, []);
    assert.equal(JSON.stringify(parsed.model), JSON.stringify(model));
    assert.match(parsed.customCss, /box-shadow: 0 4px 12px/);
    assert.match(parsed.customCss, /letter-spacing: 1px/);
    assert.match(parsed.customCss, /@keyframes sv-pulse/);
    assert.equal(parsed.model.devices.tablet?.layout?.contentWidth, 600);
    assert.equal(parsed.model.devices.phone?.colors?.buttonPrimaryBg, '#ff5500');
    assert.equal(parsed.model.devices.phone?.components?.question?.padding?.left, 8);

    // A second cycle is stable and GUI changes keep custom code untouched.
    const model2 = updateModelPath(parsed.model, 'web', 'colors.primary', '#2563eb');
    const composed2 = composeCss(model2, parsed.customCss);
    assert.match(composed2, /box-shadow: 0 4px 12px/);
    const parsed2 = parseTemplateCss(composed2, model2);
    assert.deepEqual(parsed2.errors, []);
    assert.equal(JSON.stringify(parsed2.model), JSON.stringify(model2));
    assert.match(parsed2.customCss, /box-shadow: 0 4px 12px/);
  });

  it('reports CSS and JavaScript syntax errors without silently dropping state', () => {
    assert.equal(validateCssSyntax('.sv-root { color: #111; }').valid, true);
    assert.equal(validateCssSyntax('.sv-root { color: #111;').valid, false);
    assert.equal(validateCssSyntax('.sv-root { color: #111; }}').valid, false);
    assert.equal(validateCssSyntax('.sv-root { color: }').valid, false);

    assert.equal(validateJsSyntax('window.SurveyTemplateConfig = { animation: { durationMs: 200 } };').valid, true);
    assert.equal(validateJsSyntax('function broken( {').valid, false);

    const model = createDefaultModel();
    const badCss = parseTemplateCss('.sv-root { color: #111;', model);
    assert.ok(badCss.errors.length > 0);
    const badJs = parseTemplateJs('window.SurveyTemplateConfig = { animation: { durationMs: 200 ;', model);
    assert.ok(badJs.errors.length > 0);
  });

  it('syncs JavaScript config edits to the model and preserves custom JavaScript', () => {
    let model = createDefaultModel();
    model = updateModelPath(model, 'web', 'animation.durationMs', 450);
    model = updateModelPath(model, 'web', 'layout.contentWidth', 640);
    const js = composeJs(model, 'window.SurveyTemplateBridge.animate("fade", { durationMs: window.SurveyTemplateConfig.animation.durationMs });');
    assert.match(js, /window\.SurveyTemplateConfig = \{/);
    assert.match(js, /"durationMs": 450/);

    const edited = js.replace('"durationMs": 450', '"durationMs": 725');
    const parsed = parseTemplateJs(edited, model);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.model.animation.durationMs, 725);
    assert.equal(parsed.model.layout.contentWidth, 640);
    assert.match(parsed.customJs, /SurveyTemplateBridge\.animate/);

    const regen = composeJs(parsed.model, parsed.customJs);
    assert.match(regen, /"durationMs": 725/);
    assert.match(regen, /SurveyTemplateBridge\.animate/);
    assert.equal(generateJavaScript(model).includes('/* @sv:managed */'), false);
  });

  it('resolves per-device preview models without leaking overrides to other devices', () => {
    let model = createDefaultModel();
    const basePhone = getModelForPreview(model, 'phone');
    assert.deepEqual(basePhone.devices, { tablet: {}, phone: {} });
    assert.equal(basePhone.layout.contentWidth, model.layout.contentWidth);
    assert.equal(basePhone.animation.durationMs, model.animation.durationMs);

    model = updateModelPath(model, 'phone', 'layout.contentWidth', 360);
    model = updateModelPath(model, 'phone', 'animation.durationMs', 500);
    const phonePreview = getModelForPreview(model, 'phone');
    const webPreview = getModelForPreview(model, 'web');
    assert.equal(phonePreview.layout.contentWidth, 360);
    assert.equal(phonePreview.animation.durationMs, 500);
    assert.equal(webPreview.layout.contentWidth, 720);
    assert.equal(webPreview.animation.durationMs, 300);
    assert.deepEqual(phonePreview.devices, { tablet: {}, phone: {} });
    assert.equal(model.layout.contentWidth, 720);

    // Normalized CSS for a forced preview matches the selected device and has
    // no viewport media-query overrides attached.
    const css = composeCss(phonePreview, '');
    assert.match(css, /--sv-color-primary: #4f46e5;/);
    assert.doesNotMatch(css, /data-sv-preview-device/);
    assert.doesNotMatch(css, /@media/);
  });

  it('normalizes partial or imported models with defaults', () => {
    const normalized = normalizeTemplateModel({ colors: { primary: '#111111' }, schemaVersion: 1 });
    assert.equal(normalized.colors.primary, '#111111');
    assert.equal(normalized.layout.contentWidth, createDefaultModel().layout.contentWidth);
    assert.deepEqual(normalized.devices, { tablet: {}, phone: {} });
  });
});

// ---------------------------------------------------------------------------
// Template API / lifecycle integration tests
// ---------------------------------------------------------------------------

let db: AppDatabase;
let server: http.Server;
let baseUrl: string;
let pmToken = '';
let adminToken = '';
let viewerToken = '';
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
  assert.equal(res.status, 200, `login failed for ${email}: ${JSON.stringify(res.data)}`);
  return res.data.token;
}

async function createProject(name: string): Promise<string> {
  seq += 1;
  const res = await reqJson<{ id: string }>('/projects', {
    method: 'POST',
    token: pmToken,
    body: { name: `${name} ${seq}`, description: 'Template test project' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

async function createQuestionnaire(projectId: string, title: string): Promise<string> {
  const res = await reqJson<{ id: string }>(`/projects/${projectId}/questionnaires`, {
    method: 'POST',
    token: pmToken,
    body: { title },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

const SIMPLE_DEFINITION = {
  sections: [
    {
      id: 'sec_template_test',
      title: 'Section 1',
      description: '',
      questions: [
        {
          stableId: 'q_template_test',
          code: 'Q1',
          type: 'SHORT_TEXT',
          label: 'Your name',
          required: false,
        },
      ],
    },
  ],
};

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Survey template API lifecycle', () => {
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
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('supports create/list/permissions, apply to two projects, in-use prompt, copies and versions', async () => {
    let model = createDefaultModel();
    model = updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#1111aa');
    const created = await reqJson<{ template: { id: string; name: string; currentVersionNumber: number }; versionId: string }>(
      '/templates',
      {
        method: 'POST',
        token: pmToken,
        body: { name: 'Shared Theme', description: 'Workspace theme', model, customCss: '', customJs: '' },
      }
    );
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const templateId = created.data.template.id;
    assert.equal(created.data.template.currentVersionNumber, 1);

    // Viewer can list/view and duplicate, but cannot create/edit/delete.
    const viewerList = await reqJson<{ items: Array<{ id: string }> }>('/templates', { token: viewerToken });
    assert.equal(viewerList.status, 200);
    assert.ok(viewerList.data.items.some((t) => t.id === templateId));
    const viewerCreate = await reqJson('/templates', {
      method: 'POST',
      token: viewerToken,
      body: { name: 'Nope', model },
    });
    assert.equal(viewerCreate.status, 403);
    const viewerDup = await reqJson<{ template: { id: string } }>(`/templates/${templateId}/duplicate`, {
      method: 'POST',
      token: viewerToken,
      body: { name: 'Viewer Copy' },
    });
    assert.equal(viewerDup.status, 201, JSON.stringify(viewerDup.data));
    const viewerDeleteCopy = await reqJson(`/templates/${viewerDup.data.template.id}`, {
      method: 'DELETE',
      token: viewerToken,
    });
    assert.equal(viewerDeleteCopy.status, 403);
    const adminDeleteCopy = await reqJson(`/templates/${viewerDup.data.template.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(adminDeleteCopy.status, 204);

    const viewerEdit = await reqJson(`/templates/${templateId}`, {
      method: 'PUT',
      token: viewerToken,
      body: { model, customCss: '', customJs: '' },
    });
    assert.equal(viewerEdit.status, 403);

    // Apply the same template as the default for two separate projects.
    const projectA = await createProject('Template Project A');
    const projectB = await createProject('Template Project B');
    for (const projectId of [projectA, projectB]) {
      const applied = await reqJson(`/templates/${templateId}/apply`, {
        method: 'POST',
        token: pmToken,
        body: { projectId, applyToExisting: false },
      });
      assert.equal(applied.status, 200, JSON.stringify(applied.data));
    }

    // New questionnaires inherit the project default template.
    const qA = await createQuestionnaire(projectA, 'Survey A');
    const qB = await createQuestionnaire(projectB, 'Survey B');
    for (const qId of [qA, qB]) {
      const detail = await reqJson<{
        questionnaire: { templateId: string | null };
        template: { id: string; versionNumber: number; model: { colors: { buttonPrimaryBg: string } } } | null;
      }>(`/questionnaires/${qId}`, { token: pmToken });
      assert.equal(detail.status, 200);
      assert.equal(detail.data.questionnaire.templateId, templateId);
      assert.equal(detail.data.template?.id, templateId);
      assert.equal(detail.data.template?.versionNumber, 1);
      assert.equal(detail.data.template?.model.colors.buttonPrimaryBg, '#1111aa');
    }

    // Editing a template used by two projects without a mode returns 409 with usage.
    const blocked = await reqJson<{ code: string; usage: { projects: number; questionnaires: number } }>(
      `/templates/${templateId}`,
      {
        method: 'PUT',
        token: pmToken,
        body: { model: updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#2222bb') },
      }
    );
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'TEMPLATE_IN_USE');
    assert.equal(blocked.data.usage.projects, 2);
    assert.equal(blocked.data.usage.questionnaires, 2);

    // Save as new copy leaves the original untouched.
    const copyModel = updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#3333cc');
    const copied = await reqJson<{ copied: boolean; template: { id: string; name: string } }>(
      `/templates/${templateId}`,
      {
        method: 'PUT',
        token: pmToken,
        body: { name: 'Shared Theme Branch', mode: 'save_copy', model: copyModel },
      }
    );
    assert.equal(copied.status, 201, JSON.stringify(copied.data));
    assert.equal(copied.data.copied, true);
    assert.notEqual(copied.data.template.id, templateId);
    const originalAfterCopy = await reqJson<{ template: { currentVersionNumber: number } }>(
      `/templates/${templateId}`,
      { token: pmToken }
    );
    assert.equal(originalAfterCopy.data.template.currentVersionNumber, 1);
    const cleanupCopy = await reqJson(`/templates/${copied.data.template.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(cleanupCopy.status, 204);

    // Update all creates v2 and all drafts pick up the new live snapshot.
    const updatedModel = updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#2222bb');
    const updated = await reqJson<{ copied: boolean; versionNumber: number; template: { currentVersionNumber: number } }>(
      `/templates/${templateId}`,
      {
        method: 'PUT',
        token: pmToken,
        body: { mode: 'update_all', model: updatedModel, changeNote: 'Brand refresh' },
      }
    );
    assert.equal(updated.status, 200, JSON.stringify(updated.data));
    assert.equal(updated.data.copied, false);
    assert.equal(updated.data.versionNumber, 2);
    const liveA = await reqJson<{ template: { versionNumber: number; model: { colors: { buttonPrimaryBg: string } } } }>(
      `/questionnaires/${qA}`,
      { token: pmToken }
    );
    assert.equal(liveA.data.template.versionNumber, 2);
    assert.equal(liveA.data.template.model.colors.buttonPrimaryBg, '#2222bb');

    // Publish A with v2 pinned; later v3 update must not alter production survey A.
    const draftRes = await reqJson(`/questionnaires/${qA}/draft`, {
      method: 'PUT',
      token: pmToken,
      body: SIMPLE_DEFINITION,
    });
    assert.equal(draftRes.status, 200, JSON.stringify(draftRes.data));
    const publishRes = await reqJson<{ link: { slug: string } }>(`/questionnaires/${qA}/publish`, {
      method: 'POST',
      token: pmToken,
      body: { changeNote: 'Publish with template v2' },
    });
    assert.equal(publishRes.status, 200, JSON.stringify(publishRes.data));
    const pubSlug = publishRes.data.link.slug;

    const v3Model = updateModelPath(model, 'web', 'colors.buttonPrimaryBg', '#4444dd');
    const v3Res = await reqJson<{ versionNumber: number }>(`/templates/${templateId}`, {
      method: 'PUT',
      token: pmToken,
      body: { mode: 'update_all', model: v3Model, changeNote: 'Post-publish refresh' },
    });
    assert.equal(v3Res.status, 200, JSON.stringify(v3Res.data));
    assert.equal(v3Res.data.versionNumber, 3);

    const publicPinned = await reqJson<{
      survey: { template: { versionNumber: number; model: { colors: { buttonPrimaryBg: string } } } };
    }>(`/public/surveys/${pubSlug}?track=0`, { token: pmToken });
    assert.equal(publicPinned.status, 200, JSON.stringify(publicPinned.data));
    assert.equal(publicPinned.data.survey.template.versionNumber, 2);
    assert.equal(publicPinned.data.survey.template.model.colors.buttonPrimaryBg, '#2222bb');

    // Draft/test links resolve the live template version (v3).
    const testLink = await reqJson<{ link: { slug: string } }>(`/questionnaires/${qB}/links`, {
      method: 'POST',
      token: pmToken,
      body: { name: 'Test link', mode: 'TEST' },
    });
    assert.equal(testLink.status, 201, JSON.stringify(testLink.data));
    const publicLiveTest = await reqJson<{
      survey: { template: { versionNumber: number; model: { colors: { buttonPrimaryBg: string } } } };
    }>(`/public/surveys/${testLink.data.link.slug}`, { token: pmToken });
    assert.equal(publicLiveTest.status, 200, JSON.stringify(publicLiveTest.data));
    assert.equal(publicLiveTest.data.survey.template.versionNumber, 3);
    assert.equal(publicLiveTest.data.survey.template.model.colors.buttonPrimaryBg, '#4444dd');

    // Per-questionnaire override to null clears the binding for the draft.
    const cleared = await reqJson<{ templateId: string | null; template: unknown }>(
      `/questionnaires/${qB}/template`,
      { method: 'PUT', token: pmToken, body: { templateId: null } }
    );
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.templateId, null);
    assert.equal(cleared.data.template, null);
    // Restore the binding for later deletion checks.
    const restored = await reqJson(`/questionnaires/${qB}/template`, {
      method: 'PUT',
      token: pmToken,
      body: { templateId },
    });
    assert.equal(restored.status, 200);

    // Asset upload + public asset serving + export/import asset remap.
    const assetRes = await reqJson<{ asset: { id: string; url: string } }>(
      `/templates/${templateId}/assets`,
      {
        method: 'POST',
        token: pmToken,
        body: { dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`, originalName: 'logo.png' },
      }
    );
    assert.equal(assetRes.status, 201, JSON.stringify(assetRes.data));
    const assetId = assetRes.data.asset.id;
    const assetUrl = assetRes.data.asset.url;
    assert.equal(assetUrl, `/api/v1/public/template-assets/${assetId}`);
    const assetFetch = await fetch(`${baseUrl.replace(/\/api\/v1$/, '')}${assetUrl}`);
    assert.equal(assetFetch.status, 200);
    assert.equal(assetFetch.headers.get('content-type'), 'image/png');
    const assetBytes = Buffer.from(await assetFetch.arrayBuffer());
    assert.equal(assetBytes.length, Buffer.from(TINY_PNG_BASE64, 'base64').length);

    // Save logo asset into the model (creates v4).
    const logoModel = updateModelPath(v3Model, 'web', 'logo.assetId', assetId);
    logoModel.logo.url = assetUrl;
    const withLogo = await reqJson<{ versionNumber: number }>(`/templates/${templateId}`, {
      method: 'PUT',
      token: pmToken,
      body: { mode: 'update_all', model: logoModel },
    });
    assert.equal(withLogo.status, 200, JSON.stringify(withLogo.data));

    const exported = await reqJson<{
      format: string;
      name: string;
      model: { logo: { assetId: string; url: string } };
      assets: Array<{ id: string; mimeType: string; dataBase64: string }>;
    }>(`/templates/${templateId}/export`, { token: pmToken });
    assert.equal(exported.status, 200);
    assert.equal(exported.data.format, 'survey-template');
    assert.equal(exported.data.assets.length, 1);
    assert.equal(exported.data.assets[0].id, assetId);
    assert.equal(exported.data.assets[0].dataBase64, TINY_PNG_BASE64);

    const imported = await reqJson<{ template: { id: string } }>('/templates/import', {
      method: 'POST',
      token: pmToken,
      body: {
        ...exported.data,
        name: 'Imported Theme',
      },
    });
    assert.equal(imported.status, 201, JSON.stringify(imported.data));
    const importedDetail = await reqJson<{
      currentVersion: { model: { logo: { assetId: string; url: string } } };
    }>(`/templates/${imported.data.template.id}`, { token: pmToken });
    const importedModel = importedDetail.data.currentVersion.model;
    assert.notEqual(importedModel.logo.assetId, assetId);
    assert.equal(importedModel.logo.url, `/api/v1/public/template-assets/${importedModel.logo.assetId}`);
    assert.equal(importedModel.logo.url, `/api/v1/public/template-assets/${importedModel.logo.assetId}`);
    const importedAssetFetch = await fetch(
      `${baseUrl.replace(/\/api\/v1$/, '')}${importedModel.logo.url}`
    );
    assert.equal(importedAssetFetch.status, 200);
    const importedDelete = await reqJson(`/templates/${imported.data.template.id}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(importedDelete.status, 204);

    // Deleting a template in use requires detach; published snapshots remain pinned.
    const deleteBlocked = await reqJson<{ code: string }>(`/templates/${templateId}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(deleteBlocked.status, 409);
    assert.equal(deleteBlocked.data.code, 'TEMPLATE_IN_USE');
    const deleteDetached = await reqJson(`/templates/${templateId}?detach=true`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(deleteDetached.status, 204);

    // Published survey still renders its pinned snapshot after template deletion.
    const publicAfterDelete = await reqJson<{
      survey: { template: { versionNumber: number; model: { colors: { buttonPrimaryBg: string } } } };
    }>(`/public/surveys/${pubSlug}?track=0`, { token: pmToken });
    assert.equal(publicAfterDelete.status, 200);
    assert.equal(publicAfterDelete.data.survey.template.versionNumber, 2);
    assert.equal(publicAfterDelete.data.survey.template.model.colors.buttonPrimaryBg, '#2222bb');

    // Detached questionnaires fall back to the default design without error.
    const qAfterDetach = await reqJson<{
      questionnaire: { templateId: string | null };
      template: unknown;
    }>(`/questionnaires/${qB}`, { token: pmToken });
    assert.equal(qAfterDetach.status, 200);
    assert.equal(qAfterDetach.data.questionnaire.templateId, null);
    assert.equal(qAfterDetach.data.template, null);
  });

  it('rejects invalid template CSS/JS syntax and oversized/invalid uploads', async () => {
    const model = createDefaultModel();
    const bad = await reqJson<{ code: string }>('/templates', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Broken CSS', model, customCss: '.sv-root { color: red;' },
    });
    assert.equal(bad.status, 422);
    assert.equal(bad.data.code, 'TEMPLATE_INVALID');

    const created = await reqJson<{ template: { id: string } }>('/templates', {
      method: 'POST',
      token: pmToken,
      body: { name: 'Valid For Invalid Upload Test', model },
    });
    assert.equal(created.status, 201);
    const badAsset = await reqJson(`/templates/${created.data.template.id}/assets`, {
      method: 'POST',
      token: pmToken,
      body: { dataUrl: 'data:text/plain;base64,aGVsbG8=', originalName: 'note.txt' },
    });
    assert.equal(badAsset.status, 422);
    const badImport = await reqJson('/templates/import', {
      method: 'POST',
      token: pmToken,
      body: { format: 'survey-template', name: 'Bad import', model, customJs: 'function broken( {' },
    });
    assert.equal(badImport.status, 422);
    const del = await reqJson(`/templates/${created.data.template.id}`, {
      method: 'DELETE',
      token: pmToken,
    });
    assert.equal(del.status, 204);
  });
});
