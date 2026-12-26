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
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

describe('Update_25122026_v3: Hide Question, User Management, Roles & Permissions', () => {
  let adminToken = '';
  let pm1Token = '';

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

    const adminLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'admin@surveysystem.local', password: 'Admin@12345' },
    });
    adminToken = adminLogin.data.token;

    const pmLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'pm@surveysystem.local', password: 'Manager@12345' },
    });
    pm1Token = pmLogin.data.token;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('supports hidden questions: not required, does not block submit, scripts can read and set values', async () => {
    const proj = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: pm1Token,
      body: { name: 'Hidden Question Project' },
    });
    assert.equal(proj.status, 201);

    const qRes = await reqJson<{ id: string }>(`/projects/${proj.data.id}/questionnaires`, {
      method: 'POST',
      token: pm1Token,
      body: { title: 'Hidden Q Survey' },
    });
    assert.equal(qRes.status, 201);
    const qId = qRes.data.id;

    const draft = await reqJson<{ definition: { sections: Array<{ questions: Array<{ hidden?: boolean }> }> } }>(
      `/questionnaires/${qId}/draft`,
      {
        method: 'PUT',
        token: pm1Token,
        body: {
          sections: [
            {
              id: 'sec_1',
              title: 'Main',
              startScript: 'setAnswer("Q_HIDDEN_SET", "AUTO_VAL");',
              questions: [
                {
                  stableId: 'q_hidden_blank',
                  code: 'Q_HIDDEN_BLANK',
                  type: 'SHORT_TEXT',
                  label: 'Hidden Required Blank',
                  required: true,
                  hidden: true,
                },
                {
                  stableId: 'q_hidden_set',
                  code: 'Q_HIDDEN_SET',
                  type: 'SHORT_TEXT',
                  label: 'Hidden Scripted',
                  required: true,
                  hidden: true,
                },
                {
                  stableId: 'q_visible',
                  code: 'Q_VISIBLE',
                  type: 'SHORT_TEXT',
                  label: 'Visible Question',
                  required: true,
                  hidden: false,
                },
              ],
            },
          ],
        },
      }
    );
    assert.equal(draft.status, 200);
    assert.equal(draft.data.definition.sections[0].questions[0].hidden, true);
    assert.equal(draft.data.definition.sections[0].questions[2].hidden, false);

    const pub = await reqJson(`/questionnaires/${qId}/publish`, {
      method: 'POST',
      token: pm1Token,
      body: { changeNote: 'v1' },
    });
    assert.equal(pub.status, 200);

    const linksRes = await reqJson<{ items: Array<{ slug: string }> }>(
      `/questionnaires/${qId}/links`,
      { token: pm1Token }
    );
    const slug = linksRes.data.items[0].slug;

    // Submitting without answering either hidden required question succeeds,
    // and Q_HIDDEN_SET's script-assigned value is saved.
    const submitRes = await reqJson<{ responseId: string }>(`/public/surveys/${slug}/responses`, {
      method: 'POST',
      body: {
        answers: {
          q_visible: 'Hello',
        },
        startedAt: new Date(Date.now() - 5000).toISOString(),
      },
    });
    assert.equal(submitRes.status, 201);

    const detailRes = await reqJson<{
      answers: Array<{ questionStableId: string; textValue: string }>;
    }>(`/responses/${submitRes.data.responseId}`, { token: pm1Token });
    assert.equal(detailRes.status, 200);
    const scriptedAns = detailRes.data.answers.find((a) => a.questionStableId === 'q_hidden_set');
    assert.ok(scriptedAns);
    assert.equal(scriptedAns.textValue, 'AUTO_VAL');
  });

  it('enforces Project Manager isolation, Scripter, and Data Cleaner permissions on API', async () => {
    // Create second Project Manager, a Scripter, and a Data Cleaner
    const pm2Create = await reqJson<{ id: string }>('/users', {
      method: 'POST',
      token: adminToken,
      body: { email: 'pm2@surveysystem.local', name: 'Second PM', password: 'Password@123', role: 'PROJECT_MANAGER' },
    });
    assert.equal(pm2Create.status, 201);

    const scripterCreate = await reqJson<{ id: string }>('/users', {
      method: 'POST',
      token: adminToken,
      body: { email: 'scripter@surveysystem.local', name: 'Survey Scripter', password: 'Password@123', role: 'SCRIPTER' },
    });
    assert.equal(scripterCreate.status, 201);

    const cleanerCreate = await reqJson<{ id: string }>('/users', {
      method: 'POST',
      token: adminToken,
      body: { email: 'cleaner@surveysystem.local', name: 'Data Cleaner', password: 'Password@123', role: 'DATA_CLEANER' },
    });
    assert.equal(cleanerCreate.status, 201);

    const pm2Token = (
      await reqJson<{ token: string }>('/auth/login', {
        method: 'POST',
        body: { email: 'pm2@surveysystem.local', password: 'Password@123' },
      })
    ).data.token;
    const scripterToken = (
      await reqJson<{ token: string }>('/auth/login', {
        method: 'POST',
        body: { email: 'scripter@surveysystem.local', password: 'Password@123' },
      })
    ).data.token;
    const cleanerToken = (
      await reqJson<{ token: string }>('/auth/login', {
        method: 'POST',
        body: { email: 'cleaner@surveysystem.local', password: 'Password@123' },
      })
    ).data.token;

    // PM1 creates a project & questionnaire
    const p1 = (
      await reqJson<{ id: string }>('/projects', {
        method: 'POST',
        token: pm1Token,
        body: { name: 'PM1 Exclusive Project' },
      })
    ).data.id;
    const q1 = (
      await reqJson<{ id: string }>(`/projects/${p1}/questionnaires`, {
        method: 'POST',
        token: pm1Token,
        body: { title: 'PM1 Survey' },
      })
    ).data.id;

    // PM2 cannot see PM1's project in list or access it directly
    const pm2List = await reqJson<{ items: Array<{ id: string }> }>('/projects', { token: pm2Token });
    assert.equal(pm2List.data.items.some((p) => p.id === p1), false);
    const pm2Get = await reqJson(`/projects/${p1}`, { token: pm2Token });
    assert.equal(pm2Get.status, 404);

    // Assign Scripter and Data Cleaner to PM1's project
    assert.equal(
      (
        await reqJson(`/projects/${p1}/members`, {
          method: 'POST',
          token: pm1Token,
          body: { userId: scripterCreate.data.id, role: 'SCRIPTER' },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await reqJson(`/projects/${p1}/members`, {
          method: 'POST',
          token: pm1Token,
          body: { userId: cleanerCreate.data.id, role: 'DATA_CLEANER' },
        })
      ).status,
      200
    );

    // Scripter CAN edit questions/draft & project advanced script
    const scripterDraft = await reqJson(`/questionnaires/${q1}/draft`, {
      method: 'PUT',
      token: scripterToken,
      body: {
        sections: [
          {
            id: 's1',
            title: 'Sec 1',
            questions: [
              { stableId: 'q1', code: 'Q1', type: 'SHORT_TEXT', label: 'Name', required: false },
            ],
          },
        ],
      },
    });
    assert.equal(scripterDraft.status, 200);

    const scripterScript = await reqJson(`/projects/${p1}/advanced-script`, {
      method: 'PUT',
      token: scripterToken,
      body: { script: 'function helper(x) { return x + 1; }' },
    });
    assert.equal(scripterScript.status, 200);

    // Scripter CANNOT access response data, analytics, export, or data-cleaning
    assert.equal((await reqJson(`/questionnaires/${q1}/responses`, { token: scripterToken })).status, 403);
    assert.equal((await reqJson(`/questionnaires/${q1}/analytics`, { token: scripterToken })).status, 403);
    assert.equal((await reqJson(`/questionnaires/${q1}/edit-logs`, { token: scripterToken })).status, 403);

    // Data Cleaner CAN view questionnaire & scripts AND view response data/analytics/data-cleaning
    assert.equal((await reqJson(`/questionnaires/${q1}`, { token: cleanerToken })).status, 200);
    assert.equal((await reqJson(`/projects/${p1}/advanced-script`, { token: cleanerToken })).status, 200);
    assert.equal((await reqJson(`/questionnaires/${q1}/responses`, { token: cleanerToken })).status, 200);
    assert.equal((await reqJson(`/questionnaires/${q1}/analytics`, { token: cleanerToken })).status, 200);
    assert.equal((await reqJson(`/questionnaires/${q1}/edit-logs`, { token: cleanerToken })).status, 200);

    // Data Cleaner CANNOT edit questions/draft or scripts
    assert.equal(
      (
        await reqJson(`/questionnaires/${q1}/draft`, {
          method: 'PUT',
          token: cleanerToken,
          body: { sections: [{ id: 's1', title: 'Sec 1', questions: [] }] },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/projects/${p1}/advanced-script`, {
          method: 'PUT',
          token: cleanerToken,
          body: { script: 'function hack() { return 1; }' },
        })
      ).status,
      403
    );
  });

  it('supports user search, pagination default 10, user update, and Super Admin-only delete preserving data', async () => {
    // Default pagination limit is 10
    const listDefault = await reqJson<{ items: unknown[]; limit: number; total: number }>('/users', {
      token: adminToken,
    });
    assert.equal(listDefault.status, 200);
    assert.equal(listDefault.data.limit, 10);

    // Search by role
    const searchRole = await reqJson<{ items: Array<{ email: string; role: string }> }>(
      '/users?search=data%20cleaner',
      { token: adminToken }
    );
    assert.equal(searchRole.status, 200);
    assert.equal(searchRole.data.items.some((u) => u.role === 'DATA_CLEANER'), true);

    // Create a temporary PM with a project, then update and delete them
    const tempPm = await reqJson<{ id: string }>('/users', {
      method: 'POST',
      token: adminToken,
      body: {
        email: 'temppm@surveysystem.local',
        name: 'Temp PM',
        password: 'Password@123',
        role: 'PROJECT_MANAGER',
      },
    });
    assert.equal(tempPm.status, 201);

    // Update user info
    const updRes = await reqJson<{ name: string; email: string }>(`/users/${tempPm.data.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { name: 'Temp PM Updated', email: 'temppm.updated@surveysystem.local' },
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.data.name, 'Temp PM Updated');

    const tempToken = (
      await reqJson<{ token: string }>('/auth/login', {
        method: 'POST',
        body: { email: 'temppm.updated@surveysystem.local', password: 'Password@123' },
      })
    ).data.token;

    const tempProj = await reqJson<{ id: string }>('/projects', {
      method: 'POST',
      token: tempToken,
      body: { name: 'Preserved Project After User Delete' },
    });
    assert.equal(tempProj.status, 201);

    // Non-Super Admin cannot delete users
    const forbiddenDel = await reqJson(`/users/${tempPm.data.id}`, {
      method: 'DELETE',
      token: pm1Token,
    });
    assert.equal(forbiddenDel.status, 403);

    // Super Admin deletes Temp PM -> project must still exist!
    const delRes = await reqJson(`/users/${tempPm.data.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delRes.status, 204);

    const preservedProj = await reqJson<{ project: { name: string } }>(`/projects/${tempProj.data.id}`, {
      token: adminToken,
    });
    assert.equal(preservedProj.status, 200);
    assert.equal(preservedProj.data.project.name, 'Preserved Project After User Delete');
  });
});
