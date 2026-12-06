import { Chess, type Square } from 'chess.js';
import { detectEcoFromLine } from '../../../shared/src/pgn.js';
import type { ChessSide, ExternalGameSummary } from '../../../shared/src/types.js';
import { formatEvalLabel, stockfish, type EngineAnalysis } from './stockfish';

export type ReviewClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export type ReviewSpeedPreset = 'fast' | 'deep';

export interface ReviewBadgeMeta {
  key: ReviewClassification;
  label: string;
  symbol: string;
  tone: ReviewClassification;
  isKeyMoment: boolean;
}

export const CLASSIFICATION_META: Record<ReviewClassification, ReviewBadgeMeta> = {
  brilliant: { key: 'brilliant', label: 'Brilliant', symbol: '!!', tone: 'brilliant', isKeyMoment: true },
  great: { key: 'great', label: 'Great', symbol: '!', tone: 'great', isKeyMoment: true },
  best: { key: 'best', label: 'Best', symbol: '★', tone: 'best', isKeyMoment: false },
  excellent: { key: 'excellent', label: 'Excellent', symbol: '✓', tone: 'excellent', isKeyMoment: false },
  good: { key: 'good', label: 'Good', symbol: '•', tone: 'good', isKeyMoment: false },
  book: { key: 'book', label: 'Book', symbol: 'B', tone: 'book', isKeyMoment: false },
  inaccuracy: { key: 'inaccuracy', label: 'Inaccuracy', symbol: '?!', tone: 'inaccuracy', isKeyMoment: true },
  mistake: { key: 'mistake', label: 'Mistake', symbol: '?', tone: 'mistake', isKeyMoment: true },
  miss: { key: 'miss', label: 'Miss', symbol: '✕', tone: 'miss', isKeyMoment: true },
  blunder: { key: 'blunder', label: 'Blunder', symbol: '??', tone: 'blunder', isKeyMoment: true },
};

export interface ParsedGamePly {
  ply: number; // 1-based
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  captured: string | null;
  isCheck: boolean;
  isCheckmate: boolean;
  clockLabel: string | null;
}

export interface AnalyzedMove extends ParsedGamePly {
  analyzed: boolean;
  evalBeforeWhiteCp: number;
  mateBeforeWhite: number | null;
  evalAfterWhiteCp: number;
  mateAfterWhite: number | null;
  winBeforeWhite: number; // 0..100
  winAfterWhite: number; // 0..100
  winDrop: number; // 0..100 for the side that moved
  cpLoss: number;
  accuracy: number; // 0..100 for this move
  classification: ReviewClassification;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestLineSan: string[];
  bestLineUci: string[];
  refutationLineSan: string[];
  coachNote: string;
}

export interface SideReviewStats {
  accuracy: number | null;
  acpl: number | null;
  counts: Record<ReviewClassification, number>;
}

export interface GameReviewReport {
  startFen: string;
  totalPlies: number;
  analyzedPlies: number;
  complete: boolean;
  engineLabel: string;
  depthUsed: number;
  moves: AnalyzedMove[];
  white: SideReviewStats;
  black: SideReviewStats;
  keyMomentPlies: number[];
}

