import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import {
  createDatabaseContext,
  normalizeDatabaseUrl,
  type DatabaseContext,
} from '../src/db/database.js';
import { hashPassword } from '../src/middleware/auth.js';

describe('Session 1 — Auth & RBAC Foundation', () => {
  let db: DatabaseContext;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    db = await createDatabaseContext({ inMemory: true });
    app = createApp({
      prisma: db.prisma,
      jwtSecret: 'test-jwt-secret-12345',
      webOrigin: 'http://localhost:5173',
    });

    await db.prisma.user.createMany({
      data: [
        {
          name: 'Elena Vance',
          email: 'elena@foundation.org',
          passwordHash: hashPassword('OfficerPass123!'),
          role: 'program_officer',
        },
        {
          name: 'Julian Mercer',
          email: 'julian@reviewers.org',
          passwordHash: hashPassword('ReviewerPass123!'),
          role: 'reviewer',
        },
      ],
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects unauthenticated requests to /api/auth/me and /api/auth/users', async () => {
    const me = await request(app).get('/api/auth/me');
    expect(me.status).toBe(401);

    const users = await request(app).get('/api/auth/users');
    expect(users.status).toBe(401);
  });

  it('rejects invalid credentials and signs in valid users with cookie + token', async () => {
    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email: 'elena@foundation.org', password: 'WrongPassword!' });
    expect(bad.status).toBe(401);

    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: 'elena@foundation.org', password: 'OfficerPass123!' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe('program_officer');
    expect(ok.body.token).toBeTypeOf('string');

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${ok.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('elena@foundation.org');

    const reviewers = await request(app)
      .get('/api/auth/users?role=reviewer')
      .set('Authorization', `Bearer ${ok.body.token}`);
    expect(reviewers.status).toBe(200);
    expect(reviewers.body.users).toHaveLength(1);
    expect(reviewers.body.users[0].activeAssignments).toBe(0);

    const badId = await request(app)
      .get('/api/applications/not-a-number')
      .set('Authorization', `Bearer ${ok.body.token}`);
    expect(badId.status).toBe(400);

    const poolerUrl = normalizeDatabaseUrl(
      'postgresql://user:pass@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres'
    );
    expect(poolerUrl).toContain('connection_limit=1');
    expect(poolerUrl).toContain('pool_timeout=20');
  });
});
