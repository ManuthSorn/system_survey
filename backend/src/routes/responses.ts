import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import {
  AuthedRequest,
  canEditProject,
  canViewResponseData,
  createAuthMiddleware,
  getUserProjectRole,
  requireRole,
} from '../middleware/auth';
import { QuestionnaireDefinition } from '../types/survey';
import { stripRichText } from '../utils/richText';
import { recordAuditLog } from '../utils/audit';
import { newId } from '../utils/crypto';
import {
  buildCsvExport,
  buildSpssSyntax,
  buildXlsxExport,
  ExportResponseRow,
  SampleSummaryStats,
} from '../utils/exportBuilder';

const flagSchema = z.object({
  isFlagged: z.boolean(),
  flagReason: z.string().max(500).nullable().optional(),
});

function computeAnalytics(
  db: AppDatabase,
  questionnaireId: string,
  questionnaireTitle: string
): SampleSummaryStats & {
  testResponses: number;
  terminatedResponses: number;
  questionStats: Array<{
    stableId: string;
    code: string;
    label: string;
    type: string;
    sampleCount: number;
  }>;
} {
  const viewsRow = db.get<{ count: number }>(
    'SELECT COUNT(*) as count FROM survey_views WHERE questionnaire_id = ?',
    [questionnaireId]
  );
  const pageViews = viewsRow?.count ?? 0;

  const totals = db.get<{
    total: number;
    completed: number;
    partial: number;
    terminated: number;
    valid: number;
    flagged: number;
    avg_dur: number | null;
  }>(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
       SUM(CASE WHEN status = 'PARTIAL' THEN 1 ELSE 0 END) as partial,
       SUM(CASE WHEN status = 'TERMINATED' THEN 1 ELSE 0 END) as terminated,
       SUM(CASE WHEN is_flagged = 0 THEN 1 ELSE 0 END) as valid,
       SUM(CASE WHEN is_flagged = 1 THEN 1 ELSE 0 END) as flagged,
       AVG(CASE WHEN status = 'COMPLETED' THEN duration_seconds END) as avg_dur
     FROM responses
     WHERE questionnaire_id = ? AND is_test = 0`,
    [questionnaireId]
  );

  const testRow = db.get<{ count: number }>(
    'SELECT COUNT(*) as count FROM responses WHERE questionnaire_id = ? AND is_test = 1',
    [questionnaireId]
  );
  const testResponses = Number(testRow?.count ?? 0);

  const totalResponses = Number(totals?.total ?? 0);
  const completedResponses = Number(totals?.completed ?? 0);
  const partialResponses = Number(totals?.partial ?? 0);
  const terminatedResponses = Number(totals?.terminated ?? 0);
  const validResponses = Number(totals?.valid ?? 0);
  const flaggedResponses = Number(totals?.flagged ?? 0);
  const avgDurationSeconds = Math.round(Number(totals?.avg_dur ?? 0));
  const conversionRatePct =
    pageViews > 0 ? Math.round((completedResponses / pageViews) * 1000) / 10 : 0;

  const versionRows = db.all<{
    version_id: string;
    version_number: number;
    status: string;
    total: number;
    completed: number;
    valid: number;
  }>(
    `SELECT
       v.id as version_id,
       v.version_number,
       v.status,
       COUNT(r.id) as total,
       SUM(CASE WHEN r.status = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
       SUM(CASE WHEN r.is_flagged = 0 THEN 1 ELSE 0 END) as valid
     FROM questionnaire_versions v
     LEFT JOIN responses r ON r.version_id = v.id AND r.is_test = 0
     WHERE v.questionnaire_id = ?
     GROUP BY v.id
     ORDER BY v.version_number DESC`,
    [questionnaireId]
  );

  const linkRows = db.all<{
    link_id: string;
    name: string;
    slug: string;
    max_responses: number | null;
    page_views: number;
    responses_count: number;
  }>(
    `SELECT
       l.id as link_id,
       l.name,
       l.slug,
       l.max_responses,
       (SELECT COUNT(*) FROM survey_views sv WHERE sv.link_id = l.id) as page_views,
       (SELECT COUNT(*) FROM responses r WHERE r.link_id = l.id AND r.is_test = 0) as responses_count
     FROM links l
     WHERE l.questionnaire_id = ?
     ORDER BY l.created_at ASC`,
    [questionnaireId]
  );

  const latestVersion = db.get<{ definition_json: string }>(
    `SELECT definition_json FROM questionnaire_versions
     WHERE questionnaire_id = ?
     ORDER BY CASE WHEN status = 'PUBLISHED' THEN 0 ELSE 1 END, version_number DESC
     LIMIT 1`,
    [questionnaireId]
  );

  const answerCountRows = db.all<{ question_stable_id: string; count: number }>(
    `SELECT a.question_stable_id, COUNT(DISTINCT a.response_id) as count
     FROM answers a
     JOIN responses r ON r.id = a.response_id
     WHERE r.questionnaire_id = ? AND r.is_test = 0
     GROUP BY a.question_stable_id`,
    [questionnaireId]
  );
  const countMap = new Map(answerCountRows.map((r) => [r.question_stable_id, Number(r.count)]));

  const questionStats: Array<{
    stableId: string;
    code: string;
    label: string;
    type: string;
    sampleCount: number;
  }> = [];

  if (latestVersion) {
    const def = JSON.parse(latestVersion.definition_json) as QuestionnaireDefinition;
    for (const sec of def.sections) {
      for (const q of sec.questions) {
        if (q.type === 'NOTE') continue;
        questionStats.push({
          stableId: q.stableId,
          code: q.code,
          label: stripRichText(q.label),
          type: q.type,
          sampleCount: countMap.get(q.stableId) ?? 0,
        });
      }
    }
  }

  return {
    questionnaireTitle,
    pageViews,
    totalResponses,
    testResponses,
    completedResponses,
    partialResponses,
    terminatedResponses,
    validResponses,
    flaggedResponses,
    conversionRatePct,
    avgDurationSeconds,
    byVersion: versionRows.map((v) => ({
      versionNumber: v.version_number,
      status: v.status,
      total: Number(v.total ?? 0),
      completed: Number(v.completed ?? 0),
      valid: Number(v.valid ?? 0),
    })),
    byLink: linkRows.map((l) => ({
      name: l.name,
      slug: l.slug,
      pageViews: Number(l.page_views ?? 0),
      responsesCount: Number(l.responses_count ?? 0),
      maxResponses: l.max_responses,
    })),
    questionStats,
  };
}

export function createResponsesRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/questionnaires/:questionnaireId/analytics', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ project_id: string; title: string }>(
      'SELECT project_id, title FROM questionnaires WHERE id = ?',
      [questionnaireId]
    );
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canViewResponseData(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const stats = computeAnalytics(db, questionnaireId, q.title);
    res.json(stats);
  });

  router.get('/questionnaires/:questionnaireId/export', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ id: string; project_id: string; title: string }>(
      'SELECT id, project_id, title FROM questionnaires WHERE id = ?',
      [questionnaireId]
    );
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canViewResponseData(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['xlsx', 'csv', 'spss_csv', 'spss_sps'].includes(format)) {
      res.status(400).json({ error: 'Unsupported export format' });
      return;
    }

    const valueMode =
      req.query.valueMode === 'codes' || format === 'spss_csv' ? 'codes' : 'labels';

    const filters: string[] = ['r.questionnaire_id = ?'];
    const params: (string | number)[] = [questionnaireId];

    if (req.query.status && ['COMPLETED', 'PARTIAL', 'TERMINATED'].includes(String(req.query.status))) {
      filters.push('r.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.versionId) {
      filters.push('r.version_id = ?');
      params.push(String(req.query.versionId));
    }
    if (req.query.flagged === 'true') {
      filters.push('r.is_flagged = 1');
    } else if (req.query.flagged === 'false') {
      filters.push('r.is_flagged = 0');
    }
    if (req.query.mode === 'TEST') {
      filters.push('r.is_test = 1');
    } else if (req.query.mode !== 'ALL') {
      filters.push('r.is_test = 0');
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const responseRows = db.all<Record<string, unknown>>(
      `SELECT r.*, v.version_number, l.slug as link_slug
       FROM responses r
       JOIN questionnaire_versions v ON v.id = r.version_id
       LEFT JOIN links l ON l.id = r.link_id
       ${where}
       ORDER BY r.submitted_at DESC`,
      params
    );

    const responseIds = responseRows.map((r) => String(r.id));
    const answersByResp = new Map<
      string,
      Record<string, { value: unknown; textValue: string | null; numericValue: number | null }>
    >();

    if (responseIds.length > 0) {
      const placeholders = responseIds.map(() => '?').join(', ');
      const answerRows = db.all<Record<string, unknown>>(
        `SELECT response_id, question_stable_id, value_json, text_value, numeric_value
         FROM answers
         WHERE response_id IN (${placeholders})`,
        responseIds
      );
      for (const a of answerRows) {
        const rid = String(a.response_id);
        if (!answersByResp.has(rid)) answersByResp.set(rid, {});
        answersByResp.get(rid)![String(a.question_stable_id)] = {
          value: JSON.parse(String(a.value_json)),
          textValue: a.text_value != null ? String(a.text_value) : null,
          numericValue: a.numeric_value != null ? Number(a.numeric_value) : null,
        };
      }
    }

    const versionRows = db.all<{ version_number: number; definition_json: string }>(
      'SELECT version_number, definition_json FROM questionnaire_versions WHERE questionnaire_id = ?',
      [questionnaireId]
    );
    const versions = versionRows.map((v) => ({
      versionNumber: v.version_number,
      definition: JSON.parse(v.definition_json) as QuestionnaireDefinition,
    }));

    const exportRows: ExportResponseRow[] = responseRows.map((r) => ({
      id: String(r.id),
      versionId: String(r.version_id),
      versionNumber: Number(r.version_number),
      linkSlug: r.link_slug ? String(r.link_slug) : null,
      status: String(r.status),
      isFlagged: Boolean(r.is_flagged),
      flagReason: r.flag_reason ? String(r.flag_reason) : null,
      startedAt: String(r.started_at),
      submittedAt: String(r.submitted_at),
      durationSeconds: Number(r.duration_seconds ?? 0),
      metadata: JSON.parse(String(r.metadata_json || '{}')),
      answersByStableId: answersByResp.get(String(r.id)) || {},
    }));

    const safeTitle = q.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'survey';
    const jobFormat = format === 'xlsx' ? 'XLSX' : format === 'csv' ? 'CSV' : 'SPSS_CSV';
    const now = new Date().toISOString();

    db.run(
      `INSERT INTO export_jobs (id, project_id, questionnaire_id, requested_by, format, status, options_json, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?)`,
      [
        newId(),
        q.project_id,
        questionnaireId,
        req.user!.id,
        jobFormat,
        JSON.stringify({ format, valueMode, rowCount: exportRows.length }),
        now,
        now,
      ]
    );

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'DATA_EXPORTED',
      entityType: 'QUESTIONNAIRE',
      entityId: questionnaireId,
      details: { format, valueMode, rowCount: exportRows.length },
    });

    if (format === 'xlsx') {
      const summary = computeAnalytics(db, questionnaireId, q.title);
      const buf = buildXlsxExport(versions, exportRows, summary, valueMode);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}-data.xlsx"`);
      res.send(buf);
      return;
    }

    if (format === 'spss_sps') {
      const syntax = buildSpssSyntax(versions, `${safeTitle}-spss.csv`, exportRows);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}-spss-syntax.sps"`);
      res.send(syntax);
      return;
    }

    if (format === 'spss_csv') {
      const csv = buildCsvExport(versions, exportRows, { mode: 'codes', spssHeaders: true });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}-spss.csv"`);
      res.send(csv);
      return;
    }

    const csv = buildCsvExport(versions, exportRows, { mode: valueMode, spssHeaders: false });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}-data.csv"`);
    res.send(csv);
  });

  router.get('/questionnaires/:questionnaireId/responses', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canViewResponseData(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const filters: string[] = ['r.questionnaire_id = ?'];
    const params: (string | number)[] = [questionnaireId];

    if (req.query.status && ['COMPLETED', 'PARTIAL', 'TERMINATED'].includes(String(req.query.status))) {
      filters.push('r.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.versionId) {
      filters.push('r.version_id = ?');
      params.push(String(req.query.versionId));
    }
    if (req.query.flagged === 'true') {
      filters.push('r.is_flagged = 1');
    } else if (req.query.flagged === 'false') {
      filters.push('r.is_flagged = 0');
    }
    if (req.query.mode === 'PRODUCTION') {
      filters.push('r.is_test = 0');
    } else if (req.query.mode === 'TEST') {
      filters.push('r.is_test = 1');
    }
    if (req.query.dateFrom) {
      filters.push('r.submitted_at >= ?');
      params.push(String(req.query.dateFrom));
    }
    if (req.query.dateTo) {
      filters.push('r.submitted_at <= ?');
      params.push(String(req.query.dateTo));
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const totalRow = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM responses r ${where}`,
      params
    );

    const rows = db.all(
      `SELECT r.*, v.version_number, l.slug as link_slug
       FROM responses r
       JOIN questionnaire_versions v ON v.id = r.version_id
       LEFT JOIN links l ON l.id = r.link_id
       ${where}
       ORDER BY r.submitted_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        questionnaireId: r.questionnaire_id,
        versionId: r.version_id,
        versionNumber: r.version_number,
        linkSlug: r.link_slug,
        status: r.status,
        terminationReason: r.termination_reason ?? null,
        isTest: Boolean(r.is_test),
        isFlagged: Boolean(r.is_flagged),
        flagReason: r.flag_reason,
        startedAt: r.started_at,
        submittedAt: r.submitted_at,
        durationSeconds: r.duration_seconds,
        metadata: JSON.parse(String(r.metadata_json || '{}')),
      })),
      total: totalRow?.count ?? 0,
      page,
      limit,
    });
  });

  router.get('/responses/:responseId', (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const r = db.get<Record<string, unknown>>(
      `SELECT r.*, v.version_number, v.definition_json, l.slug as link_slug
       FROM responses r
       JOIN questionnaire_versions v ON v.id = r.version_id
       LEFT JOIN links l ON l.id = r.link_id
       WHERE r.id = ?`,
      [responseId]
    );
    if (!r) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }
    if (!canViewResponseData(getUserProjectRole(db, String(r.project_id), req.user!))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const answers = db.all(
      `SELECT a.*, q.code as question_code, q.label as question_label, q.type as question_type
       FROM answers a
       JOIN questions q ON q.id = a.question_id
       WHERE a.response_id = ?
       ORDER BY q.sort_order ASC`,
      [responseId]
    );

    res.json({
      response: {
        id: r.id,
        projectId: r.project_id,
        questionnaireId: r.questionnaire_id,
        versionId: r.version_id,
        versionNumber: r.version_number,
        linkSlug: r.link_slug,
        status: r.status,
        terminationReason: r.termination_reason ?? null,
        isTest: Boolean(r.is_test),
        isFlagged: Boolean(r.is_flagged),
        flagReason: r.flag_reason,
        startedAt: r.started_at,
        submittedAt: r.submitted_at,
        durationSeconds: r.duration_seconds,
        metadata: JSON.parse(String(r.metadata_json || '{}')),
      },
      answers: answers.map((a) => ({
        id: a.id,
        questionStableId: a.question_stable_id,
        questionCode: a.question_code,
        questionLabel: stripRichText(a.question_label),
        questionType: a.question_type,
        value: JSON.parse(String(a.value_json)),
        textValue: a.text_value,
        numericValue: a.numeric_value,
      })),
    });
  });

  router.patch('/responses/:responseId/flag', (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const r = db.get<{ id: string; project_id: string }>(
      'SELECT id, project_id FROM responses WHERE id = ?',
      [responseId]
    );
    if (!r) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, r.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const parsed = flagSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid flag payload' });
      return;
    }

    db.run('UPDATE responses SET is_flagged = ?, flag_reason = ? WHERE id = ?', [
      parsed.data.isFlagged ? 1 : 0,
      parsed.data.isFlagged ? (parsed.data.flagReason ?? 'Flagged for review') : null,
      responseId,
    ]);

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: parsed.data.isFlagged ? 'RESPONSE_FLAGGED' : 'RESPONSE_UNFLAGGED',
      entityType: 'RESPONSE',
      entityId: responseId,
      details: parsed.data,
    });

    res.json({ id: responseId, isFlagged: parsed.data.isFlagged, flagReason: parsed.data.flagReason ?? null });
  });

  router.delete('/responses/:responseId', requireRole('SUPER_ADMIN'), (req: AuthedRequest, res) => {
    const responseId = String(req.params.responseId);
    const existing = db.get<{ id: string; questionnaire_id: string }>(
      'SELECT id, questionnaire_id FROM responses WHERE id = ?',
      [responseId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Response not found' });
      return;
    }

    db.run('DELETE FROM responses WHERE id = ?', [responseId]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'RESPONSE_DELETED',
      entityType: 'RESPONSE',
      entityId: responseId,
      details: { questionnaireId: existing.questionnaire_id },
    });

    res.status(204).send();
  });

  router.delete('/questionnaires/:questionnaireId/test-responses', (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ project_id: string }>('SELECT project_id FROM questionnaires WHERE id = ?', [
      questionnaireId,
    ]);
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    const result = db.transaction(() => {
      db.run(
        `DELETE FROM answers
         WHERE response_id IN (SELECT id FROM responses WHERE questionnaire_id = ? AND is_test = 1)`,
        [questionnaireId]
      );
      const del = db.run('DELETE FROM responses WHERE questionnaire_id = ? AND is_test = 1', [
        questionnaireId,
      ]);
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'TEST_RESPONSES_CLEARED',
        entityType: 'QUESTIONNAIRE',
        entityId: questionnaireId,
        details: { deletedCount: del.changes },
      });
      return del.changes;
    });

    res.json({ deletedCount: result });
  });

  router.get('/audit-logs', requireRole('SUPER_ADMIN'), (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const totalRow = db.get<{ count: number }>('SELECT COUNT(*) as count FROM audit_logs');
    const rows = db.all(
      `SELECT a.*, u.name as actor_name, u.email as actor_email
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    res.json({
      items: rows.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_name,
        actorEmail: row.actor_email,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        details: JSON.parse(String(row.details_json || '{}')),
        createdAt: row.created_at,
      })),
      total: totalRow?.count ?? 0,
      page,
      limit,
    });
  });

  return router;
}