export const SAMPLE_ANALYSIS_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2025.03.14"]
[White "ClubPlayer"]
[Black "TacticalRival"]
[WhiteElo "1460"]
[BlackElo "1485"]
[Result "1-0"]
[ECO "C50"]
[Opening "Italian Game: Two Knights Defense"]
[TimeControl "600"]
[Termination "ClubPlayer won by checkmate"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7 7. Qf3+ Ke6
8. Nc3 Nb4 9. Qe4 c6 10. a3 Na6 11. d4 Nc7 12. Qxe5+ Kd7 13. Nxd5 Nxd5
14. Bxd5 cxd5 15. Qxd5+ Kc7 16. Bf4+ Bd6 17. Qc5+ Kb8 18. Bxd6+ Qxd6
19. Qxd6# 1-0`;

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const COMMON_BOOK_LINES: string[][] = [
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'd5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4'],
  ['e4', 'e5', 'Nc3', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'd6', 'd4'],
  ['e4', 'e5', 'f4', 'exf4'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4'],
  ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4'],
  ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4'],
  ['e4', 'c5', 'c3', 'Nf6'],
  ['e4', 'c5', 'Nc3', 'Nc6'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4'],
  ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'],
  ['e4', 'e6', 'd4', 'd5', 'e5', 'c5'],
  ['e4', 'e6', 'd4', 'd5', 'Nd2'],
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3'],
  ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6'],
  ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6'],
  ['e4', 'b6', 'd4', 'Bb7', 'Bd3', 'e6'],
  ['e4', 'Nf6', 'e5', 'Nd5'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'],
  ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6'],
  ['d4', 'd5', 'c4', 'dxc4'],
  ['d4', 'd5', 'Bf4', 'Nf6', 'e3'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'],
  ['d4', 'Nf6', 'c4', 'c5', 'd5'],
  ['d4', 'Nf6', 'Bf4', 'd5', 'e3'],
  ['d4', 'f5', 'g3', 'Nf6'],
  ['c4', 'e5', 'Nc3', 'Nf6'],
  ['c4', 'Nf6', 'Nc3', 'e6'],
  ['Nf3', 'd5', 'g3', 'Nf6'],
];

function emptyCounts(): Record<ReviewClassification, number> {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

function getMaterialForSide(fen: string, side: 'w' | 'b'): number {
  const chess = new Chess(fen);
  let total = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.color === side) {
        total += PIECE_VALUES[cell.type] ?? 0;
      }
    }
  }
  return total;
}

function getNetMaterialForSide(fen: string, side: 'w' | 'b'): number {
  const opp = side === 'w' ? 'b' : 'w';
  return getMaterialForSide(fen, side) - getMaterialForSide(fen, opp);
}

/**
 * Standard Lichess / Chess.com logistic conversion from White's centipawn score to White Win% [0..100].
 */
export function evalToWhiteWinPercent(evalWhiteCp: number, mateWhite: number | null): number {
  if (mateWhite !== null) {
    return mateWhite > 0 ? 100 : 0;
  }
  const clamped = Math.max(-1500, Math.min(1500, evalWhiteCp));
  const win = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.max(0, Math.min(100, win));
}

export function moveAccuracyFromWinDrop(winDrop: number): number {
  const drop = Math.max(0, winDrop);
  const raw = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

function computeSideAccuracy(moves: AnalyzedMove[], color: 'w' | 'b'): SideReviewStats {
  const counts = emptyCounts();
  const sideMoves = moves.filter((m) => m.analyzed && m.color === color);

  for (const m of sideMoves) {
    counts[m.classification] += 1;
  }

  if (sideMoves.length === 0) {
    return { accuracy: null, acpl: null, counts };
  }

  // Volatility-weighted average blended with harmonic mean (matches Lichess/Chess.com feel)
  let weightedSum = 0;
  let totalWeight = 0;
  let invSum = 0;
  let cpLossSum = 0;

  for (let i = 0; i < sideMoves.length; i++) {
    const m = sideMoves[i];
    const windowStart = Math.max(0, i - 2);
    const windowEnd = Math.min(sideMoves.length - 1, i + 2);
    let meanW = 0;
    const countW = windowEnd - windowStart + 1;
    for (let j = windowStart; j <= windowEnd; j++) {
      meanW += sideMoves[j].winBeforeWhite;
    }
    meanW /= countW;
    let variance = 0;
    for (let j = windowStart; j <= windowEnd; j++) {
      const diff = sideMoves[j].winBeforeWhite - meanW;
      variance += diff * diff;
    }
    const stdDev = Math.sqrt(variance / countW);
    const weight = Math.max(0.5, Math.min(12, stdDev / 2 + 0.5));

    weightedSum += m.accuracy * weight;
    totalWeight += weight;
    invSum += 1 / Math.max(5, m.accuracy);
    cpLossSum += Math.min(1000, m.cpLoss);
  }

  const weightedMean = totalWeight > 0 ? weightedSum / totalWeight : 0;
  const harmonicMean = sideMoves.length / invSum;
  const blended = Math.max(0, Math.min(100, (weightedMean + harmonicMean) / 2));

  return {
    accuracy: Number(blended.toFixed(1)),
    acpl: Math.round(cpLossSum / sideMoves.length),
    counts,
  };
}

function computeBookDepth(movesSan: string[], repertoireBookPlies: number): number {
  let maxMatch = repertoireBookPlies;
  for (const line of COMMON_BOOK_LINES) {
    let matched = 0;
    for (let i = 0; i < Math.min(line.length, movesSan.length); i++) {
      if (movesSan[i] !== line[i]) break;
      matched += 1;
    }
    if (matched >= 2 && matched > maxMatch) {
      maxMatch = matched;
    }
  }
  return maxMatch;
}

/**
 * Static Exchange Evaluation (SEE) on `targetSquare` for the side to move in `fen`.
 * Returns the net material gain (>= 0) the side to move can force by trading on `targetSquare`.
 */
function staticExchangeGain(fen: string, targetSquare: Square): number {
  const chess = new Chess(fen);
  const targetPiece = chess.get(targetSquare);
  if (!targetPiece) return 0;

  const gains: number[] = [];
  let onSquareVal = PIECE_VALUES[targetPiece.type] ?? 0;

  for (let depth = 0; depth < 12; depth++) {
    const captures = chess
      .moves({ verbose: true })
      .filter((m) => m.to === targetSquare && Boolean(m.captured));
    if (captures.length === 0) break;

    captures.sort((a, b) => {
      const va = a.piece === 'k' ? 100 : (PIECE_VALUES[a.piece] ?? 0);
      const vb = b.piece === 'k' ? 100 : (PIECE_VALUES[b.piece] ?? 0);
      return va - vb;
    });

    const chosen = captures[0];
    gains.push(onSquareVal);
    onSquareVal = chosen.piece === 'k' ? 100 : (PIECE_VALUES[chosen.piece] ?? 0);

    try {
      const res = chess.move({
        from: chosen.from,
        to: chosen.to,
        promotion: chosen.promotion,
      });
      if (!res) break;
    } catch {
      break;
    }
  }

  if (gains.length === 0) return 0;

  const scores = [...gains];
  for (let i = scores.length - 1; i > 0; i--) {
    scores[i - 1] = scores[i - 1] - Math.max(0, scores[i]);
  }
  return Math.max(0, scores[0]);
}

function isMaterialSacrifice(
  ply: ParsedGamePly,
  refutationLineUci: string[]
): boolean {
  const beforeNet = getNetMaterialForSide(ply.fenBefore, ply.color);
  const afterNet = getNetMaterialForSide(ply.fenAfter, ply.color);

  // 1. Accepted sacrifice along Stockfish's PV: play through the capture sequence
  // (always letting the mover complete immediate recaptures!) so equal trades like Bxc3 Bxc3 net to 0.
  if (refutationLineUci.length >= 2) {
    const chess = new Chess(ply.fenAfter);
    let oppTookSomething = false;
    let settledNet = afterNet;

    const maxPlies = Math.min(6, refutationLineUci.length);
    for (let i = 0; i < maxPlies; i++) {
      const u = refutationLineUci[i];
      if (!u || u.length < 4) break;
      try {
        const m = chess.move({
          from: u.slice(0, 2),
          to: u.slice(2, 4),
          promotion: u[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (!m) break;
        if (i === 0 && m.captured) {
          oppTookSomething = true;
        }
        // Only sample material after an EVEN number of replies (after mover has had a chance to recapture)
        if (i % 2 === 1) {
          settledNet = getNetMaterialForSide(chess.fen(), ply.color);
          // Once the tactical exchange stops (quiet move), stop scanning
          if (!m.captured) break;
        }
      } catch {
        break;
      }
    }

    if (oppTookSomething && beforeNet - settledNet >= 2) {
      return true;
    }
  }

  // 2. Declined sacrifice on the destination square: mover deliberately placed a non-pawn piece
  // where opponent can legally win >= 2 net material via Static Exchange Evaluation (e.g. Nxf7, Bxh7+, Qd6!).
  const chessAfter = new Chess(ply.fenAfter);
  const movedPiece = chessAfter.get(ply.to as Square);
  if (movedPiece && (PIECE_VALUES[movedPiece.type] ?? 0) >= 3) {
    const seeLoss = staticExchangeGain(ply.fenAfter, ply.to as Square);
    const netMaterialAfterCapture = afterNet - seeLoss;
    if (seeLoss >= 2 && beforeNet - netMaterialAfterCapture >= 2) {
      return true;
    }
  }

  return false;
}

function simulateRefutationMaterialLoss(
  fenAfter: string,
  moverColor: 'w' | 'b',
  refutationUci: string[]
): number {
  if (refutationUci.length === 0) return 0;
  const startNet = getNetMaterialForSide(fenAfter, moverColor);
  const chess = new Chess(fenAfter);
  // Use an even number of plies (2 or 4) so simple piece trades don't look like dropped material
  const maxPlies = refutationUci.length >= 4 ? 4 : refutationUci.length >= 2 ? 2 : 1;
  let lastBalancedNet = startNet;
  for (let i = 0; i < maxPlies; i++) {
    const u = refutationUci[i];
    if (!u || u.length < 4) break;
    try {
      const m = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (!m) break;
      if (i % 2 === 1 || maxPlies === 1) {
        lastBalancedNet = getNetMaterialForSide(chess.fen(), moverColor);
      }
    } catch {
      break;
    }
  }
  return Math.max(0, startNet - lastBalancedNet);
}

function buildCoachNote(params: {
  ply: ParsedGamePly;
  classification: ReviewClassification;
  bestMoveSan: string | null;
  evalAfterWhiteCp: number;
  mateBeforeWhite: number | null;
  mateAfterWhite: number | null;
  refutationLineSan: string[];
  refutationMaterialLoss: number;
  repertoireName: string | null;
}): string {
  const {
    ply,
    classification,
    bestMoveSan,
    evalAfterWhiteCp,
    mateBeforeWhite,
    mateAfterWhite,
    refutationLineSan,
    refutationMaterialLoss,
    repertoireName,
  } = params;

  const moverSign = ply.color === 'w' ? 1 : -1;
  const evalText = formatEvalLabel(evalAfterWhiteCp, mateAfterWhite);

  if (ply.isCheckmate) {
    return `${ply.san} delivers checkmate and finishes the game cleanly.`;
  }

  // Allowed forced checkmate
  if (mateAfterWhite !== null && mateAfterWhite * moverSign < 0) {
    const mateIn = Math.abs(mateAfterWhite);
    return bestMoveSan && bestMoveSan !== ply.san
      ? `${ply.san} walks into forced mate in ${mateIn}. ${bestMoveSan} kept you alive.`
      : `${ply.san} allows forced mate in ${mateIn}.`;
  }

  // Missed forced checkmate
  if (
    mateBeforeWhite !== null &&
    mateBeforeWhite * moverSign > 0 &&
    (mateAfterWhite === null || mateAfterWhite * moverSign <= 0)
  ) {
    const mateIn = Math.abs(mateBeforeWhite);
    return bestMoveSan
      ? `Missed forced checkmate in ${mateIn}. ${bestMoveSan} wins on the spot.`
      : `Missed a forced checkmate sequence.`;
  }

  if (classification === 'book') {
    return repertoireName
      ? `Book move matching your ${repertoireName} repertoire.`
      : `Standard opening theory, keeping a sound position (${evalText}).`;
  }

  if (classification === 'brilliant') {
    return `Brilliant sacrifice! ${ply.san} gives up material for a decisive initiative (${evalText}).`;
  }

  if (classification === 'great') {
    return `Great find! ${ply.san} was the only move to keep full control of the position (${evalText}).`;
  }

  if (classification === 'best') {
    return `${ply.san} is the engine's top choice here (${evalText}).`;
  }

  if (classification === 'excellent') {
    return `${ply.san} is an accurate move, right alongside the top engine line (${evalText}).`;
  }

  if (classification === 'good') {
    return bestMoveSan && bestMoveSan !== ply.san
      ? `${ply.san} is solid, though ${bestMoveSan} kept slightly more pressure (${evalText}).`
      : `${ply.san} keeps a playable position (${evalText}).`;
  }

  const refPreview = refutationLineSan.slice(0, 3).join(' ');

  if (classification === 'miss') {
    return bestMoveSan
      ? `Missed a winning chance after your opponent's slip. ${bestMoveSan} was the punishment.`
      : `Missed a strong tactical opportunity here.`;
  }

  if (classification === 'inaccuracy') {
    return bestMoveSan
      ? `${ply.san} gives away some edge. ${bestMoveSan} was cleaner (${evalText}).`
      : `${ply.san} is a slight inaccuracy (${evalText}).`;
  }

  if (classification === 'mistake') {
    if (refutationMaterialLoss >= 2 && refPreview) {
      return `${ply.san} lets the opponent win material via ${refPreview}. ${bestMoveSan ?? 'Another move'} was much safer.`;
    }
    return bestMoveSan
      ? `${ply.san} shifts the balance significantly. ${bestMoveSan} held the position (${evalText}).`
      : `${ply.san} is a costly mistake (${evalText}).`;
  }

  // Blunder
  if (refutationMaterialLoss >= 2 && refPreview) {
    return `${ply.san} blunders material after ${refPreview}. Play ${bestMoveSan ?? 'the safer defense'} instead.`;
  }
  return bestMoveSan
    ? `${ply.san} is a decisive blunder (${evalText}). ${bestMoveSan} was the right move.`
    : `${ply.san} is a serious blunder (${evalText}).`;
}

function extractClockComments(pgn: string): Array<string | null> {
  // Walk move text outside headers and match [%clk h:mm:ss] comments after each move
  const withoutHeaders = pgn
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !line.trim().startsWith('['))
    .join(' ');

  const clocks: Array<string | null> = [];
  const tokenRegex = /\{([^}]*)\}|([^\s{}]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(withoutHeaders)) !== null) {
    if (match[1] !== undefined) {
      const clk = /\[%clk\s+([0-9:.]+)\]/.exec(match[1]);
      if (clk && clocks.length > 0) {
        const raw = clk[1].replace(/^0:/, '').replace(/\.\d+$/, '');
        clocks[clocks.length - 1] = raw;
      }
    } else if (match[2]) {
      const word = match[2];
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) continue;
      if (/^\d+\.+$/.test(word)) continue;
      if (/^\$\d+$/.test(word)) continue;
      const cleanSan = word.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
      if (cleanSan && /^[KQRBNOa-h]/.test(cleanSan)) {
        clocks.push(null);
      }
    }
  }
  return clocks;
}

export function parsePgnToExternalGame(pgnRaw: string): ExternalGameSummary {
  const trimmed = pgnRaw.trim();
  if (!trimmed) {
    throw new Error('Paste a PGN game to review.');
  }

  const headers: Record<string, string> = {};
  for (const rawLine of trimmed.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    const hm = /^\[([A-Za-z0-9_]+)\s+"([^"]*)"\]$/.exec(line);
    if (hm) headers[hm[1]] = hm[2];
    else if (line && !line.startsWith('[')) break;
  }

  const chess = new Chess();
  try {
    chess.loadPgn(trimmed);
  } catch {
    throw new Error('Could not parse that PGN. Please paste a valid Chess.com, Lichess, or standard PGN.');
  }

  const movesSan = chess.history();
  if (movesSan.length < 2) {
    throw new Error('PGN must contain at least 2 moves to analyze.');
  }

  const detected = detectEcoFromLine(movesSan);
  const rawResult = headers.Result;
  const result: '1-0' | '0-1' | '1/2-1/2' | '*' =
    rawResult === '1-0' || rawResult === '0-1' || rawResult === '1/2-1/2' ? rawResult : '*';

  const whiteRating = headers.WhiteElo && /^\d+$/.test(headers.WhiteElo) ? Number(headers.WhiteElo) : null;
  const blackRating = headers.BlackElo && /^\d+$/.test(headers.BlackElo) ? Number(headers.BlackElo) : null;

  let openingName = headers.Opening || null;
  if (!openingName && headers.ECOUrl) {
    const idx = headers.ECOUrl.indexOf('/openings/');
    if (idx >= 0) {
      openingName = decodeURIComponent(headers.ECOUrl.slice(idx + '/openings/'.length))
        .replace(/\.\.\..*$/, '')
        .replace(/-\d+\..*$/, '')
        .replace(/-/g, ' ')
        .trim();
    }
  }
  if (!openingName) openingName = detected?.name ?? null;

  return {
    id: `pgn-${Date.now()}`,
    platform: 'pgn',
    url: headers.Link || null,
    playedAt: headers.UTCDate ? `${headers.UTCDate.replace(/\./g, '-')}T00:00:00Z` : new Date().toISOString(),
    timeClass: 'other',
    timeControl: headers.TimeControl || 'Custom PGN',
    whiteName: headers.White || 'White',
    whiteRating,
    blackName: headers.Black || 'Black',
    blackRating,
    playerSide: null,
    result,
    playerOutcome: null,
    termination: headers.Termination || (result === '1/2-1/2' ? 'Draw' : 'PGN game'),
    eco: headers.ECO || detected?.eco || null,
    openingName,
    moveCount: Math.ceil(movesSan.length / 2),
    pgn: trimmed,
    movesSan,
    repertoireMatch: null,
  };
}

export function buildParsedPlies(game: ExternalGameSummary): { startFen: string; plies: ParsedGamePly[] } {
  const clocks = extractClockComments(game.pgn);

  // Check if PGN starts from custom FEN
  const fenMatch = /^\[FEN\s+"([^"]+)"\]/m.exec(game.pgn);
  const startFen = fenMatch ? fenMatch[1] : new Chess().fen();
  const replay = new Chess(startFen);

  const plies: ParsedGamePly[] = [];
  for (let i = 0; i < game.movesSan.length; i++) {
    const fenBefore = replay.fen();
    const m = replay.move(game.movesSan[i]);
    if (!m) break;
    plies.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: m.color,
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      from: m.from,
      to: m.to,
      fenBefore,
      fenAfter: replay.fen(),
      captured: m.captured ?? null,
      isCheck: replay.inCheck(),
      isCheckmate: replay.isCheckmate(),
      clockLabel: clocks[i] ?? null,
    });
  }

  return { startFen, plies };
}

