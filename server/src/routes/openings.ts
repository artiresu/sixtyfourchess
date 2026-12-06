import crypto from 'node:crypto';
import { Router } from 'express';
import { Chess } from 'chess.js';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.js';
import { getDb } from '../db/connection.js';
import {
  getAccessibleOpenings,
  getMoveNodesForOpening,
  getOpeningByIdForUser,
  getUserProgressMap,
} from '../db/repository.js';
import { exportTreeToPgn, parsePgnToTree } from '../../../shared/src/pgn.js';

export const openingsRouter = Router();
openingsRouter.use(requireAuth);

const createOpeningSchema = z.object({
  name: z.string().trim().min(2).max(90),
  eco: z.string().trim().max(10).optional().default('A00'),
  side: z.enum(['white', 'black']),
  family: z.string().trim().max(60).optional().default('Custom Repertoire'),
  description: z.string().trim().max(500).optional().default('Custom opening repertoire'),
  difficulty: z.enum(['Club', 'Tournament', 'Deep Theory']).optional().default('Tournament'),
});

const importPgnSchema = z.object({
  name: z.string().trim().min(2).max(90).optional(),
  eco: z.string().trim().max(10).optional(),
  side: z.enum(['white', 'black']),
  family: z.string().trim().max(60).optional().default('Imported Repertoire'),
  description: z.string().trim().max(500).optional().default('Imported from PGN'),
  pgn: z.string().trim().min(3, 'PGN text is required'),
});

const addNodeSchema = z.object({
  parentId: z.string().nullable(),
  sanOrUci: z.string().trim().min(2),
  variationName: z.string().trim().max(90).nullable().optional(),
  comment: z.string().trim().max(800).optional().default(''),
  nag: z.string().trim().max(4).nullable().optional(),
  isTrap: z.boolean().optional().default(false),
});

const updateNodeSchema = z.object({
  variationName: z.string().trim().max(90).nullable().optional(),
  comment: z.string().trim().max(800).optional(),
  nag: z.string().trim().max(4).nullable().optional(),
  isTrap: z.boolean().optional(),
  isMainline: z.boolean().optional(),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom-opening'
  );
}

openingsRouter.get('/', (req: AuthenticatedRequest, res) => {
  const openings = getAccessibleOpenings(req.user!.id);
  res.json({ openings });
});

openingsRouter.get('/:id/tree', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }
  const nodes = getMoveNodesForOpening(opening.id);
  const progressMap = getUserProgressMap(req.user!.id, opening.id);
  const progress = Object.fromEntries(progressMap.entries());
  res.json({ opening, nodes, progress });
});

openingsRouter.get('/:id/export-pgn', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }
  const nodes = getMoveNodesForOpening(opening.id);
  const pgn = exportTreeToPgn(opening.name, opening.eco, nodes);
  res.json({ pgn, filename: `${opening.slug}.pgn` });
});

openingsRouter.post('/', (req: AuthenticatedRequest, res) => {
  const parsed = createOpeningSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid opening fields' });
    return;
  }

  const db = getDb();
  const id = `op_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const { name, eco, side, family, description, difficulty } = parsed.data;

  db.prepare(
    `INSERT INTO openings (id, user_id, slug, name, eco, side, family, description, difficulty, is_curated, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(id, req.user!.id, slugify(name), name, eco || 'A00', side, family, description, difficulty, now, now);

  const opening = getOpeningByIdForUser(id, req.user!.id);
  res.status(201).json({ opening });
});

