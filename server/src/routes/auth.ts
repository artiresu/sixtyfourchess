import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  getUserFromToken,
  hashPassword,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyPassword,
} from '../auth/auth.js';

export const DEMO_EMAIL = 'demo@openingfolio.club';

const registerSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(50),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const authRouter = Router();

authRouter.get('/me', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const user = getUserFromToken(token);
  res.json({ user });
});

authRouter.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const id = `usr_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const passwordHash = hashPassword(parsed.data.password);

  db.prepare(
    'INSERT INTO users (id, email, password_hash, display_name, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(id, email, passwordHash, parsed.data.displayName, now);

  const session = createSession(id);
  setSessionCookie(res, session.token);

  res.status(201).json({
    user: {
      id,
      email,
      displayName: parsed.data.displayName,
      isDemo: false,
      createdAt: now,
    },
  });
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();
  const user = db
    .prepare('SELECT id, email, password_hash, display_name, is_demo, created_at FROM users WHERE email = ?')
    .get(email) as
    | {
        id: string;
        email: string;
        password_hash: string;
        display_name: string;
        is_demo: number;
        created_at: string;
      }
    | undefined;

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Incorrect email or password' });
    return;
  }

  const session = createSession(user.id);
  setSessionCookie(res, session.token);

  res.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      isDemo: Boolean(user.is_demo),
      createdAt: user.created_at,
    },
  });
});

authRouter.post('/demo', (_req, res) => {
  const db = getDb();
  const demo = db
    .prepare('SELECT id, email, display_name, is_demo, created_at FROM users WHERE email = ?')
    .get(DEMO_EMAIL) as
    | {
        id: string;
        email: string;
        display_name: string;
        is_demo: number;
        created_at: string;
      }
    | undefined;

  if (!demo) {
    res.status(500).json({ error: 'Demo account is not seeded yet' });
    return;
  }

  const session = createSession(demo.id);
  setSessionCookie(res, session.token);

  res.json({
    user: {
      id: demo.id,
      email: demo.email,
      displayName: demo.display_name,
      isDemo: Boolean(demo.is_demo),
      createdAt: demo.created_at,
    },
  });
});

authRouter.post('/logout', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (token) {
    deleteSession(token);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});
