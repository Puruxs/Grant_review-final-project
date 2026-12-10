import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

describe('Session 2 — Applications, Exact Decimals, Archive/Restore & Server Queries', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let poToken: string;
  let revToken: string;
  let poId: number;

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
    poId = po.id;

    await db.prisma.user.create({
      data: {
        name: 'Hannah Okafor',
        email: 'hannah@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });

    const poLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'elena@foundation.org', password: 'OfficerPass123!' });
    poToken = poLogin.body.token;

    const revLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'hannah@reviewers.org', password: 'ReviewerPass123!' });
    revToken = revLogin.body.token;
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects reviewer attempts to create, edit, archive, or view unassigned applications', async () => {
    const createDenied = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${revToken}`)
      .send({
        applicantOrganization: 'Blocked Org',
        contactEmail: 'a@b.org',
        fundingRound: 'Spring 2027',
        amountRequested: '5000.00',
        submissionDate: '2026-12-01',
        ownerId: poId,
      });
    expect(createDenied.status).toBe(403);

    const created = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        applicantOrganization: 'Precision Decimal Collective',
        contactEmail: 'grants@precision.org',
        fundingRound: 'Winter 2026 Community',
        amountRequested: '12345.67',
        submissionDate: '2026-12-05',
        ownerId: poId,
      });
    expect(created.status).toBe(201);
    expect(created.body.application.amountRequested).toBe('12345.67');

    const appId = created.body.application.id;
    const revViewDenied = await request(app)
      .get(`/api/applications/${appId}`)
      .set('Authorization', `Bearer ${revToken}`);
    expect(revViewDenied.status).toBe(403);

    const revArchiveDenied = await request(app)
      .post(`/api/applications/${appId}/archive`)
      .set('Authorization', `Bearer ${revToken}`);
    expect(revArchiveDenied.status).toBe(403);
  });

  it('supports editing, archiving from default views, restoring with intact timeline, and server pagination', async () => {
    const res1 = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        applicantOrganization: 'Alpha Watershed Project',
        contactEmail: 'alpha@water.org',
        fundingRound: 'Climate 2026',
        amountRequested: '89000.25',
        submissionDate: '2026-12-02',
        ownerId: poId,
      });
    expect(res1.status).toBe(201);
    const appId = res1.body.application.id;

    const updated = await request(app)
      .patch(`/api/applications/${appId}`)
      .set('Authorization', `Bearer ${poToken}`)
      .send({ amountRequested: '91000.50' });
    expect(updated.status).toBe(200);
    expect(updated.body.application.amountRequested).toBe('91000.50');

    // Archive hides from default view
    const archived = await request(app)
      .post(`/api/applications/${appId}/archive`)
      .set('Authorization', `Bearer ${poToken}`);
    expect(archived.status).toBe(200);
    expect(archived.body.application.archivedAt).toBeTruthy();

    const defaultSearch = await request(app)
      .get('/api/applications?search=Alpha')
      .set('Authorization', `Bearer ${poToken}`);
    expect(defaultSearch.status).toBe(200);
    expect(defaultSearch.body.total).toBe(0);

    const archivedOnly = await request(app)
      .get('/api/applications?search=Alpha&archived=only')
      .set('Authorization', `Bearer ${poToken}`);
    expect(archivedOnly.body.total).toBe(1);

    // Restore brings it back with intact history
    const restored = await request(app)
      .post(`/api/applications/${appId}/restore`)
      .set('Authorization', `Bearer ${poToken}`);
    expect(restored.status).toBe(200);
    expect(restored.body.application.archivedAt).toBeNull();
    expect(restored.body.timeline.some((e: { eventType: string }) => e.eventType === 'archived')).toBe(true);
    expect(restored.body.timeline.some((e: { eventType: string }) => e.eventType === 'restored')).toBe(true);

    // Server sorting & pagination
    const sorted = await request(app)
      .get('/api/applications?sortBy=amount_requested&sortDir=desc&page=1&pageSize=1')
      .set('Authorization', `Bearer ${poToken}`);
    expect(sorted.status).toBe(200);
    expect(sorted.body.items.length).toBe(1);
    expect(sorted.body.items[0].applicantOrganization).toBe('Alpha Watershed Project');
    expect(sorted.body.total).toBe(2);
  });
});
