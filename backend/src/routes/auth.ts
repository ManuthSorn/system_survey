import { Router } from 'express';
import { z } from 'zod';
import { AppDatabase } from '../db/database';
import { AuthedRequest, createAuthMiddleware } from '../middleware/auth';
import { Role } from '../types/survey';
import { signAuthToken, verifyPassword } from '../utils/crypto';
import { recordAuditLog } from '../utils/audit';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  is_active: number;
}

export function createAuthRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const row = db.get<UserRow>('SELECT * FROM users WHERE LOWER(email) = ?', [email]);

    if (!row || !row.is_active || !verifyPassword(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      isActive: Boolean(row.is_active),
    };

    const token = signAuthToken(user);
    recordAuditLog(db, {
      actorId: user.id,
      action: 'AUTH_LOGIN',
      entityType: 'USER',
      entityId: user.id,
    });

    res.json({ token, user });
  });

  router.get('/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
