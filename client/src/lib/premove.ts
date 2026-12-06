import type { PieceCode } from './pieces';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

function sqToXY(sq: string): { x: number; y: number } {
  return {
    x: FILES.indexOf(sq[0] as (typeof FILES)[number]),
    y: RANKS.indexOf(sq[1] as (typeof RANKS)[number]),
  };
}

function xyToSq(x: number, y: number): string | null {
  if (x < 0 || x > 7 || y < 0 || y > 7) return null;
  return `${FILES[x]}${RANKS[y]}`;
}

/**
 * Returns Chess.com / Lichess-style speculative premove target squares for a piece.
 * Unlike legal moves, premoves allow speculative captures, moving through pieces that
 * might vacate, and king-to-castling squares, then validate legality when the turn arrives.
 */
export function getPremoveTargets(piece: PieceCode, fromSq: string): Set<string> {
  const targets = new Set<string>();
  const color = piece[0] as 'w' | 'b';
  const type = piece[1];
  const { x, y } = sqToXY(fromSq);
  if (x < 0 || y < 0) return targets;

  const add = (nx: number, ny: number) => {
    const sq = xyToSq(nx, ny);
    if (sq && sq !== fromSq) targets.add(sq);
  };

  if (type === 'P') {
    const dir = color === 'w' ? 1 : -1;
    // 1 square forward + forward diagonals (for speculative captures / en passant)
    add(x, y + dir);
    add(x - 1, y + dir);
    add(x + 1, y + dir);
    // 2 squares forward from starting rank
    if ((color === 'w' && y === 1) || (color === 'b' && y === 6)) {
      add(x, y + dir * 2);
    }
    return targets;
  }

  if (type === 'N') {
    const jumps = [
      [1, 2],
      [2, 1],
      [2, -1],
      [1, -2],
      [-1, -2],
      [-2, -1],
      [-2, 1],
      [-1, 2],
    ];
    for (const [dx, dy] of jumps) add(x + dx, y + dy);
    return targets;
  }

  if (type === 'K') {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx !== 0 || dy !== 0) add(x + dx, y + dy);
      }
    }
    // Castling squares from home king square
    if (color === 'w' && fromSq === 'e1') {
      targets.add('g1');
      targets.add('c1');
    } else if (color === 'b' && fromSq === 'e8') {
      targets.add('g8');
      targets.add('c8');
    }
    return targets;
  }

  const dirs: Array<[number, number]> = [];
  if (type === 'B' || type === 'Q') {
    dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  }
  if (type === 'R' || type === 'Q') {
    dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  }

  for (const [dx, dy] of dirs) {
    for (let step = 1; step <= 7; step++) {
      const sq = xyToSq(x + dx * step, y + dy * step);
      if (!sq) break;
      targets.add(sq);
    }
  }

  return targets;
}
