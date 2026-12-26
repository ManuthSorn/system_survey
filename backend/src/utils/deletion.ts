import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { AppDatabase } from '../db/database';

/**
 * Deletes a questionnaire and all dependent rows (answers, responses, versions,
 * questions, links, views, exports, uploaded file records) in FK-safe order.
 * Must be called inside a transaction.
 */
export function deleteQuestionnaireCascade(db: AppDatabase, questionnaireId: string): void {
  db.run(
    `DELETE FROM answers
     WHERE response_id IN (SELECT id FROM responses WHERE questionnaire_id = ?)
        OR question_id IN (
          SELECT q.id FROM questions q
          JOIN questionnaire_versions v ON v.id = q.version_id
          WHERE v.questionnaire_id = ?
        )`,
    [questionnaireId, questionnaireId]
  );
  db.run('DELETE FROM responses WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM export_jobs WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM survey_views WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM uploaded_files WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM option_images WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM analysis_tables WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM links WHERE questionnaire_id = ?', [questionnaireId]);
  db.run(
    'DELETE FROM questions WHERE version_id IN (SELECT id FROM questionnaire_versions WHERE questionnaire_id = ?)',
    [questionnaireId]
  );
  db.run('DELETE FROM questionnaire_versions WHERE questionnaire_id = ?', [questionnaireId]);
  db.run('DELETE FROM questionnaires WHERE id = ?', [questionnaireId]);
}

/**
 * Removes any uploaded media files stored on disk for a deleted questionnaire.
 */
export function cleanupQuestionnaireUploads(questionnaireId: string): void {
  const dir = path.join(config.uploadsDir, questionnaireId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
