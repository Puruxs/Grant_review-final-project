import express, { type Request, type Response, type NextFunction } from 'express';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDatabaseContext } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';

const rootApp = express();
let innerAppPromise: Promise<ReturnType<typeof createApp>> | null = null;

async function getInnerApp() {
  if (!innerAppPromise) {
    innerAppPromise = (async () => {
      const env = loadEnv();
      if (!env.DATABASE_URL || !env.DATABASE_URL.trim()) {
        throw new Error(
          'DATABASE_URL environment variable is required. Set it in Vercel Project Settings.'
        );
      }

      const db = await createDatabaseContext({ databaseUrl: env.DATABASE_URL });
      await seedIfEmpty(db.prisma);

      const webOrigin =
        process.env.WEB_ORIGIN ||
        (process.env.VERCEL_PROJECT_PRODUCTION_URL
          ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
          : process.env.VERCEL_URL
            ? `https://${process.env.VERCEL_URL}`
            : '*');

      return createApp({
        prisma: db.prisma,
        jwtSecret: env.JWT_SECRET,
        webOrigin,
        isProd: true,
        webDistPath: null,
      });
    })().catch((err) => {
      innerAppPromise = null;
      throw err;
    });
  }
  return innerAppPromise;
}

rootApp.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const app = await getInnerApp();
    app(req, res, next);
  } catch (err) {
    console.error('Vercel API initialization error:', err);
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Service unavailable.',
    });
  }
});

export default rootApp;
