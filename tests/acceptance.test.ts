import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../apps/api/src/create-app.js';
import { createDatabaseContext, type DatabaseContext } from '../apps/api/src/db/database.js';
import { seedIfEmpty } from '../apps/api/src/db/seed.js';

describe('Cross-Module Acceptance Suite (Seeded Demo Dataset)', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;
  let elenaToken: string;
  let priyaToken: string;
  let hannahToken: string;

  beforeAll(async () => {
    db = await createDatabaseContext({ inMemory: true });
    const seeded = await seedIfEmpty(db.prisma);
    expect(seeded).toBe(true);

    app = createApp({
      prisma: db.prisma,
      jwtSecret: 'acceptance-secret-key',
      webOrigin: 'http://localhost:5173',
    });

    elenaToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'elena@foundation.org', password: 'GrantOfficer2026!' })
    ).body.token;

    priyaToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'priya@reviewers.org', password: 'Reviewer2026!' })
    ).body.token;

    hannahToken = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'hannah@reviewers.org', password: 'Reviewer2026!' })
    ).body.token;
  });

  afterAll(async () => {
    await db.close();
  });

  it('seeds realistic multi-round portfolio, active limits, ready-for-decision, and overdue alerts', async () => {
    const dash = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.headlines.openApplications).toBe(9);
    expect(dash.body.headlines.overdueApplications).toBe(2);
    expect(dash.body.headlines.readyForDecision).toBe(2);
    expect(Number(dash.body.headlines.amountRequestedThisMonth)).toBeGreaterThan(100000);
    expect(dash.body.decidedPerWeek).toHaveLength(8);

    const priyaMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${priyaToken}`);
    expect(priyaMe.body.user.activeAssignments).toBe(5);

    const alerts = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(alerts.status).toBe(200);
    expect(alerts.body.activeCount).toBe(3);

    // Seeded ready-for-decision app (Eastside Literacy & Tech Lab) can transition to Decided
    const apps = await request(app)
      .get('/api/applications?search=Eastside')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(apps.body.total).toBe(1);
    const eastsideId = apps.body.items[0].id;

    const decideRes = await request(app)
      .post(`/api/applications/${eastsideId}/status`)
      .set('Authorization', `Bearer ${elenaToken}`)
      .send({
        status: 'Decided',
        decisionOutcome: 'Approved',
        decisionNotes: 'Committee sign-off complete.',
      });
    expect(decideRes.status).toBe(200);
    expect(decideRes.body.application.status).toBe('Decided');

    // Archived seeded app is hidden by default and visible with archived=only
    const hiddenArch = await request(app)
      .get('/api/applications?search=Oldtown')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(hiddenArch.body.total).toBe(0);

    const shownArch = await request(app)
      .get('/api/applications?search=Oldtown&archived=only')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(shownArch.body.total).toBe(1);

    // Hannah cannot access unassigned apps
    const lakeshore = (
      await request(app)
        .get('/api/applications?search=Lakeshore')
        .set('Authorization', `Bearer ${elenaToken}`)
    ).body.items[0];
    const hannahForbidden = await request(app)
      .get(`/api/applications/${lakeshore.id}`)
      .set('Authorization', `Bearer ${hannahToken}`);
    expect(hannahForbidden.status).toBe(403);
  });

  it('verifies remaining parameter invariants: completed-review preservation on restore, 6th assignment over time after completion, and all Goal 6 filters', async () => {
    // 1. Goal 2: Archive/restore preserves completed review history
    const archList = await request(app)
      .get('/api/applications?search=Oldtown&archived=only')
      .set('Authorization', `Bearer ${elenaToken}`);
    const oldtownId = archList.body.items[0].id;
    const restored = await request(app)
      .post(`/api/applications/${oldtownId}/restore`)
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(restored.status).toBe(200);
    expect(restored.body.completedReviews).toHaveLength(1);
    expect(restored.body.completedReviews[0].reviewerName).toBe('Hannah Okafor');

    // 2. Goal 5: Priya is at 5/5 -> blocked -> completes 1 review -> 4/5 -> can be assigned 6th app over time
    const lakeshore = (
      await request(app)
        .get('/api/applications?search=Lakeshore')
        .set('Authorization', `Bearer ${elenaToken}`)
    ).body.items[0];
    const priyaUser = (
      await request(app)
        .get('/api/auth/users?role=reviewer')
        .set('Authorization', `Bearer ${elenaToken}`)
    ).body.users.find((u: { email: string }) => u.email === 'priya@reviewers.org');

    const blockedAssign = await request(app)
      .post(`/api/applications/${lakeshore.id}/assignments`)
      .set('Authorization', `Bearer ${elenaToken}`)
      .send({ reviewerId: priyaUser.id, dueDate: '2026-12-28' });
    expect(blockedAssign.status).toBe(409);

    const beacon = (
      await request(app)
        .get('/api/applications?search=Beacon')
        .set('Authorization', `Bearer ${elenaToken}`)
    ).body.items[0];
    const completeReview = await request(app)
      .put(`/api/applications/${beacon.id}/review`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        impactScore: 5,
        feasibilityScore: 4,
        budgetScore: 4,
        comments: 'Verified pantry operations and budget.',
        submit: true,
      });
    expect(completeReview.status).toBe(200);

    const allowedSixth = await request(app)
      .post(`/api/applications/${lakeshore.id}/assignments`)
      .set('Authorization', `Bearer ${elenaToken}`)
      .send({ reviewerId: priyaUser.id, dueDate: '2026-12-28' });
    expect(allowedSixth.status).toBe(201);
    expect(allowedSixth.body.application.status).toBe('Assigned');

    // 3. Goal 6: Search by contact_email + filters (fundingRound, status, ownerId, overdue) + sortBy=status
    const byEmail = await request(app)
      .get('/api/applications?search=' + encodeURIComponent('apply@openstagetheater.org'))
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(byEmail.status).toBe(200);
    expect(byEmail.body.total).toBe(1);
    expect(byEmail.body.items[0].applicantOrganization).toBe('OpenStage Youth Theater Collective');

    const marcus = (
      await request(app)
        .get('/api/auth/users?role=program_officer')
        .set('Authorization', `Bearer ${elenaToken}`)
    ).body.users.find((u: { email: string }) => u.email === 'marcus@foundation.org');

    const combinedFilter = await request(app)
      .get(
        `/api/applications?fundingRound=${encodeURIComponent('Winter 2026 Youth & Education')}&status=Assigned&ownerId=${marcus.id}`
      )
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(combinedFilter.status).toBe(200);
    expect(combinedFilter.body.total).toBe(1);
    expect(combinedFilter.body.items[0].applicantOrganization).toBe('Southport Apprenticeship Foundry');

    const overdueFilter = await request(app)
      .get('/api/applications?overdue=true')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(overdueFilter.status).toBe(200);
    expect(overdueFilter.body.items.every((a: { overdueAssignmentCount: number }) => a.overdueAssignmentCount > 0)).toBe(true);

    const sortByStatusAsc = await request(app)
      .get('/api/applications?sortBy=status&sortDir=asc&pageSize=20')
      .set('Authorization', `Bearer ${elenaToken}`);
    expect(sortByStatusAsc.status).toBe(200);
    expect(sortByStatusAsc.body.items[0].status).toBe('Submitted');
    expect(sortByStatusAsc.body.items.at(-1).status).toBe('Decided');

    // 4. Goal 9: Timeline captures creation, status old->new, assignment, removal, and comments
    const lakeshoreAssignId = allowedSixth.body.assignments[0].id;
    await request(app)
      .delete(`/api/applications/${lakeshore.id}/assignments/${lakeshoreAssignId}`)
      .set('Authorization', `Bearer ${elenaToken}`);
    const afterComment = await request(app)
      .post(`/api/applications/${lakeshore.id}/comments`)
      .set('Authorization', `Bearer ${elenaToken}`)
      .send({ comment: 'Reassigning next week.' });

    const types = afterComment.body.timeline.map((e: { eventType: string }) => e.eventType);
    expect(types).toContain('created');
    expect(types).toContain('reviewer_assigned');
    expect(types).toContain('status_changed');
    expect(types).toContain('reviewer_removed');
    expect(types).toContain('comment');

    const statusEvt = afterComment.body.timeline.find(
      (e: { eventType: string }) => e.eventType === 'status_changed'
    );
    expect(statusEvt.metadata.oldStatus).toBe('Submitted');
    expect(statusEvt.metadata.newStatus).toBe('Assigned');
    expect(statusEvt.actorId).toBeGreaterThan(0);
  });
});
