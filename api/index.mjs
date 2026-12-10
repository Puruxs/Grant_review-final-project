import { createApp } from '../apps/api/dist/app.js';
import { loadEnv } from '../apps/api/dist/config/env.js';
import { createDatabaseContext } from '../apps/api/dist/db/database.js';
import { seedIfEmpty } from '../apps/api/dist/db/seed.js';

let appPromise = null;

async function getExpressApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const env = loadEnv();
      if (!env.DATABASE_URL || !env.DATABASE_URL.trim()) {
        throw new Error(
          'DATABASE_URL environment variable is required in production. Connect your Supabase Postgres connection string in Vercel Project Settings.'
        );
      }

      const db = await createDatabaseContext({ databaseUrl: env.DATABASE_URL });
      await seedIfEmpty(db.prisma);

      const webOrigin =
        env.WEB_ORIGIN ||
        (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173');

      return createApp({
        prisma: db.prisma,
        jwtSecret: env.JWT_SECRET,
        webOrigin,
        isProd: true,
        webDistPath: null,
      });
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getExpressApp();
    return app(req, res);
  } catch (err) {
    console.error('Serverless API initialization error:', err);
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Service unavailable.',
    });
  }
}
