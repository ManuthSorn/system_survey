import { AppDatabase } from '../db/database';
import { newId } from './crypto';

export interface AuditInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown>;
}

export function recordAuditLog(db: AppDatabase, input: AuditInput): void {
  db.run(
    `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      newId(),
      input.actorId,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.details ?? {}),
      new Date().toISOString(),
    ]
  );
}
