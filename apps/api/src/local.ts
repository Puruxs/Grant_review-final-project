import path from 'node:path';
import { loadEnv } from './config/env.js';
import { createDatabaseContext } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';
import { createApp } from './create-app.js';

const webDistPath = path.resolve(__dirname, '../../web/dist');

async function main() {
  const env = loadEnv();
  const db = await createDatabaseContext({
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.PGLITE_DATA_DIR,
  });
  const seeded = await seedIfEmpty(db.prisma);
  if (seeded) {
    console.log('Initialized empty database with demo seed data.');
  }

  const port = env.PORT || env.API_PORT;
  const app = createApp({
    prisma: db.prisma,
    jwtSecret: env.JWT_SECRET,
    webOrigin: env.WEB_ORIGIN,
    isProd: env.NODE_ENV === 'production',
    webDistPath,
  });

  const server = app.listen(port, () => {
    console.log(`GrantFlow API listening on http://localhost:${port}`);
  });

  const shutdown = async () => {
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
