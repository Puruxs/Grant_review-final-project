const TRANSIENT_CODES = new Set(['P1001', 'P1008', 'P1017', 'P2024']);

function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && TRANSIENT_CODES.has(code)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('MaxClientsInSessionMode') ||
    msg.includes('Connection terminated unexpectedly') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('Server has closed the connection') ||
    msg.includes("Can't reach database server")
  );
}

/**
 * Retries a safe/idempotent DB read once after a brief backoff on transient pooler/socket drops.
 */
export async function withDbRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (!isTransientDbError(err)) {
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    return operation();
  }
}
