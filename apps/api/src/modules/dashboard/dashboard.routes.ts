import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { withDbRetry } from '../../db/retry.js';
import { createRequireAuth } from '../../middleware/auth.js';
import { getDashboardStats } from './dashboard.service.js';

export function createDashboardRouter(prisma: PrismaClient, jwtSecret: string) {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  router.use(requireAuth);

  router.get('/', async (req, res, next) => {
    try {
      const stats = await withDbRetry(() => getDashboardStats(prisma, req.user!));
      res.json(stats);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
