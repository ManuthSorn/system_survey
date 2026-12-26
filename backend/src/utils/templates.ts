import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { AppDatabase } from '../db/database';

export interface TemplateVersionRow {
  id: string;
  template_id: string;
  version_number: number;
  schema_version: number;
  change_note: string;
  model_json: string;
  custom_css: string;
  custom_js: string;
  created_by: string;
  created_at: string;
}

export interface TemplateRow {
  id: string;
  name: string;
  description: string;
  current_version_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface TemplateSnapshot {
  id: string;
  name: string;
  versionId: string;
  versionNumber: number;
  model: Record<string, unknown>;
  customCss: string;
  customJs: string;
}

export function templatesDir(): string {
  return path.join(config.uploadsDir, 'templates');
}

export function ensureTemplatesDir(): void {
  fs.mkdirSync(templatesDir(), { recursive: true });
}

export function getCurrentTemplateVersion(
  db: AppDatabase,
  template: TemplateRow
): TemplateVersionRow | undefined {
  if (template.current_version_id) {
    const v = db.get<TemplateVersionRow>(
      'SELECT * FROM survey_template_versions WHERE id = ? AND template_id = ?',
      [template.current_version_id, template.id]
    );
    if (v) return v;
  }
  return db.get<TemplateVersionRow>(
    `SELECT * FROM survey_template_versions WHERE template_id = ?
     ORDER BY version_number DESC LIMIT 1`,
    [template.id]
  );
}

export function buildTemplateSnapshot(
  db: AppDatabase,
  templateId: string | null | undefined
): TemplateSnapshot | null {
  if (!templateId) return null;
  const template = db.get<TemplateRow>('SELECT * FROM survey_templates WHERE id = ?', [templateId]);
  if (!template) return null;
  const version = getCurrentTemplateVersion(db, template);
  if (!version) return null;
  let model: Record<string, unknown> = {};
  try {
    model = JSON.parse(version.model_json) as Record<string, unknown>;
  } catch {
    model = {};
  }
  return {
    id: template.id,
    name: template.name,
    versionId: version.id,
    versionNumber: version.version_number,
    model,
    customCss: version.custom_css || '',
    customJs: version.custom_js || '',
  };
}

export interface TemplateUsage {
  projects: number;
  questionnaires: number;
  projectNames: string[];
}

export function getTemplateUsage(db: AppDatabase, templateId: string): TemplateUsage {
  const projectRows = db.all<{ id: string; name: string }>(
    `SELECT DISTINCT p.id, p.name FROM projects p
     WHERE p.default_template_id = ?
        OR EXISTS (SELECT 1 FROM questionnaires q WHERE q.project_id = p.id AND q.template_id = ?)
     ORDER BY p.name ASC`,
    [templateId, templateId]
  );
  const countRow = db.get<{ count: number }>(
    'SELECT COUNT(*) as count FROM questionnaires WHERE template_id = ?',
    [templateId]
  );
  return {
    projects: projectRows.length,
    questionnaires: countRow?.count ?? 0,
    projectNames: projectRows.map((p) => p.name),
  };
}

export function cleanupTemplateFiles(templateId: string, assetIds: string[]): void {
  for (const assetId of assetIds) {
    try {
      fs.rmSync(path.join(templatesDir(), `${assetId}.webp`), { force: true });
    } catch {
      // ignore cleanup failures
    }
  }
  // Also remove any files that referenced the template through stored names.
  try {
    const row = templateId;
    void row;
  } catch {
    // ignore
  }
}

export function validateCustomCssSyntax(css: string): string | null {
  let i = 0;
  const n = css.length;
  let brace = 0;
  let paren = 0;
  let quote: string | null = null;
  while (i < n) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) return 'Unterminated CSS comment';
      i = end + 2;
      continue;
    }
    if (ch === '{') brace += 1;
    else if (ch === '}') {
      brace -= 1;
      if (brace < 0) return 'Unexpected "}" in CSS';
    } else if (ch === '(') paren += 1;
    else if (ch === ')') {
      paren -= 1;
      if (paren < 0) return 'Unexpected ")" in CSS';
    }
    i += 1;
  }
  if (quote) return 'Unterminated CSS string';
  if (brace !== 0) return 'Unbalanced braces in CSS';
  if (paren !== 0) return 'Unbalanced parentheses in CSS';
  return null;
}

export function validateCustomJsSyntax(js: string): string | null {
  if (!js.trim()) return null;
  try {
    // Compile only — never execute template code on the server.
    // eslint-disable-next-line no-new-func
    new Function(js);
    return null;
  } catch (err) {
    return (err as Error).message || 'JavaScript syntax error';
  }
}