openingsRouter.post('/import-pgn', (req: AuthenticatedRequest, res) => {
  const parsed = importPgnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PGN import request' });
    return;
  }

  let tree;
  try {
    tree = parsePgnToTree(parsed.data.pgn);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse PGN' });
    return;
  }

  if (tree.nodes.length === 0) {
    res.status(400).json({ error: 'No valid chess moves were found in that PGN' });
    return;
  }

  const db = getDb();
  const openingId = `op_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const finalName = parsed.data.name || tree.detectedOpeningName || 'Imported Repertoire';
  const finalEco = parsed.data.eco || tree.detectedEco || 'A00';

  const idMap = new Map<string, string>();
  for (const n of tree.nodes) {
    idMap.set(n.tempId, `nd_${crypto.randomUUID()}`);
  }

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO openings (id, user_id, slug, name, eco, side, family, description, difficulty, is_curated, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Tournament', 0, ?, ?)`
    ).run(
      openingId,
      req.user!.id,
      slugify(finalName),
      finalName,
      finalEco,
      parsed.data.side,
      parsed.data.family,
      parsed.data.description,
      now,
      now
    );

    const insertNode = db.prepare(
      `INSERT INTO move_nodes (
        id, opening_id, parent_id, ply, san, uci, fen_before, fen_after,
        variation_name, comment, nag, is_mainline, is_trap, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const n of tree.nodes) {
      insertNode.run(
        idMap.get(n.tempId)!,
        openingId,
        n.parentTempId ? idMap.get(n.parentTempId)! : null,
        n.ply,
        n.san,
        n.uci,
        n.fenBefore,
        n.fenAfter,
        n.variationName,
        n.comment,
        n.nag,
        n.isMainline ? 1 : 0,
        n.isTrap ? 1 : 0,
        n.sortOrder
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save imported PGN' });
    return;
  }

  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  const nodes = getMoveNodesForOpening(openingId);
  res.status(201).json({ opening, nodes, importedCount: nodes.length });
});

openingsRouter.post('/:id/clone', (req: AuthenticatedRequest, res) => {
  const sourceId = String(req.params.id);
  const source = getOpeningByIdForUser(sourceId, req.user!.id);
  if (!source) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }

  const sourceNodes = getMoveNodesForOpening(source.id);
  const db = getDb();
  const newOpeningId = `op_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const newName = `${source.name} (Personal)`;

  const idMap = new Map<string, string>();
  for (const n of sourceNodes) {
    idMap.set(n.id, `nd_${crypto.randomUUID()}`);
  }

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO openings (id, user_id, slug, name, eco, side, family, description, difficulty, is_curated, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      newOpeningId,
      req.user!.id,
      slugify(newName),
      newName,
      source.eco,
      source.side,
      source.family,
      source.description,
      source.difficulty,
      now,
      now
    );

    const insertNode = db.prepare(
      `INSERT INTO move_nodes (
        id, opening_id, parent_id, ply, san, uci, fen_before, fen_after,
        variation_name, comment, nag, is_mainline, is_trap, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const n of sourceNodes) {
      insertNode.run(
        idMap.get(n.id)!,
        newOpeningId,
        n.parentId ? idMap.get(n.parentId)! : null,
        n.ply,
        n.san,
        n.uci,
        n.fenBefore,
        n.fenAfter,
        n.variationName,
        n.comment,
        n.nag,
        n.isMainline ? 1 : 0,
        n.isTrap ? 1 : 0,
        n.sortOrder
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to clone opening' });
    return;
  }

  const opening = getOpeningByIdForUser(newOpeningId, req.user!.id);
  res.status(201).json({ opening });
});

openingsRouter.post('/:id/nodes', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }
  if (opening.userId !== req.user!.id) {
    res.status(403).json({ error: 'Clone curated openings first to edit their move tree' });
    return;
  }

  const parsed = addNodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid move payload' });
    return;
  }

  const db = getDb();
  let fenBefore = new Chess().fen();
  let ply = 1;

  if (parsed.data.parentId) {
    const parent = db
      .prepare('SELECT id, ply, fen_after FROM move_nodes WHERE id = ? AND opening_id = ?')
      .get(parsed.data.parentId, opening.id) as { id: string; ply: number; fen_after: string } | undefined;
    if (!parent) {
      res.status(404).json({ error: 'Parent move node not found' });
      return;
    }
    fenBefore = parent.fen_after;
    ply = parent.ply + 1;
  }

  const chess = new Chess(fenBefore);
  let move;
  try {
    const raw = parsed.data.sanOrUci;
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(raw)) {
      move = chess.move({
        from: raw.slice(0, 2),
        to: raw.slice(2, 4),
        promotion: raw[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
    } else {
      move = chess.move(raw);
    }
  } catch {
    move = null;
  }

  if (!move) {
    res.status(400).json({ error: `Illegal move "${parsed.data.sanOrUci}" in this position` });
    return;
  }

  const uci = `${move.from}${move.to}${move.promotion ?? ''}`;

  // Return existing child if already present at this parent
  const existing = (parsed.data.parentId
    ? db
        .prepare('SELECT id FROM move_nodes WHERE opening_id = ? AND parent_id = ? AND uci = ?')
        .get(opening.id, parsed.data.parentId, uci)
    : db
        .prepare('SELECT id FROM move_nodes WHERE opening_id = ? AND parent_id IS NULL AND uci = ?')
        .get(opening.id, uci)) as { id: string } | undefined;

  if (existing) {
    const nodes = getMoveNodesForOpening(opening.id);
    const node = nodes.find((n) => n.id === existing.id);
    res.json({ node, nodes, alreadyExisted: true });
    return;
  }

  const siblingCountRow = (parsed.data.parentId
    ? db
        .prepare('SELECT COUNT(*) as cnt FROM move_nodes WHERE opening_id = ? AND parent_id = ?')
        .get(opening.id, parsed.data.parentId)
    : db
        .prepare('SELECT COUNT(*) as cnt FROM move_nodes WHERE opening_id = ? AND parent_id IS NULL')
        .get(opening.id)) as { cnt: number };

  const sortOrder = siblingCountRow.cnt;
  const nodeId = `nd_${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO move_nodes (
      id, opening_id, parent_id, ply, san, uci, fen_before, fen_after,
      variation_name, comment, nag, is_mainline, is_trap, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nodeId,
    opening.id,
    parsed.data.parentId,
    ply,
    move.san,
    uci,
    fenBefore,
    chess.fen(),
    parsed.data.variationName ?? null,
    parsed.data.comment,
    parsed.data.nag ?? null,
    sortOrder === 0 ? 1 : 0,
    parsed.data.isTrap ? 1 : 0,
    sortOrder
  );

  db.prepare('UPDATE openings SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), opening.id);

  const nodes = getMoveNodesForOpening(opening.id);
  const node = nodes.find((n) => n.id === nodeId);
  res.status(201).json({ node, nodes });
});

openingsRouter.patch('/:id/nodes/:nodeId', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const nodeId = String(req.params.nodeId);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening || opening.userId !== req.user!.id) {
    res.status(403).json({ error: 'You can only edit your own custom or cloned openings' });
    return;
  }

  const parsed = updateNodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload' });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM move_nodes WHERE id = ? AND opening_id = ?')
    .get(nodeId, opening.id) as { variation_name: string | null; comment: string; nag: string | null; is_trap: number; is_mainline: number } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Move node not found' });
    return;
  }

  db.prepare(
    `UPDATE move_nodes
     SET variation_name = ?, comment = ?, nag = ?, is_trap = ?, is_mainline = ?
     WHERE id = ? AND opening_id = ?`
  ).run(
    parsed.data.variationName !== undefined ? parsed.data.variationName : existing.variation_name,
    parsed.data.comment !== undefined ? parsed.data.comment : existing.comment,
    parsed.data.nag !== undefined ? parsed.data.nag : existing.nag,
    parsed.data.isTrap !== undefined ? (parsed.data.isTrap ? 1 : 0) : existing.is_trap,
    parsed.data.isMainline !== undefined ? (parsed.data.isMainline ? 1 : 0) : existing.is_mainline,
    nodeId,
    opening.id
  );

  db.prepare('UPDATE openings SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), opening.id);
  const nodes = getMoveNodesForOpening(opening.id);
  res.json({ nodes });
});

