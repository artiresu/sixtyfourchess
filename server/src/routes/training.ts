import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.js';
import { getDb } from '../db/connection.js';
import {
  getAccessibleOpenings,
  getMoveNodesForOpening,
  getOpeningByIdForUser,
  getUserProgressMap,
  upsertCardProgress,
} from '../db/repository.js';
import { CURATED_SCENARIOS } from '../data/scenarios.js';
import {
  computeCardMastery,
  inferAutomaticRating,
  isCardDue,
  isWeakSpot,
  scheduleNextReview,
} from '../../../shared/src/srs.js';
import {
  buildChildrenMap,
  buildNodeMap,
  getPathFromRoot,
  isPlayerMovePly,
} from '../../../shared/src/tree.js';
import { summarizeCourseOverview } from '../../../shared/src/lessons.js';
import type {
  CardProgress,
  MoveClassification,
  ReviewResult,
  SrsRating,
  TrainingCardItem,
} from '../../../shared/src/types.js';

export const trainingRouter = Router();
trainingRouter.use(requireAuth);

const reviewBodySchema = z.object({
  nodeId: z.string().min(1),
  openingId: z.string().min(1),
  mistakes: z.number().int().min(0).max(50).default(0),
  usedHint: z.boolean().default(false),
  playedAlternative: z.boolean().default(false),
  responseMs: z.number().int().min(0).max(600000).default(4000),
  manualRating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  mode: z.enum(['learn', 'review', 'weak', 'full-line']).default('review'),
});

const overrideSchema = z.object({
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
});

const scenarioAttemptSchema = z.object({
  scenarioId: z.string().min(1),
  openingId: z.string().nullable().optional(),
  playedUci: z.string().min(4).max(5),
  playedSan: z.string().min(1).max(16),
  classification: z.enum(['book', 'alternative', 'best', 'great', 'playable', 'inaccuracy', 'mistake', 'blunder']),
  cpLoss: z.number().int().nullable().optional(),
  solved: z.boolean(),
});

const lessonCompleteSchema = z.object({
  openingId: z.string().min(1),
  attempts: z
    .array(
      z.object({
        nodeId: z.string().min(1),
        mistakes: z.number().int().min(0).max(50).default(0),
        usedHint: z.boolean().default(false),
        playedAlternative: z.boolean().default(false),
        responseMs: z.number().int().min(0).max(600000).default(3500),
      })
    )
    .min(1),
});

trainingRouter.get('/courses', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const now = new Date();
  const openings = getAccessibleOpenings(userId);
  const progressMap = getUserProgressMap(userId);

  const courses = openings.map((opening) => {
    const nodes = getMoveNodesForOpening(opening.id);
    return summarizeCourseOverview(opening, nodes, progressMap, now);
  });

  res.json({ courses });
});

trainingRouter.post('/lesson-complete', (req: AuthenticatedRequest, res) => {
  const parsed = lessonCompleteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lesson payload' });
    return;
  }

  const userId = req.user!.id;
  const { openingId, attempts } = parsed.data;
  const opening = getOpeningByIdForUser(openingId, userId);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }

  const db = getDb();
  const validNodeIds = new Set(
    (
      db.prepare('SELECT id FROM move_nodes WHERE opening_id = ?').all(openingId) as Array<{
        id: string;
      }>
    ).map((r) => r.id)
  );

  const progressMap = getUserProgressMap(userId, openingId);
  const now = new Date();
  let newlyLearnedCount = 0;
  let updatedCount = 0;

  const insertLog = db.prepare(
    `INSERT INTO review_logs (
      id, user_id, opening_id, node_id, rating, mistakes, used_hint,
      played_alternative, response_ms, mode, prev_snapshot_json, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'learn', ?, ?)`
  );

  db.exec('BEGIN');
  try {
    for (const item of attempts) {
      if (!validNodeIds.has(item.nodeId)) continue;
      const existing = progressMap.get(item.nodeId) ?? null;
      const wasNew = !existing || existing.correctCount === 0;

      // In a guided lesson completion, clean recall graduates the move cleanly into SRS ('good' or 'easy');
      // moves with mistakes/hints enter with 'again'/'hard' so Review resurfaces them promptly.
      const rating: SrsRating =
        item.mistakes > 0
          ? 1
          : item.usedHint || item.playedAlternative
            ? 2
            : inferAutomaticRating({
                mistakes: 0,
                usedHint: false,
                playedAlternative: false,
                responseMs: item.responseMs,
                previousState: existing?.state ?? 'new',
              });

      const { progress } = scheduleNextReview(existing, item.nodeId, openingId, {
        rating,
        mistakes: item.mistakes,
        usedHint: item.usedHint,
        responseMs: item.responseMs,
        now,
      });

      upsertCardProgress(userId, progress);
      progressMap.set(item.nodeId, progress);
      if (wasNew && progress.correctCount > 0) newlyLearnedCount += 1;
      updatedCount += 1;

      insertLog.run(
        `rev_${crypto.randomUUID()}`,
        userId,
        openingId,
        item.nodeId,
        rating,
        item.mistakes,
        item.usedHint ? 1 : 0,
        item.playedAlternative ? 1 : 0,
        item.responseMs,
        existing ? JSON.stringify(existing) : null,
        now.toISOString()
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save lesson progress' });
    return;
  }

  const nodes = getMoveNodesForOpening(openingId);
  const course = summarizeCourseOverview(opening, nodes, progressMap, now);
  res.json({
    ok: true,
    updatedCount,
    newlyLearnedCount,
    course,
  });
});

