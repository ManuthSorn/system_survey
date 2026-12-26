import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config';
import { AppDatabase } from '../db/database';
import {
  AuthedRequest,
  canEditProject,
  canEditQuestionnaire,
  canEditResponseData,
  createAuthMiddleware,
  getUserProjectRole,
} from '../middleware/auth';
import { DistributionMode, QuestionnaireDefinition, QuotaConfig, QuotaRule } from '../types/survey';
import { recordAuditLog } from '../utils/audit';
import { hashPassword, newId, randomSlug } from '../utils/crypto';
import { cleanupQuestionnaireUploads, deleteQuestionnaireCascade } from '../utils/deletion';
import {
  enrichQuotaConfig,
  getQuotaConfigProgressWithDefinition,
  getQuotaProgress,
  normalizeQuotaConfig,
  parseQuotaConfig,
  parseQuotaRules,
  pruneAnalysisReferences,
} from '../utils/quotas';
import { loadScriptLibrary } from '../utils/scriptLibrary';
import { QuestionnaireDefinitionSchema } from '../utils/validation';
import { sanitizeQuestionnaireDefinition } from '../utils/richText';
import { buildTemplateSnapshot } from '../utils/templates';
import {
  extractDeclaredFunctionNames,
  planVariableRename,
  renameIdentifierInScript,
  validateDefinitionScripts,
} from '../utils/surveyScript';

function scriptFunctionNames(db: AppDatabase, projectId: string): string[] {
  const library = loadScriptLibrary(db, projectId);
  const names = new Set<string>();
  for (const pf of library.publicFunctions || []) {
    if (pf.name) names.add(pf.name);
    for (const n of extractDeclaredFunctionNames(pf.code || '')) names.add(n);
  }
  for (const n of extractDeclaredFunctionNames(library.privateScript || '')) names.add(n);
  return Array.from(names);
}

function persistDraftDefinition(
  db: AppDatabase,
  questionnaireId: string,
  definition: QuestionnaireDefinition,
  userId: string
): { versionId: string; versionNumber: number; updatedAt: string } {
  const now = new Date().toISOString();
  const result = db.transaction(() => {
    const existingDraft = db.get<{ id: string; version_number: number }>(
      `SELECT id, version_number FROM questionnaire_versions
       WHERE questionnaire_id = ? AND status = 'DRAFT'
       ORDER BY version_number DESC LIMIT 1`,
      [questionnaireId]
    );

    let versionId: string;
    let versionNumber: number;

    if (existingDraft) {
      versionId = existingDraft.id;
      versionNumber = existingDraft.version_number;
      db.run('UPDATE questionnaire_versions SET definition_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(definition),
        now,
        versionId,
      ]);
    } else {
      const latest = db.get<{ version_number: number }>(
        'SELECT MAX(version_number) as version_number FROM questionnaire_versions WHERE questionnaire_id = ?',
        [questionnaireId]
      );
      versionId = newId();
      versionNumber = (latest?.version_number ?? 0) + 1;
      db.run(
        `INSERT INTO questionnaire_versions (id, questionnaire_id, version_number, status, change_note, definition_json, created_by, created_at, updated_at)
         VALUES (?, ?, ?, 'DRAFT', '', ?, ?, ?, ?)`,
        [versionId, questionnaireId, versionNumber, JSON.stringify(definition), userId, now, now]
      );
    }

    syncQuestionsForDraftVersion(db, versionId, definition);
    pruneAnalysisReferences(db, questionnaireId, definition);
    db.run('UPDATE questionnaires SET updated_at = ? WHERE id = ?', [now, questionnaireId]);
    return { versionId, versionNumber, updatedAt: now };
  });
  return result;
}

const createQuestionnaireSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(1000).optional().default(''),
  thankYouMessage: z.string().max(1000).optional(),
  redirectUrl: z.string().url().nullable().optional(),
});

const updateQuestionnaireSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  thankYouMessage: z.string().max(1000).optional(),
  redirectUrl: z.string().url().nullable().optional(),
});

const publishSchema = z.object({
  changeNote: z.string().min(1).max(500),
});

const quotaRuleSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(160),
  questionStableId: z.string().min(1).max(100),
  operator: z.enum(['equals', 'not_equals', 'contains']),
  value: z.string().max(300),
  maxResponses: z.number().int().min(1).max(1000000),
  isActive: z.boolean().default(true),
});

const updateLinkSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  mode: z.enum(['DRAFT', 'TEST', 'PRODUCTION']).optional(),
  isActive: z.boolean().optional(),
  openAt: z.string().nullable().optional(),
  closeAt: z.string().nullable().optional(),
  maxResponses: z.number().int().min(1).nullable().optional(),
  singleResponsePerDevice: z.boolean().optional(),
  accessCode: z.string().max(100).nullable().optional(),
  collectIp: z.boolean().optional(),
  quotas: z.array(quotaRuleSchema).optional(),
  quotaConfig: z
    .object({
      dimensions: z.array(z.record(z.unknown())).optional().default([]),
      cells: z.array(z.record(z.unknown())).optional().default([]),
    })
    .optional(),
});

