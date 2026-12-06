import type {
  BranchMasteryNode,
  CardProgress,
  ChessSide,
  MoveNode,
  TroubleSpot,
} from './types.js';
import { computeCardMastery, isCardDue, isWeakSpot } from './srs.js';

export function isPlayerMovePly(ply: number, side: ChessSide): boolean {
  // ply 1, 3, 5... are White's moves; ply 2, 4, 6... are Black's moves
  return side === 'white' ? ply % 2 === 1 : ply % 2 === 0;
}

export function normalizeFenKey(fen: string): string {
  // Position + turn + castling + en-passant (ignore halfmove/fullmove clocks)
  return fen.split(' ').slice(0, 4).join(' ');
}

export function buildNodeMap(nodes: MoveNode[]): Map<string, MoveNode> {
  const map = new Map<string, MoveNode>();
  for (const n of nodes) {
    map.set(n.id, n);
  }
  return map;
}

export function buildChildrenMap(nodes: MoveNode[]): Map<string | null, MoveNode[]> {
  const map = new Map<string | null, MoveNode[]>();
  const sorted = [...nodes].sort((a, b) => a.sortOrder - b.sortOrder || a.ply - b.ply);
  for (const n of sorted) {
    const key = n.parentId ?? null;
    const list = map.get(key) ?? [];
    list.push(n);
    map.set(key, list);
  }
  return map;
}

export function getPathFromRoot(nodeId: string, nodeMap: Map<string, MoveNode>): MoveNode[] {
  const path: MoveNode[] = [];
  let current = nodeMap.get(nodeId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.push(current);
    current = current.parentId ? nodeMap.get(current.parentId) : undefined;
  }
  path.reverse();
  return path;
}

export function formatMoveLine(nodes: MoveNode[]): string {
  const parts: string[] = [];
  for (const n of nodes) {
    const moveNum = Math.ceil(n.ply / 2);
    if (n.ply % 2 === 1) {
      parts.push(`${moveNum}.${n.san}`);
    } else if (parts.length === 0) {
      parts.push(`${moveNum}...${n.san}`);
    } else {
      parts.push(n.san);
    }
  }
  return parts.join(' ');
}

export function countLeafLines(nodes: MoveNode[]): number {
  if (nodes.length === 0) return 0;
  const parentIds = new Set<string>();
  for (const n of nodes) {
    if (n.parentId) parentIds.add(n.parentId);
  }
  let leaves = 0;
  for (const n of nodes) {
    if (!parentIds.has(n.id)) leaves += 1;
  }
  return leaves;
}

export function getMaxDepthMoves(nodes: MoveNode[]): number {
  let maxPly = 0;
  for (const n of nodes) {
    if (n.ply > maxPly) maxPly = n.ply;
  }
  return Math.ceil(maxPly / 2);
}

export function buildBranchMasteryTree(
  nodes: MoveNode[],
  side: ChessSide,
  progressByNodeId: Map<string, CardProgress>,
  now: Date = new Date()
): BranchMasteryNode[] {
  const childrenMap = buildChildrenMap(nodes);

  function buildSubtree(parentId: string | null): BranchMasteryNode[] {
    const kids = childrenMap.get(parentId) ?? [];
    return kids.map((node) => {
      const children = buildSubtree(node.id);
      const isTrainable = isPlayerMovePly(node.ply, side);
      const prog = progressByNodeId.get(node.id) ?? null;
      const ownMastery = isTrainable ? computeCardMastery(prog, now) : 0;
      const totalAttempts = prog ? prog.correctCount + prog.wrongCount : 0;
      const accuracy = totalAttempts > 0 && prog ? Math.round((prog.correctCount / totalAttempts) * 100) : null;

      let totalTrainableInSubtree = isTrainable ? 1 : 0;
      let studiedInSubtree = isTrainable && prog && totalAttempts > 0 ? 1 : 0;
      let dueCount = isTrainable && isCardDue(prog, now) ? 1 : 0;
      let weakCount = isTrainable && isWeakSpot(prog) ? 1 : 0;
      let masterySum = isTrainable ? ownMastery : 0;

      for (const child of children) {
        totalTrainableInSubtree += child.totalTrainableInSubtree;
        studiedInSubtree += child.studiedInSubtree;
        dueCount += child.dueCount;
        weakCount += child.weakCount;
        masterySum += child.masteryScore * child.totalTrainableInSubtree;
      }

      const subtreeMastery =
        totalTrainableInSubtree > 0 ? Math.round(masterySum / totalTrainableInSubtree) : 0;

      return {
        nodeId: node.id,
        san: node.san,
        ply: node.ply,
        variationName: node.variationName,
        isTrainable,
        isTrap: node.isTrap,
        isMainline: node.isMainline,
        masteryScore: isTrainable ? ownMastery : subtreeMastery,
        accuracy,
        state: prog?.state ?? 'new',
        dueCount,
        weakCount,
        totalTrainableInSubtree,
        studiedInSubtree,
        children,
      };
    });
  }

  return buildSubtree(null);
}

export function extractTroubleSpots(
  openingId: string,
  openingName: string,
  openingSide: ChessSide,
  nodes: MoveNode[],
  progressByNodeId: Map<string, CardProgress>,
  now: Date = new Date()
): TroubleSpot[] {
  const nodeMap = buildNodeMap(nodes);
  const spots: TroubleSpot[] = [];

  for (const node of nodes) {
    if (!isPlayerMovePly(node.ply, openingSide)) continue;
    const prog = progressByNodeId.get(node.id) ?? null;
    if (!prog || !isWeakSpot(prog)) continue;
    const total = prog.correctCount + prog.wrongCount;
    const accuracy = total > 0 ? Math.round((prog.correctCount / total) * 100) : 0;
    const path = getPathFromRoot(node.id, nodeMap);
    const parentPath = path.slice(0, -1);
    const lineSummary = parentPath.length > 0 ? formatMoveLine(parentPath) : 'Starting position';

    // Walk up path to find nearest variation name
    let varName = node.variationName;
    if (!varName) {
      for (let i = path.length - 1; i >= 0; i--) {
        if (path[i].variationName) {
          varName = path[i].variationName;
          break;
        }
      }
    }

    spots.push({
      nodeId: node.id,
      openingId,
      openingName,
      openingSide,
      variationName: varName,
      san: node.san,
      ply: node.ply,
      fenBefore: node.fenBefore,
      comment: node.comment,
      lineSummary,
      accuracy,
      lapses: prog.lapses,
      wrongCount: prog.wrongCount,
      masteryScore: computeCardMastery(prog, now),
      lastReviewedAt: prog.lastReviewedAt,
    });
  }

  spots.sort((a, b) => a.masteryScore - b.masteryScore || b.wrongCount - a.wrongCount || a.accuracy - b.accuracy);
  return spots;
}
