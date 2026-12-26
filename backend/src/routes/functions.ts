import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import { AuthedRequest, createAuthMiddleware, requireRole } from '../middleware/auth';
import { recordAuditLog } from '../utils/audit';
import { newId } from '../utils/crypto';
import { loadScriptLibrary } from '../utils/scriptLibrary';
import { runScriptTest, validateScriptSyntax } from '../utils/surveyScript';

const RESERVED_NAMES = new Set([
  'if',
  'else',
  'for',
  'foreach',
  'while',
  'loop',
  'try',
  'catch',
  'finally',
  'throw',
  'function',
  'return',
  'let',
  'var',
  'const',
  'true',
  'false',
  'null',
  'undefined',
  'and',
  'or',
  'not',
  'in',
  'of',
  'contains',
  'break',
  'continue',
  'new',
]);

const functionNameSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Function name must be a valid identifier')
  .refine((v) => !RESERVED_NAMES.has(v.toLowerCase()), 'Function name cannot be a reserved keyword');

const createFunctionSchema = z.object({
  name: functionNameSchema,
  params: z.array(z.string().trim().min(1).max(60)).optional().default([]),
  description: z.string().max(1000).optional().default(''),
  code: z.string().min(1).max(50000),
  isActive: z.boolean().optional().default(true),
  changeNote: z.string().max(500).optional().default('Initial version'),
});

const updateFunctionSchema = z.object({
  name: functionNameSchema.optional(),
  params: z.array(z.string().trim().min(1).max(60)).optional(),
  description: z.string().max(1000).optional(),
  code: z.string().min(1).max(50000).optional(),
  isActive: z.boolean().optional(),
  changeNote: z.string().max(500).optional().default('Updated function'),
});

const testFunctionSchema = z.object({
  name: z.string().optional(),
  params: z.array(z.string()).optional().default([]),
  code: z.string().max(50000),
  args: z.array(z.unknown()).optional().default([]),
  testExpression: z.string().max(5000).optional(),
  answers: z.record(z.unknown()).optional().default({}),
  projectId: z.string().optional(),
});

