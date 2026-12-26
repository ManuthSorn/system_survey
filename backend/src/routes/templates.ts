import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { AppDatabase } from '../db/database';
import { AuthedRequest, canEditProject, createAuthMiddleware, getUserProjectRole } from '../middleware/auth';
import { recordAuditLog } from '../utils/audit';
import { newId } from '../utils/crypto';
import {
  buildTemplateSnapshot,
  ensureTemplatesDir,
  getCurrentTemplateVersion,
  getTemplateUsage,
  TemplateRow,
  templatesDir,
  validateCustomCssSyntax,
  validateCustomJsSyntax,
} from '../utils/templates';

const MAX_MODEL_BYTES = 1_000_000;
const MAX_CODE_CHARS = 200_000;
const MAX_ASSET_BYTES = 4 * 1024 * 1024;

const templateWriteSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  model: z.record(z.unknown()).optional(),
  customCss: z.string().max(MAX_CODE_CHARS).optional(),
  customJs: z.string().max(MAX_CODE_CHARS).optional(),
  changeNote: z.string().max(500).optional(),
  mode: z.enum(['update_all', 'save_copy']).optional(),
});

const createTemplateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(1000).optional().default(''),
  model: z.record(z.unknown()),
  customCss: z.string().max(MAX_CODE_CHARS).optional().default(''),
  customJs: z.string().max(MAX_CODE_CHARS).optional().default(''),
  changeNote: z.string().max(500).optional().default('Initial version'),
});

const importSchema = z.object({
  format: z.literal('survey-template'),
  formatVersion: z.number().int().optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(1000).optional().default(''),
  model: z.record(z.unknown()),
  customCss: z.string().max(MAX_CODE_CHARS).optional().default(''),
  customJs: z.string().max(MAX_CODE_CHARS).optional().default(''),
  assets: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        originalName: z.string().max(255).optional().default('asset'),
        mimeType: z.string().min(1).max(100),
        dataBase64: z.string().max(8_000_000),
      })
    )
    .optional()
    .default([]),
});

const uploadAssetSchema = z.object({
  dataUrl: z.string().min(10).max(8_000_000),
  originalName: z.string().max(255).optional().default('image'),
});

const applySchema = z.object({
  projectId: z.string().min(1),
  applyToExisting: z.boolean().optional().default(false),
});

const questionnaireTemplateSchema = z.object({
  templateId: z.string().min(1).nullable(),
});

function validatePayload(model: Record<string, unknown>, customCss: string, customJs: string): string | null {
  let serialized: string;
  try {
    serialized = JSON.stringify(model);
  } catch {
    return 'Template model must be valid JSON';
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_MODEL_BYTES) {
    return 'Template model is too large';
  }
  if (model.schemaVersion !== undefined && model.schemaVersion !== 1) {
    return 'Unsupported template model schema version';
  }
  const cssErr = validateCustomCssSyntax(customCss);
  if (cssErr) return `CSS syntax error: ${cssErr}`;
  const jsErr = validateCustomJsSyntax(customJs);
  if (jsErr) return `JavaScript syntax error: ${jsErr}`;
  return null;
}

