import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

describe('Session 5 — Bulk Round Assignment & Completed Reviews CSV Export', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let poToken: string;
  let revAToken: string;
  let revAId: number;
  let revBId: number;
  const roundAppIds: number[] = [];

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
    const revA = await db.prisma.user.create({
      data: {
        name: 'Sofia Alverez',
        email: 'sofia@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    const revB = await db.prisma.user.create({
      data: {
        name: 'David Kim',
        email: 'david@reviewers.org',
        passwordHash: hashPassword('ReviewerPass123!'),
        role: 'reviewer',
      },
    });
    revAId = revA.id;
    revBId = revB.id;

    poToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'elena@foundation.org', password: 'OfficerPass123!' })
    ).body.token;
    revAToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'sofia@reviewers.org', password: 'ReviewerPass123!' })
    ).body.token;

    // Create 3 apps in target round, and 4 pre-existing apps for revB in another round (so revB hits 5 limit on 2nd app of bulk!)
    for (let i = 1; i <= 3; i++) {
      const res = await request(app)
        .post('/api/applications')
        .set('Authorization', `Bearer ${poToken}`)
        .send({
          applicantOrganization: `Bulk Org ${i}`,
          contactEmail: `bulk${i}@org.org`,
          fundingRound: 'Winter 2026 Bulk',
          amountRequested: `${i}0000.00`,
          submissionDate: '2026-12-01',
          ownerId: po.id,
        });
      roundAppIds.push(res.body.application.id);
    }

    for (let i = 1; i <= 4; i++) {
      const other = await request(app)
        .post('/api/applications')
        .set('Authorization', `Bearer ${poToken}`)
        .send({
          applicantOrganization: `Other Org ${i}`,
          contactEmail: `other${i}@org.org`,
          fundingRound: 'Other Round',
          amountRequested: '5000.00',
          submissionDate: '2026-12-01',
          ownerId: po.id,
        });
      await request(app)
        .post(`/api/applications/${other.body.application.id}/assignments`)
        .set('Authorization', `Bearer ${poToken}`)
        .send({ reviewerId: revBId, dueDate: '2026-12-20' });
    }

    // Seed COI for revA on Bulk Org 1
    await db.prisma.conflictOfInterest.create({
      data: {
        applicationId: roundAppIds[0],
        reviewerId: revAId,
        reason: 'Advisory board member',
      },
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it('produces per-pair success/refusal report for bulk assign and exports completed reviews CSV', async () => {
    const revForbidden = await request(app)
      .post('/api/rounds/bulk-assign')
      .set('Authorization', `Bearer ${revAToken}`)
      .send({
        fundingRound: 'Winter 2026 Bulk',
        reviewerIds: [revAId],
        dueDate: '2026-12-25',
      });
    expect(revForbidden.status).toBe(403);

    const bulk = await request(app)
      .post('/api/rounds/bulk-assign')
      .set('Authorization', `Bearer ${poToken}`)
      .send({
        fundingRound: 'Winter 2026 Bulk',
        reviewerIds: [revAId, revBId],
        dueDate: '2026-12-25',
      });
    expect(bulk.status).toBe(200);
    // 3 apps * 2 reviewers = 6 pairs
    // revA: refused on Bulk Org 1 (COI), succeeded on Bulk Org 2 & 3 (2 succeeded)
    // revB: had 4 active -> succeeded on Bulk Org 1 (5th), refused on Bulk Org 2 & 3 (limit of 5)
    expect(bulk.body.succeededCount).toBe(3);
    expect(bulk.body.refusedCount).toBe(3);

    const coiEntry = bulk.body.report.find(
      (r: { applicationId: number; reviewerId: number }) =>
        r.applicationId === roundAppIds[0] && r.reviewerId === revAId
    );
    expect(coiEntry.status).toBe('refused');
    expect(coiEntry.reason).toMatch(/Conflict of interest/i);

    const limitEntry = bulk.body.report.find(
      (r: { applicationId: number; reviewerId: number }) =>
        r.applicationId === roundAppIds[1] && r.reviewerId === revBId
    );
    expect(limitEntry.status).toBe('refused');
    expect(limitEntry.reason).toMatch(/limit of 5/i);

    // Complete 1 review by revA on Bulk Org 2, keep draft on Bulk Org 3
    await request(app)
      .put(`/api/applications/${roundAppIds[1]}/review`)
      .set('Authorization', `Bearer ${revAToken}`)
      .send({
        impactScore: 5,
        feasibilityScore: 4,
        budgetScore: 3,
        comments: 'Excellent community reach.',
        submit: true,
      });
    await request(app)
      .put(`/api/applications/${roundAppIds[2]}/review`)
      .set('Authorization', `Bearer ${revAToken}`)
      .send({
        impactScore: 2,
        feasibilityScore: 2,
        budgetScore: 2,
        comments: 'Draft only should not export.',
        submit: false,
      });

    const csvRes = await request(app)
      .get('/api/rounds/export?fundingRound=' + encodeURIComponent('Winter 2026 Bulk'))
      .set('Authorization', `Bearer ${poToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toMatch(/text\/csv/);
    expect(csvRes.text).toContain('Impact Score,Feasibility Score,Budget Justification Score');
    expect(csvRes.text).toContain('Bulk Org 2');
    expect(csvRes.text).toContain('5,4,3,4.00');
    expect(csvRes.text).not.toContain('Bulk Org 3');
  });
});
