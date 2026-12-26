import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config';
import { AppDatabase } from '../db/database';
import { DistributionMode, FileAcceptCategory, QuestionnaireDefinition } from '../types/survey';
import { newId, verifyPassword } from '../utils/crypto';
import { checkQuotaConfig, checkSegmentQuotas, parseQuotaRules } from '../utils/quotas';
import { evaluateSurveyScore } from '../utils/scoring';
import { loadScriptLibrary } from '../utils/scriptLibrary';
import { buildTemplateSnapshot } from '../utils/templates';
import { validateSurveySubmission } from '../utils/validation';
import { sanitizeQuestionnaireDefinition } from '../utils/richText';

const submitSchema = z.object({
  answers: z.record(z.unknown()),
  startedAt: z.string().optional(),
  status: z.enum(['COMPLETED', 'PARTIAL', 'TERMINATED']).optional().default('COMPLETED'),
  terminationReason: z.string().max(200).optional(),
  language: z.string().max(20).optional().default('en'),
  website: z.string().optional(), // Honeypot field (must remain empty)
});

function checkLinkAvailability(
  db: AppDatabase,
  link: Record<string, unknown>,
  providedCode: string | undefined
): { ok: true; mode: DistributionMode } | { ok: false; status: number; code: string; message: string } {
  const mode = String(link.mode || 'PRODUCTION') as DistributionMode;

  if (mode === 'DRAFT') {
    return {
      ok: false,
      status: 403,
      code: 'LINK_DRAFT',
      message: 'This survey link is currently in Draft mode and is not accepting public responses.',
    };
  }

  if (mode === 'PRODUCTION') {
    if (!link.is_active) {
      return { ok: false, status: 403, code: 'LINK_CLOSED', message: 'This survey link is currently closed.' };
    }

    const nowMs = Date.now();
    if (link.open_at && Date.parse(String(link.open_at)) > nowMs) {
      return { ok: false, status: 403, code: 'NOT_OPEN_YET', message: 'This survey is not open yet.' };
    }
    if (link.close_at && Date.parse(String(link.close_at)) < nowMs) {
      return { ok: false, status: 403, code: 'EXPIRED', message: 'This survey has closed.' };
    }

    if (link.max_responses != null) {
      const countRow = db.get<{ count: number }>(
        "SELECT COUNT(*) as count FROM responses WHERE link_id = ? AND status = 'COMPLETED' AND is_test = 0",
        [String(link.id)]
      );
      if ((countRow?.count ?? 0) >= Number(link.max_responses)) {
        return { ok: false, status: 403, code: 'QUOTA_REACHED', message: 'This survey has reached its response quota.' };
      }
    }
  }

  if (link.access_code_hash) {
    if (!providedCode || !verifyPassword(providedCode, String(link.access_code_hash))) {
      return {
        ok: false,
        status: 401,
        code: 'ACCESS_CODE_REQUIRED',
        message: 'A valid access code is required to open this survey.',
      };
    }
  }

  return { ok: true, mode };
}

function resolveSurveyVersion(
  db: AppDatabase,
  questionnaireId: string,
  mode: DistributionMode
): Record<string, unknown> | undefined {
  if (mode === 'TEST') {
    return db.get<Record<string, unknown>>(
      `SELECT * FROM questionnaire_versions
       WHERE questionnaire_id = ? AND status IN ('DRAFT', 'PUBLISHED')
       ORDER BY CASE WHEN status = 'DRAFT' THEN 0 ELSE 1 END, version_number DESC
       LIMIT 1`,
      [questionnaireId]
    );
  }
  return db.get<Record<string, unknown>>(
    `SELECT * FROM questionnaire_versions
     WHERE questionnaire_id = ? AND status = 'PUBLISHED'
     ORDER BY version_number DESC LIMIT 1`,
    [questionnaireId]
  );
}

function isMimeAllowed(mimeType: string, categories?: FileAcceptCategory[]): boolean {
  if (!categories || categories.length === 0) return true;
  const lower = mimeType.toLowerCase();
  for (const cat of categories) {
    if (cat === 'image' && lower.startsWith('image/')) return true;
    if (cat === 'video' && lower.startsWith('video/')) return true;
    if (cat === 'audio' && lower.startsWith('audio/')) return true;
    if (
      cat === 'document' &&
      (lower.includes('pdf') ||
        lower.includes('word') ||
        lower.includes('excel') ||
        lower.includes('spreadsheet') ||
        lower.startsWith('text/'))
    ) {
      return true;
    }
  }
  return false;
}

