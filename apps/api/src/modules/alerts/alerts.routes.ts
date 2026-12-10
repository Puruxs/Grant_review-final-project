import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { withDbRetry } from '../../db/retry.js';
import { parsePositiveIntParam } from '../../errors.js';
import { createRequireAuth, requireRole } from '../../middleware/auth.js';
import { dismissOverdueAlert, getOverdueAlerts } from './alerts.service.js';

export function createAlertsRouter(prisma: PrismaClient, jwtSecret: string) {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  router.use(requireAuth, requireRole('program_officer'));

  router.get('/', async (req, res, next) => {
    try {
      const includeDismissed = req.query.includeDismissed === 'true';
      const result = await withDbRetry(() => getOverdueAlerts(prisma, { includeDismissed }));
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:assignmentId/dismiss', async (req, res, next) => {
    try {
      const assignmentId = parsePositiveIntParam(req.params.assignmentId, 'assignment id');
      const result = await dismissOverdueAlert(prisma, req.user!, assignmentId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
