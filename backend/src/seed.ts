import { config } from './config';
import { AppDatabase, createDatabase } from './db/database';
import { syncQuestionsForDraftVersion } from './routes/questionnaires';
import { QuestionnaireDefinition } from './types/survey';
import { recordAuditLog } from './utils/audit';
import { hashPassword, newId } from './utils/crypto';

export function seedDatabase(db: AppDatabase): { slug: string } {
  const existingAdmin = db.get<{ id: string }>(
    "SELECT id FROM users WHERE email = 'admin@surveysystem.local'"
  );
  if (existingAdmin) {
    const existingLink = db.get<{ slug: string }>('SELECT slug FROM links LIMIT 1');
    return { slug: existingLink?.slug || 'demo-feedback' };
  }

  const now = new Date().toISOString();
  const adminId = newId();
  const pmId = newId();
  const viewerId = newId();
  const projectId = newId();
  const questionnaireId = newId();
  const versionId = newId();
  const linkId = newId();
  const slug = 'demo-feedback';

  const definition: QuestionnaireDefinition = {
    sections: [
      {
        id: 'sec_intro',
        title: 'Customer Profile',
        description: 'Tell us a bit about how you use our platform.',
        questions: [
          {
            stableId: 'q_intro_note',
            code: 'N1',
            type: 'NOTE',
            label: 'Welcome! This survey takes about 2 minutes to complete.',
            helpText: 'All responses are confidential and help us improve our service.',
            required: false,
          },
          {
            stableId: 'q_role',
            code: 'Q1',
            type: 'SINGLE_CHOICE',
            label: 'Which best describes your role?',
            required: true,
            allowOther: true,
            randomizeOptions: false,
            options: [
              { id: 'opt_ops', label: 'Field Operations', code: 1 },
              { id: 'opt_research', label: 'Research & Analytics', code: 2 },
              { id: 'opt_mgmt', label: 'Management', code: 3 },
            ],
          },
          {
            stableId: 'q_team_size',
            code: 'Q2',
            type: 'NUMBER',
            label: 'How many team members collect data in your organization?',
            required: true,
            validation: { min: 1, max: 10000 },
          },
        ],
      },
      {
        id: 'sec_feedback',
        title: 'Experience & Feedback',
        description: 'Rate your satisfaction with our product and support.',
        questions: [
          {
            stableId: 'q_satisfaction',
            code: 'Q3',
            type: 'RATING',
            label: 'Overall satisfaction (1 = Very Poor, 5 = Excellent)',
            required: true,
            validation: { min: 1, max: 5 },
          },
          {
            stableId: 'q_recommend',
            code: 'Q4',
            type: 'YES_NO',
            label: 'Would you recommend our platform to a colleague?',
            required: true,
          },
          {
            stableId: 'q_improve_reason',
            code: 'Q5',
            type: 'LONG_TEXT',
            label: 'What prevented you from recommending us?',
            helpText: 'Shown only if Q4 is No.',
            required: true,
            condition: {
              questionStableId: 'q_recommend',
              operator: 'equals',
              value: 'NO',
            },
          },
          {
            stableId: 'q_channels',
            code: 'Q6',
            type: 'MULTIPLE_CHOICE',
            label: 'Which features do you use most?',
            required: false,
            options: [
              { id: 'feat_builder', label: 'Questionnaire Builder', code: 1 },
              { id: 'feat_links', label: 'Web Links & QR Codes', code: 2 },
              { id: 'feat_export', label: 'Data Review & Export', code: 3 },
            ],
          },
        ],
      },
    ],
  };

  db.transaction(() => {
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [adminId, 'admin@surveysystem.local', 'System Admin', hashPassword('Admin@12345'), 'SUPER_ADMIN', now, now]
    );
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [pmId, 'pm@surveysystem.local', 'Alex Manager', hashPassword('Manager@12345'), 'PROJECT_MANAGER', now, now]
    );
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [viewerId, 'viewer@surveysystem.local', 'Sam Analyst', hashPassword('Viewer@12345'), 'VIEWER', now, now]
    );

    db.run(
      `INSERT INTO projects (id, name, description, status, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?)`,
      [
        projectId,
        'Customer Feedback Q4 2026',
        'Quarterly field and web feedback tracking across regional teams.',
        pmId,
        now,
        now,
      ]
    );

    db.run(
      `INSERT INTO project_members (id, project_id, user_id, role, created_at)
       VALUES (?, ?, ?, 'PROJECT_MANAGER', ?)`,
      [newId(), projectId, pmId, now]
    );
    db.run(
      `INSERT INTO project_members (id, project_id, user_id, role, created_at)
       VALUES (?, ?, ?, 'VIEWER', ?)`,
      [newId(), projectId, viewerId, now]
    );

    db.run(
      `INSERT INTO questionnaires (id, project_id, title, description, thank_you_message, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        questionnaireId,
        projectId,
        'Product & Support Experience Survey',
        'Measure adoption, team sizing, and satisfaction.',
        'Thank you for sharing your feedback with our team!',
        pmId,
        now,
        now,
      ]
    );

    db.run(
      `INSERT INTO questionnaire_versions (id, questionnaire_id, version_number, status, change_note, definition_json, created_by, created_at, updated_at, published_at)
       VALUES (?, ?, 1, 'PUBLISHED', 'Initial seeded release', ?, ?, ?, ?, ?)`,
      [versionId, questionnaireId, JSON.stringify(definition), pmId, now, now, now]
    );

    syncQuestionsForDraftVersion(db, versionId, definition);

    db.run(
      `INSERT INTO links (id, questionnaire_id, slug, name, is_active, single_response_per_device, collect_ip, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'Primary Web Link', 1, 0, 0, ?, ?, ?)`,
      [linkId, questionnaireId, slug, pmId, now, now]
    );

    const questionRows = db.all<{ id: string; stable_id: string }>(
      'SELECT id, stable_id FROM questions WHERE version_id = ?',
      [versionId]
    );
    const qMap = new Map(questionRows.map((r) => [r.stable_id, r.id]));

    const resp1 = newId();
    db.run(
      `INSERT INTO responses (id, project_id, questionnaire_id, version_id, link_id, status, is_flagged, started_at, submitted_at, duration_seconds, metadata_json)
       VALUES (?, ?, ?, ?, ?, 'COMPLETED', 0, ?, ?, 64, ?)`,
      [resp1, projectId, questionnaireId, versionId, linkId, now, now, JSON.stringify({ language: 'en', slug })]
    );

    const sampleAnswers = [
      { stableId: 'q_role', val: 'opt_research', text: 'Research & Analytics', num: 2 },
      { stableId: 'q_team_size', val: 14, text: '14', num: 14 },
      { stableId: 'q_satisfaction', val: 5, text: '5', num: 5 },
      { stableId: 'q_recommend', val: 'YES', text: 'YES', num: 1 },
      { stableId: 'q_channels', val: ['feat_builder', 'feat_links'], text: 'Questionnaire Builder; Web Links & QR Codes', num: 2 },
    ];
    for (const a of sampleAnswers) {
      const qid = qMap.get(a.stableId);
      if (!qid) continue;
      db.run(
        `INSERT INTO answers (id, response_id, question_id, question_stable_id, value_json, text_value, numeric_value)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [newId(), resp1, qid, a.stableId, JSON.stringify(a.val), a.text, a.num]
      );
    }

    recordAuditLog(db, {
      actorId: adminId,
      action: 'SYSTEM_SEEDED',
      entityType: 'PROJECT',
      entityId: projectId,
      details: { slug },
    });
  });

  return { slug };
}

if (require.main === module) {
  const db = createDatabase(config.dbPath);
  const { slug } = seedDatabase(db);
  console.log(`Seed complete. Public demo survey slug: /s/${slug}`);
  db.close();
}
