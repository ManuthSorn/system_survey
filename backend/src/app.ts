import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { AppDatabase } from './db/database';
import { createAuthRouter } from './routes/auth';
import { createFunctionsRouter } from './routes/functions';
import { createProjectsRouter } from './routes/projects';
import { createPublicSurveyRouter } from './routes/publicSurvey';
import { createQuestionnairesRouter } from './routes/questionnaires';
import { createResponsesRouter } from './routes/responses';
import { createUsersRouter } from './routes/users';
import { createDataCleaningRouter } from './routes/dataCleaning';
import { createTemplatesRouter } from './routes/templates';

export function createApp(db: AppDatabase) {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/v1/health', (_req, res) => {
    const check = db.get<{ ok: number }>('SELECT 1 as ok');
    res.json({ status: 'ok', database: check?.ok === 1 ? 'ready' : 'error' });
  });

  app.use('/api/v1/public', createPublicSurveyRouter(db));
  app.use('/api/v1', createTemplatesRouter(db));
  app.use('/api/v1/auth', createAuthRouter(db));
  app.use('/api/v1/users', createUsersRouter(db));
  app.use('/api/v1/public-functions', createFunctionsRouter(db));
  app.use('/api/v1/projects', createProjectsRouter(db));
  app.use('/api/v1', createQuestionnairesRouter(db));
  app.use('/api/v1', createResponsesRouter(db));
  app.use('/api/v1', createDataCleaningRouter(db));

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
