import { Chess } from 'chess.js';
import type { ChessSide } from '../../../shared/src/types.js';

export interface CuratedMoveStep {
  san: string;
  comment?: string;
  variationName?: string;
  nag?: string;
  isTrap?: boolean;
}

export interface CuratedLineDef {
  name: string;
  isMainline?: boolean;
  isTrap?: boolean;
  moves: Array<string | CuratedMoveStep>;
}

export interface BuiltMoveNode {
  id: string;
  parentId: string | null;
  ply: number;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  variationName: string | null;
  comment: string;
  nag: string | null;
  isMainline: boolean;
  isTrap: boolean;
  sortOrder: number;
}

export interface CuratedOpeningDef {
  id: string;
  slug: string;
  name: string;
  eco: string;
  side: ChessSide;
  family: string;
  description: string;
  difficulty: 'Club' | 'Tournament' | 'Deep Theory';
  lines: CuratedLineDef[];
}

export interface BuiltOpeningCatalogItem {
  id: string;
  slug: string;
  name: string;
  eco: string;
  side: ChessSide;
  family: string;
  description: string;
  difficulty: 'Club' | 'Tournament' | 'Deep Theory';
  nodes: BuiltMoveNode[];
}

export function buildCuratedOpening(def: CuratedOpeningDef): BuiltOpeningCatalogItem {
  const nodes: BuiltMoveNode[] = [];
  const lookup = new Map<string, BuiltMoveNode>();
  const childCount = new Map<string, number>();

  for (const line of def.lines) {
    const chess = new Chess();
    let parentId: string | null = null;
    let firstDiverged = false;

    for (let i = 0; i < line.moves.length; i++) {
      const rawStep = line.moves[i];
      const step: CuratedMoveStep =
        typeof rawStep === 'string' ? { san: rawStep } : rawStep;
      const fenBefore = chess.fen();
      const move = chess.move(step.san);
      if (!move) {
        throw new Error(
          `[${def.name} / ${line.name}] Illegal move "${step.san}" at ply ${i + 1} (FEN: ${fenBefore})`
        );
      }
      const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
      const key = `${parentId ?? 'ROOT'}::${uci}`;
      const existing = lookup.get(key);

      if (existing) {
        if (step.comment && !existing.comment) {
          existing.comment = step.comment;
        }
        if (step.variationName && !existing.variationName) {
          existing.variationName = step.variationName;
        }
        if (step.nag && !existing.nag) {
          existing.nag = step.nag;
        }
        if (line.isMainline) {
          existing.isMainline = true;
        }
        parentId = existing.id;
      } else {
        const parentKey = parentId ?? 'ROOT';
        const sortOrder = childCount.get(parentKey) ?? 0;
        childCount.set(parentKey, sortOrder + 1);

        // Attach the line's name at the first move where a sideline branches off
        const varLabel =
          step.variationName ??
          (!firstDiverged && !line.isMainline ? line.name : i === 0 && line.isMainline ? line.name : null);
        if (!line.isMainline && !firstDiverged) {
          firstDiverged = true;
        }

        const nodeId = `${def.id}_n${nodes.length + 1}`;
        const built: BuiltMoveNode = {
          id: nodeId,
          parentId,
          ply: i + 1,
          san: move.san,
          uci,
          fenBefore,
          fenAfter: chess.fen(),
          variationName: varLabel,
          comment: step.comment ?? '',
          nag: step.nag ?? null,
          isMainline: Boolean(line.isMainline),
          isTrap: Boolean(step.isTrap || (line.isTrap && firstDiverged)),
          sortOrder,
        };
        nodes.push(built);
        lookup.set(key, built);
        parentId = nodeId;
      }
    }
  }

  return {
    id: def.id,
    slug: def.slug,
    name: def.name,
    eco: def.eco,
    side: def.side,
    family: def.family,
    description: def.description,
    difficulty: def.difficulty,
    nodes,
  };
}
