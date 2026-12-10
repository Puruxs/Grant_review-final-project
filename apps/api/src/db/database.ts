import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

export interface DatabaseContext {
  prisma: PrismaClient;
  close: () => Promise<void>;
}

function resolveLocalMigrationPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'prisma/migrations/0001_init/migration.sql'),
    path.resolve(process.cwd(), 'apps/api/prisma/migrations/0001_init/migration.sql'),
  ];
  if (typeof __dirname === 'string') {
    candidates.unshift(path.resolve(__dirname, '../../prisma/migrations/0001_init/migration.sql'));
  }
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(`Could not locate 0001_init migration.sql in: ${candidates.join(', ')}`);
  }
  return found;
}

export function normalizeDatabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const isServerlessOrPooler =
    Boolean(process.env.VERCEL) || trimmed.includes('pooler.supabase.com');
  if (!isServerlessOrPooler) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', '1');
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '20');
    }
    if (parsed.port === '6543' && !parsed.searchParams.has('pgbouncer')) {
      parsed.searchParams.set('pgbouncer', 'true');
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export async function createDatabaseContext(options?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
  inMemory?: boolean;
}): Promise<DatabaseContext> {
  const rawDatabaseUrl = options?.databaseUrl?.trim();

  if (rawDatabaseUrl) {
    const databaseUrl = normalizeDatabaseUrl(rawDatabaseUrl);
    const prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();
    return {
      prisma,
      close: async () => {
        await prisma.$disconnect();
      },
    };
  }

  const [{ PGlite }, { PGLiteSocketServer }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('@electric-sql/pglite-socket'),
  ]);

  const dataDir = options?.inMemory
    ? 'memory://'
    : path.resolve(options?.pgliteDataDir || './data/pglite');

  if (!options?.inMemory && dataDir !== 'memory://') {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const pg = new PGlite(dataDir);
  await pg.waitReady;

  const migrationSql = fs.readFileSync(resolveLocalMigrationPath(), 'utf8');
  await pg.exec(migrationSql);

  const socketServer = new PGLiteSocketServer({
    db: pg,
    host: '127.0.0.1',
    port: 0,
  });
  await socketServer.start();

  const addr = (
    socketServer as unknown as {
      server?: { address?: () => { port: number } | string | null };
    }
  ).server?.address?.();
  const port = typeof addr === 'object' && addr ? addr.port : 5432;
  const localUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1`;

  const prisma = new PrismaClient({
    datasources: { db: { url: localUrl } },
  });
  await prisma.$connect();

  return {
    prisma,
    close: async () => {
      await prisma.$disconnect();
      await socketServer.stop();
      await pg.close();
    },
  };
}
