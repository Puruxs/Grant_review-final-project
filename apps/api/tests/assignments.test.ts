import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

describe('Session 3 — Assignments, 5-Active Cap, Concurrency & Conflicts of Interest', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let poToken: string;
  let revToken: string;
  let revId: number;
  const appIds: number[] = [];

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
    const rev = await db.prisma.user.create({
      data: {
        name: 'Priya Nair',
        email: 'priya@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    revId = rev.id;

    poToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'elena@foundation.org', password: 'OfficerPass123!' })
    ).body.token;
    revToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'priya@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;

    for (let i = 1; i <= 6; i++) {
      const created = await request(app)
        .post('/api/applications')
        .set('Authorization', `Bearer ${poToken}`)
        .send({
          applicantOrganization: `Org ${i}`,
          contactEmail: `org${i}@example.org`,
          fundingRound: 'Winter 2026',
          amountRequested: '10000.00',
          submissionDate: '2026-12-01',
          ownerId: po.id,
        });
      appIds.push(created.body.application.id);
    }
  });

  afterAll(async () => {
    await db.close();
  });

  it('enforces the 5-active-assignment cap even under concurrent requests and allows removal before completion', async () => {
    // Assign first 4 sequentially
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post(`/api/applications/${appIds[i]}/assignments`)
        .set('Authorization', `Bearer ${poToken}`)
        .send({ reviewerId: revId, dueDate: '2026-12-20' });
      expect(res.status).toBe(201);
      expect(res.body.application.status).toBe('Assigned');
    }

    // Fire 5th and 6th concurrently: exactly one must succeed (201) and one must fail (409)
    const [r5, r6] = await Promise.all([
      request(app)
        .post(`/api/applications/${appIds[4]}/assignments`)
        .set('Authorization', `Bearer ${poToken}`)
        .send({ reviewerId: revId, dueDate: '2026-12-20' }),
      request(app)
        .post(`/api/applications/${appIds[5]}/assignments`)
        .set('Authorization', `Bearer ${poToken}`)
        .send({ reviewerId: revId, dueDate: '2026-12-20' }),
    ]);
    const statuses = [r5.status, r6.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    // Reviewer can see their 5 assigned apps
    const revList = await request(app)
      .get('/api/applications')
      .set('Authorization', `Bearer ${revToken}`);
    expect(revList.status).toBe(200);
    expect(revList.body.total).toBe(5);

    // Update due date on first assignment & remove it -> frees a slot
    const detail = await request(app)
      .get(`/api/applications/${appIds[0]}`)
      .set('Authorization', `Bearer ${poToken}`);
    const assignId = detail.body.assignments[0].id;

    const updatedDue = await request(app)
      .patch(`/api/applications/${appIds[0]}/assignments/${assignId}`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ dueDate: '2026-12-28' });
    expect(updatedDue.status).toBe(200);
    expect(updatedDue.body.assignments[0].dueDate).toBe('2026-12-28');

    const removed = await request(app)
      .delete(`/api/applications/${appIds[0]}/assignments/${assignId}`)
      .set('Authorization', `Bearer ${poToken}`);
    expect(removed.status).toBe(200);
    expect(removed.body.assignments.length).toBe(0);
  });

  it('allows assigned reviewer to declare COI, unassigns them, and blocks future assignments', async () => {
    const coi = await request(app)
      .post(`/api/applications/${appIds[1]}/conflict`)
      .set('Authorization', `Bearer ${revToken}`)
      .send({ reason: 'Board treasurer for Org 2' });
    expect(coi.status).toBe(201);

    // Reviewer can no longer open that application
    const viewAfterCoi = await request(app)
      .get(`/api/applications/${appIds[1]}`)
      .set('Authorization', `Bearer ${revToken}`);
    expect(viewAfterCoi.status).toBe(403);

    // Officer cannot re-assign Priya to Org 2
    const reassign = await request(app)
      .post(`/api/applications/${appIds[1]}/assignments`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ reviewerId: revId, dueDate: '2026-12-25' });
    expect(reassign.status).toBe(409);
    expect(reassign.body.error).toMatch(/Conflict of interest/i);
  });
});