function formatFunctionRow(r: Record<string, unknown>) {
  let params: string[] = [];
  try {
    const parsed = JSON.parse(String(r.params_json || '[]'));
    if (Array.isArray(parsed)) params = parsed.map(String);
  } catch {
    params = [];
  }
  return {
    id: String(r.id),
    name: String(r.name),
    params,
    description: String(r.description || ''),
    code: String(r.code || ''),
    currentVersion: Number(r.current_version || 1),
    isActive: Boolean(r.is_active),
    createdBy: String(r.created_by),
    createdByName: r.created_by_name ? String(r.created_by_name) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function createFunctionsRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  // List all global public functions
  router.get('/', (_req: AuthedRequest, res) => {
    const rows = db.all(
      `SELECT pf.*, u.name as created_by_name
       FROM public_functions pf
       LEFT JOIN users u ON u.id = pf.created_by
       ORDER BY pf.name ASC`
    );
    res.json({ items: rows.map(formatFunctionRow) });
  });

  // Get single public function + version history
  router.get('/:id', (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const row = db.get<Record<string, unknown>>(
      `SELECT pf.*, u.name as created_by_name
       FROM public_functions pf
       LEFT JOIN users u ON u.id = pf.created_by
       WHERE pf.id = ?`,
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'Public function not found' });
      return;
    }

    const versions = db.all(
      `SELECT v.*, u.name as created_by_name
       FROM public_function_versions v
       LEFT JOIN users u ON u.id = v.created_by
       WHERE v.function_id = ?
       ORDER BY v.version_number DESC`,
      [id]
    );

    res.json({
      func: formatFunctionRow(row),
      versions: versions.map((v) => ({
        id: String(v.id),
        versionNumber: Number(v.version_number),
        params: JSON.parse(String(v.params_json || '[]')),
        description: String(v.description || ''),
        code: String(v.code || ''),
        changeNote: String(v.change_note || ''),
        createdByName: v.created_by_name ? String(v.created_by_name) : undefined,
        createdAt: String(v.created_at),
      })),
    });
  });

  // Test a public function (without necessarily saving)
  router.post('/test', (req: AuthedRequest, res) => {
    const parsed = testFunctionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid test payload', details: parsed.error.flatten() });
      return;
    }

    const syntax = validateScriptSyntax(parsed.data.code);
    if (!syntax.valid) {
      res.json({ ok: false, error: syntax.error, durationMs: 0 });
      return;
    }

    const library = loadScriptLibrary(db, parsed.data.projectId || null);
    const result = runScriptTest({
      script: parsed.data.code,
      functionName: parsed.data.name,
      functionParams: parsed.data.params,
      args: parsed.data.args,
      testExpression: parsed.data.testExpression,
      answers: parsed.data.answers,
      library,
    });

    res.json(result);
  });

  // Create a public function
  router.post('/', requireRole('SUPER_ADMIN', 'PROJECT_MANAGER'), (req: AuthedRequest, res) => {
    const parsed = createFunctionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid function payload', details: parsed.error.flatten() });
      return;
    }

    const syntax = validateScriptSyntax(parsed.data.code);
    if (!syntax.valid) {
      res.status(400).json({ error: `Syntax error: ${syntax.error}` });
      return;
    }

    const existing = db.get<{ id: string }>(
      'SELECT id FROM public_functions WHERE LOWER(name) = LOWER(?)',
      [parsed.data.name]
    );
    if (existing) {
      res.status(409).json({ error: `A public function named "${parsed.data.name}" already exists` });
      return;
    }

    const id = newId();
    const versionId = newId();
    const now = new Date().toISOString();
    const paramsJson = JSON.stringify(parsed.data.params);

    db.transaction(() => {
      db.run(
        `INSERT INTO public_functions (id, name, params_json, description, code, current_version, is_active, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [
          id,
          parsed.data.name,
          paramsJson,
          parsed.data.description,
          parsed.data.code,
          parsed.data.isActive ? 1 : 0,
          req.user!.id,
          now,
          now,
        ]
      );

      db.run(
        `INSERT INTO public_function_versions (id, function_id, version_number, params_json, description, code, change_note, created_by, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`,
        [
          versionId,
          id,
          paramsJson,
          parsed.data.description,
          parsed.data.code,
          parsed.data.changeNote || 'Initial version',
          req.user!.id,
          now,
        ]
      );

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'PUBLIC_FUNCTION_CREATED',
        entityType: 'PUBLIC_FUNCTION',
        entityId: id,
        details: { name: parsed.data.name },
      });
    });

    const created = db.get<Record<string, unknown>>(
      `SELECT pf.*, u.name as created_by_name
       FROM public_functions pf LEFT JOIN users u ON u.id = pf.created_by
       WHERE pf.id = ?`,
      [id]
    );
    res.status(201).json({ func: formatFunctionRow(created!) });
  });

  // Update a public function (creates a new version)
  router.patch('/:id', requireRole('SUPER_ADMIN', 'PROJECT_MANAGER'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.get<Record<string, unknown>>('SELECT * FROM public_functions WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Public function not found' });
      return;
    }

    const parsed = updateFunctionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid function update payload', details: parsed.error.flatten() });
      return;
    }

    const nextCode = parsed.data.code ?? String(existing.code);
    const syntax = validateScriptSyntax(nextCode);
    if (!syntax.valid) {
      res.status(400).json({ error: `Syntax error: ${syntax.error}` });
      return;
    }

    const nextName = parsed.data.name ?? String(existing.name);
    if (nextName.toLowerCase() !== String(existing.name).toLowerCase()) {
      const dup = db.get<{ id: string }>(
        'SELECT id FROM public_functions WHERE LOWER(name) = LOWER(?) AND id != ?',
        [nextName, id]
      );
      if (dup) {
        res.status(409).json({ error: `A public function named "${nextName}" already exists` });
        return;
      }
    }

    const nextParamsJson =
      parsed.data.params !== undefined ? JSON.stringify(parsed.data.params) : String(existing.params_json);
    const nextDesc =
      parsed.data.description !== undefined ? parsed.data.description : String(existing.description);
    const nextActive =
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : Number(existing.is_active);
    const nextVersion = Number(existing.current_version || 1) + 1;
    const now = new Date().toISOString();

    db.transaction(() => {
      db.run(
        `UPDATE public_functions
         SET name = ?, params_json = ?, description = ?, code = ?, current_version = ?, is_active = ?, updated_at = ?
         WHERE id = ?`,
        [nextName, nextParamsJson, nextDesc, nextCode, nextVersion, nextActive, now, id]
      );

      db.run(
        `INSERT INTO public_function_versions (id, function_id, version_number, params_json, description, code, change_note, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          id,
          nextVersion,
          nextParamsJson,
          nextDesc,
          nextCode,
          parsed.data.changeNote || `v${nextVersion}`,
          req.user!.id,
          now,
        ]
      );

      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'PUBLIC_FUNCTION_UPDATED',
        entityType: 'PUBLIC_FUNCTION',
        entityId: id,
        details: { name: nextName, version: nextVersion },
      });
    });

    const updated = db.get<Record<string, unknown>>(
      `SELECT pf.*, u.name as created_by_name
       FROM public_functions pf LEFT JOIN users u ON u.id = pf.created_by
       WHERE pf.id = ?`,
      [id]
    );
    res.json({ func: formatFunctionRow(updated!) });
  });

  // Restore a previous version of a public function
  router.post(
    '/:id/restore/:versionId',
    requireRole('SUPER_ADMIN', 'PROJECT_MANAGER'),
    (req: AuthedRequest, res) => {
      const id = String(req.params.id);
      const versionId = String(req.params.versionId);

      const existing = db.get<Record<string, unknown>>('SELECT * FROM public_functions WHERE id = ?', [id]);
      if (!existing) {
        res.status(404).json({ error: 'Public function not found' });
        return;
      }

      const ver = db.get<Record<string, unknown>>(
        'SELECT * FROM public_function_versions WHERE id = ? AND function_id = ?',
        [versionId, id]
      );
      if (!ver) {
        res.status(404).json({ error: 'Function version not found' });
        return;
      }

      const nextVersion = Number(existing.current_version || 1) + 1;
      const now = new Date().toISOString();

      const paramsJson = String(ver.params_json || '[]');
      const desc = String(ver.description || '');
      const code = String(ver.code || '');

      db.transaction(() => {
        db.run(
          `UPDATE public_functions
           SET params_json = ?, description = ?, code = ?, current_version = ?, updated_at = ?
           WHERE id = ?`,
          [paramsJson, desc, code, nextVersion, now, id]
        );

        db.run(
          `INSERT INTO public_function_versions (id, function_id, version_number, params_json, description, code, change_note, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(),
            id,
            nextVersion,
            paramsJson,
            desc,
            code,
            `Restored from v${ver.version_number}`,
            req.user!.id,
            now,
          ]
        );

        recordAuditLog(db, {
          actorId: req.user!.id,
          action: 'PUBLIC_FUNCTION_RESTORED',
          entityType: 'PUBLIC_FUNCTION',
          entityId: id,
          details: { restoredFromVersion: ver.version_number, newVersion: nextVersion },
        });
      });

      const updated = db.get<Record<string, unknown>>(
        `SELECT pf.*, u.name as created_by_name
         FROM public_functions pf LEFT JOIN users u ON u.id = pf.created_by
         WHERE pf.id = ?`,
        [id]
      );
      res.json({ func: formatFunctionRow(updated!) });
    }
  );

  // Delete a public function
  router.delete('/:id', requireRole('SUPER_ADMIN', 'PROJECT_MANAGER'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.get<{ id: string; name: string }>(
      'SELECT id, name FROM public_functions WHERE id = ?',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Public function not found' });
      return;
    }

    db.transaction(() => {
      db.run('DELETE FROM public_functions WHERE id = ?', [id]);
      recordAuditLog(db, {
        actorId: req.user!.id,
        action: 'PUBLIC_FUNCTION_DELETED',
        entityType: 'PUBLIC_FUNCTION',
        entityId: id,
        details: { name: existing.name },
      });
    });

    res.status(204).send();
  });

  return router;
}
