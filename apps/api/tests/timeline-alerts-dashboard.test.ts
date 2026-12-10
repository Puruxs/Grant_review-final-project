import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

function addDaysIso(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

describe('Session 6 — Immutable Timeline, Overdue Alerts & Dashboard', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let poToken: string;
  let revToken: string;
  let revId: number;
  let appId: number;
  let assignmentId: number;
  const today = new Date().toISOString().slice(0, 10);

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
        name: 'Julian Mercer',
        email: 'julian@reviewers.org',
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
        .send({ email: 'julian@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;

    const created = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        applicantOrganization: 'Beacon Mutual Aid',
        contactEmail: 'ops@beacon.org',
        fundingRound: 'Winter 2026 Community',
        amountRequested: '36000.75',
        submissionDate: today,
        ownerId: po.id,
      });
    appId = created.body.application.id;

    const assigned = await request(app)
      .post(`/api/applications/${appId}/assignments`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ reviewerId: revId, dueDate: addDaysIso(today, -3) });
    assignmentId = assigned.body.assignments[0].id;
  });

  afterAll(async () => {
    await db.close();
  });

  it('enforces append-only timeline immutability via API and PostgreSQL triggers', async () => {
    const commentRes = await request(app)
      .post(`/api/applications/${appId}/comments`)
      .set('Authorization', `Bearer ${revToken}`)
      .send({ comment: 'Checking utility bills in budget attachment.' });
    expect(commentRes.status).toBe(201);
    const lastEvent = commentRes.body.timeline.at(-1);
    expect(lastEvent.eventType).toBe('comment');

    await expect(
      db.prisma.$executeRaw`UPDATE application_events SET summary = 'tampered' WHERE id = ${lastEvent.id}`
    ).rejects.toThrow(/append-only/i);

    await expect(
      db.prisma.$executeRaw`DELETE FROM application_events WHERE id = ${lastEvent.id}`
    ).rejects.toThrow(/append-only/i);
  });

  it('tracks overdue alerts, dismisses them, and restores them if due date changes and passes again', async () => {
    const revAlerts = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${revToken}`);
    expect(revAlerts.status).toBe(403);

    const before = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${poToken}`);
    expect(before.status).toBe(200);
    expect(before.body.activeCount).toBe(1);
    expect(before.body.items[0].assignmentId).toBe(assignmentId);

    // Dismiss alert
    const dismissed = await request(app)
      .post(`/api/alerts/${assignmentId}/dismiss`)
      .set('Authorization', `Bearer ${poToken}`);
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.activeCount).toBe(0);

    // Change due date to future -> still 0 active alerts
    await request(app)
      .patch(`/api/applications/${appId}/assignments/${assignmentId}`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ dueDate: addDaysIso(today, 4) });

    const futureAlerts = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${poToken}`);
    expect(futureAlerts.body.activeCount).toBe(0);

    // Due date passes again (another past date) -> alert returns!
    await request(app)
      .patch(`/api/applications/${appId}/assignments/${assignmentId}`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ dueDate: addDaysIso(today, -1) });

    const returned = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${poToken}`);
    expect(returned.body.activeCount).toBe(1);
    expect(returned.body.items[0].assignmentId).toBe(assignmentId);
  });

  it('computes accurate dashboard headlines, breakdowns, and 8-week chart buckets', async () => {
    const dash = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${poToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.headlines.openApplications).toBe(1);
    expect(dash.body.headlines.overdueApplications).toBe(1);
    expect(dash.body.headlines.amountRequestedThisMonth).toBe('36000.75');
    expect(dash.body.byStatus).toHaveLength(4);
    expect(dash.body.byRound).toHaveLength(1);
    expect(dash.body.decidedPerWeek).toHaveLength(8);
  });
});