trainingRouter.get('/queue', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const mode = String(req.query.mode || 'review') as 'learn' | 'review' | 'weak' | 'full-line';
  const openingId = req.query.openingId ? String(req.query.openingId) : null;
  const targetNodeId = req.query.nodeId ? String(req.query.nodeId) : null;
  const limit = Math.min(40, Math.max(1, Number(req.query.limit || 20)));
  const now = new Date();

  const openings = openingId
    ? (() => {
        const single = getOpeningByIdForUser(openingId, userId);
        return single ? [single] : [];
      })()
    : getAccessibleOpenings(userId);

  const progressMap = getUserProgressMap(userId, openingId ?? undefined);
  const candidates: TrainingCardItem[] = [];

  for (const opening of openings) {
    const nodes = getMoveNodesForOpening(opening.id);
    const nodeMap = buildNodeMap(nodes);
    const childrenMap = buildChildrenMap(nodes);

    // Order nodes in natural tree DFS order so Learn Mode introduces coherent lines cleanly
    const orderedNodes: typeof nodes = [];
    function dfs(parentId: string | null): void {
      const kids = childrenMap.get(parentId) ?? [];
      for (const k of kids) {
        orderedNodes.push(k);
        dfs(k.id);
      }
    }
    dfs(null);

    for (const node of orderedNodes) {
      if (!isPlayerMovePly(node.ply, opening.side)) continue;
      if (targetNodeId && node.id !== targetNodeId) continue;

      const progress = progressMap.get(node.id) ?? null;
      const isNew = !progress || (progress.correctCount === 0 && progress.wrongCount === 0);
      const due = isCardDue(progress, now);
      const weak = isWeakSpot(progress);
      const relearning = progress?.state === 'relearning';

      let include = false;
      let priorityReason: TrainingCardItem['priorityReason'] = 'due';

      if (targetNodeId) {
        include = true;
        priorityReason = weak ? 'weak' : due ? 'due' : isNew ? 'new' : 'due';
      } else if (mode === 'learn') {
        if (isNew) {
          include = true;
          priorityReason = 'new';
        }
      } else if (mode === 'weak') {
        if (weak) {
          include = true;
          priorityReason = 'weak';
        }
      } else if (mode === 'full-line') {
        // Include due first, then weak, then new in DFS order for full-line repertoire rehearsal
        include = true;
        priorityReason = relearning ? 'relearning' : due ? 'due' : weak ? 'weak' : isNew ? 'new' : 'due';
      } else {
        // Default SRS review: relearning + due + weak first; if none are due, fall back to new cards
        if (relearning) {
          include = true;
          priorityReason = 'relearning';
        } else if (due) {
          include = true;
          priorityReason = 'due';
        } else if (weak) {
          include = true;
          priorityReason = 'weak';
        }
      }

      if (!include) continue;

      const pathFromRoot = getPathFromRoot(node.id, nodeMap);
      const siblingsAtParent = (childrenMap.get(node.parentId) ?? []).filter((s) => s.id !== node.id);

      candidates.push({
        node,
        openingId: opening.id,
        openingName: opening.name,
        openingSide: opening.side,
        eco: opening.eco,
        pathFromRoot,
        siblingsAtParent,
        progress,
        priorityReason,
        masteryScore: computeCardMastery(progress, now),
      });
    }
  }

  // If review mode had zero due cards for this scope, offer upcoming / new cards gracefully
  let fallbackToNew = false;
  if (candidates.length === 0 && mode === 'review' && !targetNodeId) {
    fallbackToNew = true;
    for (const opening of openings) {
      const nodes = getMoveNodesForOpening(opening.id);
      const nodeMap = buildNodeMap(nodes);
      const childrenMap = buildChildrenMap(nodes);
      const orderedNodes: typeof nodes = [];
      const dfs = (parentId: string | null) => {
        for (const k of childrenMap.get(parentId) ?? []) {
          orderedNodes.push(k);
          dfs(k.id);
        }
      };
      dfs(null);

      for (const node of orderedNodes) {
        if (!isPlayerMovePly(node.ply, opening.side)) continue;
        const progress = progressMap.get(node.id) ?? null;
        const isNew = !progress || (progress.correctCount === 0 && progress.wrongCount === 0);
        if (!isNew) continue;
        candidates.push({
          node,
          openingId: opening.id,
          openingName: opening.name,
          openingSide: opening.side,
          eco: opening.eco,
          pathFromRoot: getPathFromRoot(node.id, nodeMap),
          siblingsAtParent: (childrenMap.get(node.parentId) ?? []).filter((s) => s.id !== node.id),
          progress,
          priorityReason: 'new',
          masteryScore: 0,
        });
        if (candidates.length >= limit) break;
      }
      if (candidates.length >= limit) break;
    }
  }

  // Sort for non-learn modes: relearning -> overdue -> weak -> ply order
  if (mode === 'review' && !fallbackToNew) {
    const rank = { relearning: 0, due: 1, weak: 2, new: 3 };
    candidates.sort((a, b) => {
      const rDiff = rank[a.priorityReason] - rank[b.priorityReason];
      if (rDiff !== 0) return rDiff;
      const aDue = a.progress ? new Date(a.progress.dueAt).getTime() : 0;
      const bDue = b.progress ? new Date(b.progress.dueAt).getTime() : 0;
      if (aDue !== bDue) return aDue - bDue;
      return a.node.ply - b.node.ply;
    });
  } else if (mode === 'weak') {
    candidates.sort(
      (a, b) =>
        a.masteryScore - b.masteryScore ||
        (b.progress?.wrongCount ?? 0) - (a.progress?.wrongCount ?? 0)
    );
  }

  res.json({
    mode,
    fallbackToNew,
    totalAvailable: candidates.length,
    items: candidates.slice(0, limit),
  });
});