openingsRouter.delete('/:id/nodes/:nodeId', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const nodeId = String(req.params.nodeId);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening || opening.userId !== req.user!.id) {
    res.status(403).json({ error: 'You can only delete moves in your own custom or cloned openings' });
    return;
  }

  const db = getDb();
  db.prepare('DELETE FROM move_nodes WHERE id = ? AND opening_id = ?').run(nodeId, opening.id);
  db.prepare('UPDATE openings SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), opening.id);
  const nodes = getMoveNodesForOpening(opening.id);
  res.json({ nodes });
});

openingsRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }
  if (opening.userId !== req.user!.id) {
    res.status(403).json({ error: 'Curated starter openings cannot be deleted' });
    return;
  }

  const db = getDb();
  db.prepare('DELETE FROM openings WHERE id = ?').run(opening.id);
  res.json({ ok: true });
});

openingsRouter.post('/:id/reset-progress', (req: AuthenticatedRequest, res) => {
  const openingId = String(req.params.id);
  const opening = getOpeningByIdForUser(openingId, req.user!.id);
  if (!opening) {
    res.status(404).json({ error: 'Opening not found' });
    return;
  }

  const db = getDb();
  db.prepare('DELETE FROM card_progress WHERE user_id = ? AND opening_id = ?').run(req.user!.id, opening.id);
  res.json({ ok: true });
});
