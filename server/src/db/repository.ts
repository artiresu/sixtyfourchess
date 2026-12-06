import { getDb } from './connection.js';
import type {
  CardProgress,
  CardState,
  ChessSide,
  MoveNode,
  OpeningSummary,
  SrsRating,
} from '../../../shared/src/types.js';
import { countLeafLines, getMaxDepthMoves, isPlayerMovePly } from '../../../shared/src/tree.js';

interface OpeningRow {
  id: string;
  user_id: string | null;
  slug: string;
  name: string;
  eco: string;
  side: ChessSide;
  family: string;
  description: string;
  difficulty: 'Club' | 'Tournament' | 'Deep Theory';
  is_curated: number;
  created_at: string;
  updated_at: string;
}

interface MoveNodeRow {
  id: string;
  opening_id: string;
  parent_id: string | null;
  ply: number;
  san: string;
  uci: string;
  fen_before: string;
  fen_after: string;
  variation_name: string | null;
  comment: string;
  nag: string | null;
  is_mainline: number;
  is_trap: number;
  sort_order: number;
}

interface ProgressRow {
  node_id: string;
  opening_id: string;
  state: CardState;
  stability_days: number;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  lapses: number;
  correct_count: number;
  wrong_count: number;
  hint_count: number;
  streak: number;
  last_rating: SrsRating | null;
  last_reviewed_at: string | null;
  due_at: string;
  avg_response_ms: number | null;
}

export function mapNodeRow(r: MoveNodeRow): MoveNode {
  return {
    id: r.id,
    openingId: r.opening_id,
    parentId: r.parent_id,
    ply: r.ply,
    san: r.san,
    uci: r.uci,
    fenBefore: r.fen_before,
    fenAfter: r.fen_after,
    variationName: r.variation_name,
    comment: r.comment,
    nag: r.nag,
    isMainline: Boolean(r.is_mainline),
    isTrap: Boolean(r.is_trap),
    sortOrder: r.sort_order,
  };
}

export function mapProgressRow(r: ProgressRow): CardProgress {
  return {
    nodeId: r.node_id,
    openingId: r.opening_id,
    state: r.state,
    stabilityDays: r.stability_days,
    easeFactor: r.ease_factor,
    intervalDays: r.interval_days,
    repetitions: r.repetitions,
    lapses: r.lapses,
    correctCount: r.correct_count,
    wrongCount: r.wrong_count,
    hintCount: r.hint_count,
    streak: r.streak,
    lastRating: r.last_rating,
    lastReviewedAt: r.last_reviewed_at,
    dueAt: r.due_at,
    avgResponseMs: r.avg_response_ms,
  };
}

export function getAccessibleOpenings(userId: string): OpeningSummary[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM openings
       WHERE is_curated = 1 OR user_id = ?
       ORDER BY is_curated DESC, side ASC, name ASC`
    )
    .all(userId) as unknown as OpeningRow[];

  return rows.map((row) => {
    const nodes = getMoveNodesForOpening(row.id);
    const trainableNodes = nodes.filter((n) => isPlayerMovePly(n.ply, row.side)).length;
    return {
      id: row.id,
      userId: row.user_id,
      slug: row.slug,
      name: row.name,
      eco: row.eco,
      side: row.side,
      family: row.family,
      description: row.description,
      difficulty: row.difficulty,
      isCurated: Boolean(row.is_curated),
      totalNodes: nodes.length,
      trainableNodes,
      lineCount: countLeafLines(nodes),
      maxDepthMoves: getMaxDepthMoves(nodes),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function getOpeningByIdForUser(openingId: string, userId: string): OpeningSummary | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM openings WHERE id = ? AND (is_curated = 1 OR user_id = ?)`
    )
    .get(openingId, userId) as unknown as OpeningRow | undefined;

  if (!row) return null;
  const nodes = getMoveNodesForOpening(row.id);
  const trainableNodes = nodes.filter((n) => isPlayerMovePly(n.ply, row.side)).length;
  return {
    id: row.id,
    userId: row.user_id,
    slug: row.slug,
    name: row.name,
    eco: row.eco,
    side: row.side,
    family: row.family,
    description: row.description,
    difficulty: row.difficulty,
    isCurated: Boolean(row.is_curated),
    totalNodes: nodes.length,
    trainableNodes,
    lineCount: countLeafLines(nodes),
    maxDepthMoves: getMaxDepthMoves(nodes),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getMoveNodesForOpening(openingId: string): MoveNode[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM move_nodes WHERE opening_id = ? ORDER BY ply ASC, sort_order ASC`
    )
    .all(openingId) as unknown as MoveNodeRow[];
  return rows.map(mapNodeRow);
}

export function getUserProgressMap(userId: string, openingId?: string): Map<string, CardProgress> {
  const db = getDb();
  const rows = openingId
    ? (db
        .prepare(`SELECT * FROM card_progress WHERE user_id = ? AND opening_id = ?`)
        .all(userId, openingId) as unknown as ProgressRow[])
    : (db
        .prepare(`SELECT * FROM card_progress WHERE user_id = ?`)
        .all(userId) as unknown as ProgressRow[]);

  const map = new Map<string, CardProgress>();
  for (const r of rows) {
    map.set(r.node_id, mapProgressRow(r));
  }
  return map;
}

export function upsertCardProgress(userId: string, progress: CardProgress): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO card_progress (
      user_id, node_id, opening_id, state, stability_days, ease_factor,
      interval_days, repetitions, lapses, correct_count, wrong_count,
      hint_count, streak, last_rating, last_reviewed_at, due_at, avg_response_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, node_id) DO UPDATE SET
      state = excluded.state,
      stability_days = excluded.stability_days,
      ease_factor = excluded.ease_factor,
      interval_days = excluded.interval_days,
      repetitions = excluded.repetitions,
      lapses = excluded.lapses,
      correct_count = excluded.correct_count,
      wrong_count = excluded.wrong_count,
      hint_count = excluded.hint_count,
      streak = excluded.streak,
      last_rating = excluded.last_rating,
      last_reviewed_at = excluded.last_reviewed_at,
      due_at = excluded.due_at,
      avg_response_ms = excluded.avg_response_ms`
  ).run(
    userId,
    progress.nodeId,
    progress.openingId,
    progress.state,
    progress.stabilityDays,
    progress.easeFactor,
    progress.intervalDays,
    progress.repetitions,
    progress.lapses,
    progress.correctCount,
    progress.wrongCount,
    progress.hintCount,
    progress.streak,
    progress.lastRating,
    progress.lastReviewedAt,
    progress.dueAt,
    progress.avgResponseMs
  );
}
