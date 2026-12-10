import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { withDbRetry } from '../../db/retry.js';
import { createRequireAuth, requireRole } from '../../middleware/auth.js';
import { bulkAssignRound, exportRoundReviewsCsv } from './rounds.service.js';

export function createRoundsRouter(prisma: PrismaClient, jwtSecret: string) {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  router.use(requireAuth, requireRole('program_officer'));

  router.post('/bulk-assign', async (req, res, next) => {
    try {
      const result = await bulkAssignRound(prisma, req.user!, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/export', async (req, res, next) => {
    try {
      const { csv, filename } = await withDbRetry(() =>
        exportRoundReviewsCsv(prisma, String(req.query.fundingRound || ''))
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
