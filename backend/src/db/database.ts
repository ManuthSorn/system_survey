import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { config } from '../config';

export interface AppDatabase {
  raw: DatabaseSync;
  get<T = Record<string, unknown>>(sql: string, params?: SQLInputValue[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, params?: SQLInputValue[]): T[];
  run(sql: string, params?: SQLInputValue[]): { changes: number; lastInsertRowid: number };
  transaction<T>(fn: () => T): T;
  close(): void;
}


function rebuildResponsesForTerminatedStatus(raw: DatabaseSync): void {
  const row = raw
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'responses'")
    .get() as { sql?: string } | undefined;
  const tableSql = row?.sql || '';
  if (!tableSql || tableSql.includes('TERMINATED')) return;

  // SQLite cannot alter CHECK constraints: rebuild the table preserving data and FK names.
  const columns = (raw.prepare('PRAGMA table_info(responses)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  const colList = columns.join(', ');
  raw.exec('PRAGMA foreign_keys = OFF;');
  try {
    raw.exec('BEGIN IMMEDIATE;');
    raw.exec(`
      CREATE TABLE responses_new (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        questionnaire_id TEXT NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL REFERENCES questionnaire_versions(id),
        link_id TEXT REFERENCES links(id) ON DELETE SET NULL,
        status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'PARTIAL', 'TERMINATED')),
        is_flagged INTEGER NOT NULL DEFAULT 0,
        flag_reason TEXT,
        started_at TEXT NOT NULL,
        submitted_at TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        is_test INTEGER NOT NULL DEFAULT 0,
        termination_reason TEXT
      );
      INSERT INTO responses_new (${colList}) SELECT ${colList} FROM responses;
      DROP TABLE responses;
      ALTER TABLE responses_new RENAME TO responses;
      CREATE INDEX IF NOT EXISTS idx_responses_query ON responses(questionnaire_id, version_id, status, submitted_at DESC);
      CREATE INDEX IF NOT EXISTS idx_responses_project ON responses(project_id, submitted_at DESC);
      CREATE INDEX IF NOT EXISTS idx_responses_is_test ON responses(questionnaire_id, is_test);
    `);
    raw.exec('COMMIT;');
  } catch (err) {
    raw.exec('ROLLBACK;');
    throw err;
  } finally {
    raw.exec('PRAGMA foreign_keys = ON;');
  }
}

function rebuildUsersAndMembersForRoles(raw: DatabaseSync): void {
  const usersRow = raw
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql?: string } | undefined;
  const membersRow = raw
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'project_members'")
    .get() as { sql?: string } | undefined;

  const needsUsers = Boolean(usersRow?.sql && !usersRow.sql.includes('SCRIPTER'));
  const needsMembers = Boolean(membersRow?.sql && !membersRow.sql.includes('SCRIPTER'));
  if (!needsUsers && !needsMembers) return;

  raw.exec('PRAGMA foreign_keys = OFF;');
  try {
    raw.exec('BEGIN IMMEDIATE;');
    if (needsUsers) {
      const cols = (raw.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      const colList = cols.join(', ');
      raw.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER')),
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO users_new (${colList}) SELECT ${colList} FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
      `);
    }
    if (needsMembers) {
      const cols = (
        raw.prepare('PRAGMA table_info(project_members)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      const colList = cols.join(', ');
      raw.exec(`
        CREATE TABLE project_members_new (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER')),
          created_at TEXT NOT NULL,
          can_edit_data INTEGER NOT NULL DEFAULT 0,
          UNIQUE (project_id, user_id)
        );
        INSERT INTO project_members_new (${colList}) SELECT ${colList} FROM project_members;
        DROP TABLE project_members;
        ALTER TABLE project_members_new RENAME TO project_members;
        CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
      `);
    }
    raw.exec('COMMIT;');
  } catch (err) {
    raw.exec('ROLLBACK;');
    throw err;
  } finally {
    raw.exec('PRAGMA foreign_keys = ON;');
  }
}

export function createDatabase(dbPath: string = config.dbPath): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');

  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  };

  const migrationFiles = fs
    .readdirSync(config.migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    if (file === '003_quotas_and_modes.sql') {
      ensureColumn('links', 'mode', "TEXT NOT NULL DEFAULT 'PRODUCTION'");
      ensureColumn('links', 'quotas_json', "TEXT NOT NULL DEFAULT '[]'");
      ensureColumn('responses', 'is_test', 'INTEGER NOT NULL DEFAULT 0');
    }
    if (file === '004_functions_and_media.sql') {
      ensureColumn('projects', 'advanced_script', "TEXT NOT NULL DEFAULT ''");
    }
    if (file === '005_update_18122026.sql') {
      ensureColumn('responses', 'termination_reason', 'TEXT');
      ensureColumn('project_members', 'can_edit_data', 'INTEGER NOT NULL DEFAULT 0');
      rebuildResponsesForTerminatedStatus(raw);
    }
    if (file === '006_survey_templates.sql') {
      ensureColumn('projects', 'default_template_id', 'TEXT');
      ensureColumn('questionnaires', 'template_id', 'TEXT');
      ensureColumn('questionnaire_versions', 'template_snapshot_json', 'TEXT');
    }
    if (file === '007_update_25122026.sql') {
      ensureColumn('links', 'quota_config_json', "TEXT NOT NULL DEFAULT '{}'");
    }
    if (file === '008_roles_and_user_management.sql') {
      rebuildUsersAndMembersForRoles(raw);
    }
    const migrationSql = fs.readFileSync(path.join(config.migrationsDir, file), 'utf-8');
    raw.exec(migrationSql);
  }

  let transactionDepth = 0;

  return {
    raw,
    get<T = Record<string, unknown>>(sql: string, params: SQLInputValue[] = []): T | undefined {
      return raw.prepare(sql).get(...params) as T | undefined;
    },
    all<T = Record<string, unknown>>(sql: string, params: SQLInputValue[] = []): T[] {
      return raw.prepare(sql).all(...params) as T[];
    },
    run(sql: string, params: SQLInputValue[] = []) {
      const result = raw.prepare(sql).run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowid: Number(result.lastInsertRowid),
      };
    },
    transaction<T>(fn: () => T): T {
      // Re-entrant transactions use savepoints so nested helpers can share an outer transaction.
      const isNested = transactionDepth > 0;
      const savepoint = `sp_${transactionDepth}`;
      if (isNested) raw.exec(`SAVEPOINT ${savepoint};`);
      else raw.exec('BEGIN IMMEDIATE;');
      transactionDepth += 1;
      try {
        const result = fn();
        transactionDepth -= 1;
        if (isNested) raw.exec(`RELEASE SAVEPOINT ${savepoint};`);
        else raw.exec('COMMIT;');
        return result;
      } catch (err) {
        transactionDepth -= 1;
        if (isNested) {
          raw.exec(`ROLLBACK TO SAVEPOINT ${savepoint};`);
          raw.exec(`RELEASE SAVEPOINT ${savepoint};`);
        } else {
          raw.exec('ROLLBACK;');
        }
        throw err;
      }
    },
    close() {
      raw.close();
    },
  };
}
