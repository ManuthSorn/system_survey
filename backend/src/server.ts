import { createApp } from './app';
import { config } from './config';
import { createDatabase } from './db/database';

const db = createDatabase(config.dbPath);
const app = createApp(db);

app.listen(config.port, () => {
  console.log(`SurveySystem API listening on http://localhost:${config.port}`);
});
