import express, { type Request, type Response, type NextFunction } from 'express';
import { createApp } from './create-app.js';
import { loadEnv } from './config/env.js';
import { createDatabaseContext } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';

const rootApp = express();
let innerAppPromise: Promise<express.Express> | null = null;

async function getInnerApp(): Promise<express.Express> {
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
        process.env.WEB_ORIGIN && process.env.WEB_ORIGIN.trim()
          ? process.env.WEB_ORIGIN.trim()
          : process.env.VERCEL_PROJECT_PRODUCTION_URL
            ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
            : process.env.VERCEL_URL
              ? `https://${process.env.VERCEL_URL}`
              : '*';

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

rootApp.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    hasDatabaseUrl: Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim()),
    timestamp: new Date().toISOString(),
  });
});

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

// Ensure CommonJS loaders and Node ESM import() of CJS both receive the Express function directly.
if (typeof module !== 'undefined' && module && 'exports' in module) {
  module.exports = rootApp;
}
