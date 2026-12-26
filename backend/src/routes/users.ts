import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import { AuthedRequest, createAuthMiddleware, requireRole } from '../middleware/auth';
import { hashPassword, newId } from '../utils/crypto';
import { recordAuditLog } from '../utils/audit';

const roleEnum = z.enum(['SUPER_ADMIN', 'PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER']);

const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
  password: z.string().min(8).max(128),
  role: roleEnum,
});

const updateUserSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  email: z.string().email().optional(),
  password: z.string().min(8).max(128).optional(),
  role: roleEnum.optional(),
  isActive: z.boolean().optional(),
});

export function createUsersRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth, requireRole('SUPER_ADMIN'));

  router.get('/', (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 10)));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim().toLowerCase();

    const where = search
      ? "WHERE LOWER(email) LIKE ? OR LOWER(name) LIKE ? OR LOWER(role) LIKE ? OR REPLACE(LOWER(role), '_', ' ') LIKE ?"
      : '';
    const params = search
      ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`]
      : [];

    const totalRow = db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM users ${where}`,
      params
    );
    const rows = db.all(
      `SELECT id, email, name, role, is_active, created_at
       FROM users ${where}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        role: r.role,
        isActive: Boolean(r.is_active),
        createdAt: r.created_at,
      })),
      total: totalRow?.count ?? 0,
      page,
      limit,
    });
  });

  router.post('/', (req: AuthedRequest, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user payload', details: parsed.error.flatten() });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const existing = db.get('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
    if (existing) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const id = newId();
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [id, email, parsed.data.name.trim(), hashPassword(parsed.data.password), parsed.data.role, now, now]
    );

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: id,
      details: { email, role: parsed.data.role },
    });

    res.status(201).json({
      id,
      email,
      name: parsed.data.name.trim(),
      role: parsed.data.role,
      isActive: true,
      createdAt: now,
    });
  });

  router.patch('/:id', (req: AuthedRequest, res) => {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload', details: parsed.error.flatten() });
      return;
    }

    const userId = String(req.params.id);
    const existing = db.get<{ id: string; email: string; name: string; role: string; is_active: number }>(
      'SELECT id, email, name, role, is_active FROM users WHERE id = ?',
      [userId]
    );
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const email = parsed.data.email ? parsed.data.email.trim().toLowerCase() : existing.email;
    if (email !== existing.email.toLowerCase()) {
      const conflict = db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', [
        email,
        userId,
      ]);
      if (conflict) {
        res.status(409).json({ error: 'A user with this email already exists' });
        return;
      }
    }

    const name = parsed.data.name?.trim() ?? existing.name;
    const role = parsed.data.role ?? existing.role;
    const isActive =
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active;
    const now = new Date().toISOString();

    if (parsed.data.password) {
      db.run(
        'UPDATE users SET name = ?, email = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ? WHERE id = ?',
        [name, email, role, isActive, hashPassword(parsed.data.password), now, userId]
      );
    } else {
      db.run('UPDATE users SET name = ?, email = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?', [
        name,
        email,
        role,
        isActive,
        now,
        userId,
      ]);
    }

    recordAuditLog(db, {
      actorId: req.user!.id,
      action: 'USER_UPDATED',
      entityType: 'USER',
      entityId: userId,
      details: {
        name,
        email,
        role,
        isActive: Boolean(isActive),
        passwordUpdated: Boolean(parsed.data.password),
      },
    });

    res.json({ id: userId, name, email, role, isActive: Boolean(isActive) });
  });

  router.delete('/:id', requireRole('SUPER_ADMIN'), (req: AuthedRequest, res) => {
    const userId = String(req.params.id);
    if (userId === req.user!.id) {
      res.status(400).json({ error: 'You cannot delete your own account' });
      return;
    }

    const existing = db.get<{ id: string; email: string; name: string; role: string }>(
      'SELECT id, email, name, role FROM users WHERE id = ?',
      [userId]
    );
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const actingAdminId = req.user!.id;
    db.transaction(() => {
      // Preserve all projects, questionnaires, versions, links, templates, functions, and survey data.
      db.run('UPDATE projects SET owner_id = ? WHERE owner_id = ?', [actingAdminId, userId]);
      db.run('UPDATE questionnaires SET created_by = ? WHERE created_by = ?', [actingAdminId, userId]);
      db.run('UPDATE questionnaire_versions SET created_by = ? WHERE created_by = ?', [
        actingAdminId,
        userId,
      ]);
      db.run('UPDATE links SET created_by = ? WHERE created_by = ?', [actingAdminId, userId]);
      db.run('UPDATE export_jobs SET requested_by = ? WHERE requested_by = ?', [
        actingAdminId,
        userId,
      ]);
      db.run('UPDATE survey_templates SET created_by = ? WHERE created_by = ?', [
        actingAdminId,
        userId,
      ]);
      db.run('UPDATE survey_template_versions SET created_by = ? WHERE created_by = ?', [
        actingAdminId,
        userId,
      ]);
      db.run('UPDATE public_functions SET created_by = ? WHERE created_by = ?', [
        actingAdminId,
        userId,
      ]);
      db.run('UPDATE public_function_versions SET created_by = ? WHERE created_by = ?', [
        actingAdminId,
        userId,
      ]);

      recordAuditLog(db, {
        actorId: actingAdminId,
        action: 'USER_DELETED',
        entityType: 'USER',
        entityId: userId,
        details: { email: existing.email, name: existing.name, role: existing.role },
      });

      db.run('DELETE FROM users WHERE id = ?', [userId]);
    });

    res.status(204).send();
  });

  return router;
}
