import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@prisma/client';
import type { UserRole } from '@grant-review/shared';
import { withDbRetry } from '../db/retry.js';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function signAuthToken(user: AuthUser, secret: string): string {
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      email: user.email,
      name: user.name,
    },
    secret,
    { expiresIn: '7d' }
  );
}

export function extractToken(req: Request): string | null {
  if (req.cookies?.auth_token) {
    return String(req.cookies.auth_token);
  }
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function createRequireAuth(prisma: PrismaClient, jwtSecret: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let userId: number;
    try {
      const payload = jwt.verify(token, jwtSecret) as { sub: string };
      userId = Number(payload.sub);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(401).json({ error: 'Invalid or expired session.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    try {
      const user = await withDbRetry(() =>
        prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, name: true, email: true, role: true },
        })
      );
      if (!user) {
        res.status(401).json({ error: 'User account not found.' });
        return;
      }
      req.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role as UserRole,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Forbidden: requires role ${roles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