function makeUnanalyzedMove(ply: ParsedGamePly): AnalyzedMove {
  return {
    ...ply,
    analyzed: false,
    evalBeforeWhiteCp: 0,
    mateBeforeWhite: null,
    evalAfterWhiteCp: 0,
    mateAfterWhite: null,
    winBeforeWhite: 50,
    winAfterWhite: 50,
    winDrop: 0,
    cpLoss: 0,
    accuracy: 100,
    classification: 'good',
    bestMoveUci: null,
    bestMoveSan: null,
    bestLineSan: [],
    bestLineUci: [],
    refutationLineSan: [],
    coachNote: 'Waiting for Stockfish 18 analysis…',
  };
}

function buildReportSnapshot(
  startFen: string,
  moves: AnalyzedMove[],
  analyzedPlies: number,
  complete: boolean,
  engineLabel: string,
  depthUsed: number
): GameReviewReport {
  const white = computeSideAccuracy(moves, 'w');
  const black = computeSideAccuracy(moves, 'b');
  const keyMomentPlies = moves
    .filter((m) => m.analyzed && CLASSIFICATION_META[m.classification].isKeyMoment)
    .map((m) => m.ply);

  return {
    startFen,
    totalPlies: moves.length,
    analyzedPlies,
    complete,
    engineLabel,
    depthUsed,
    moves: [...moves],
    white,
    black,
    keyMomentPlies,
  };
}