export function syncQuestionsForDraftVersion(
  db: AppDatabase,
  versionId: string,
  definition: QuestionnaireDefinition
): void {
  const existingRows = db.all<{ id: string; stable_id: string }>(
    'SELECT id, stable_id FROM questions WHERE version_id = ?',
    [versionId]
  );
  const existingByStable = new Map(existingRows.map((r) => [r.stable_id, r.id]));
  const keptStableIds = new Set<string>();

  let order = 0;
  for (const section of definition.sections) {
    for (const q of section.questions) {
      order += 1;
      keptStableIds.add(q.stableId);
      const configJson = JSON.stringify({
        helpText: q.helpText ?? '',
        placeholder: q.placeholder ?? '',
        allowOther: q.allowOther ?? false,
        randomizeOptions: q.randomizeOptions ?? false,
        options: q.options ?? [],
        gridRows: q.gridRows ?? [],
        gridColumns: q.gridColumns ?? [],
        yesImageUrl: q.yesImageUrl ?? null,
        noImageUrl: q.noImageUrl ?? null,
        validation: q.validation ?? {},
        condition: q.condition ?? null,
        conditionMode: q.conditionMode ?? undefined,
        conditionGroup: q.conditionGroup ?? null,
        controlScript: q.controlScript ?? null,
        scoring: q.scoring ?? null,
        translations: q.translations ?? {},
      });

      const existingId = existingByStable.get(q.stableId);
      if (existingId) {
        db.run(
          `UPDATE questions
           SET section_id = ?, code = ?, type = ?, label = ?, required = ?, sort_order = ?, config_json = ?
           WHERE id = ?`,
          [section.id, q.code, q.type, q.label, q.required ? 1 : 0, order, configJson, existingId]
        );
      } else {
        db.run(
          `INSERT INTO questions (id, version_id, stable_id, section_id, code, type, label, required, sort_order, config_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(),
            versionId,
            q.stableId,
            section.id,
            q.code,
            q.type,
            q.label,
            q.required ? 1 : 0,
            order,
            configJson,
          ]
        );
      }
    }
  }

  for (const row of existingRows) {
    if (!keptStableIds.has(row.stable_id)) {
      const hasAnswers = db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM answers WHERE question_id = ?',
        [row.id]
      );
      if ((hasAnswers?.count ?? 0) === 0) {
        db.run('DELETE FROM questions WHERE id = ?', [row.id]);
      }
    }
  }
}

function defaultDefinition(): QuestionnaireDefinition {
  return {
    sections: [
      {
        id: newId(),
        title: 'Section 1: General Information',
        description: '',
        questions: [],
      },
    ],
  };
}

function latestDefinitionForQuestionnaire(
  db: AppDatabase,
  questionnaireId: string
): QuestionnaireDefinition | null {
  const row = db.get<{ definition_json: string }>(
    `SELECT definition_json FROM questionnaire_versions
     WHERE questionnaire_id = ? ORDER BY version_number DESC LIMIT 1`,
    [questionnaireId]
  );
  if (!row) return null;
  try {
    return JSON.parse(row.definition_json) as QuestionnaireDefinition;
  } catch {
    return null;
  }
}

async function formatLink(db: AppDatabase, link: Record<string, unknown>) {
  const publicUrl = `${config.publicBaseUrl}/s/${link.slug}`;
  const qrDataUrl = await QRCode.toDataURL(publicUrl, { width: 240, margin: 1 });
  const rawQuotas = parseQuotaRules(link.quotas_json);
  const progress = getQuotaProgress(db, String(link.id), rawQuotas);
  const definition = latestDefinitionForQuestionnaire(db, String(link.questionnaire_id));
  const rawQuotaConfig = parseQuotaConfig(link.quota_config_json);
  const normalizedQuotaConfig = normalizeQuotaConfig(definition, rawQuotaConfig);
  const quotaConfigProgress = getQuotaConfigProgressWithDefinition(
    db,
    String(link.id),
    normalizedQuotaConfig,
    definition
  );
  const quotaConfig = enrichQuotaConfig(
    normalizedQuotaConfig,
    definition,
    quotaConfigProgress.cellCounts,
    quotaConfigProgress.uniqueRespondents
  );
  const prodCountRow = db.get<{ count: number }>(
    "SELECT COUNT(*) as count FROM responses WHERE link_id = ? AND status = 'COMPLETED' AND is_test = 0",
    [String(link.id)]
  );
  const mode = (String(link.mode || 'PRODUCTION') as DistributionMode);

  return {
    id: link.id,
    questionnaireId: link.questionnaire_id,
    slug: link.slug,
    name: link.name,
    mode,
    isActive: Boolean(link.is_active),
    openAt: link.open_at,
    closeAt: link.close_at,
    maxResponses: link.max_responses,
    productionCount: prodCountRow?.count ?? 0,
    quotas: rawQuotas.map((q: QuotaRule) => ({
      ...q,
      currentCount: progress[q.id] ?? 0,
    })),
    quotaConfig,
    singleResponsePerDevice: Boolean(link.single_response_per_device),
    hasAccessCode: Boolean(link.access_code_hash),
    collectIp: Boolean(link.collect_ip),
    publicUrl,
    qrDataUrl,
    createdAt: link.created_at,
  };
}

export function createQuestionnairesRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/projects/:projectId/questionnaires', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!projectRole) {
      res.status(404).json({ error: 'Project not found or access denied' });
      return;
    }

    const rows = db.all(
      `SELECT q.*,
        (SELECT version_number FROM questionnaire_versions v WHERE v.questionnaire_id = q.id AND v.status = 'PUBLISHED' LIMIT 1) as live_version,
        (SELECT version_number FROM questionnaire_versions v WHERE v.questionnaire_id = q.id ORDER BY v.version_number DESC LIMIT 1) as latest_version,
        (SELECT status FROM questionnaire_versions v WHERE v.questionnaire_id = q.id ORDER BY v.version_number DESC LIMIT 1) as latest_status,
        (SELECT slug FROM links l WHERE l.questionnaire_id = q.id ORDER BY l.created_at ASC LIMIT 1) as primary_slug,
        (SELECT COUNT(*) FROM responses r WHERE r.questionnaire_id = q.id) as response_count
       FROM questionnaires q
       WHERE q.project_id = ?
       ORDER BY q.created_at DESC`,
      [projectId]
    );

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        title: r.title,
        description: r.description,
        thankYouMessage: r.thank_you_message,
        redirectUrl: r.redirect_url,
        liveVersion: r.live_version,
        latestVersion: r.latest_version,
        latestStatus: r.latest_status,
        primarySlug: r.primary_slug,
        responseCount: r.response_count,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  router.post('/projects/:projectId/questionnaires', (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    const projectRole = getUserProjectRole(db, projectId, req.user!);
    if (!canEditQuestionnaire(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions to create questionnaires' });
      return;
    }

    const parsed = createQuestionnaireSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid questionnaire payload', details: parsed.error.flatten() });
      return;
    }

    const questionnaireId = newId();
    const versionId = newId();
    const now = new Date().toISOString();
    const initialDef = defaultDefinition();
    const projectRow = db.get<{ default_template_id?: string | null }>(
      'SELECT default_template_id FROM projects WHERE id = ?',
      [projectId]
    );
    const defaultTemplateId = projectRow?.default_template_id ?? null;

    db.transaction(() => {
      db.run(
        `INSERT INTO questionnaires (id, project_id, title, description, thank_you_message, redirect_url, template_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          questionnaireId,
          projectId,
          parsed.data.title.trim(),
          parsed.data.description,
          parsed.data.thankYouMessage ?? 'Thank you for completing this survey.',
          parsed.data.redirectUrl ?? null,
          defaultTemplateId,
          req.user!.id,
          now,
          now,
        ]
      );

      db.run(
        `INSERT INTO questionnaire_versions (id, questionnaire_id, version_number, status, change_note, definition_json, created_by, created_at, updated_at)
         VALUES (?, ?, 1, 'DRAFT', 'Initial draft', ?, ?, ?, ?)`,
        [versionId, questionnaireId, JSON.stringify(initialDef), req.user!.id, now, now]
      );

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'QUESTIONNAIRE_CREATED',
        entityType: 'QUESTIONNAIRE',
        entityId: questionnaireId,
        details: { projectId, title: parsed.data.title.trim() },
      });
    });

    res.status(201).json({
      id: questionnaireId,
      projectId,
      title: parsed.data.title.trim(),
      description: parsed.data.description,
      versionId,
      versionNumber: 1,
      status: 'DRAFT',
      definition: initialDef,
    });
  });

  router.get('/questionnaires/:questionnaireId', async (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT * FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }

    const projectRole = getUserProjectRole(db, String(q.project_id), req.user!);
    if (!projectRole) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const versions = db.all(
      `SELECT v.*, u.name as created_by_name
       FROM questionnaire_versions v
       JOIN users u ON u.id = v.created_by
       WHERE v.questionnaire_id = ?
       ORDER BY v.version_number DESC`,
      [questionnaireId]
    );

    const links = db.all('SELECT * FROM links WHERE questionnaire_id = ? ORDER BY created_at ASC', [
      questionnaireId,
    ]);

    const project = db.get<{ name?: string; default_template_id?: string | null }>(
      'SELECT name, default_template_id FROM projects WHERE id = ?',
      [String(q.project_id)]
    );

    res.json({
      questionnaire: {
        id: q.id,
        projectId: q.project_id,
        projectName: project?.name || null,
        title: q.title,
        description: q.description,
        thankYouMessage: q.thank_you_message,
        redirectUrl: q.redirect_url,
        templateId: q.template_id ?? null,
        createdAt: q.created_at,
        updatedAt: q.updated_at,
      },
      myRole: projectRole,
      versions: versions.map((v) => ({
        id: v.id,
        versionNumber: v.version_number,
        status: v.status,
        changeNote: v.change_note,
        definition: sanitizeQuestionnaireDefinition(
          JSON.parse(String(v.definition_json)) as QuestionnaireDefinition
        ),
        createdByName: v.created_by_name,
        createdAt: v.created_at,
        updatedAt: v.updated_at,
        publishedAt: v.published_at,
      })),
      links: await Promise.all(links.map((l) => formatLink(db, l))),
      scriptLibrary: loadScriptLibrary(db, String(q.project_id)),
      template: buildTemplateSnapshot(db, (q.template_id as string | null) ?? null),
      canEditData: canEditResponseData(db, String(q.project_id), req.user!),
    });
  });

  router.patch('/questionnaires/:questionnaireId', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT * FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, String(q.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const parsed = updateQuestionnaireSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
      return;
    }

    const now = new Date().toISOString();
    const title = parsed.data.title?.trim() ?? String(q.title);
    const description = parsed.data.description ?? String(q.description);
    const thankYouMessage = parsed.data.thankYouMessage ?? String(q.thank_you_message);
    const redirectUrl =
      parsed.data.redirectUrl !== undefined
        ? parsed.data.redirectUrl
        : (q.redirect_url as string | null);

    db.run(
      `UPDATE questionnaires SET title = ?, description = ?, thank_you_message = ?, redirect_url = ?, updated_at = ?
       WHERE id = ?`,
      [title, description, thankYouMessage, redirectUrl, now, questionnaireId]
    );

    res.json({ id: questionnaireId, title, description, thankYouMessage, redirectUrl, updatedAt: now });
  });

  router.delete('/questionnaires/:questionnaireId', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ id: string; project_id: string; title: string }>(
      'SELECT id, project_id, title FROM questionnaires WHERE id = ?',
      [questionnaireId]
    );
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, String(q.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to delete this questionnaire' });
      return;
    }

    db.transaction(() => {
      deleteQuestionnaireCascade(db, questionnaireId);
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'QUESTIONNAIRE_DELETED',
        entityType: 'QUESTIONNAIRE',
        entityId: questionnaireId,
        details: { projectId: q.project_id, title: q.title },
      });
    });

    cleanupQuestionnaireUploads(questionnaireId);
    res.status(204).send();
  });

  router.put('/questionnaires/:questionnaireId/draft', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT * FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditQuestionnaire(getUserProjectRole(db, String(q.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const parsed = QuestionnaireDefinitionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid questionnaire definition', details: parsed.error.flatten() });
      return;
    }
    const sanitizedDefinition = sanitizeQuestionnaireDefinition(parsed.data);

    const issues = validateDefinitionScripts(sanitizedDefinition, {
      functionNames: scriptFunctionNames(db, String(q.project_id)),
    });
    if (issues.length > 0) {
      res.status(422).json({
        error: `Code validation failed (${issues.length} issue${issues.length > 1 ? 's' : ''})`,
        issues,
      });
      return;
    }

    const result = persistDraftDefinition(db, questionnaireId, sanitizedDefinition, req.user!.id);

    res.json({
      questionnaireId,
      versionId: result.versionId,
      versionNumber: result.versionNumber,
      status: 'DRAFT',
      definition: sanitizedDefinition,
      updatedAt: result.updatedAt,
    });
  });

  router.post('/questionnaires/:questionnaireId/publish', async (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT * FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditQuestionnaire(getUserProjectRole(db, String(q.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to publish' });
      return;
    }

    const parsed = publishSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A change note is required to publish' });
      return;
    }

    const draft = db.get<{ id: string; version_number: number; definition_json: string }>(
      `SELECT id, version_number, definition_json FROM questionnaire_versions
       WHERE questionnaire_id = ? AND status = 'DRAFT'
       ORDER BY version_number DESC LIMIT 1`,
      [questionnaireId]
    );
    if (!draft) {
      res.status(400).json({ error: 'No draft version available to publish' });
      return;
    }

    const def = sanitizeQuestionnaireDefinition(
      JSON.parse(draft.definition_json) as QuestionnaireDefinition
    );
    const questionCount = def.sections.reduce((sum, s) => sum + s.questions.length, 0);
    if (questionCount === 0) {
      res.status(400).json({ error: 'Add at least one question before publishing' });
      return;
    }

    const publishIssues = validateDefinitionScripts(def, {
      functionNames: scriptFunctionNames(db, String(q.project_id)),
    });
    if (publishIssues.length > 0) {
      res.status(422).json({
        error: `Code validation failed (${publishIssues.length} issue${publishIssues.length > 1 ? 's' : ''})`,
        issues: publishIssues,
      });
      return;
    }

    const now = new Date().toISOString();

    const linkRow = db.transaction(() => {
      db.run(
        `UPDATE questionnaire_versions SET status = 'ARCHIVED', updated_at = ?
         WHERE questionnaire_id = ? AND status = 'PUBLISHED'`,
        [now, questionnaireId]
      );

      const templateSnapshot = buildTemplateSnapshot(
        db,
        (q.template_id as string | null) ?? null
      );
      db.run(
        `UPDATE questionnaire_versions
         SET status = 'PUBLISHED', change_note = ?, published_at = ?, updated_at = ?, template_snapshot_json = ?, definition_json = ?
         WHERE id = ?`,
        [
          parsed.data.changeNote.trim(),
          now,
          now,
          templateSnapshot ? JSON.stringify(templateSnapshot) : null,
          JSON.stringify(def),
          draft.id,
        ]
      );

      syncQuestionsForDraftVersion(db, draft.id, def);
      pruneAnalysisReferences(db, questionnaireId, def);

      let existingLink = db.get<Record<string, unknown>>(
        'SELECT * FROM links WHERE questionnaire_id = ? ORDER BY created_at ASC LIMIT 1',
        [questionnaireId]
      );

      if (!existingLink) {
        const linkId = newId();
        const slug = randomSlug(8);
        db.run(
          `INSERT INTO links (id, questionnaire_id, slug, name, mode, is_active, single_response_per_device, collect_ip, created_by, created_at, updated_at)
           VALUES (?, ?, ?, 'Primary Web Link', 'PRODUCTION', 1, 0, 0, ?, ?, ?)`,
          [linkId, questionnaireId, slug, req.user!.id, now, now]
        );
        existingLink = db.get<Record<string, unknown>>('SELECT * FROM links WHERE id = ?', [linkId]);
      }

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'QUESTIONNAIRE_PUBLISHED',
        entityType: 'QUESTIONNAIRE_VERSION',
        entityId: draft.id,
        details: {
          questionnaireId,
          versionNumber: draft.version_number,
          changeNote: parsed.data.changeNote.trim(),
        },
      });

      return existingLink!;
    });

    res.json({
      versionId: draft.id,
      versionNumber: draft.version_number,
      status: 'PUBLISHED',
      publishedAt: now,
      link: await formatLink(db, linkRow),
    });
  });

  router.post(
    '/questionnaires/:questionnaireId/versions/:versionId/restore',
    (req: AuthedRequest, res) => {
      const questionnaireId = String(req.params.questionnaireId);
      const versionId = String(req.params.versionId);

      const q = db.get<Record<string, unknown>>('SELECT * FROM questionnaires WHERE id = ?', [
        questionnaireId,
      ]);
      if (!q) {
        res.status(404).json({ error: 'Questionnaire not found' });
        return;
      }
      if (!canEditQuestionnaire(getUserProjectRole(db, String(q.project_id), req.user!))) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return;
      }

      const sourceVersion = db.get<{ version_number: number; definition_json: string }>(
        'SELECT version_number, definition_json FROM questionnaire_versions WHERE id = ? AND questionnaire_id = ?',
        [versionId, questionnaireId]
      );
      if (!sourceVersion) {
        res.status(404).json({ error: 'Source version not found' });
        return;
      }

      const def = sanitizeQuestionnaireDefinition(
        JSON.parse(sourceVersion.definition_json) as QuestionnaireDefinition
      );
      const sanitizedJson = JSON.stringify(def);
      const now = new Date().toISOString();

      const created = db.transaction(() => {
        const existingDraft = db.get<{ id: string; version_number: number }>(
          `SELECT id, version_number FROM questionnaire_versions
           WHERE questionnaire_id = ? AND status = 'DRAFT' LIMIT 1`,
          [questionnaireId]
        );

        let draftId: string;
        let versionNumber: number;
        if (existingDraft) {
          draftId = existingDraft.id;
          versionNumber = existingDraft.version_number;
          db.run(
            'UPDATE questionnaire_versions SET definition_json = ?, change_note = ?, updated_at = ? WHERE id = ?',
            [
              sanitizedJson,
              `Restored from v${sourceVersion.version_number}`,
              now,
              draftId,
            ]
          );
        } else {
          const latest = db.get<{ version_number: number }>(
            'SELECT MAX(version_number) as version_number FROM questionnaire_versions WHERE questionnaire_id = ?',
            [questionnaireId]
          );
          draftId = newId();
          versionNumber = (latest?.version_number ?? 0) + 1;
          db.run(
            `INSERT INTO questionnaire_versions (id, questionnaire_id, version_number, status, change_note, definition_json, created_by, created_at, updated_at)
             VALUES (?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?)`,
            [
              draftId,
              questionnaireId,
              versionNumber,
              `Restored from v${sourceVersion.version_number}`,
              sanitizedJson,
              req.user!.id,
              now,
              now,
            ]
          );
        }

        syncQuestionsForDraftVersion(db, draftId, def);
        recordAuditLog(db, {
          actorId: req.user!.id,
          action: 'VERSION_RESTORED',
          entityType: 'QUESTIONNAIRE_VERSION',
          entityId: draftId,
          details: { sourceVersionId: versionId, sourceVersionNumber: sourceVersion.version_number },
        });
        return { draftId, versionNumber };
      });

      res.status(201).json({
        versionId: created.draftId,
        versionNumber: created.versionNumber,
        status: 'DRAFT',
        definition: def,
      });
    }
  );

  router.get('/questionnaires/:questionnaireId/links', async (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!getUserProjectRole(db, String(q.project_id), req.user!)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const links = db.all('SELECT * FROM links WHERE questionnaire_id = ? ORDER BY created_at ASC', [
      questionnaireId,
    ]);
    res.json({ items: await Promise.all(links.map((l) => formatLink(db, l))) });
  });

  router.post('/questionnaires/:questionnaireId/links', async (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<Record<string, unknown>>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, String(q.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const bodySchema = z.object({
      name: z.string().min(1).max(120).optional().default('Web Link'),
      mode: z.enum(['DRAFT', 'TEST', 'PRODUCTION']).optional().default('DRAFT'),
    });
    const parsed = bodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid link payload' });
      return;
    }

    const now = new Date().toISOString();
    const linkId = newId();
    const slug = randomSlug(8);
    const isActive = parsed.data.mode === 'DRAFT' ? 0 : 1;

    db.run(
      `INSERT INTO links (id, questionnaire_id, slug, name, mode, is_active, single_response_per_device, collect_ip, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      [linkId, questionnaireId, slug, parsed.data.name, parsed.data.mode, isActive, req.user!.id, now, now]
    );

    const created = db.get<Record<string, unknown>>('SELECT * FROM links WHERE id = ?', [linkId]);
    res.status(201).json({ link: await formatLink(db, created!) });
  });

  router.patch('/links/:linkId', async (req: AuthedRequest, res) => {
    const linkId = String(req.params.linkId);
    const link = db.get<Record<string, unknown>>(
      `SELECT l.*, q.project_id
       FROM links l JOIN questionnaires q ON q.id = l.questionnaire_id
       WHERE l.id = ?`,
      [linkId]
    );
    if (!link) {
      res.status(404).json({ error: 'Link not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, String(link.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const parsed = updateLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid link payload', details: parsed.error.flatten() });
      return;
    }

    const now = new Date().toISOString();
    const name = parsed.data.name?.trim() ?? String(link.name);
    const mode = parsed.data.mode ?? (String(link.mode || 'PRODUCTION') as DistributionMode);
    const isActive =
      parsed.data.isActive !== undefined
        ? parsed.data.isActive
          ? 1
          : 0
        : parsed.data.mode !== undefined
          ? parsed.data.mode === 'DRAFT'
            ? 0
            : 1
          : Number(link.is_active);
    const openAt = parsed.data.openAt !== undefined ? parsed.data.openAt : (link.open_at as string | null);
    const closeAt = parsed.data.closeAt !== undefined ? parsed.data.closeAt : (link.close_at as string | null);
    const maxResponses =
      parsed.data.maxResponses !== undefined
        ? parsed.data.maxResponses
        : (link.max_responses as number | null);
    const singlePerDevice =
      parsed.data.singleResponsePerDevice !== undefined
        ? parsed.data.singleResponsePerDevice
          ? 1
          : 0
        : Number(link.single_response_per_device);
    const collectIp =
      parsed.data.collectIp !== undefined ? (parsed.data.collectIp ? 1 : 0) : Number(link.collect_ip);
    const accessCodeHash =
      parsed.data.accessCode !== undefined
        ? parsed.data.accessCode
          ? hashPassword(parsed.data.accessCode)
          : null
        : (link.access_code_hash as string | null);
    const quotasJson =
      parsed.data.quotas !== undefined
        ? JSON.stringify(parsed.data.quotas)
        : String(link.quotas_json || '[]');
    let quotaConfigJson = String(link.quota_config_json || '{}');
    if (parsed.data.quotaConfig !== undefined) {
      const definition = latestDefinitionForQuestionnaire(db, String(link.questionnaire_id));
      const normalized: QuotaConfig = normalizeQuotaConfig(definition, parsed.data.quotaConfig);
      quotaConfigJson = JSON.stringify({ ...normalized, updatedAt: now });
    }

    db.run(
      `UPDATE links
       SET name = ?, mode = ?, is_active = ?, open_at = ?, close_at = ?, max_responses = ?,
           single_response_per_device = ?, access_code_hash = ?, collect_ip = ?, quotas_json = ?,
           quota_config_json = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        mode,
        isActive,
        openAt,
        closeAt,
        maxResponses,
        singlePerDevice,
        accessCodeHash,
        collectIp,
        quotasJson,
        quotaConfigJson,
        now,
        linkId,
      ]
    );

    const updated = db.get<Record<string, unknown>>('SELECT * FROM links WHERE id = ?', [linkId]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'LINK_UPDATED',
      entityType: 'LINK',
      entityId: linkId,
      details: { ...parsed.data, accessCode: parsed.data.accessCode ? '[REDACTED]' : undefined },
    });

    res.json({ link: await formatLink(db, updated!) });
  });

  router.delete('/links/:linkId', (req: AuthedRequest, res) => {
    const linkId = String(req.params.linkId);
    const link = db.get<{ id: string; questionnaire_id: string; slug: string; name: string; project_id: string }>(
      `SELECT l.id, l.questionnaire_id, l.slug, l.name, q.project_id
       FROM links l JOIN questionnaires q ON q.id = l.questionnaire_id
       WHERE l.id = ?`,
      [linkId]
    );
    if (!link) {
      res.status(404).json({ error: 'Link not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, String(link.project_id), req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions to delete this link' });
      return;
    }

    db.transaction(() => {
      db.run('UPDATE responses SET link_id = NULL WHERE link_id = ?', [linkId]);
      db.run('UPDATE survey_views SET link_id = NULL WHERE link_id = ?', [linkId]);
      db.run('UPDATE uploaded_files SET link_id = NULL WHERE link_id = ?', [linkId]);
      db.run('DELETE FROM links WHERE id = ?', [linkId]);

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'LINK_DELETED',
        entityType: 'LINK',
        entityId: linkId,
        details: { questionnaireId: link.questionnaire_id, slug: link.slug, name: link.name },
      });
    });

    res.status(204).send();
  });

  // Upload compressed option photo (creator studio)
  router.post(
    '/questionnaires/:questionnaireId/option-images',
    express.raw({ type: '*/*', limit: '3mb' }),
    (req: AuthedRequest, res) => {
      const questionnaireId = String(req.params.questionnaireId);
      const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
        questionnaireId,
      ]);
      if (!q) {
        res.status(404).json({ error: 'Questionnaire not found' });
        return;
      }
      if (!canEditQuestionnaire(getUserProjectRole(db, q.project_id, req.user!))) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return;
      }

      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Image file is empty.' });
        return;
      }
      const maxBytes = 2 * 1024 * 1024; // 2 MB compressed limit
      if (bodyBuf.length > maxBytes) {
        res.status(413).json({ error: 'Option photo exceeds the 2 MB compressed size limit.' });
        return;
      }

      const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
        res.status(415).json({ error: 'Only JPEG, PNG, WebP, or GIF images are allowed.' });
        return;
      }

      const rawNameHeader = req.headers['x-file-name'] ? String(req.headers['x-file-name']) : 'option.webp';
      let originalName = 'option.webp';
      try {
        originalName =
          path.basename(decodeURIComponent(rawNameHeader)).replace(/[^a-zA-Z0-9._ -]/g, '_') || 'option.webp';
      } catch {
        originalName = 'option.webp';
      }

      const imageId = newId();
      const ext =
        path.extname(originalName).slice(0, 10) ||
        (mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg');
      const storedName = `${imageId}${ext}`;
      const dir = path.join(config.uploadsDir, questionnaireId, 'option_images');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, storedName), bodyBuf);

      const now = new Date().toISOString();
      db.run(
        `INSERT INTO option_images (id, questionnaire_id, original_name, stored_name, mime_type, size_bytes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [imageId, questionnaireId, originalName, storedName, mimeType, bodyBuf.length, req.user!.id, now]
      );

      res.status(201).json({
        imageId,
        originalName,
        mimeType,
        sizeBytes: bodyBuf.length,
        url: `/api/v1/public/option-images/${imageId}`,
      });
    }
  );

  // Validate all scripts in a definition without saving
  router.post('/questionnaires/:questionnaireId/validate-definition', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditQuestionnaire(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const parsed = QuestionnaireDefinitionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid questionnaire definition', details: parsed.error.flatten() });
      return;
    }
    const issues = validateDefinitionScripts(sanitizeQuestionnaireDefinition(parsed.data), {
      functionNames: scriptFunctionNames(db, q.project_id),
    });
    res.json({ valid: issues.length === 0, issues });
  });

  // Rename a question variable and automatically update all code/piping references
  router.post('/questionnaires/:questionnaireId/rename-variable', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditQuestionnaire(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const renameSchema = z.object({
      definition: QuestionnaireDefinitionSchema,
      stableId: z.string().min(1).max(100),
      newCode: z.string().min(1).max(50),
    });
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid rename payload', details: parsed.error.flatten() });
      return;
    }
    const renameDefinition = sanitizeQuestionnaireDefinition(parsed.data.definition);

    const planned = planVariableRename(renameDefinition, parsed.data.stableId, parsed.data.newCode);
    if (!planned.oldCode) {
      res.status(404).json({ error: 'Question not found in definition' });
      return;
    }
    if (planned.oldCode === planned.newCode) {
      res.json({
        definition: planned.updated,
        oldCode: planned.oldCode,
        newCode: planned.newCode,
        changes: [],
        projectScriptChanges: [],
      });
      return;
    }

    const issues = validateDefinitionScripts(planned.updated, {
      functionNames: scriptFunctionNames(db, q.project_id),
    });
    if (issues.length > 0) {
      res.status(422).json({
        error: `Cannot rename: ${issues[0].message}`,
        issues,
      });
      return;
    }

    const now = new Date().toISOString();
    const projectChanges: Array<{ description: string; count: number }> = [];
    let nextPrivateScript: string | null = null;
    let nextPrivateScriptChanged = false;

    db.transaction(() => {
      persistDraftDefinition(db, questionnaireId, planned.updated, req.user!.id);

      const proj = db.get<{ advanced_script?: string }>(
        'SELECT advanced_script FROM projects WHERE id = ?',
        [q.project_id]
      );
      const privateScript = String(proj?.advanced_script || '');
      const renamed = renameIdentifierInScript(privateScript, planned.oldCode, planned.newCode);
      if (renamed.text !== privateScript) {
        nextPrivateScript = renamed.text;
        nextPrivateScriptChanged = true;
        projectChanges.push({
          description: `Private functions in project (${renamed.count} reference${renamed.count === 1 ? '' : 's'})`,
          count: renamed.count,
        });
        db.run('UPDATE projects SET advanced_script = ?, updated_at = ? WHERE id = ?', [
          renamed.text,
          now,
          q.project_id,
        ]);
        const latest = db.get<{ version_number: number }>(
          'SELECT MAX(version_number) as version_number FROM project_script_versions WHERE project_id = ?',
          [q.project_id]
        );
        db.run(
          `INSERT INTO project_script_versions (id, project_id, version_number, script, change_note, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(),
            q.project_id,
            (latest?.version_number ?? 0) + 1,
            renamed.text,
            `Auto-renamed variable ${planned.oldCode} → ${planned.newCode}`,
            req.user!.id,
            now,
          ]
        );
      }

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'QUESTION_VARIABLE_RENAMED',
        entityType: 'QUESTIONNAIRE',
        entityId: questionnaireId,
        details: {
          stableId: parsed.data.stableId,
          oldCode: planned.oldCode,
          newCode: planned.newCode,
          changes: planned.changes,
          projectChanges,
        },
      });
    });

    res.json({
      definition: planned.updated,
      oldCode: planned.oldCode,
      newCode: planned.newCode,
      changes: planned.changes,
      projectScriptChanges: projectChanges,
      scriptLibrary: nextPrivateScriptChanged
        ? loadScriptLibrary(db, q.project_id)
        : undefined,
    });
  });

  // Upload a photo used by a PHOTO_HEATMAP question
  router.post(
    '/questionnaires/:questionnaireId/heatmap-image',
    express.raw({ type: '*/*', limit: '8mb' }),
    (req: AuthedRequest, res) => {
      const questionnaireId = String(req.params.questionnaireId);
      const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
        questionnaireId,
      ]);
      if (!q) {
        res.status(404).json({ error: 'Questionnaire not found' });
        return;
      }
      if (!canEditQuestionnaire(getUserProjectRole(db, q.project_id, req.user!))) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return;
      }
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Image file is empty.' });
        return;
      }
      if (bodyBuf.length > 6 * 1024 * 1024) {
        res.status(413).json({ error: 'Heatmap photo must be 6 MB or smaller.' });
        return;
      }
      const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
        res.status(415).json({ error: 'Only JPEG, PNG, WebP, or GIF images are allowed.' });
        return;
      }
      const rawNameHeader = req.headers['x-file-name'] ? String(req.headers['x-file-name']) : 'heatmap.webp';
      let originalName = 'heatmap.webp';
      try {
        originalName =
          path.basename(decodeURIComponent(rawNameHeader)).replace(/[^a-zA-Z0-9._ -]/g, '_') ||
          'heatmap.webp';
      } catch {
        originalName = 'heatmap.webp';
      }
      const imageId = newId();
      const ext =
        path.extname(originalName).slice(0, 10) ||
        (mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg');
      const storedName = `${imageId}${ext}`;
      const dir = path.join(config.uploadsDir, questionnaireId, 'heatmap_images');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, storedName), bodyBuf);

      db.run(
        `INSERT INTO question_heatmap_images (id, questionnaire_id, original_name, stored_name, mime_type, size_bytes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [imageId, questionnaireId, originalName, storedName, mimeType, bodyBuf.length, req.user!.id, new Date().toISOString()]
      );

      res.status(201).json({
        imageId,
        originalName,
        mimeType,
        sizeBytes: bodyBuf.length,
        url: `/api/v1/public/heatmap-images/${imageId}`,
      });
    }
  );

  return router;
}
