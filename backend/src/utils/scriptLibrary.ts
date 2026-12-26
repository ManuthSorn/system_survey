import { AppDatabase } from '../db/database';
import { ScriptLibraryContext } from '../types/survey';

/**
 * Loads all active global Public Functions and the project's Private Functions
 * (advanced_script) for execution in scripts. Private functions override Public
 * functions of the same name when evaluated in the runtime.
 */
export function loadScriptLibrary(db: AppDatabase, projectId?: string | null): ScriptLibraryContext {
  const pubRows = db.all<{
    name: string;
    params_json: string;
    code: string;
    is_active: number;
  }>('SELECT name, params_json, code, is_active FROM public_functions WHERE is_active = 1 ORDER BY name ASC');

  const publicFunctions = pubRows.map((r) => {
    let params: string[] = [];
    try {
      const parsed = JSON.parse(r.params_json || '[]');
      if (Array.isArray(parsed)) params = parsed.map(String);
    } catch {
      params = [];
    }
    return {
      name: r.name,
      params,
      code: r.code,
      isActive: Boolean(r.is_active),
    };
  });

  let privateScript: string | null = null;
  if (projectId) {
    const proj = db.get<{ advanced_script?: string }>('SELECT advanced_script FROM projects WHERE id = ?', [
      projectId,
    ]);
    privateScript = proj?.advanced_script ?? null;
  }

  return { publicFunctions, privateScript };
}
