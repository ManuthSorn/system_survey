import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const projectRoot = path.resolve(__dirname, '../..');

export const config = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'dev-system-survey-secret-change-in-prod',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  dbPath: process.env.DB_PATH || path.join(projectRoot, 'data', 'survey.db'),
  uploadsDir: process.env.UPLOADS_DIR || path.join(projectRoot, 'data', 'uploads'),
  migrationsDir: path.join(projectRoot, 'migrations', 'sqlite'),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000,http://127.0.0.1:3000',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
};
