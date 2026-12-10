import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { withDbRetry } from '../../db/retry.js';
import { parsePositiveIntParam } from '../../errors.js';
import { createRequireAuth, requireRole } from '../../middleware/auth.js';
import {
  createApplication,
  getApplicationDetail,
  listApplications,
  listFundingRounds,
  setApplicationArchived,
  updateApplication,
} from './applications.service.js';
import {
  assignReviewer,
  declareConflict,
  removeAssignment,
  updateAssignmentDueDate,
} from '../assignments/assignments.service.js';
import { transitionApplicationStatus } from './lifecycle.service.js';
import { upsertReview } from '../reviews/reviews.service.js';
import { addApplicationComment } from '../events/events.service.js';

export function createApplicationsRouter(prisma: PrismaClient, jwtSecret: string) {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, jwtSecret);
  router.use(requireAuth);

  router.get('/rounds', async (_req, res, next) => {
    try {
      const rounds = await withDbRetry(() => listFundingRounds(prisma));
      res.json({ rounds });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const result = await withDbRetry(() =>
        listApplications(prisma, req.user!, req.query as Record<string, string>)
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireRole('program_officer'), async (req, res, next) => {
    try {
      const detail = await createApplication(prisma, req.user!, req.body);
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await withDbRetry(() => getApplicationDetail(prisma, req.user!, appId));
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireRole('program_officer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await updateApplication(prisma, req.user!, appId, req.body);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/archive', requireRole('program_officer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await setApplicationArchived(prisma, req.user!, appId, true);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/restore', requireRole('program_officer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await setApplicationArchived(prisma, req.user!, appId, false);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/assignments', requireRole('program_officer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await assignReviewer(prisma, req.user!, appId, req.body);
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/:id/assignments/:assignmentId',
    requireRole('program_officer'),
    async (req, res, next) => {
      try {
        const appId = parsePositiveIntParam(req.params.id, 'application id');
        const assignmentId = parsePositiveIntParam(req.params.assignmentId, 'assignment id');
        const detail = await updateAssignmentDueDate(
          prisma,
          req.user!,
          appId,
          assignmentId,
          req.body
        );
        res.json(detail);
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/:id/assignments/:assignmentId',
    requireRole('program_officer'),
    async (req, res, next) => {
      try {
        const appId = parsePositiveIntParam(req.params.id, 'application id');
        const assignmentId = parsePositiveIntParam(req.params.assignmentId, 'assignment id');
        const detail = await removeAssignment(prisma, req.user!, appId, assignmentId);
        res.json(detail);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/:id/conflict', requireRole('reviewer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const result = await declareConflict(prisma, req.user!, appId, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/status', requireRole('program_officer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await transitionApplicationStatus(
        prisma,
        req.user!,
        appId,
        req.body
      );
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id/review', requireRole('reviewer'), async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      const detail = await upsertReview(prisma, req.user!, appId, req.body);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/comments', async (req, res, next) => {
    try {
      const appId = parsePositiveIntParam(req.params.id, 'application id');
      await addApplicationComment(prisma, req.user!, appId, req.body);
      const detail = await getApplicationDetail(prisma, req.user!, appId);
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
