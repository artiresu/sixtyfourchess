import type { CardProgress, ChessSide, MoveNode, OpeningSummary } from './types.js';
import { buildChildrenMap, formatMoveLine, isPlayerMovePly } from './tree.js';
import { computeCardMastery } from './srs.js';

export interface LessonPart {
  partNumber: number;
  label: string;
  /** End ply index (exclusive, 0-based index into lesson.nodes) */
  endIndex: number;
  /** Starting index in lesson.nodes for guided walkthrough of this part */
  guideStartIndex: number;
  /** Starting index in lesson.nodes for recall of this part */
  recallStartIndex: number;
  moveRangeLabel: string;
}

export interface OpeningLesson {
  id: string;
  lessonNumber: number;
  openingId: string;
  title: string;
  kind: 'Mainline' | 'Sideline' | 'Sharp trap';
  isMainline: boolean;
  isTrap: boolean;
  nodes: MoveNode[];
  /** Index in `nodes` where this variation diverges from earlier lessons (0 for mainline) */
  branchIndex: number;
  /** Opponent move that triggers this variation (if diverging on an opponent move) */
  triggerMoveLabel: string | null;
  triggerLinePreview: string;
  /** Leading prefix index (<= branchIndex) already learned by the user */
  knownPrefixIndex: number;
  goalSummary: string;
  planBullets: string[];
  conceptSquares: string[];
  totalMoves: number;
  trainableNodeIds: string[];
  learnedCount: number;
  masteredCount: number;
  status: 'not_started' | 'in_progress' | 'completed';
  parts: LessonPart[];
}

export interface CourseOverviewItem {
  opening: OpeningSummary;
  totalLessons: number;
  completedLessons: number;
  inProgressLessons: number;
  learnedPositions: number;
  trainablePositions: number;
  masteryPercent: number;
  nextLessonId: string | null;
  nextLessonNumber: number | null;
  nextLessonTitle: string | null;
}

function getMoveTag(node: MoveNode): string {
  const num = Math.ceil(node.ply / 2);
  return node.ply % 2 === 1 ? `${num}.${node.san}` : `${num}...${node.san}`;
}

/**
 * Extracts pedagogically ordered variation lessons from any opening move tree
 * (works automatically for curated 6 flagship openings and custom/PGN imports).
 */