trainingRouter.post('/review', (req: AuthenticatedRequest, res) => {
  const parsed = reviewBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review payload' });
    return;
  }

  const userId = req.user!.id;
  const { nodeId, openingId, mistakes, usedHint, playedAlternative, responseMs, manualRating, mode } =
    parsed.data;

  const opening = getOpeningByIdForUser(openingId, userId);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }

  const db = getDb();
  const nodeExists = db
    .prepare('SELECT id FROM move_nodes WHERE id = ? AND opening_id = ?')
    .get(nodeId, openingId);
  if (!nodeExists) {
    res.status(404).json({ error: 'Move node not found in opening' });
    return;
  }

  const progressMap = getUserProgressMap(userId, openingId);
  const existing = progressMap.get(nodeId) ?? null;
  const previousMasteryScore = computeCardMastery(existing);

  const ratingUsed: SrsRating =
    manualRating ??
    inferAutomaticRating({
      mistakes,
      usedHint,
      playedAlternative,
      responseMs,
      previousState: existing?.state ?? 'new',
    });

  const now = new Date();
  const { progress, nextDueLabel } = scheduleNextReview(existing, nodeId, openingId, {
    rating: ratingUsed,
    mistakes,
    usedHint,
    responseMs,
    now,
  });

  upsertCardProgress(userId, progress);

  const reviewLogId = `rev_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO review_logs (
      id, user_id, opening_id, node_id, rating, mistakes, used_hint,
      played_alternative, response_ms, mode, prev_snapshot_json, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    reviewLogId,
    userId,
    openingId,
    nodeId,
    ratingUsed,
    mistakes,
    usedHint ? 1 : 0,
    playedAlternative ? 1 : 0,
    responseMs,
    mode,
    existing ? JSON.stringify(existing) : null,
    now.toISOString()
  );

  const result: ReviewResult = {
    progress,
    ratingUsed,
    nextDueLabel,
    masteryScore: computeCardMastery(progress, now),
    previousMasteryScore,
    reviewLogId,
  };

  res.json(result);
});

trainingRouter.patch('/review/:logId', (req: AuthenticatedRequest, res) => {
  const parsed = overrideSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy)' });
    return;
  }

  const userId = req.user!.id;
  const logId = String(req.params.logId);
  const db = getDb();

  const logRow = db
    .prepare(
      `SELECT id, opening_id, node_id, mistakes, used_hint, response_ms, prev_snapshot_json
       FROM review_logs WHERE id = ? AND user_id = ?`
    )
    .get(logId, userId) as
    | {
        id: string;
        opening_id: string;
        node_id: string;
        mistakes: number;
        used_hint: number;
        response_ms: number;
        prev_snapshot_json: string | null;
      }
    | undefined;

  if (!logRow) {
    res.status(404).json({ error: 'Review log not found' });
    return;
  }

  const prevSnapshot: CardProgress | null = logRow.prev_snapshot_json
    ? (JSON.parse(logRow.prev_snapshot_json) as CardProgress)
    : null;
  const previousMasteryScore = computeCardMastery(prevSnapshot);

  const now = new Date();
  const { progress, nextDueLabel } = scheduleNextReview(
    prevSnapshot,
    logRow.node_id,
    logRow.opening_id,
    {
      rating: parsed.data.rating,
      mistakes: parsed.data.rating === 1 ? Math.max(1, logRow.mistakes) : 0,
      usedHint: Boolean(logRow.used_hint),
      responseMs: logRow.response_ms,
      now,
    }
  );

  upsertCardProgress(userId, progress);
  db.prepare('UPDATE review_logs SET rating = ? WHERE id = ?').run(parsed.data.rating, logRow.id);

  const result: ReviewResult = {
    progress,
    ratingUsed: parsed.data.rating,
    nextDueLabel,
    masteryScore: computeCardMastery(progress, now),
    previousMasteryScore,
    reviewLogId: logRow.id,
  };

  res.json(result);
});

const flagWeakSchema = z.object({
  nodeId: z.string().min(1),
  openingId: z.string().min(1),
});

trainingRouter.post('/flag-weak', (req: AuthenticatedRequest, res) => {
  const parsed = flagWeakSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid weak spot request' });
    return;
  }
  const userId = req.user!.id;
  const { nodeId, openingId } = parsed.data;
  const opening = getOpeningByIdForUser(openingId, userId);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }

  const progressMap = getUserProgressMap(userId, openingId);
  const existing = progressMap.get(nodeId) ?? null;
  const now = new Date();
  const { progress } = scheduleNextReview(existing, nodeId, openingId, {
    rating: 1,
    mistakes: 1,
    usedHint: false,
    responseMs: 5000,
    now,
  });
  upsertCardProgress(userId, progress);
  res.json({ ok: true, progress });
});

trainingRouter.get('/scenarios', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const openingId = req.query.openingId ? String(req.query.openingId) : null;
  const side = req.query.side ? String(req.query.side) : null;
  const category = req.query.category ? String(req.query.category) : null;

  const db = getDb();
  const statsRows = db
    .prepare(
      `SELECT scenario_id, COUNT(*) as attempts, SUM(solved) as solved_cnt,
              (SELECT classification FROM scenario_attempts sa2
               WHERE sa2.user_id = scenario_attempts.user_id AND sa2.scenario_id = scenario_attempts.scenario_id
               ORDER BY attempted_at DESC LIMIT 1) as last_outcome
       FROM scenario_attempts
       WHERE user_id = ?
       GROUP BY scenario_id`
    )
    .all(userId) as Array<{
    scenario_id: string;
    attempts: number;
    solved_cnt: number;
    last_outcome: MoveClassification | null;
  }>;

  const statsMap = new Map(statsRows.map((r) => [r.scenario_id, r]));

  const filtered = CURATED_SCENARIOS.filter((s) => {
    if (openingId && s.openingId !== openingId) return false;
    if (side && s.side !== side) return false;
    if (category && s.category !== category) return false;
    return true;
  }).map((s) => {
    const st = statsMap.get(s.id);
    return {
      ...s,
      attemptsCount: st?.attempts ?? 0,
      solvedCount: st?.solved_cnt ?? 0,
      lastOutcome: st?.last_outcome ?? null,
    };
  });

  res.json({ scenarios: filtered });
});

trainingRouter.post('/scenarios/attempt', (req: AuthenticatedRequest, res) => {
  const parsed = scenarioAttemptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid scenario attempt' });
    return;
  }

  const db = getDb();
  const id = `sca_${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO scenario_attempts (
      id, user_id, scenario_id, opening_id, played_uci, played_san,
      classification, cp_loss, solved, attempted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.id,
    parsed.data.scenarioId,
    parsed.data.openingId ?? null,
    parsed.data.playedUci,
    parsed.data.playedSan,
    parsed.data.classification,
    parsed.data.cpLoss ?? null,
    parsed.data.solved ? 1 : 0,
    now
  );

  res.status(201).json({ ok: true, id });
});
