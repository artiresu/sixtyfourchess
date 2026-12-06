import crypto from 'node:crypto';
import { getDb } from './connection.js';
import { initSchema } from './schema.js';
import { CURATED_OPENINGS } from '../data/catalog.js';
import { hashPassword } from '../auth/auth.js';
import { DEMO_EMAIL } from '../routes/auth.js';
import { isPlayerMovePly } from '../../../shared/src/tree.js';
import { upsertCardProgress } from './repository.js';
import type { CardProgress } from '../../../shared/src/types.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function seedDatabase(): void {
  initSchema();
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  // 1. Idempotently upsert all 6 curated flagship openings and their move nodes
  for (const op of CURATED_OPENINGS) {
    const existing = db.prepare('SELECT id FROM openings WHERE id = ?').get(op.id);
    if (!existing) {
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO openings (
            id, user_id, slug, name, eco, side, family, description, difficulty, is_curated, created_at, updated_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(
          op.id,
          op.slug,
          op.name,
          op.eco,
          op.side,
          op.family,
          op.description,
          op.difficulty,
          nowIso,
          nowIso
        );

        const insertNode = db.prepare(
          `INSERT INTO move_nodes (
            id, opening_id, parent_id, ply, san, uci, fen_before, fen_after,
            variation_name, comment, nag, is_mainline, is_trap, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const node of op.nodes) {
          insertNode.run(
            node.id,
            op.id,
            node.parentId,
            node.ply,
            node.san,
            node.uci,
            node.fenBefore,
            node.fenAfter,
            node.variationName,
            node.comment,
            node.nag,
            node.isMainline ? 1 : 0,
            node.isTrap ? 1 : 0,
            node.sortOrder
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  // 2. Seed Demo Account with authentic, varied SRS history across tiers (Mastered, Sharp, Familiar, Learning, New)
  const existingDemo = db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as
    | { id: string }
    | undefined;

  if (!existingDemo) {
    const demoId = 'usr_demo_club';
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, is_demo, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`
    ).run(demoId, DEMO_EMAIL, hashPassword('demo1234'), 'Clara Vance (Demo)', nowIso);

    const insertLog = db.prepare(
      `INSERT INTO review_logs (
        id, user_id, opening_id, node_id, rating, mistakes, used_hint,
        played_alternative, response_ms, mode, prev_snapshot_json, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'review', NULL, ?)`
    );

    const seedOpeningHistory = (
      openingId: string,
      profile: 'mastered' | 'sharp' | 'familiar' | 'learning'
    ) => {
      const opening = CURATED_OPENINGS.find((o) => o.id === openingId);
      if (!opening) return;
      const trainable = opening.nodes.filter((n) => isPlayerMovePly(n.ply, opening.side));

      const coverage =
        profile === 'mastered'
          ? 0.92
          : profile === 'sharp'
            ? 0.78
            : profile === 'familiar'
              ? 0.62
              : 0.34;
      const limit = Math.max(4, Math.round(trainable.length * coverage));

      for (let i = 0; i < limit; i++) {
        const node = trainable[i];
        const isWeak =
          (profile === 'sharp' && (node.isTrap || i === 14 || i === 23)) ||
          (profile === 'familiar' && (i === 9 || i === 16 || i === 22)) ||
          (profile === 'learning' && (i === 5 || i === 8));
        const isDue =
          isWeak ||
          (profile === 'sharp' && i % 6 === 0) ||
          (profile === 'familiar' && i % 4 === 0) ||
          (profile === 'learning' && i % 3 === 0) ||
          (profile === 'mastered' && i % 11 === 0);

        let prog: CardProgress;
        if (isWeak) {
          const reviewedAt = new Date(now.getTime() - (2 + (i % 3)) * HOUR_MS).toISOString();
          prog = {
            nodeId: node.id,
            openingId: opening.id,
            state: 'relearning',
            stabilityDays: 0.6,
            easeFactor: 1.75,
            intervalDays: 0.5,
            repetitions: 1,
            lapses: 2,
            correctCount: 2,
            wrongCount: 3,
            hintCount: 1,
            streak: 0,
            lastRating: 1,
            lastReviewedAt: reviewedAt,
            dueAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
            avgResponseMs: 6400,
          };
        } else if (profile === 'mastered') {
          const stability = 22 + (i % 18);
          const reviewedAt = new Date(now.getTime() - (1 + (i % 5)) * DAY_MS).toISOString();
          prog = {
            nodeId: node.id,
            openingId: opening.id,
            state: 'review',
            stabilityDays: stability,
            easeFactor: 2.75,
            intervalDays: stability,
            repetitions: 6,
            lapses: 0,
            correctCount: 8,
            wrongCount: i % 13 === 0 ? 1 : 0,
            hintCount: 0,
            streak: 6,
            lastRating: i % 3 === 0 ? 4 : 3,
            lastReviewedAt: reviewedAt,
            dueAt: isDue
              ? new Date(now.getTime() - 2 * HOUR_MS).toISOString()
              : new Date(now.getTime() + (stability - 2) * DAY_MS).toISOString(),
            avgResponseMs: 2450,
          };
        } else if (profile === 'sharp') {
          const stability = 10 + (i % 12);
          const reviewedAt = new Date(now.getTime() - (1 + (i % 4)) * DAY_MS).toISOString();
          prog = {
            nodeId: node.id,
            openingId: opening.id,
            state: 'review',
            stabilityDays: stability,
            easeFactor: 2.55,
            intervalDays: stability,
            repetitions: 4,
            lapses: 0,
            correctCount: 5,
            wrongCount: i % 8 === 0 ? 1 : 0,
            hintCount: 0,
            streak: 4,
            lastRating: 3,
            lastReviewedAt: reviewedAt,
            dueAt: isDue
              ? new Date(now.getTime() - 3 * HOUR_MS).toISOString()
              : new Date(now.getTime() + Math.max(2, stability - 3) * DAY_MS).toISOString(),
            avgResponseMs: 3100,
          };
        } else if (profile === 'familiar') {
          const stability = 4 + (i % 6);
          const reviewedAt = new Date(now.getTime() - (1 + (i % 3)) * DAY_MS).toISOString();
          prog = {
            nodeId: node.id,
            openingId: opening.id,
            state: 'review',
            stabilityDays: stability,
            easeFactor: 2.35,
            intervalDays: stability,
            repetitions: 3,
            lapses: 0,
            correctCount: 4,
            wrongCount: i % 5 === 0 ? 1 : 0,
            hintCount: i % 7 === 0 ? 1 : 0,
            streak: 3,
            lastRating: 3,
            lastReviewedAt: reviewedAt,
            dueAt: isDue
              ? new Date(now.getTime() - 1 * HOUR_MS).toISOString()
              : new Date(now.getTime() + (2 + (i % 5)) * DAY_MS).toISOString(),
            avgResponseMs: 4200,
          };
        } else {
          const reviewedAt = new Date(now.getTime() - (6 + (i % 12)) * HOUR_MS).toISOString();
          prog = {
            nodeId: node.id,
            openingId: opening.id,
            state: 'learning',
            stabilityDays: 1.4,
            easeFactor: 2.3,
            intervalDays: 1,
            repetitions: 1,
            lapses: 0,
            correctCount: 2,
            wrongCount: i % 4 === 0 ? 1 : 0,
            hintCount: 1,
            streak: 1,
            lastRating: 2,
            lastReviewedAt: reviewedAt,
            dueAt: isDue
              ? new Date(now.getTime() - 20 * 60 * 1000).toISOString()
              : new Date(now.getTime() + 18 * HOUR_MS).toISOString(),
            avgResponseMs: 5100,
          };
        }

        upsertCardProgress(demoId, prog);

        // Add review logs spread over the past 5 days to establish a real 5-day study streak
        const logDayOffset = i % 5;
        const logDate = new Date(now.getTime() - logDayOffset * DAY_MS - 30 * 60 * 1000).toISOString();
        insertLog.run(
          `rev_seed_${crypto.randomUUID()}`,
          demoId,
          opening.id,
          node.id,
          prog.lastRating ?? 3,
          isWeak ? 1 : 0,
          prog.hintCount > 0 ? 1 : 0,
          prog.avgResponseMs ?? 3200,
          logDate
        );
      }
    };

    seedOpeningHistory('cur_queens_gambit', 'mastered');
    seedOpeningHistory('cur_italian', 'sharp');
    seedOpeningHistory('cur_sicilian_najdorf', 'familiar');
    seedOpeningHistory('cur_caro_kann', 'learning');
    // Leave cur_ruy_lopez and cur_kings_indian as 'New' so all 5 tiers are visible immediately!
  }
}
