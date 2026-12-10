import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';

export interface DatabaseContext {
  prisma: PrismaClient;
  close: () => Promise<void>;
}

function resolveLocalMigrationPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'prisma/migrations/0001_init/migration.sql'),
    path.resolve(process.cwd(), 'apps/api/prisma/migrations/0001_init/migration.sql'),
  ];
  if (typeof import.meta !== 'undefined' && import.meta.url) {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    candidates.unshift(path.resolve(dir, '../../prisma/migrations/0001_init/migration.sql'));
  }
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(`Could not locate 0001_init migration.sql in: ${candidates.join(', ')}`);
  }
  return found;
}

export async function createDatabaseContext(options?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
  inMemory?: boolean;
}): Promise<DatabaseContext> {
  const { PrismaClient: PrismaClientCtor } = await import('@prisma/client');
  const databaseUrl = options?.databaseUrl?.trim();

  if (databaseUrl) {
    const prisma = new PrismaClientCtor({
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

  const prisma = new PrismaClientCtor({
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
