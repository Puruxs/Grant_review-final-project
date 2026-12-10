import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { AppError } from './errors.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createApplicationsRouter } from './modules/applications/applications.routes.js';
import { createRoundsRouter } from './modules/rounds/rounds.routes.js';
import { createAlertsRouter } from './modules/alerts/alerts.routes.js';
import { createDashboardRouter } from './modules/dashboard/dashboard.routes.js';

export interface CreateAppOptions {
  prisma: PrismaClient;
  jwtSecret: string;
  webOrigin: string;
  isProd?: boolean;
  webDistPath?: string | null;
}

export function createApp({
  prisma,
  jwtSecret,
  webOrigin,
  isProd = false,
  webDistPath = null,
}: CreateAppOptions) {
  const app = express();

  app.use(
    cors({
      origin: webOrigin === '*' ? true : webOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', createAuthRouter(prisma, jwtSecret, isProd));
  app.use('/api/applications', createApplicationsRouter(prisma, jwtSecret));
  app.use('/api/rounds', createRoundsRouter(prisma, jwtSecret));
  app.use('/api/alerts', createAlertsRouter(prisma, jwtSecret));
  app.use('/api/dashboard', createDashboardRouter(prisma, jwtSecret));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  if (webDistPath && fs.existsSync(webDistPath)) {
    app.use(express.static(webDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(webDistPath, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
