import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import {
  AuthedRequest,
  canEditProject,
  canEditQuestionnaire,
  createAuthMiddleware,
  getUserProjectRole,
  requireRole,
} from '../middleware/auth';
import { newId } from '../utils/crypto';
import { recordAuditLog } from '../utils/audit';
import { cleanupQuestionnaireUploads, deleteQuestionnaireCascade } from '../utils/deletion';
import { loadScriptLibrary } from '../utils/scriptLibrary';
import { extractDeclaredFunctionNames, runScriptTest, validateScriptSyntax } from '../utils/surveyScript';

const projectCreateSchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(1000).optional().default(''),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
});

const projectUpdateSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  description: z.string().max(1000).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
});

const assignMemberSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(['PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER']),
  canEditData: z.boolean().optional(),
});

export function createProjectsRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/', (req: AuthedRequest, res) => {
    const user = req.user!;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;
    const status = req.query.status ? String(req.query.status) : null;
    const search = String(req.query.search || '').trim().toLowerCase();

    const filters: string[] = [];
    const params: (string | number)[] = [];

    if (user.role === 'PROJECT_MANAGER') {
      filters.push('p.owner_id = ?');
      params.push(user.id);
    } else if (user.role !== 'SUPER_ADMIN') {
      filters.push(
        'EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ?)'
      );
      params.push(user.id);
    }

    if (status && ['ACTIVE', 'ARCHIVED'].includes(status)) {
      filters.push('p.status = ?');
      params.push(status);
    }

    if (search) {
      filters.push('(LOWER(p.name) LIKE ? OR LOWER(p.description) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }

    const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const totalRow = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM projects p ${whereClause}`,
      params
    );

    const rows = db.all(
      `SELECT p.*, u.name as owner_name,
        (SELECT COUNT(*) FROM questionnaires q WHERE q.project_id = p.id) as questionnaire_count,
        (SELECT COUNT(*) FROM responses r WHERE r.project_id = p.id) as response_count,
        (SELECT pm.role FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ?) as member_role
       FROM projects p
       JOIN users u ON u.id = p.owner_id
       ${whereClause}
       ORDER BY p.created_at DESC
       LIMIT ? OFFSET ?`,
      [user.id, ...params, limit, offset]
    );

    res.json({
      items: rows.map((r) => {
        const myRole =
          user.role === 'SUPER_ADMIN'
            ? 'SUPER_ADMIN'
            : r.owner_id === user.id
              ? 'PROJECT_MANAGER'
              : (r.member_role as string | null) ?? 'VIEWER';
        return {
          id: r.id,
          name: r.name,
          description: r.description,
          status: r.status,
          ownerId: r.owner_id,
          ownerName: r.owner_name,
          startDate: r.start_date,
          endDate: r.end_date,
          questionnaireCount: r.questionnaire_count,
          responseCount: r.response_count,
          myRole,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        };
      }),
      total: totalRow?.count ?? 0,
      page,
      limit,
    });
  });

  router.post('/', requireRole('SUPER_ADMIN', 'PROJECT_MANAGER'), (req: AuthedRequest, res) => {
    const parsed = projectCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
      return;
    }

    const id = newId();
    const now = new Date().toISOString();
    const user = req.user!;

    db.transaction(() => {
      db.run(
        `INSERT INTO projects (id, name, description, status, owner_id, start_date, end_date, created_at, updated_at)
         VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`,
        [
          id,
          parsed.data.name.trim(),
          parsed.data.description,
          user.id,
          parsed.data.startDate ?? null,
          parsed.data.endDate ?? null,
          now,
          now,
        ]
      );

      db.run(
        `INSERT INTO project_members (id, project_id, user_id, role, created_at)
         VALUES (?, ?, ?, 'PROJECT_MANAGER', ?)`,
        [newId(), id, user.id, now]
      );

      recordAuditLog(db, {
        actorId: user.id,
        action: 'PROJECT_CREATED',
        entityType: 'PROJECT',
        entityId: id,
        details: { name: parsed.data.name.trim() },
      });
    });

    res.status(201).json({
      id,
      name: parsed.data.name.trim(),
      description: parsed.data.description,
      status: 'ACTIVE',
      ownerId: user.id,
      startDate: parsed.data.startDate ?? null,
      endDate: parsed.data.endDate ?? null,
      createdAt: now,
    });
  });

  router.get('/:projectId', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!projectRole) {
      res.status(404).json({ error: 'Project not found or access denied' });
      return;
    }

    const project = db.get<Record<string, unknown>>(
      `SELECT p.*, u.name as owner_name
       FROM projects p JOIN users u ON u.id = p.owner_id
       WHERE p.id = ?`,
      [projectId]
    );
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const members = db.all(
      `SELECT pm.id, pm.user_id, pm.role, pm.can_edit_data, pm.created_at, u.name, u.email
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY pm.created_at ASC`,
      [projectId]
    );

    res.json({
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
        ownerId: project.owner_id,
        ownerName: project.owner_name,
        defaultTemplateId: project.default_template_id ?? null,
        startDate: project.start_date,
        endDate: project.end_date,
        advancedScript: String(project.advanced_script || ''),
        createdAt: project.created_at,
        updatedAt: project.updated_at,
      },
      myRole: projectRole,
      members: members.map((m) => ({
        id: m.id,
        userId: m.user_id,
        role: m.role,
        canEditData: Boolean(m.can_edit_data),
        name: m.name,
        email: m.email,
        createdAt: m.created_at,
      })),
    });
  });

  router.patch('/:projectId', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditProject(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to update this project' });
      return;
    }

    const parsed = projectUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project update payload', details: parsed.error.flatten() });
      return;
    }

    const existing = db.get<Record<string, unknown>>('SELECT * FROM projects WHERE id = ?', [
      projectId,
    ]);
    if (!existing) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const now = new Date().toISOString();
    const name = parsed.data.name?.trim() ?? (existing.name as string);
    const description = parsed.data.description ?? (existing.description as string);
    const status = parsed.data.status ?? (existing.status as string);
    const startDate =
      parsed.data.startDate !== undefined ? parsed.data.startDate : (existing.start_date as string | null);
    const endDate =
      parsed.data.endDate !== undefined ? parsed.data.endDate : (existing.end_date as string | null);

    db.run(
      `UPDATE projects SET name = ?, description = ?, status = ?, start_date = ?, end_date = ?, updated_at = ?
       WHERE id = ?`,
      [name, description, status, startDate, endDate, now, projectId]
    );

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'PROJECT_UPDATED',
      entityType: 'PROJECT',
      entityId: projectId,
      details: parsed.data,
    });

    res.json({ id: projectId, name, description, status, startDate, endDate, updatedAt: now });
  });

  router.delete('/:projectId', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const existing = db.get<{ id: string; name: string }>(
      'SELECT id, name FROM projects WHERE id = ?',
      [projectId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditProject(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to delete this project' });
      return;
    }

    const questionnaires = db.all<{ id: string }>(
      'SELECT id FROM questionnaires WHERE project_id = ?',
      [projectId]
    );

    db.transaction(() => {
      for (const q of questionnaires) {
        deleteQuestionnaireCascade(db, q.id);
      }
      db.run('DELETE FROM project_members WHERE project_id = ?', [projectId]);
      db.run('DELETE FROM projects WHERE id = ?', [projectId]);

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'PROJECT_DELETED',
        entityType: 'PROJECT',
        entityId: projectId,
        details: { name: existing.name, deletedQuestionnaires: questionnaires.length },
      });
    });

    for (const q of questionnaires) {
      cleanupQuestionnaireUploads(q.id);
    }

    res.status(204).send();
  });

  router.post('/:projectId/members', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditProject(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to manage members' });
      return;
    }

    const parsed = assignMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid member payload', details: parsed.error.flatten() });
      return;
    }

    const targetUser = db.get<{ id: string; name: string; email: string }>(
      'SELECT id, name, email FROM users WHERE id = ? AND is_active = 1',
      [parsed.data.userId]
    );
    if (!targetUser) {
      res.status(404).json({ error: 'Target user not found or inactive' });
      return;
    }

    const existing = db.get<{ id: string }>(
      'SELECT id FROM project_members WHERE project_id = ? AND user_id = ?',
      [projectId, parsed.data.userId]
    );

    const now = new Date().toISOString();
    if (existing) {
      db.run(
        'UPDATE project_members SET role = ?, can_edit_data = ? WHERE id = ?',
        [parsed.data.role, parsed.data.canEditData ? 1 : 0, existing.id]
      );
    } else {
      db.run(
        `INSERT INTO project_members (id, project_id, user_id, role, can_edit_data, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [newId(), projectId, parsed.data.userId, parsed.data.role, parsed.data.canEditData ? 1 : 0, now]
      );
    }

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'PROJECT_MEMBER_ASSIGNED',
      entityType: 'PROJECT',
      entityId: projectId,
      details: parsed.data,
    });

    res.status(200).json({
      userId: targetUser.id,
      name: targetUser.name,
      email: targetUser.email,
      role: parsed.data.role,
      canEditData: Boolean(parsed.data.canEditData),
    });
  });

  router.delete('/:projectId/members/:userId', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const userId = String(req.params.userId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditProject(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to remove members' });
      return;
    }

    db.run('DELETE FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, userId]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'PROJECT_MEMBER_REMOVED',
      entityType: 'PROJECT',
      entityId: projectId,
      details: { userId },
    });

    res.status(204).send();
  });

  // Project Advanced Script (Private Functions)
  router.get('/:projectId/advanced-script', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!projectRole) {
      res.status(404).json({ error: 'Project not found or access denied' });
      return;
    }

    const project = db.get<{ advanced_script?: string }>(
      'SELECT advanced_script FROM projects WHERE id = ?',
      [projectId]
    );
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const script = String(project.advanced_script || '');
    const declaredFunctions = extractDeclaredFunctionNames(script);
    const library = loadScriptLibrary(db, projectId);
    const publicNames = new Set((library.publicFunctions || []).map((f) => f.name.toLowerCase()));
    const overriddenPublicFunctions = declaredFunctions.filter((n) =>
      publicNames.has(n.toLowerCase())
    );

    const versions = db.all(
      `SELECT v.*, u.name as created_by_name
       FROM project_script_versions v
       LEFT JOIN users u ON u.id = v.created_by
       WHERE v.project_id = ?
       ORDER BY v.version_number DESC
       LIMIT 30`,
      [projectId]
    );

    res.json({
      advancedScript: script,
      declaredFunctions,
      overriddenPublicFunctions,
      publicFunctions: (library.publicFunctions || []).map((f) => ({
        name: f.name,
        params: f.params || [],
      })),
      versions: versions.map((v) => ({
        id: String(v.id),
        versionNumber: Number(v.version_number),
        script: String(v.script || ''),
        changeNote: String(v.change_note || ''),
        createdByName: v.created_by_name ? String(v.created_by_name) : undefined,
        createdAt: String(v.created_at),
      })),
    });
  });

  router.put('/:projectId/advanced-script', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditQuestionnaire(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to edit project advanced script' });
      return;
    }

    const schema = z.object({
      script: z.string().max(100000),
      changeNote: z.string().max(500).optional().default('Updated private functions'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid advanced script payload', details: parsed.error.flatten() });
      return;
    }

    const syntax = validateScriptSyntax(parsed.data.script);
    if (!syntax.valid) {
      res.status(400).json({ error: `Syntax error: ${syntax.error}` });
      return;
    }

    const now = new Date().toISOString();
    const declaredFunctions = extractDeclaredFunctionNames(parsed.data.script);
    const library = loadScriptLibrary(db, projectId);
    const publicNames = new Set((library.publicFunctions || []).map((f) => f.name.toLowerCase()));
    const overriddenPublicFunctions = declaredFunctions.filter((n) =>
      publicNames.has(n.toLowerCase())
    );

    const versionNumber = db.transaction(() => {
      db.run('UPDATE projects SET advanced_script = ?, updated_at = ? WHERE id = ?', [
        parsed.data.script,
        now,
        projectId,
      ]);

      const latest = db.get<{ version_number: number }>(
        'SELECT MAX(version_number) as version_number FROM project_script_versions WHERE project_id = ?',
        [projectId]
      );
      const nextVer = (latest?.version_number ?? 0) + 1;
      db.run(
        `INSERT INTO project_script_versions (id, project_id, version_number, script, change_note, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [newId(), projectId, nextVer, parsed.data.script, parsed.data.changeNote, req.user!.id, now]
      );

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'PROJECT_ADVANCED_SCRIPT_UPDATED',
        entityType: 'PROJECT',
        entityId: projectId,
        details: { declaredFunctions, overriddenPublicFunctions },
      });

      return nextVer;
    });

    res.json({
      advancedScript: parsed.data.script,
      versionNumber,
      declaredFunctions,
      overriddenPublicFunctions,
      updatedAt: now,
    });
  });

  router.post('/:projectId/advanced-script/test', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!projectRole) {
      res.status(404).json({ error: 'Project not found or access denied' });
      return;
    }

    const schema = z.object({
      script: z.string().max(100000),
      testExpression: z.string().min(1).max(5000),
      answers: z.record(z.unknown()).optional().default({}),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid test payload' });
      return;
    }

    const syntax = validateScriptSyntax(parsed.data.script);
    if (!syntax.valid) {
      res.json({ ok: false, error: syntax.error, durationMs: 0 });
      return;
    }

    // Load global public functions, then let the tested private script override them!
    const library = loadScriptLibrary(db, null);
    const result = runScriptTest({
      script: parsed.data.script,
      testExpression: parsed.data.testExpression,
      answers: parsed.data.answers,
      library,
    });

    res.json(result);
  });

  return router;
}