/**
 * Runs a full single-pass Stockfish 18 Game Review locally in the browser,
 * streaming live accuracy, eval graph, and move classifications after every ply.
 */
export async function runFullGameReview(
  game: ExternalGameSummary,
  options: {
    speed: ReviewSpeedPreset;
    signal?: AbortSignal;
    onProgress: (report: GameReviewReport) => void;
  }
): Promise<GameReviewReport> {
  const { startFen, plies } = buildParsedPlies(game);
  const depth = options.speed === 'deep' ? 16 : 12;
  const movetimeMs = options.speed === 'deep' ? 620 : 230;
  const engineLabel = stockfish.getConfig().label;

  const moves: AnalyzedMove[] = plies.map(makeUnanalyzedMove);
  options.onProgress(buildReportSnapshot(startFen, moves, 0, false, engineLabel, depth));

  if (plies.length === 0) {
    const empty = buildReportSnapshot(startFen, moves, 0, true, engineLabel, depth);
    options.onProgress(empty);
    return empty;
  }

  const standardStartFen = new Chess().fen();
  const bookDepth = computeBookDepth(
    plies.map((p) => p.san),
    game.repertoireMatch?.bookPlies ?? 0
  );

  // Evaluate position before ply 1
  let prevAnalysis: EngineAnalysis;
  if (startFen === standardStartFen) {
    prevAnalysis = {
      fen: startFen,
      evalWhiteCp: 22,
      mateWhite: null,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      depth,
      lines: [
        {
          multipv: 1,
          uci: 'e2e4',
          san: 'e4',
          evalWhiteCp: 22,
          mateWhite: null,
          pvUci: ['e2e4', 'e7e5'],
          pvSan: ['e4', 'e5'],
          depth,
        },
        {
          multipv: 2,
          uci: 'd2d4',
          san: 'd4',
          evalWhiteCp: 20,
          mateWhite: null,
          pvUci: ['d2d4', 'd7d5'],
          pvSan: ['d4', 'd5'],
          depth,
        },
      ],
      engineReady: true,
      engineLabel,
    };
  } else {
    prevAnalysis = await stockfish.analyzePosition(startFen, {
      depth,
      multiPv: 2,
      movetimeMs,
      signal: options.signal,
    });
  }

  let prevMoveWinDrop = 0;

  for (let i = 0; i < plies.length; i++) {
    if (options.signal?.aborted) {
      break;
    }

    const ply = plies[i];
    const chessAfter = new Chess(ply.fenAfter);
    const moverSign = ply.color === 'w' ? 1 : -1;

    let afterAnalysis: EngineAnalysis;
    if (chessAfter.isGameOver()) {
      const isMate = chessAfter.isCheckmate();
      afterAnalysis = {
        fen: ply.fenAfter,
        evalWhiteCp: isMate ? moverSign * 10000 : 0,
        mateWhite: isMate ? moverSign : null,
        bestMoveUci: null,
        bestMoveSan: null,
        depth,
        lines: [],
        engineReady: true,
        engineLabel,
      };
    } else {
      afterAnalysis = await stockfish.analyzePosition(ply.fenAfter, {
        depth,
        multiPv: 2,
        movetimeMs,
        signal: options.signal,
      });
    }

    if (options.signal?.aborted) {
      break;
    }

    const winBeforeWhite = evalToWhiteWinPercent(prevAnalysis.evalWhiteCp, prevAnalysis.mateWhite);
    const winAfterWhite = evalToWhiteWinPercent(afterAnalysis.evalWhiteCp, afterAnalysis.mateWhite);

    const moverWinBefore = ply.color === 'w' ? winBeforeWhite : 100 - winBeforeWhite;
    const moverWinAfter = ply.color === 'w' ? winAfterWhite : 100 - winAfterWhite;

    const topLine = prevAnalysis.lines[0];
    const secondLine = prevAnalysis.lines[1];
    const bestMoveUci = topLine?.uci ?? prevAnalysis.bestMoveUci;
    const bestMoveSan = topLine?.san ?? prevAnalysis.bestMoveSan;
    const isExactBest = Boolean(bestMoveUci && ply.uci === bestMoveUci);

    const winDrop = isExactBest ? 0 : Math.max(0, moverWinBefore - moverWinAfter);

    const beforeForMoverCp =
      prevAnalysis.mateWhite !== null
        ? (prevAnalysis.mateWhite > 0 ? 1000 : -1000) * moverSign
        : prevAnalysis.evalWhiteCp * moverSign;
    const afterForMoverCp =
      afterAnalysis.mateWhite !== null
        ? (afterAnalysis.mateWhite > 0 ? 1000 : -1000) * moverSign
        : afterAnalysis.evalWhiteCp * moverSign;
    const cpLoss = isExactBest ? 0 : Math.max(0, Math.round(beforeForMoverCp - afterForMoverCp));
    const accuracy = moveAccuracyFromWinDrop(winDrop);

    const chessBefore = new Chess(ply.fenBefore);
    const legalMovesCount = chessBefore.moves().length;

    const secondBestWinWhite = secondLine
      ? evalToWhiteWinPercent(secondLine.evalWhiteCp, secondLine.mateWhite)
      : null;
    const secondBestMoverWin =
      secondBestWinWhite !== null
        ? ply.color === 'w'
          ? secondBestWinWhite
          : 100 - secondBestWinWhite
        : null;
    const onlyMoveGap =
      secondBestMoverWin !== null ? Math.max(0, moverWinBefore - secondBestMoverWin) : 0;

    const refutationLineUci = afterAnalysis.lines[0]?.pvUci ?? [];
    const refutationLineSan = afterAnalysis.lines[0]?.pvSan ?? [];

    // Classify the move
    let classification: ReviewClassification;
    const allowedForcedMate =
      afterAnalysis.mateWhite !== null &&
      afterAnalysis.mateWhite * moverSign < 0 &&
      !(prevAnalysis.mateWhite !== null && prevAnalysis.mateWhite * moverSign < 0);

    const threwForcedMate =
      prevAnalysis.mateWhite !== null &&
      prevAnalysis.mateWhite * moverSign > 0 &&
      (afterAnalysis.mateWhite === null || afterAnalysis.mateWhite * moverSign <= 0) &&
      moverWinAfter < 72;

    if (ply.ply <= bookDepth && winDrop <= 4.5) {
      classification = 'book';
    } else if (allowedForcedMate || threwForcedMate || winDrop > 22.5) {
      classification = 'blunder';
    } else if (
      prevMoveWinDrop >= 14 &&
      moverWinBefore >= 64 &&
      winDrop >= 13.5 &&
      moverWinAfter >= 40
    ) {
      classification = 'miss';
    } else if (winDrop > 13.5) {
      classification = 'mistake';
    } else if (winDrop > 7.5) {
      classification = 'inaccuracy';
    } else if (
      ply.ply >= 7 &&
      (isExactBest || winDrop <= 1.8) &&
      legalMovesCount > 1 &&
      onlyMoveGap >= 4 &&
      moverWinBefore >= 28 &&
      moverWinBefore < 86 &&
      moverWinAfter >= 52 &&
      isMaterialSacrifice(ply, refutationLineUci)
    ) {
      classification = 'brilliant';
    } else if (
      (isExactBest || winDrop <= 1.2) &&
      legalMovesCount > 1 &&
      onlyMoveGap >= 10 &&
      moverWinBefore >= 20 &&
      moverWinBefore <= 85
    ) {
      classification = 'great';
    } else if (isExactBest || winDrop <= 1.2) {
      classification = 'best';
    } else if (winDrop <= 3.8) {
      classification = 'excellent';
    } else {
      classification = 'good';
    }

    const refutationMaterialLoss =
      classification === 'mistake' || classification === 'blunder'
        ? simulateRefutationMaterialLoss(ply.fenAfter, ply.color, refutationLineUci)
        : 0;

    const coachNote = buildCoachNote({
      ply,
      classification,
      bestMoveSan,
      evalAfterWhiteCp: afterAnalysis.evalWhiteCp,
      mateBeforeWhite: prevAnalysis.mateWhite,
      mateAfterWhite: afterAnalysis.mateWhite,
      refutationLineSan,
      refutationMaterialLoss,
      repertoireName:
        game.repertoireMatch && ply.ply <= game.repertoireMatch.bookPlies
          ? game.repertoireMatch.openingName
          : null,
    });

    moves[i] = {
      ...ply,
      analyzed: true,
      evalBeforeWhiteCp: prevAnalysis.evalWhiteCp,
      mateBeforeWhite: prevAnalysis.mateWhite,
      evalAfterWhiteCp: afterAnalysis.evalWhiteCp,
      mateAfterWhite: afterAnalysis.mateWhite,
      winBeforeWhite,
      winAfterWhite,
      winDrop,
      cpLoss,
      accuracy,
      classification,
      bestMoveUci,
      bestMoveSan,
      bestLineSan: topLine?.pvSan ?? (bestMoveSan ? [bestMoveSan] : []),
      bestLineUci: topLine?.pvUci ?? (bestMoveUci ? [bestMoveUci] : []),
      refutationLineSan,
      coachNote,
    };

    prevAnalysis = afterAnalysis;
    prevMoveWinDrop = winDrop;

    const isLast = i === plies.length - 1;
    options.onProgress(
      buildReportSnapshot(
        startFen,
        moves,
        i + 1,
        isLast,
        afterAnalysis.engineLabel || engineLabel,
        depth
      )
    );
  }

  return buildReportSnapshot(
    startFen,
    moves,
    moves.filter((m) => m.analyzed).length,
    !options.signal?.aborted && moves.every((m) => m.analyzed),
    stockfish.getConfig().label,
    depth
  );
}

export function getSuggestedOrientation(game: ExternalGameSummary): ChessSide {
  return game.playerSide ?? 'white';
}
