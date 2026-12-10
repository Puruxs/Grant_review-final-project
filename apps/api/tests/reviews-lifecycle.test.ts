import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

describe('Session 4 — Review Scores, Completion Lock & Status Lifecycle Gate', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let poToken: string;
  let rev1Token: string;
  let rev2Token: string;
  let rev3Token: string;
  let rev1Id: number;
  let rev2Id: number;
  let rev3Id: number;
  let appId: number;

  beforeAll(async () => {
    db = await createDatabaseContext({ inMemory: true });
    app = createApp({
      prisma: db.prisma,
      jwtSecret: 'test-jwt-secret-12345',
      webOrigin: 'http://localhost:5173',
    });

    const po = await db.prisma.user.create({
      data: {
        name: 'Elena Vance',
        email: 'elena@foundation.org',
        passwordHash: hashPassword('OfficerPass123!'),
        role: 'program_officer',
      },
    });
    const r1 = await db.prisma.user.create({
      data: {
        name: 'Reviewer One',
        email: 'r1@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    const r2 = await db.prisma.user.create({
      data: {
        name: 'Reviewer Two',
        email: 'r2@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    const r3 = await db.prisma.user.create({
      data: {
        name: 'Reviewer Three',
        email: 'r3@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    rev1Id = r1.id;
    rev2Id = r2.id;
    rev3Id = r3.id;

    poToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'elena@foundation.org', password: 'OfficerPass123!' })
    ).body.token;
    rev1Token = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'r1@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;
    rev2Token = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'r2@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;
    rev3Token = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'r3@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;

    const created = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        applicantOrganization: 'Community Solar Hub',
        contactEmail: 'solar@hub.org',
        fundingRound: 'Climate 2026',
        amountRequested: '45000.00',
        submissionDate: '2026-12-01',
        ownerId: po.id,
      });
    appId = created.body.application.id;
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects illegal lifecycle transitions, enforces draft/completed review locks, and requires 3 completed reviews for Decided', async () => {
    // Reject Submitted -> Under Review & Submitted -> Decided
    const bad1 = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Under Review' });
    expect(bad1.status).toBe(400);

    const bad2 = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Decided' });
    expect(bad2.status).toBe(400);

    // Assign Reviewer 1 -> moves to Assigned
    const a1 = await request(app)
      .post(`/api/applications/${appId}/assignments`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ reviewerId: rev1Id, dueDate: '2026-12-20' });
    expect(a1.status).toBe(201);
    expect(a1.body.application.status).toBe('Assigned');

    // Reject Assigned -> Decided
    const bad3 = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Decided' });
    expect(bad3.status).toBe(400);

    // Move Assigned -> Under Review
    const underReview = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Under Review' });
    expect(underReview.status).toBe(200);
    expect(underReview.body.application.status).toBe('Under Review');

    // Save draft review, edit it, then complete it
    const draft = await request(app)
      .put(`/api/applications/${appId}/review`)
      .set('Authorization', `Bearer ${rev1Token}`)
      .send({
        impactScore: 3,
        feasibilityScore: 3,
        budgetScore: 4,
        comments: 'WIP draft',
        submit: false,
      });
    expect(draft.status).toBe(200);
    expect(draft.body.myReview.status).toBe('draft');
    expect(draft.body.completedReviews.length).toBe(0);

    const completed = await request(app)
      .put(`/api/applications/${appId}/review`)
      .set('Authorization', `Bearer ${rev1Token}`)
      .send({
        impactScore: 5,
        feasibilityScore: 4,
        budgetScore: 5,
        comments: 'Finalized evaluation.',
        submit: true,
      });
    expect(completed.status).toBe(200);
    expect(completed.body.myReview.status).toBe('completed');
    expect(completed.body.completedReviews.length).toBe(1);

    // Completing review frees active capacity
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rev1Token}`);
    expect(meRes.body.user.activeAssignments).toBe(0);

    // Completed review cannot be edited, nor can assignment be removed/due-date changed
    const editLocked = await request(app)
      .put(`/api/applications/${appId}/review`)
      .set('Authorization', `Bearer ${rev1Token}`)
      .send({
        impactScore: 1,
        feasibilityScore: 1,
        budgetScore: 1,
        comments: 'Attempt overwrite',
        submit: true,
      });
    expect(editLocked.status).toBe(409);

    const r1AssignId = completed.body.assignments[0].id;
    const delLocked = await request(app)
      .delete(`/api/applications/${appId}/assignments/${r1AssignId}`)
      .set('Authorization', `Bearer ${poToken}`);
    expect(delLocked.status).toBe(400);

    const dueLocked = await request(app)
      .patch(`/api/applications/${appId}/assignments/${r1AssignId}`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ dueDate: '2026-12-30' });
    expect(dueLocked.status).toBe(400);

    // Cannot decide with < 3 completed reviews
    const earlyDecide = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Decided', decisionOutcome: 'Approved' });
    expect(earlyDecide.status).toBe(400);
    expect(earlyDecide.body.error).toMatch(/at least 3 completed reviews/i);

    // Assign & complete reviews 2 and 3
    await request(app)
      .post(`/api/applications/${appId}/assignments`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ reviewerId: rev2Id, dueDate: '2026-12-20' });
    await request(app)
      .post(`/api/applications/${appId}/assignments`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ reviewerId: rev3Id, dueDate: '2026-12-20' });

    await request(app)
      .put(`/api/applications/${appId}/review`)
      .set('Authorization', `Bearer ${rev2Token}`)
      .send({ impactScore: 4, feasibilityScore: 5, budgetScore: 4, comments: 'Strong.', submit: true });
    await request(app)
      .put(`/api/applications/${appId}/review`)
      .set('Authorization', `Bearer ${rev3Token}`)
      .send({ impactScore: 5, feasibilityScore: 4, budgetScore: 4, comments: 'Solid.', submit: true });

    const decided = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        status: 'Decided',
        decisionOutcome: 'Approved',
        decisionNotes: 'All 3 reviews positive.',
      });
    expect(decided.status).toBe(200);
    expect(decided.body.application.status).toBe('Decided');
    expect(decided.body.application.decisionOutcome).toBe('Approved');

    // Cannot move backwards from Decided
    const backward = await request(app)
      .post(`/api/applications/${appId}/status`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ status: 'Under Review' });
    expect(backward.status).toBe(400);
  });
});