export function extractOpeningLessons(
  opening: Pick<OpeningSummary, 'id' | 'name' | 'side' | 'description'>,
  nodes: MoveNode[],
  progressByNodeId: Map<string, CardProgress>,
  now: Date = new Date()
): OpeningLesson[] {
  if (nodes.length === 0) return [];

  const childrenMap = buildChildrenMap(nodes);
  const rawPaths: MoveNode[][] = [];

  function dfs(parentId: string | null, trail: MoveNode[]): void {
    const kids = childrenMap.get(parentId) ?? [];
    if (kids.length === 0) {
      if (trail.length > 0) rawPaths.push(trail);
      return;
    }
    for (const child of kids) {
      dfs(child.id, [...trail, child]);
    }
  }
  dfs(null, []);

  // Sort pedagogically: mainline first, then regular sidelines, then sharp traps
  rawPaths.sort((a, b) => {
    const aMain = a.every((n) => n.isMainline) ? 0 : 1;
    const bMain = b.every((n) => n.isMainline) ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;

    const aTrap = a.some((n) => n.isTrap) ? 1 : 0;
    const bTrap = b.some((n) => n.isTrap) ? 1 : 0;
    if (aTrap !== bTrap) return aTrap - bTrap;

    return 0;
  });

  const seenNodeIds = new Set<string>();
  const lessons: OpeningLesson[] = [];

  for (let idx = 0; idx < rawPaths.length; idx++) {
    const path = rawPaths[idx];
    const isMainline = idx === 0 || path.every((n) => n.isMainline);
    const isTrap = path.some((n) => n.isTrap);
    const kind: OpeningLesson['kind'] = isMainline
      ? 'Mainline'
      : isTrap
        ? 'Sharp trap'
        : 'Sideline';

    // Find first node that did not appear in any earlier lesson
    let branchIndex = 0;
    if (idx > 0) {
      const firstNew = path.findIndex((n) => !seenNodeIds.has(n.id));
      branchIndex = firstNew === -1 ? 0 : firstNew;
    }

    // Pick clearest variation title (prefer variationName at or after branchIndex)
    let title = '';
    for (let i = path.length - 1; i >= branchIndex; i--) {
      if (path[i].variationName) {
        title = path[i].variationName!;
        break;
      }
    }
    if (!title) {
      for (let i = path.length - 1; i >= 0; i--) {
        if (path[i].variationName) {
          title = path[i].variationName!;
          break;
        }
      }
    }
    if (!title) {
      title =
        isMainline
          ? `${opening.name} Mainline`
          : `Variation ${getMoveTag(path[branchIndex])}`;
    }

    // Identify the trigger/deviation move for Lesson 2+
    let triggerMoveLabel: string | null = null;
    if (branchIndex > 0) {
      const branchNode = path[branchIndex];
      // If the player branches off voluntarily, show that move; if opponent deviated, highlight opponent's deviation
      triggerMoveLabel = getMoveTag(branchNode);
    }

    const triggerPreviewSlice = path.slice(0, Math.min(path.length, Math.max(branchIndex + 2, 6)));
    const triggerLinePreview = formatMoveLine(triggerPreviewSlice);

    // Build an authentic strategic goal summary from move comments in this variation
    const newComments = path
      .slice(branchIndex)
      .filter((n) => n.comment && n.comment.trim().length > 0)
      .map((n) => n.comment.trim());
    const fallbackComments = path
      .filter((n) => n.comment && n.comment.trim().length > 0)
      .map((n) => n.comment.trim());
    const goalSummary =
      newComments[0] ||
      fallbackComments[0] ||
      opening.description ||
      `Learn the ${title} continuation for ${opening.side === 'white' ? 'White' : 'Black'}.`;

    // Extract up to 3 concise strategic plan bullets & key tactical target squares for the Lesson Brief
    const planBullets: string[] = [];
    const conceptSquaresSet = new Set<string>();
    const playerNodesInLine = path.filter((n) => isPlayerMovePly(n.ply, opening.side));
    const salientNodes = playerNodesInLine.filter((n) => n.ply > branchIndex && n.comment.trim().length > 0);
    const pool = salientNodes.length > 0 ? salientNodes : playerNodesInLine.filter((n) => n.comment.trim().length > 0);

    for (const node of pool) {
      if (planBullets.length < 3) {
        const prefix = getMoveTag(node);
        planBullets.push(`${prefix}: ${node.comment.trim()}`);
      }
      if (conceptSquaresSet.size < 3 && node.uci.length >= 4) {
        conceptSquaresSet.add(node.uci.slice(2, 4));
      }
    }
    if (conceptSquaresSet.size === 0 && path.length > 0) {
      const keyNode = path[Math.min(path.length - 1, Math.max(branchIndex, 2))];
      if (keyNode.uci.length >= 4) conceptSquaresSet.add(keyNode.uci.slice(2, 4));
    }
    const conceptSquares = [...conceptSquaresSet];

    // Progress metrics across trainable moves in this path
    const trainableNodes = path.filter((n) => isPlayerMovePly(n.ply, opening.side));
    const trainableNodeIds = trainableNodes.map((n) => n.id);
    let learnedCount = 0;
    let masteredCount = 0;

    for (const tn of trainableNodes) {
      const prog = progressByNodeId.get(tn.id) ?? null;
      if (prog && prog.correctCount > 0) {
        learnedCount += 1;
        if (computeCardMastery(prog, now) >= 65) masteredCount += 1;
      }
    }

    const status: OpeningLesson['status'] =
      trainableNodes.length > 0 && learnedCount === trainableNodes.length
        ? 'completed'
        : learnedCount > 0
          ? 'in_progress'
          : 'not_started';

    // Smart prefix handling: check how much of the shared trunk before branchIndex is already learned
    let knownPrefixIndex = 0;
    if (branchIndex > 0) {
      let allPrefixLearned = true;
      for (let i = 0; i < branchIndex; i++) {
        const n = path[i];
        if (isPlayerMovePly(n.ply, opening.side)) {
          const prog = progressByNodeId.get(n.id);
          if (!prog || prog.correctCount === 0) {
            allPrefixLearned = false;
            break;
          }
        }
      }
      if (allPrefixLearned) {
        // Stop right at the opponent's branching move (if opponent branched) so we visually animate it,
        // or right before the player's branching move!
        const branchNode = path[branchIndex];
        knownPrefixIndex = isPlayerMovePly(branchNode.ply, opening.side)
          ? branchIndex
          : Math.max(0, branchIndex);
      }
    }

    // Progressive 2-part chunking for deep lines (> 6 full moves, and at least 6 player moves to learn)
    const totalMoves = Math.ceil(path.length / 2);
    const guideEntryIndex = knownPrefixIndex;
    const remainingPlayerMoves = path
      .slice(guideEntryIndex)
      .filter((n) => isPlayerMovePly(n.ply, opening.side)).length;

    const parts: LessonPart[] = [];
    if (totalMoves > 6 && remainingPlayerMoves >= 6) {
      // Find index right after the player's 6th move (or midpoint of remaining player moves)
      const targetFirstPartPlayerMoves =
        guideEntryIndex === 0 ? 6 : Math.ceil(remainingPlayerMoves / 2);
      let seenPlayer = 0;
      let splitIndex = path.length;
      for (let i = guideEntryIndex; i < path.length; i++) {
        if (isPlayerMovePly(path[i].ply, opening.side)) {
          seenPlayer += 1;
          if (seenPlayer === targetFirstPartPlayerMoves) {
            // Include the immediate next opponent move if one exists so transition feels natural? No, end on player's move!
            splitIndex = i + 1;
            break;
          }
        }
      }

      if (splitIndex > guideEntryIndex + 2 && splitIndex < path.length - 1) {
        const part1EndMove = Math.ceil(path[splitIndex - 1].ply / 2);
        const part2StartMove = Math.max(part1EndMove + 1, Math.ceil(path[splitIndex].ply / 2));
        parts.push({
          partNumber: 1,
          label: 'Part 1: Foundation',
          endIndex: splitIndex,
          guideStartIndex: guideEntryIndex,
          recallStartIndex: 0,
          moveRangeLabel: `Moves 1–${part1EndMove}`,
        });
        parts.push({
          partNumber: 2,
          label: 'Part 2: Deep theory',
          endIndex: path.length,
          guideStartIndex: splitIndex,
          recallStartIndex: 0, // Full connected recall from move 1!
          moveRangeLabel: `Moves ${part2StartMove}–${totalMoves} + full line`,
        });
      }
    }

    if (parts.length === 0) {
      parts.push({
        partNumber: 1,
        label: 'Complete variation',
        endIndex: path.length,
        guideStartIndex: guideEntryIndex,
        recallStartIndex: 0,
        moveRangeLabel: `Moves 1–${totalMoves}`,
      });
    }

    for (const n of path) seenNodeIds.add(n.id);

    lessons.push({
      id: `${opening.id}_L${idx + 1}`,
      lessonNumber: idx + 1,
      openingId: opening.id,
      title,
      kind,
      isMainline,
      isTrap,
      nodes: path,
      branchIndex,
      triggerMoveLabel,
      triggerLinePreview,
      knownPrefixIndex,
      goalSummary,
      planBullets,
      conceptSquares,
      totalMoves,
      trainableNodeIds,
      learnedCount,
      masteredCount,
      status,
      parts,
    });
  }

  return lessons;
}

