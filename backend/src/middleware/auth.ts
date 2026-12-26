import { NextFunction, Request, Response } from 'express';
import { AppDatabase } from '../db/database';
import { AuthUser, ProjectRole, Role } from '../types/survey';
import { verifyAuthToken } from '../utils/crypto';

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_active: number;
}

export function createAuthMiddleware(db: AppDatabase) {
  return function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing or invalid authorization token' });
      return;
    }

    const token = header.slice(7).trim();
    try {
      const payload = verifyAuthToken(token);
      const row = db.get<UserRow>(
        'SELECT id, email, name, role, is_active FROM users WHERE id = ?',
        [payload.sub]
      );
      if (!row || !row.is_active) {
        res.status(401).json({ error: 'User account is inactive or not found' });
        return;
      }
      req.user = {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        isActive: Boolean(row.is_active),
      };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

export function getUserProjectRole(
  db: AppDatabase,
  projectId: string,
  user: AuthUser
): ProjectRole | 'SUPER_ADMIN' | null {
  if (user.role === 'SUPER_ADMIN') {
    const exists = db.get<{ id: string }>('SELECT id FROM projects WHERE id = ?', [projectId]);
    return exists ? 'SUPER_ADMIN' : null;
  }

  const project = db.get<{ owner_id: string }>('SELECT owner_id FROM projects WHERE id = ?', [
    projectId,
  ]);
  if (!project) return null;
  if (user.role === 'PROJECT_MANAGER') {
    return project.owner_id === user.id ? 'PROJECT_MANAGER' : null;
  }

  const membership = db.get<{ role: ProjectRole }>(
    'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?',
    [projectId, user.id]
  );
  return membership ? membership.role : null;
}

export function canEditProject(role: ProjectRole | 'SUPER_ADMIN' | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'PROJECT_MANAGER';
}

export function canEditQuestionnaire(role: ProjectRole | 'SUPER_ADMIN' | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'PROJECT_MANAGER' || role === 'SCRIPTER';
}

export function canViewResponseData(role: ProjectRole | 'SUPER_ADMIN' | null): boolean {
  return (
    role === 'SUPER_ADMIN' ||
    role === 'PROJECT_MANAGER' ||
    role === 'DATA_CLEANER' ||
    role === 'VIEWER'
  );
}

/**
 * Permission for editing collected response data (data cleaning).
 * SUPER_ADMIN and project managers can always edit; SCRIPTER can never edit or access
 * response data; DATA_CLEANER/VIEWER can edit when granted `can_edit_data`.
 */
export function canEditResponseData(
  db: AppDatabase,
  projectId: string,
  user: AuthUser
): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'PROJECT_MANAGER') {
    return canEditProject(getUserProjectRole(db, projectId, user));
  }
  if (user.role === 'SCRIPTER') return false;
  const membership = db.get<{ role: ProjectRole; can_edit_data: number }>(
    'SELECT role, can_edit_data FROM project_members WHERE project_id = ? AND user_id = ?',
    [projectId, user.id]
  );
  if (!membership || membership.role === 'SCRIPTER') return false;
  return membership.role === 'PROJECT_MANAGER' || Boolean(membership.can_edit_data);
}
