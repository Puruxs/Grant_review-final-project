import { z } from 'zod';

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const envSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'test', 'production']).default('development')
  ),
  API_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(4000)),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  DATABASE_URL: z.string().optional().default(''),
  JWT_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(8).default('grantflow-dev-secret-change-in-production')
  ),
  WEB_ORIGIN: z.preprocess(emptyToUndefined, z.string().default('http://localhost:5173')),
  PGLITE_DATA_DIR: z.preprocess(emptyToUndefined, z.string().default('./data/pglite')),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(): AppEnv {
  return envSchema.parse(process.env);
}