export function summarizeCourseOverview(
  opening: OpeningSummary,
  nodes: MoveNode[],
  progressByNodeId: Map<string, CardProgress>,
  now: Date = new Date()
): CourseOverviewItem {
  const lessons = extractOpeningLessons(opening, nodes, progressByNodeId, now);
  const completedLessons = lessons.filter((l) => l.status === 'completed').length;
  const inProgressLessons = lessons.filter((l) => l.status === 'in_progress').length;
  const nextLesson = lessons.find((l) => l.status !== 'completed') ?? lessons[0] ?? null;

  const trainable = nodes.filter((n) => isPlayerMovePly(n.ply, opening.side));
  let learnedPositions = 0;
  let masterySum = 0;
  for (const n of trainable) {
    const p = progressByNodeId.get(n.id) ?? null;
    if (p && p.correctCount > 0) learnedPositions += 1;
    masterySum += computeCardMastery(p, now);
  }

  return {
    opening,
    totalLessons: lessons.length,
    completedLessons,
    inProgressLessons,
    learnedPositions,
    trainablePositions: trainable.length,
    masteryPercent: trainable.length > 0 ? Math.round(masterySum / trainable.length) : 0,
    nextLessonId: nextLesson?.id ?? null,
    nextLessonNumber: nextLesson?.lessonNumber ?? null,
    nextLessonTitle: nextLesson?.title ?? null,
  };
}