export function createPublicSurveyRouter(db: AppDatabase): Router {
  const router = Router();

  const publicLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 90,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly.' },
  });

  router.use(publicLimiter);

  router.get('/surveys/:slug', (req, res) => {
    const slug = String(req.params.slug);
    const link = db.get<Record<string, unknown>>('SELECT * FROM links WHERE slug = ?', [slug]);
    if (!link) {
      res.status(404).json({ error: 'Survey link not found' });
      return;
    }

    const providedCode = req.headers['x-survey-access-code']
      ? String(req.headers['x-survey-access-code'])
      : req.query.code
        ? String(req.query.code)
        : undefined;

    const availability = checkLinkAvailability(db, link, providedCode);
    if (!availability.ok) {
      res.status(availability.status).json({ error: availability.message, code: availability.code });
      return;
    }

    const questionnaire = db.get<Record<string, unknown>>(
      'SELECT * FROM questionnaires WHERE id = ?',
      [String(link.questionnaire_id)]
    );
    const liveVersion = resolveSurveyVersion(db, String(link.questionnaire_id), availability.mode);

    if (!questionnaire || !liveVersion) {
      res.status(404).json({ error: 'No published version available for this survey' });
      return;
    }

    // Track page view when respondents open the survey in production mode
    if (req.query.track !== '0' && availability.mode === 'PRODUCTION') {
      db.run(
        `INSERT INTO survey_views (id, questionnaire_id, link_id, viewed_at, user_agent)
         VALUES (?, ?, ?, ?, ?)`,
        [
          newId(),
          String(questionnaire.id),
          String(link.id),
          new Date().toISOString(),
          String(req.headers['user-agent'] || 'unknown').slice(0, 300),
        ]
      );
    }

    let template: unknown = null;
    if (availability.mode === 'PRODUCTION') {
      // Published versions keep the exact template version frozen at publish time.
      if (liveVersion.template_snapshot_json) {
        try {
          template = JSON.parse(String(liveVersion.template_snapshot_json));
        } catch {
          template = null;
        }
      }
    } else if (questionnaire.template_id) {
      template = buildTemplateSnapshot(db, String(questionnaire.template_id));
    } else if (liveVersion.template_snapshot_json) {
      try {
        template = JSON.parse(String(liveVersion.template_snapshot_json));
      } catch {
        template = null;
      }
    }

    res.json({
      survey: {
        questionnaireId: questionnaire.id,
        title: questionnaire.title,
        description: questionnaire.description,
        thankYouMessage: questionnaire.thank_you_message,
        redirectUrl: questionnaire.redirect_url,
        versionId: liveVersion.id,
        versionNumber: liveVersion.version_number,
        mode: availability.mode,
        singleResponsePerDevice:
          availability.mode === 'PRODUCTION' ? Boolean(link.single_response_per_device) : false,
        definition: sanitizeQuestionnaireDefinition(
          JSON.parse(String(liveVersion.definition_json)) as QuestionnaireDefinition
        ),
        scriptLibrary: loadScriptLibrary(db, String(questionnaire.project_id)),
        template,
      },
    });
  });

  router.post('/surveys/:slug/check-quota', (req, res) => {
    const slug = String(req.params.slug);
    const link = db.get<Record<string, unknown>>('SELECT * FROM links WHERE slug = ?', [slug]);
    if (!link) {
      res.status(404).json({ error: 'Survey link not found' });
      return;
    }

    const providedCode = req.headers['x-survey-access-code']
      ? String(req.headers['x-survey-access-code'])
      : undefined;
    const availability = checkLinkAvailability(db, link, providedCode);
    if (!availability.ok) {
      res.status(availability.status).json({ error: availability.message, code: availability.code });
      return;
    }

    if (availability.mode !== 'PRODUCTION') {
      res.json({ ok: true });
      return;
    }

    const answers =
      req.body && typeof req.body.answers === 'object' && req.body.answers !== null
        ? (req.body.answers as Record<string, unknown>)
        : {};
    const rules = parseQuotaRules(link.quotas_json);
    const quotaCheck = checkSegmentQuotas(db, String(link.id), rules, answers);
    if (!quotaCheck.ok) {
      res.status(403).json({
        error: quotaCheck.message,
        code: 'SEGMENT_QUOTA_REACHED',
        quotaName: quotaCheck.rule.name,
      });
      return;
    }
    const quotaVersion = resolveSurveyVersion(db, String(link.questionnaire_id), availability.mode);
    const quotaDefinition = quotaVersion
      ? sanitizeQuestionnaireDefinition(
          JSON.parse(String(quotaVersion.definition_json)) as QuestionnaireDefinition
        )
      : null;
    const configCheck = checkQuotaConfig(
      db,
      String(link.id),
      link.quota_config_json,
      quotaDefinition,
      answers
    );
    if (!configCheck.ok) {
      res.status(403).json({
        error: configCheck.message,
        code: 'QUOTA_REACHED',
        quotaName: configCheck.cellLabel,
        cellId: configCheck.cellId,
      });
      return;
    }

    res.json({ ok: true });
  });

  router.post(
    '/surveys/:slug/upload',
    express.raw({ type: '*/*', limit: '55mb' }),
    (req, res) => {
      const slug = String(req.params.slug);
      const link = db.get<Record<string, unknown>>('SELECT * FROM links WHERE slug = ?', [slug]);
      if (!link) {
        res.status(404).json({ error: 'Survey link not found' });
        return;
      }

      const providedCode = req.headers['x-survey-access-code']
        ? String(req.headers['x-survey-access-code'])
        : undefined;

      const availability = checkLinkAvailability(db, link, providedCode);
      if (!availability.ok) {
        res.status(availability.status).json({ error: availability.message, code: availability.code });
        return;
      }

      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Uploaded file is empty.' });
        return;
      }

      const rawNameHeader = req.headers['x-file-name'] ? String(req.headers['x-file-name']) : 'upload.bin';
      let originalName = 'upload.bin';
      try {
        originalName = path.basename(decodeURIComponent(rawNameHeader)).replace(/[^a-zA-Z0-9._ -]/g, '_') || 'upload.bin';
      } catch {
        originalName = 'upload.bin';
      }

      const mimeType = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim();
      const questionStableId = String(req.headers['x-question-stable-id'] || 'general');

      const liveVersion = resolveSurveyVersion(db, String(link.questionnaire_id), availability.mode);

      if (liveVersion) {
        const def = JSON.parse(String(liveVersion.definition_json)) as QuestionnaireDefinition;
        const qDef = def.sections.flatMap((s) => s.questions).find((q) => q.stableId === questionStableId);
        if (qDef && qDef.type === 'FILE_UPLOAD') {
          const maxBytes = (qDef.validation?.maxFileSizeMb ?? 25) * 1024 * 1024;
          if (bodyBuf.length > maxBytes) {
            res.status(413).json({
              error: `File exceeds the maximum allowed size of ${qDef.validation?.maxFileSizeMb ?? 25} MB.`,
            });
            return;
          }
          if (!isMimeAllowed(mimeType, qDef.validation?.acceptTypes)) {
            res.status(415).json({
              error: `File type "${mimeType}" is not allowed for this question.`,
            });
            return;
          }
        }
      }

      const fileId = newId();
      const ext = path.extname(originalName).slice(0, 12);
      const storedName = `${fileId}${ext}`;
      const qDir = path.join(config.uploadsDir, String(link.questionnaire_id));
      fs.mkdirSync(qDir, { recursive: true });
      fs.writeFileSync(path.join(qDir, storedName), bodyBuf);

      const now = new Date().toISOString();
      db.run(
        `INSERT INTO uploaded_files (id, questionnaire_id, link_id, question_stable_id, original_name, stored_name, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          fileId,
          String(link.questionnaire_id),
          String(link.id),
          questionStableId,
          originalName,
          storedName,
          mimeType,
          bodyBuf.length,
          now,
        ]
      );

      res.status(201).json({
        fileId,
        originalName,
        mimeType,
        sizeBytes: bodyBuf.length,
        url: `/api/v1/public/uploads/${fileId}`,
      });
    }
  );

  router.get('/uploads/:fileId', (req, res) => {
    const fileId = String(req.params.fileId);
    const row = db.get<{
      questionnaire_id: string;
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>('SELECT questionnaire_id, original_name, stored_name, mime_type FROM uploaded_files WHERE id = ?', [
      fileId,
    ]);
    if (!row) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const fullPath = path.join(config.uploadsDir, row.questionnaire_id, row.stored_name);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File missing on disk' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${row.original_name.replace(/"/g, '')}"`);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(fullPath);
  });

  router.get('/template-assets/:assetId', (req, res) => {
    const assetId = String(req.params.assetId);
    const row = db.get<{
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>('SELECT original_name, stored_name, mime_type FROM template_assets WHERE id = ?', [assetId]);
    if (!row) {
      res.status(404).json({ error: 'Template asset not found' });
      return;
    }
    const fullPath = path.join(config.uploadsDir, 'templates', row.stored_name);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Template asset missing on disk' });
      return;
    }
    res.setHeader('Content-Type', row.mime_type || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(fullPath);
  });

  router.get('/option-images/:imageId', (req, res) => {
    const imageId = String(req.params.imageId);
    const row = db.get<{
      questionnaire_id: string;
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>('SELECT questionnaire_id, original_name, stored_name, mime_type FROM option_images WHERE id = ?', [
      imageId,
    ]);
    if (!row) {
      res.status(404).json({ error: 'Option image not found' });
      return;
    }

    const fullPath = path.join(config.uploadsDir, row.questionnaire_id, 'option_images', row.stored_name);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Option image missing on disk' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type || 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(fullPath);
  });

  router.get('/heatmap-images/:imageId', (req, res) => {
    const imageId = String(req.params.imageId);
    const row = db.get<{
      questionnaire_id: string;
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>(
      'SELECT questionnaire_id, original_name, stored_name, mime_type FROM question_heatmap_images WHERE id = ?',
      [imageId]
    );
    if (!row) {
      res.status(404).json({ error: 'Heatmap image not found' });
      return;
    }
    const fullPath = path.join(config.uploadsDir, row.questionnaire_id, 'heatmap_images', row.stored_name);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Heatmap image missing on disk' });
      return;
    }
    res.setHeader('Content-Type', row.mime_type || 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(fullPath);
  });

  router.post('/surveys/:slug/responses', (req, res) => {
    const slug = String(req.params.slug);
    const link = db.get<Record<string, unknown>>('SELECT * FROM links WHERE slug = ?', [slug]);
    if (!link) {
      res.status(404).json({ error: 'Survey link not found' });
      return;
    }

    const providedCode = req.headers['x-survey-access-code']
      ? String(req.headers['x-survey-access-code'])
      : undefined;

    const availability = checkLinkAvailability(db, link, providedCode);
    if (!availability.ok) {
      res.status(availability.status).json({ error: availability.message, code: availability.code });
      return;
    }

    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid response payload', details: parsed.error.flatten() });
      return;
    }

    if (parsed.data.website && parsed.data.website.trim() !== '') {
      res.status(400).json({ error: 'Submission rejected' });
      return;
    }

    const questionnaire = db.get<Record<string, unknown>>(
      'SELECT * FROM questionnaires WHERE id = ?',
      [String(link.questionnaire_id)]
    );
    const liveVersion = resolveSurveyVersion(db, String(link.questionnaire_id), availability.mode);
    if (!questionnaire || !liveVersion) {
      res.status(404).json({ error: 'No live version found for this survey' });
      return;
    }

    const definition = sanitizeQuestionnaireDefinition(
      JSON.parse(String(liveVersion.definition_json)) as QuestionnaireDefinition
    );
    const scriptLibrary = loadScriptLibrary(db, String(questionnaire.project_id));
    const { errors, softWarnings, normalized, terminated } = validateSurveySubmission(
      definition,
      parsed.data.answers,
      { library: scriptLibrary, language: parsed.data.language }
    );

    const isTerminated = Boolean(terminated) || parsed.data.status === 'TERMINATED';
    const finalStatus: 'COMPLETED' | 'PARTIAL' | 'TERMINATED' = isTerminated
      ? 'TERMINATED'
      : parsed.data.status;
    const terminationReason = isTerminated
      ? terminated?.reason || parsed.data.terminationReason || 'TERMINATED'
      : null;

    if (finalStatus === 'COMPLETED' && Object.keys(errors).length > 0) {
      res.status(422).json({ error: 'Validation failed', fieldErrors: errors });
      return;
    }

    if (availability.mode === 'PRODUCTION' && finalStatus === 'COMPLETED') {
      const rules = parseQuotaRules(link.quotas_json);
      const quotaCheck = checkSegmentQuotas(db, String(link.id), rules, parsed.data.answers);
      if (!quotaCheck.ok) {
        res.status(403).json({
          error: quotaCheck.message,
          code: 'SEGMENT_QUOTA_REACHED',
          quotaName: quotaCheck.rule.name,
        });
        return;
      }
      const configCheck = checkQuotaConfig(
        db,
        String(link.id),
        link.quota_config_json,
        definition,
        parsed.data.answers
      );
      if (!configCheck.ok) {
        res.status(403).json({
          error: configCheck.message,
          code: 'QUOTA_REACHED',
          quotaName: configCheck.cellLabel,
          cellId: configCheck.cellId,
        });
        return;
      }
    }

    const scoringResult = evaluateSurveyScore(definition, parsed.data.answers);

    const questionRows = db.all<{ id: string; stable_id: string }>(
      'SELECT id, stable_id FROM questions WHERE version_id = ?',
      [String(liveVersion.id)]
    );
    const questionIdByStable = new Map(questionRows.map((r) => [r.stable_id, r.id]));

    const nowIso = new Date().toISOString();
    const startedMs = parsed.data.startedAt ? Date.parse(parsed.data.startedAt) : Date.now();
    const validStartIso = Number.isFinite(startedMs) ? new Date(startedMs).toISOString() : nowIso;
    const durationSeconds = Number.isFinite(startedMs)
      ? Math.max(0, Math.round((Date.now() - startedMs) / 1000))
      : 0;

    const metadata: Record<string, unknown> = {
      userAgent: req.headers['user-agent'] || 'unknown',
      language: parsed.data.language,
      slug,
      mode: availability.mode,
      ...(isTerminated ? { terminationReason, terminationMessage: terminated?.message || null } : {}),
      ...(scoringResult ? { scoring: scoringResult } : {}),
      ...(softWarnings.length > 0 ? { softWarnings } : {}),
    };
    if (link.collect_ip) {
      metadata.ip = req.ip;
    }

    const isTest = availability.mode === 'TEST' ? 1 : 0;
    const responseId = newId();
    db.transaction(() => {
      db.run(
        `INSERT INTO responses (id, project_id, questionnaire_id, version_id, link_id, status, is_flagged, is_test, started_at, submitted_at, duration_seconds, metadata_json, termination_reason)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
        [
          responseId,
          String(questionnaire.project_id),
          String(questionnaire.id),
          String(liveVersion.id),
          String(link.id),
          finalStatus,
          isTest,
          validStartIso,
          nowIso,
          durationSeconds,
          JSON.stringify(metadata),
          terminationReason,
        ]
      );

      for (const ans of normalized) {
        const questionId = questionIdByStable.get(ans.questionStableId);
        if (!questionId) continue;
        db.run(
          `INSERT INTO answers (id, response_id, question_id, question_stable_id, value_json, text_value, numeric_value)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(),
            responseId,
            questionId,
            ans.questionStableId,
            JSON.stringify(ans.valueJson),
            ans.textValue,
            ans.numericValue,
          ]
        );
      }
    });

    res.status(201).json({
      responseId,
      status: finalStatus,
      terminated: isTerminated,
      terminationReason,
      terminationMessage: terminated?.message || null,
      mode: availability.mode,
      submittedAt: nowIso,
      thankYouMessage: questionnaire.thank_you_message,
      redirectUrl: questionnaire.redirect_url,
      scoring: scoringResult,
      passMessage: definition.scoring?.passMessage || null,
      failMessage: definition.scoring?.failMessage || null,
    });
  });

  return router;
}