function createTemplateRecord(
  db: AppDatabase,
  input: {
    name: string;
    description: string;
    model: Record<string, unknown>;
    customCss: string;
    customJs: string;
    userId: string;
    changeNote: string;
  }
): { template: TemplateRow; versionId: string } {
  const now = new Date().toISOString();
  const templateId = newId();
  const versionId = newId();
  db.transaction(() => {
    db.run(
      `INSERT INTO survey_templates (id, name, description, current_version_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [templateId, input.name.trim(), input.description, versionId, input.userId, now, now]
    );
    db.run(
      `INSERT INTO survey_template_versions
       (id, template_id, version_number, schema_version, change_note, model_json, custom_css, custom_js, created_by, created_at)
       VALUES (?, ?, 1, 1, ?, ?, ?, ?, ?, ?)`,
      [
        versionId,
        templateId,
        input.changeNote,
        JSON.stringify(input.model),
        input.customCss,
        input.customJs,
        input.userId,
        now,
      ]
    );
  });
  const template = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId])!;
  return { template, versionId };
}

function formatTemplateRow(db: AppDatabase, row: TemplateRow & { created_by_name?: string }) {
  const version = getCurrentTemplateVersion(db, row);
  const usage = getTemplateUsage(db, row.id);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    currentVersionId: row.current_version_id,
    currentVersionNumber: version?.version_number ?? null,
    createdBy: row.created_by,
    createdByName: row.created_by_name || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    usage,
  };
}

function isManager(user: { role: string }): boolean {
  return user.role === 'SUPER_ADMIN' || user.role === 'PROJECT_MANAGER';
}

function canManageTemplate(user: { id: string; role: string }, row: TemplateRow): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role !== 'PROJECT_MANAGER') return false;
  return row.created_by === user.id;
}

export function createTemplatesRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/templates', requireAuth, (req: AuthedRequest, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim().toLowerCase();
    const where = search ? 'WHERE LOWER(t.name) LIKE ? OR LOWER(t.description) LIKE ?' : '';
    const params: Array<string | number> = search ? [`%${search}%`, `%${search}%`] : [];
    const total = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM survey_templates t ${where}`,
      params
    );
    const rows = db.all<TemplateRow & { created_by_name: string }>(
      `SELECT t.*, u.name as created_by_name
       FROM survey_templates t
       JOIN users u ON u.id = t.created_by
       ${where}
       ORDER BY t.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    res.json({
      items: rows.map((row) => formatTemplateRow(db, row)),
      total: total?.count ?? 0,
      page,
      limit,
    });
  });

  router.post('/templates', requireAuth, (req: AuthedRequest, res) => {
    if (!isManager(req.user!)) {
      res.status(403).json({ error: 'Only project managers and super admins can create templates' });
      return;
    }
    const parsed = createTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template payload', details: parsed.error.flatten() });
      return;
    }
    const err = validatePayload(parsed.data.model, parsed.data.customCss, parsed.data.customJs);
    if (err) {
      res.status(422).json({ error: err, code: 'TEMPLATE_INVALID' });
      return;
    }
    const { template, versionId } = createTemplateRecord(db, {
      name: parsed.data.name,
      description: parsed.data.description,
      model: parsed.data.model,
      customCss: parsed.data.customCss,
      customJs: parsed.data.customJs,
      userId: req.user!.id,
      changeNote: parsed.data.changeNote,
    });
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_CREATED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: template.id,
      details: { name: template.name, versionId },
    });
    res.status(201).json({ template: formatTemplateRow(db, template), versionId });
  });

  router.get('/templates/:templateId', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow & { created_by_name: string }>(
      `SELECT t.*, u.name as created_by_name FROM survey_templates t
       JOIN users u ON u.id = t.created_by WHERE t.id = ?`,
      [templateId]
    );
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    const version = getCurrentTemplateVersion(db, row);
    const versions = db.all(
      `SELECT v.id, v.version_number, v.change_note, v.created_at, v.created_by, u.name as created_by_name
       FROM survey_template_versions v JOIN users u ON u.id = v.created_by
       WHERE v.template_id = ? ORDER BY v.version_number DESC`,
      [templateId]
    );
    let model: Record<string, unknown> = {};
    try {
      model = JSON.parse(version?.model_json || '{}') as Record<string, unknown>;
    } catch {
      model = {};
    }
    res.json({
      template: formatTemplateRow(db, row),
      canManage: canManageTemplate(req.user!, row),
      currentVersion: version
        ? {
            id: version.id,
            versionNumber: version.version_number,
            changeNote: version.change_note,
            model,
            customCss: version.custom_css,
            customJs: version.custom_js,
            createdAt: version.created_at,
          }
        : null,
      versions: versions.map((v) => ({
        id: v.id,
        versionNumber: v.version_number,
        changeNote: v.change_note,
        createdByName: v.created_by_name,
        createdAt: v.created_at,
      })),
    });
  });

  router.patch('/templates/:templateId', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (!canManageTemplate(req.user!, row)) {
      res.status(403).json({ error: 'Insufficient permissions to modify this template' });
      return;
    }
    const parsed = z
      .object({ name: z.string().min(1).max(200).optional(), description: z.string().max(1000).optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template payload' });
      return;
    }
    const now = new Date().toISOString();
    const name = parsed.data.name?.trim() ?? row.name;
    const description = parsed.data.description ?? row.description;
    db.run('UPDATE survey_templates SET name = ?, description = ?, updated_at = ? WHERE id = ?', [
      name,
      description,
      now,
      templateId,
    ]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_RENAMED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: templateId,
      details: { name, description },
    });
    const updated = db.get<TemplateRow & { created_by_name: string }>(
      `SELECT t.*, u.name as created_by_name FROM survey_templates t JOIN users u ON u.id = t.created_by WHERE t.id = ?`,
      [templateId]
    )!;
    res.json({ template: formatTemplateRow(db, updated) });
  });

  router.put('/templates/:templateId', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (!canManageTemplate(req.user!, row)) {
      res.status(403).json({ error: 'Insufficient permissions to modify this template' });
      return;
    }
    const parsed = templateWriteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template payload', details: parsed.error.flatten() });
      return;
    }
    const currentVersion = getCurrentTemplateVersion(db, row);
    if (!currentVersion) {
      res.status(400).json({ error: 'Template has no version to update' });
      return;
    }
    let currentModel: Record<string, unknown> = {};
    try {
      currentModel = JSON.parse(currentVersion.model_json) as Record<string, unknown>;
    } catch {
      currentModel = {};
    }
    const model = parsed.data.model ?? currentModel;
    const customCss = parsed.data.customCss ?? currentVersion.custom_css;
    const customJs = parsed.data.customJs ?? currentVersion.custom_js;
    const err = validatePayload(model, customCss, customJs);
    if (err) {
      res.status(422).json({ error: err, code: 'TEMPLATE_INVALID' });
      return;
    }
    const usage = getTemplateUsage(db, templateId);
    if (usage.projects > 1 && !parsed.data.mode) {
      res.status(409).json({
        error: 'This template is used by multiple projects. Choose whether to update all projects or save a new copy.',
        code: 'TEMPLATE_IN_USE',
        usage,
      });
      return;
    }
    const now = new Date().toISOString();
    const nextName = parsed.data.name?.trim() || row.name;
    const nextDescription = parsed.data.description ?? row.description;

    if (parsed.data.mode === 'save_copy') {
      const copied = createTemplateRecord(db, {
        name: nextName === row.name ? `${row.name} (copy)` : nextName,
        description: nextDescription,
        model,
        customCss,
        customJs,
        userId: req.user!.id,
        changeNote: parsed.data.changeNote || `Copy of ${row.name} v${currentVersion.version_number}`,
      });
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'TEMPLATE_DUPLICATED',
        entityType: 'SURVEY_TEMPLATE',
        entityId: copied.template.id,
        details: { sourceTemplateId: templateId, name: copied.template.name },
      });
      res.status(201).json({
        template: formatTemplateRow(db, copied.template),
        copied: true,
        sourceTemplateId: templateId,
      });
      return;
    }

    const nextVersion = db.get<{ max: number }>(
      'SELECT MAX(version_number) as max FROM survey_template_versions WHERE template_id = ?',
      [templateId]
    );
    const versionId = newId();
    const versionNumber = (nextVersion?.max ?? 0) + 1;
    db.transaction(() => {
      db.run(
        `INSERT INTO survey_template_versions
         (id, template_id, version_number, schema_version, change_note, model_json, custom_css, custom_js, created_by, created_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
        [
          versionId,
          templateId,
          versionNumber,
          parsed.data.changeNote || 'Template updated',
          JSON.stringify(model),
          customCss,
          customJs,
          req.user!.id,
          now,
        ]
      );
      db.run(
        `UPDATE survey_templates SET name = ?, description = ?, current_version_id = ?, updated_at = ? WHERE id = ?`,
        [nextName, nextDescription, versionId, now, templateId]
      );
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'TEMPLATE_UPDATED',
        entityType: 'SURVEY_TEMPLATE',
        entityId: templateId,
        details: { versionNumber, mode: parsed.data.mode || 'update_all', usage },
      });
    });
    const updated = db.get<TemplateRow & { created_by_name: string }>(
      `SELECT t.*, u.name as created_by_name FROM survey_templates t JOIN users u ON u.id = t.created_by WHERE t.id = ?`,
      [templateId]
    )!;
    res.json({
      template: formatTemplateRow(db, updated),
      versionId,
      versionNumber,
      copied: false,
    });
  });

  router.post('/templates/:templateId/duplicate', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    const version = getCurrentTemplateVersion(db, row);
    if (!version) {
      res.status(400).json({ error: 'Template has no version' });
      return;
    }
    const parsed = z.object({ name: z.string().min(1).max(200).optional() }).safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid duplicate payload' });
      return;
    }
    const { template, versionId } = createTemplateRecord(db, {
      name: parsed.data.name?.trim() || `${row.name} (copy)`,
      description: row.description,
      model: JSON.parse(version.model_json) as Record<string, unknown>,
      customCss: version.custom_css,
      customJs: version.custom_js,
      userId: req.user!.id,
      changeNote: `Copy of ${row.name} v${version.version_number}`,
    });
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_DUPLICATED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: template.id,
      details: { sourceTemplateId: templateId, versionId },
    });
    res.status(201).json({ template: formatTemplateRow(db, template), versionId });
  });

  router.delete('/templates/:templateId', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (!canManageTemplate(req.user!, row)) {
      res.status(403).json({ error: 'Insufficient permissions to delete this template' });
      return;
    }
    const usage = getTemplateUsage(db, templateId);
    const boundDefaults = db.get<{ count: number }>(
      'SELECT COUNT(*) as count FROM projects WHERE default_template_id = ?',
      [templateId]
    );
    const detach = req.query.detach === '1' || req.query.detach === 'true';
    if ((usage.questionnaires > 0 || (boundDefaults?.count ?? 0) > 0) && !detach) {
      res.status(409).json({
        error: 'Template is in use. Detach it from projects/questionnaires first or confirm detach.',
        code: 'TEMPLATE_IN_USE',
        usage,
      });
      return;
    }
    const assets = db.all<{ stored_name: string }>(
      'SELECT stored_name FROM template_assets WHERE template_id = ?',
      [templateId]
    );
    db.transaction(() => {
      if (detach) {
        db.run('UPDATE questionnaires SET template_id = NULL WHERE template_id = ?', [templateId]);
        db.run('UPDATE projects SET default_template_id = NULL WHERE default_template_id = ?', [templateId]);
      }
      db.run('DELETE FROM survey_templates WHERE id = ?', [templateId]);
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'TEMPLATE_DELETED',
        entityType: 'SURVEY_TEMPLATE',
        entityId: templateId,
        details: { name: row.name, detached: detach, usage },
      });
    });
    for (const asset of assets) {
      try {
        fs.rmSync(path.join(templatesDir(), asset.stored_name), { force: true });
      } catch {
        // ignore
      }
    }
    res.status(204).send();
  });

  router.get('/templates/:templateId/export', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    const version = getCurrentTemplateVersion(db, row);
    if (!version) {
      res.status(404).json({ error: 'Template version not found' });
      return;
    }
    const assets = db.all<{
      id: string;
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>('SELECT id, original_name, stored_name, mime_type FROM template_assets WHERE template_id = ?', [
      templateId,
    ]);
    const embedded = assets.map((a) => {
      let dataBase64 = '';
      try {
        dataBase64 = fs
          .readFileSync(path.join(templatesDir(), a.stored_name))
          .toString('base64');
      } catch {
        dataBase64 = '';
      }
      return {
        id: a.id,
        originalName: a.original_name,
        mimeType: a.mime_type,
        dataBase64,
      };
    });
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_EXPORTED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: templateId,
      details: { name: row.name },
    });
    res.setHeader('Content-Disposition', `attachment; filename="${row.name.replace(/[^a-z0-9_-]/gi, '_')}.template.json"`);
    res.json({
      format: 'survey-template',
      formatVersion: 1,
      name: row.name,
      description: row.description,
      model: JSON.parse(version.model_json),
      customCss: version.custom_css,
      customJs: version.custom_js,
      assets: embedded,
    });
  });

  router.post('/templates/import', requireAuth, (req: AuthedRequest, res) => {
    if (!isManager(req.user!)) {
      res.status(403).json({ error: 'Only project managers and super admins can import templates' });
      return;
    }
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template import file', details: parsed.error.flatten() });
      return;
    }
    const err = validatePayload(parsed.data.model, parsed.data.customCss, parsed.data.customJs);
    if (err) {
      res.status(422).json({ error: err, code: 'TEMPLATE_INVALID' });
      return;
    }
    ensureTemplatesDir();
    const idMap = new Map<string, string>();
    const createdAssets: Array<{ id: string; originalName: string; mimeType: string; storedName: string; size: number }> = [];
    for (const asset of parsed.data.assets) {
      if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(asset.mimeType)) {
        res.status(422).json({ error: `Unsupported asset type: ${asset.mimeType}` });
        return;
      }
      let buf: Buffer;
      try {
        buf = Buffer.from(asset.dataBase64, 'base64');
      } catch {
        res.status(422).json({ error: 'Invalid asset encoding' });
        return;
      }
      if (buf.length === 0 || buf.length > MAX_ASSET_BYTES) {
        res.status(413).json({ error: 'Template asset is empty or exceeds 4 MB' });
        return;
      }
      const newAssetId = newId();
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
      };
      const storedName = `${newAssetId}.${extMap[asset.mimeType.toLowerCase()] || 'png'}`;
      fs.writeFileSync(path.join(templatesDir(), storedName), buf);
      idMap.set(asset.id, newAssetId);
      createdAssets.push({
        id: newAssetId,
        originalName: asset.originalName,
        mimeType: asset.mimeType,
        storedName,
        size: buf.length,
      });
    }
    let modelJson = JSON.stringify(parsed.data.model);
    for (const [oldId, newAssetId] of idMap) {
      if (oldId.length >= 4) modelJson = modelJson.split(oldId).join(newAssetId);
    }
    const model = JSON.parse(modelJson) as Record<string, unknown>;
    const { template, versionId } = db.transaction(() => {
      const created = createTemplateRecord(db, {
        name: parsed.data.name,
        description: parsed.data.description,
        model,
        customCss: parsed.data.customCss,
        customJs: parsed.data.customJs,
        userId: req.user!.id,
        changeNote: 'Imported template',
      });
      const now = new Date().toISOString();
      for (const asset of createdAssets) {
        db.run(
          `INSERT INTO template_assets (id, template_id, original_name, stored_name, mime_type, size_bytes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [asset.id, created.template.id, asset.originalName, asset.storedName, asset.mimeType, asset.size, req.user!.id, now]
        );
      }
      return created;
    });
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_IMPORTED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: template.id,
      details: { name: template.name, versionId, assets: createdAssets.length },
    });
    res.status(201).json({ template: formatTemplateRow(db, template), versionId });
  });

  router.post('/templates/:templateId/assets', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (!canManageTemplate(req.user!, row)) {
      res.status(403).json({ error: 'Insufficient permissions to upload assets for this template' });
      return;
    }
    const parsed = uploadAssetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid asset payload', details: parsed.error.flatten() });
      return;
    }
    const match = parsed.data.dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/is);
    if (!match) {
      res.status(422).json({ error: 'Only PNG, JPEG, WebP or GIF images are supported' });
      return;
    }
    const mime = match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > MAX_ASSET_BYTES) {
      res.status(413).json({ error: 'Image is empty or exceeds 4 MB' });
      return;
    }
    ensureTemplatesDir();
    const assetId = newId();
    const extMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    };
    const storedName = `${assetId}.${extMap[mime] || 'png'}`;
    fs.writeFileSync(path.join(templatesDir(), storedName), buf);
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO template_assets (id, template_id, original_name, stored_name, mime_type, size_bytes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [assetId, templateId, parsed.data.originalName, storedName, mime, buf.length, req.user!.id, now]
    );
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'TEMPLATE_ASSET_UPLOADED',
      entityType: 'SURVEY_TEMPLATE',
      entityId: templateId,
      details: { assetId, mime, sizeBytes: buf.length },
    });
    res.status(201).json({
      asset: {
        id: assetId,
        originalName: parsed.data.originalName,
        mimeType: mime,
        sizeBytes: buf.length,
        url: `/api/v1/public/template-assets/${assetId}`,
      },
    });
  });

  router.post('/templates/:templateId/apply', requireAuth, (req: AuthedRequest, res) => {
    const templateId = String(req.params.templateId);
    const row = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
    if (!row) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    const parsed = applySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid apply payload' });
      return;
    }
    const projectRole = getUserProjectRole(db, parsed.data.projectId, req.user!);
    if (!canEditProject(projectRole)) {
      res.status(403).json({ error: 'Insufficient permissions for this project' });
      return;
    }
    const now = new Date().toISOString();
    db.transaction(() => {
      db.run('UPDATE projects SET default_template_id = ?, updated_at = ? WHERE id = ?', [
        templateId,
        now,
        parsed.data.projectId,
      ]);
      if (parsed.data.applyToExisting) {
        db.run('UPDATE questionnaires SET template_id = ?, updated_at = ? WHERE project_id = ?', [
          templateId,
          now,
          parsed.data.projectId,
        ]);
      }
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'TEMPLATE_APPLIED_TO_PROJECT',
        entityType: 'SURVEY_TEMPLATE',
        entityId: templateId,
        details: {
          projectId: parsed.data.projectId,
          applyToExisting: parsed.data.applyToExisting,
        },
      });
    });
    res.json({ ok: true, templateId, projectId: parsed.data.projectId });
  });

  router.put('/projects/:projectId/default-template', requireAuth, (req: AuthedRequest, res) => {
    const projectId = String(req.params.projectId);
    if (!canEditProject(getUserProjectRole(db, projectId, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions for this project' });
      return;
    }
    const parsed = questionnaireTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template id' });
      return;
    }
    if (parsed.data.templateId) {
      const exists = db.get<{ id: string }>('SELECT id FROM survey_templates WHERE id = ?', [
        parsed.data.templateId,
      ]);
      if (!exists) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
    }
    const now = new Date().toISOString();
    db.run('UPDATE projects SET default_template_id = ?, updated_at = ? WHERE id = ?', [
      parsed.data.templateId,
      now,
      projectId,
    ]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'PROJECT_DEFAULT_TEMPLATE_UPDATED',
      entityType: 'PROJECT',
      entityId: projectId,
      details: { templateId: parsed.data.templateId },
    });
    res.json({ projectId, defaultTemplateId: parsed.data.templateId });
  });

  router.put('/questionnaires/:questionnaireId/template', requireAuth, (req: AuthedRequest, res) => {
    const questionnaireId = String(req.params.questionnaireId);
    const q = db.get<{ id: string; project_id: string }>(
      'SELECT id, project_id FROM questionnaires WHERE id = ?',
      [questionnaireId]
    );
    if (!q) {
      res.status(404).json({ error: 'Questionnaire not found' });
      return;
    }
    if (!canEditProject(getUserProjectRole(db, q.project_id, req.user!))) {
      res.status(403).json({ error: 'Insufficient permissions for this questionnaire' });
      return;
    }
    const parsed = questionnaireTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid template id' });
      return;
    }
    if (parsed.data.templateId) {
      const exists = db.get<{ id: string }>('SELECT id FROM survey_templates WHERE id = ?', [
        parsed.data.templateId,
      ]);
      if (!exists) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
    }
    const now = new Date().toISOString();
    db.run('UPDATE questionnaires SET template_id = ?, updated_at = ? WHERE id = ?', [
      parsed.data.templateId,
      now,
      questionnaireId,
    ]);
    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'QUESTIONNAIRE_TEMPLATE_UPDATED',
      entityType: 'QUESTIONNAIRE',
      entityId: questionnaireId,
      details: { templateId: parsed.data.templateId },
    });
    res.json({
      templateId: parsed.data.templateId,
      template: buildTemplateSnapshot(db, parsed.data.templateId),
    });
  });

  return router;
}
