import { Router } from 'express';
import { Chess } from 'chess.js';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.js';
import { getAccessibleOpenings, getMoveNodesForOpening } from '../db/repository.js';
import { buildChildrenMap, formatMoveLine, isPlayerMovePly } from '../../../shared/src/tree.js';
import { detectEcoFromLine } from '../../../shared/src/pgn.js';
import type {
  ChessSide,
  ExternalGameSummary,
  ExternalTimeClass,
  GameDeviationItem,
  GameSyncReport,
  MoveNode,
  OpeningExplorerMove,
  OpeningExplorerResponse,
  OpeningExplorerTopGame,
  OpponentSidelineItem,
  RecentGamesResponse,
} from '../../../shared/src/types.js';

export const gamesRouter = Router();
gamesRouter.use(requireAuth);

const analyzeSchema = z.object({
  platform: z.enum(['lichess', 'chesscom']),
  username: z.string().trim().min(1, 'Username is required').max(60),
  maxGames: z.number().int().min(5).max(50).optional().default(25),
});

interface NormalizedExternalGame {
  playerSide: ChessSide;
  opponentName: string;
  url: string | null;
  movesSan: string[];
}

async function fetchWithTimeout(url: string, headers: Record<string, string>, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

function parsePgnSanMoves(pgn: string): string[] {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    return chess.history();
  } catch {
    return [];
  }
}

async function fetchLichessGames(username: string, maxGames: number): Promise<NormalizedExternalGame[]> {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${maxGames}&pgnInJson=true&clocks=false&evals=false&perfType=blitz,rapid,classical,bullet`;
  const res = await fetchWithTimeout(url, {
    Accept: 'application/x-ndjson',
    'User-Agent': 'SixtyFour/1.0 (https://github.com/sixtyfour-chess)',
  });

  if (res.status === 404) {
    throw new Error(`Lichess user "${username}" was not found.`);
  }
  if (!res.ok) {
    throw new Error(`Lichess API returned status ${res.status}. Please try again shortly.`);
  }

  const text = await res.text();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const lowerUser = username.toLowerCase();
  const out: NormalizedExternalGame[] = [];

  for (const line of lines) {
    try {
      const g = JSON.parse(line) as {
        id?: string;
        variant?: string;
        moves?: string;
        pgn?: string;
        players?: {
          white?: { user?: { name?: string; id?: string } };
          black?: { user?: { name?: string; id?: string } };
        };
      };
      if (g.variant && g.variant !== 'standard') continue;
      const whiteName = g.players?.white?.user?.name || 'Anonymous';
      const blackName = g.players?.black?.user?.name || 'Anonymous';
      const isWhite = (g.players?.white?.user?.id || whiteName).toLowerCase() === lowerUser;
      const isBlack = (g.players?.black?.user?.id || blackName).toLowerCase() === lowerUser;
      if (!isWhite && !isBlack) continue;

      const movesSan = g.moves
        ? g.moves.trim().split(/\s+/).filter(Boolean)
        : g.pgn
          ? parsePgnSanMoves(g.pgn)
          : [];
      if (movesSan.length < 4) continue;

      out.push({
        playerSide: isWhite ? 'white' : 'black',
        opponentName: isWhite ? blackName : whiteName,
        url: g.id ? `https://lichess.org/${g.id}` : null,
        movesSan: movesSan.slice(0, 32),
      });
    } catch {
      // Skip malformed line
    }
  }
  return out;
}

async function fetchChessComGames(username: string, maxGames: number): Promise<NormalizedExternalGame[]> {
  const lowerUser = username.toLowerCase();
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'SixtyFour/1.0 (contact: study@sixtyfour.chess)',
  };

  const archivesRes = await fetchWithTimeout(
    `https://api.chess.com/pub/player/${encodeURIComponent(lowerUser)}/games/archives`,
    headers
  );

  if (archivesRes.status === 404) {
    throw new Error(`Chess.com player "${username}" was not found.`);
  }
  if (!archivesRes.ok) {
    throw new Error(`Chess.com API returned status ${archivesRes.status}. Please try again shortly.`);
  }

  const archivesData = (await archivesRes.json()) as { archives?: string[] };
  const archives = (archivesData.archives ?? []).slice(-2).reverse();
  const out: NormalizedExternalGame[] = [];

  for (const archiveUrl of archives) {
    if (out.length >= maxGames) break;
    const monthRes = await fetchWithTimeout(archiveUrl, headers);
    if (!monthRes.ok) continue;
    const monthData = (await monthRes.json()) as {
      games?: Array<{
        url?: string;
        rules?: string;
        pgn?: string;
        white?: { username?: string };
        black?: { username?: string };
      }>;
    };

    const games = (monthData.games ?? []).reverse();
    for (const g of games) {
      if (out.length >= maxGames) break;
      if (g.rules && g.rules !== 'chess') continue;
      if (!g.pgn) continue;

      const whiteName = g.white?.username || 'Opponent';
      const blackName = g.black?.username || 'Opponent';
      const isWhite = whiteName.toLowerCase() === lowerUser;
      const isBlack = blackName.toLowerCase() === lowerUser;
      if (!isWhite && !isBlack) continue;

      const movesSan = parsePgnSanMoves(g.pgn);
      if (movesSan.length < 4) continue;

      out.push({
        playerSide: isWhite ? 'white' : 'black',
        opponentName: isWhite ? blackName : whiteName,
        url: g.url ?? null,
        movesSan: movesSan.slice(0, 32),
      });
    }
  }

  return out;
}

gamesRouter.post('/analyze-games', async (req: AuthenticatedRequest, res) => {
  const parsed = analyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid game sync request' });
    return;
  }

  const { platform, username, maxGames } = parsed.data;
  let externalGames: NormalizedExternalGame[];

  try {
    externalGames =
      platform === 'lichess'
        ? await fetchLichessGames(username, maxGames)
        : await fetchChessComGames(username, maxGames);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to fetch games from that platform',
    });
    return;
  }

  const openings = getAccessibleOpenings(req.user!.id);
  const preparedTrees = openings.map((opening) => {
    const nodes = getMoveNodesForOpening(opening.id);
    const childrenMap = buildChildrenMap(nodes);
    return { opening, nodes, childrenMap };
  });

  const deviationMap = new Map<string, GameDeviationItem>();
  const sidelineMap = new Map<string, OpponentSidelineItem>();
  let matchedGames = 0;

  for (const game of externalGames) {
    const sideTrees = preparedTrees.filter((t) => t.opening.side === game.playerSide);

    // Find the opening tree that matches deepest along this game's moves
    let bestMatch: {
      tree: (typeof preparedTrees)[number];
      matchedPath: MoveNode[];
      divergePlyIdx: number;
    } | null = null;

    for (const tree of sideTrees) {
      let parentId: string | null = null;
      const matchedPath: MoveNode[] = [];

      for (let i = 0; i < game.movesSan.length; i++) {
        const san = game.movesSan[i];
        const kids: MoveNode[] = tree.childrenMap.get(parentId) ?? [];
        const hit: MoveNode | undefined = kids.find((k) => k.san === san);
        if (!hit) break;
        matchedPath.push(hit);
        parentId = hit.id;
      }

      if (matchedPath.length >= 2) {
        if (!bestMatch || matchedPath.length > bestMatch.matchedPath.length) {
          bestMatch = { tree, matchedPath, divergePlyIdx: matchedPath.length };
        }
      }
    }

    if (!bestMatch) continue;
    matchedGames += 1;

    const { tree, matchedPath, divergePlyIdx } = bestMatch;
    if (divergePlyIdx >= game.movesSan.length) continue;

    const parentNode = matchedPath[matchedPath.length - 1] ?? null;
    const expectedChildren = tree.childrenMap.get(parentNode?.id ?? null) ?? [];
    if (expectedChildren.length === 0) continue; // Game stayed in book all the way past the leaf!

    const nextPly = divergePlyIdx + 1;
    const playedSan = game.movesSan[divergePlyIdx];
    const lineSummary = formatMoveLine(matchedPath);

    if (isPlayerMovePly(nextPly, tree.opening.side)) {
      // Player went off-book!
      const primaryExpected = expectedChildren[0];
      const key = `${tree.opening.id}::${primaryExpected.id}::${playedSan}`;
      const existing = deviationMap.get(key);
      if (existing) {
        existing.occurrences += 1;
      } else {
        deviationMap.set(key, {
          openingId: tree.opening.id,
          openingName: tree.opening.name,
          side: tree.opening.side,
          nodeId: primaryExpected.id,
          expectedSan: primaryExpected.san,
          playedSan,
          ply: nextPly,
          fenBefore: primaryExpected.fenBefore,
          lineSummary,
          occurrences: 1,
          sampleOpponent: game.opponentName,
          sampleGameUrl: game.url,
        });
      }
    } else {
      // Opponent played a sideline not in our book!
      const chess = new Chess(parentNode ? parentNode.fenAfter : undefined);
      let oppMove;
      try {
        oppMove = chess.move(playedSan);
      } catch {
        oppMove = null;
      }
      if (!oppMove) continue;
      const oppUci = `${oppMove.from}${oppMove.to}${oppMove.promotion ?? ''}`;
      const key = `${tree.opening.id}::${parentNode?.id ?? 'ROOT'}::${oppUci}`;
      const existing = sidelineMap.get(key);
      if (existing) {
        existing.occurrences += 1;
      } else {
        sidelineMap.set(key, {
          openingId: tree.opening.id,
          openingName: tree.opening.name,
          side: tree.opening.side,
          parentNodeId: parentNode?.id ?? null,
          opponentMoveSan: oppMove.san,
          opponentMoveUci: oppUci,
          ply: nextPly,
          fenAfterOpponent: chess.fen(),
          lineSummary,
          occurrences: 1,
          sampleOpponent: game.opponentName,
          sampleGameUrl: game.url,
        });
      }
    }
  }

  const playerDeviations = [...deviationMap.values()]
    .sort((a, b) => b.occurrences - a.occurrences || a.ply - b.ply)
    .slice(0, 12);
  const opponentSidelines = [...sidelineMap.values()]
    .sort((a, b) => b.occurrences - a.occurrences || a.ply - b.ply)
    .slice(0, 12);

  const report: GameSyncReport = {
    platform,
    username,
    gamesScanned: externalGames.length,
    matchedGames,
    playerDeviations,
    opponentSidelines,
  };

  res.json(report);
});

const recentGamesSchema = z.object({
  platform: z.enum(['chesscom', 'lichess']),
  username: z.string().trim().min(1, 'Username is required').max(60),
  maxGames: z.number().int().min(5).max(40).optional().default(25),
});

function parsePgnHeaders(pgn: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const rawLine of pgn.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    const match = /^\[([A-Za-z0-9_]+)\s+"([^"]*)"\]$/.exec(line);
    if (match) headers[match[1]] = match[2];
    else if (line && !line.startsWith('[')) break;
  }
  return headers;
}

function cleanChessComEcoUrl(urlOrSlug: string | undefined): string | null {
  if (!urlOrSlug) return null;
  const idx = urlOrSlug.indexOf('/openings/');
  const slug = idx >= 0 ? urlOrSlug.slice(idx + '/openings/'.length) : urlOrSlug;
  const cleaned = decodeURIComponent(slug)
    .replace(/\.\.\..*$/, '')
    .replace(/-\d+\..*$/, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

function formatChessComTimeControl(raw: string | undefined): string {
  if (!raw) return 'Standard';
  if (raw.startsWith('1/')) {
    const secs = Number(raw.slice(2));
    if (Number.isFinite(secs) && secs >= 86400) {
      const days = Math.round(secs / 86400);
      return `${days}d/move`;
    }
    return 'Daily';
  }
  const [baseStr, incStr] = raw.split('+');
  const baseSec = Number(baseStr);
  const incSec = incStr ? Number(incStr) : 0;
  if (!Number.isFinite(baseSec) || baseSec <= 0) return raw;
  const mins = baseSec >= 60 ? `${Math.round(baseSec / 60)}` : `${baseSec}s`;
  return incSec > 0 ? `${mins}+${incSec}` : `${mins}+0`;
}

function formatChessComTermination(whiteResult?: string, blackResult?: string): string {
  const loserStatus = whiteResult === 'win' ? blackResult : blackResult === 'win' ? whiteResult : whiteResult || blackResult;
  switch (loserStatus) {
    case 'checkmated':
      return 'Checkmate';
    case 'resigned':
      return 'Resignation';
    case 'timeout':
      return 'On time';
    case 'abandoned':
      return 'Abandoned';
    case 'agreed':
      return 'Draw agreed';
    case 'stalemate':
      return 'Stalemate';
    case 'repetition':
      return 'Repetition';
    case 'insufficient':
    case 'timevsinsufficient':
      return 'Insufficient material';
    case '50move':
      return '50-move rule';
    default:
      return loserStatus ? loserStatus.charAt(0).toUpperCase() + loserStatus.slice(1) : 'Finished';
  }
}

function normalizeTimeClass(raw: string | undefined): ExternalTimeClass {
  const v = (raw || '').toLowerCase();
  if (v === 'bullet' || v === 'ultrabullet') return 'bullet';
  if (v === 'blitz') return 'blitz';
  if (v === 'rapid') return 'rapid';
  if (v === 'daily' || v === 'correspondence') return 'daily';
  if (v === 'classical') return 'classical';
  return 'other';
}

async function fetchRichChessComGames(username: string, maxGames: number): Promise<ExternalGameSummary[]> {
  const lowerUser = username.toLowerCase();
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'SixtyFour/1.0 (contact: study@sixtyfour.chess)',
  };

  const archivesRes = await fetchWithTimeout(
    `https://api.chess.com/pub/player/${encodeURIComponent(lowerUser)}/games/archives`,
    headers
  );

  if (archivesRes.status === 404) {
    throw new Error(`Chess.com player "${username}" was not found.`);
  }
  if (!archivesRes.ok) {
    throw new Error(`Chess.com API returned status ${archivesRes.status}. Please try again shortly.`);
  }

  const archivesData = (await archivesRes.json()) as { archives?: string[] };
  const archives = (archivesData.archives ?? []).slice(-3).reverse();
  const out: ExternalGameSummary[] = [];

  for (const archiveUrl of archives) {
    if (out.length >= maxGames) break;
    const monthRes = await fetchWithTimeout(archiveUrl, headers);
    if (!monthRes.ok) continue;

    const monthData = (await monthRes.json()) as {
      games?: Array<{
        uuid?: string;
        url?: string;
        rules?: string;
        pgn?: string;
        time_class?: string;
        time_control?: string;
        end_time?: number;
        eco?: string;
        white?: { username?: string; rating?: number; result?: string };
        black?: { username?: string; rating?: number; result?: string };
      }>;
    };

    const games = (monthData.games ?? []).reverse();
    for (const g of games) {
      if (out.length >= maxGames) break;
      if (g.rules && g.rules !== 'chess') continue;
      if (!g.pgn) continue;

      const movesSan = parsePgnSanMoves(g.pgn);
      if (movesSan.length < 2) continue;

      const whiteName = g.white?.username || 'White';
      const blackName = g.black?.username || 'Black';
      const isWhite = whiteName.toLowerCase() === lowerUser;
      const isBlack = blackName.toLowerCase() === lowerUser;
      const playerSide: ChessSide | null = isWhite ? 'white' : isBlack ? 'black' : null;

      const pgnHeaders = parsePgnHeaders(g.pgn);
      let result: '1-0' | '0-1' | '1/2-1/2' | '*' = '*';
      if (g.white?.result === 'win' || pgnHeaders.Result === '1-0') result = '1-0';
      else if (g.black?.result === 'win' || pgnHeaders.Result === '0-1') result = '0-1';
      else if (pgnHeaders.Result === '1/2-1/2' || g.white?.result === 'agreed' || g.white?.result === 'stalemate' || g.white?.result === 'repetition' || g.white?.result === 'insufficient' || g.white?.result === 'timevsinsufficient') {
        result = '1/2-1/2';
      }

      let playerOutcome: 'win' | 'loss' | 'draw' | null = null;
      if (playerSide) {
        if (result === '1/2-1/2') playerOutcome = 'draw';
        else if ((result === '1-0' && playerSide === 'white') || (result === '0-1' && playerSide === 'black')) {
          playerOutcome = 'win';
        } else if (result === '1-0' || result === '0-1') {
          playerOutcome = 'loss';
        }
      }

      const detected = detectEcoFromLine(movesSan);
      const openingName =
        cleanChessComEcoUrl(g.eco || pgnHeaders.ECOUrl) ||
        pgnHeaders.Opening ||
        detected?.name ||
        null;
      const eco = pgnHeaders.ECO || detected?.eco || null;

      out.push({
        id: g.uuid || g.url || `chesscom-${out.length}-${g.end_time ?? Date.now()}`,
        platform: 'chesscom',
        url: g.url ?? null,
        playedAt: g.end_time ? new Date(g.end_time * 1000).toISOString() : new Date().toISOString(),
        timeClass: normalizeTimeClass(g.time_class),
        timeControl: formatChessComTimeControl(g.time_control),
        whiteName,
        whiteRating: typeof g.white?.rating === 'number' ? g.white.rating : null,
        blackName,
        blackRating: typeof g.black?.rating === 'number' ? g.black.rating : null,
        playerSide,
        result,
        playerOutcome,
        termination: formatChessComTermination(g.white?.result, g.black?.result),
        eco,
        openingName,
        moveCount: Math.ceil(movesSan.length / 2),
        pgn: g.pgn,
        movesSan,
        repertoireMatch: null,
      });
    }
  }

  return out;
}

async function fetchRichLichessGames(username: string, maxGames: number): Promise<ExternalGameSummary[]> {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${maxGames}&pgnInJson=true&clocks=true&evals=false&opening=true&perfType=bullet,blitz,rapid,classical,correspondence`;
  const res = await fetchWithTimeout(url, {
    Accept: 'application/x-ndjson',
    'User-Agent': 'SixtyFour/1.0 (https://github.com/sixtyfour-chess)',
  });

  if (res.status === 404) {
    throw new Error(`Lichess user "${username}" was not found.`);
  }
  if (!res.ok) {
    throw new Error(`Lichess API returned status ${res.status}. Please try again shortly.`);
  }

  const text = await res.text();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const lowerUser = username.toLowerCase();
  const out: ExternalGameSummary[] = [];

  for (const line of lines) {
    try {
      const g = JSON.parse(line) as {
        id?: string;
        variant?: string;
        speed?: string;
        status?: string;
        winner?: 'white' | 'black';
        createdAt?: number;
        lastMoveAt?: number;
        moves?: string;
        pgn?: string;
        clock?: { initial?: number; increment?: number };
        opening?: { eco?: string; name?: string };
        players?: {
          white?: { user?: { name?: string; id?: string }; rating?: number };
          black?: { user?: { name?: string; id?: string }; rating?: number };
        };
      };
      if (g.variant && g.variant !== 'standard') continue;

      const movesSan = g.moves
        ? g.moves.trim().split(/\s+/).filter(Boolean)
        : g.pgn
          ? parsePgnSanMoves(g.pgn)
          : [];
      if (movesSan.length < 2) continue;

      const whiteName = g.players?.white?.user?.name || 'Anonymous';
      const blackName = g.players?.black?.user?.name || 'Anonymous';
      const isWhite = (g.players?.white?.user?.id || whiteName).toLowerCase() === lowerUser;
      const isBlack = (g.players?.black?.user?.id || blackName).toLowerCase() === lowerUser;
      const playerSide: ChessSide | null = isWhite ? 'white' : isBlack ? 'black' : null;

      const result: '1-0' | '0-1' | '1/2-1/2' | '*' =
        g.winner === 'white'
          ? '1-0'
          : g.winner === 'black'
            ? '0-1'
            : g.status === 'draw' || g.status === 'stalemate'
              ? '1/2-1/2'
              : '*';

      let playerOutcome: 'win' | 'loss' | 'draw' | null = null;
      if (playerSide) {
        if (result === '1/2-1/2') playerOutcome = 'draw';
        else if ((result === '1-0' && playerSide === 'white') || (result === '0-1' && playerSide === 'black')) {
          playerOutcome = 'win';
        } else if (result === '1-0' || result === '0-1') {
          playerOutcome = 'loss';
        }
      }

      const initialSec = g.clock?.initial ?? 0;
      const incSec = g.clock?.increment ?? 0;
      const timeControl = initialSec > 0 ? `${Math.round(initialSec / 60)}+${incSec}` : g.speed || 'Standard';

      const statusLabel: Record<string, string> = {
        mate: 'Checkmate',
        resign: 'Resignation',
        outoftime: 'On time',
        timeout: 'On time',
        draw: 'Draw',
        stalemate: 'Stalemate',
      };

      const detected = detectEcoFromLine(movesSan);
      const pgnText = g.pgn || movesSan.map((m, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${m}` : m)).join(' ');

      out.push({
        id: g.id || `lichess-${out.length}`,
        platform: 'lichess',
        url: g.id ? `https://lichess.org/${g.id}` : null,
        playedAt: new Date(g.lastMoveAt || g.createdAt || Date.now()).toISOString(),
        timeClass: normalizeTimeClass(g.speed),
        timeControl,
        whiteName,
        whiteRating: typeof g.players?.white?.rating === 'number' ? g.players.white.rating : null,
        blackName,
        blackRating: typeof g.players?.black?.rating === 'number' ? g.players.black.rating : null,
        playerSide,
        result,
        playerOutcome,
        termination: (g.status && statusLabel[g.status]) || 'Finished',
        eco: g.opening?.eco || detected?.eco || null,
        openingName: g.opening?.name || detected?.name || null,
        moveCount: Math.ceil(movesSan.length / 2),
        pgn: pgnText,
        movesSan,
        repertoireMatch: null,
      });
    } catch {
      // Skip malformed line
    }
  }

  return out;
}

gamesRouter.post('/recent-games', async (req: AuthenticatedRequest, res) => {
  const parsed = recentGamesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid game lookup request' });
    return;
  }

  const { platform, username, maxGames } = parsed.data;
  let games: ExternalGameSummary[];
  try {
    games =
      platform === 'chesscom'
        ? await fetchRichChessComGames(username, maxGames)
        : await fetchRichLichessGames(username, maxGames);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to fetch games from that platform',
    });
    return;
  }

  // Enrich each game with how deeply it stayed inside the user's Opening Folio repertoires
  const openings = getAccessibleOpenings(req.user!.id);
  const preparedTrees = openings.map((opening) => {
    const nodes = getMoveNodesForOpening(opening.id);
    const childrenMap = buildChildrenMap(nodes);
    return { opening, childrenMap };
  });

  for (const game of games) {
    const candidateTrees = game.playerSide
      ? preparedTrees.filter((t) => t.opening.side === game.playerSide)
      : preparedTrees;

    let best: { openingId: string; openingName: string; bookPlies: number } | null = null;
    for (const tree of candidateTrees) {
      let parentId: string | null = null;
      let matched = 0;
      for (const san of game.movesSan) {
        const kids: MoveNode[] = tree.childrenMap.get(parentId) ?? [];
        const hit: MoveNode | undefined = kids.find((k) => k.san === san);
        if (!hit) break;
        matched += 1;
        parentId = hit.id;
      }
      if (matched >= 2 && (!best || matched > best.bookPlies)) {
        best = {
          openingId: tree.opening.id,
          openingName: tree.opening.name,
          bookPlies: matched,
        };
      }
    }
    game.repertoireMatch = best;
  }

  const payload: RecentGamesResponse = {
    platform,
    username,
    games,
  };
  res.json(payload);
});

interface ExplorerCacheEntry {
  expiresAt: number;
  opening: { eco: string; name: string } | null;
  totalGames: number;
  white: number;
  draws: number;
  black: number;
  moves: Array<Omit<OpeningExplorerMove, 'inRepertoire'>>;
  topGames: OpeningExplorerTopGame[];
}

const explorerCache = new Map<string, ExplorerCacheEntry>();
const EXPLORER_CACHE_TTL_MS = 30 * 60 * 1000;
const EXPLORER_CACHE_MAX = 400;

function normalizeFenKey(fen: string): string {
  // Position + turn + castling + en-passant (ignore halfmove/fullmove counters for transpositions)
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

gamesRouter.get('/opening-explorer', async (req: AuthenticatedRequest, res) => {
  const rawFen = typeof req.query.fen === 'string' ? req.query.fen.trim() : '';
  if (!rawFen) {
    res.status(400).json({ error: 'FEN query parameter is required' });
    return;
  }

  let validatedFen: string;
  try {
    validatedFen = new Chess(rawFen).fen();
  } catch {
    res.status(400).json({ error: 'Invalid FEN position' });
    return;
  }

  const posKey = normalizeFenKey(validatedFen);

  // Gather the user's repertoire moves matching this exact board position (handles transpositions too)
  const repertoireUcis = new Set<string>();
  const openings = getAccessibleOpenings(req.user!.id);
  for (const op of openings) {
    const nodes = getMoveNodesForOpening(op.id);
    for (const node of nodes) {
      if (normalizeFenKey(node.fenBefore) === posKey) {
        repertoireUcis.add(node.uci);
      }
    }
  }

  const now = Date.now();
  let cached = explorerCache.get(posKey);
  if (cached && cached.expiresAt <= now) {
    explorerCache.delete(posKey);
    cached = undefined;
  }

  if (!cached) {
    try {
      const url = `https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(validatedFen)}&moves=10&topGames=3`;
      const upstream = await fetchWithTimeout(
        url,
        {
          Accept: 'application/json',
          'User-Agent': 'SixtyFour/1.0 (https://github.com/sixtyfour-chess)',
        },
        6000
      );

      if (!upstream.ok) {
        res.status(502).json({ error: `Opening Explorer unavailable (${upstream.status})` });
        return;
      }

      const data = (await upstream.json()) as {
        white?: number;
        draws?: number;
        black?: number;
        opening?: { eco?: string; name?: string } | null;
        moves?: Array<{
          uci?: string;
          san?: string;
          white?: number;
          draws?: number;
          black?: number;
          averageRating?: number;
          opening?: { eco?: string; name?: string } | null;
        }>;
        topGames?: Array<{
          id?: string;
          winner?: 'white' | 'black' | null;
          year?: number;
          white?: { name?: string; rating?: number };
          black?: { name?: string; rating?: number };
        }>;
      };

      const white = data.white ?? 0;
      const draws = data.draws ?? 0;
      const black = data.black ?? 0;

      const moves: Array<Omit<OpeningExplorerMove, 'inRepertoire'>> = (data.moves ?? [])
        .filter((m) => Boolean(m.uci && m.san))
        .map((m) => {
          const w = m.white ?? 0;
          const d = m.draws ?? 0;
          const b = m.black ?? 0;
          return {
            uci: m.uci!,
            san: m.san!,
            white: w,
            draws: d,
            black: b,
            total: w + d + b,
            averageRating: typeof m.averageRating === 'number' ? m.averageRating : null,
            openingName: m.opening?.name ?? null,
          };
        });

      const topGames: OpeningExplorerTopGame[] = (data.topGames ?? [])
        .filter((g) => Boolean(g.id))
        .map((g) => ({
          id: g.id!,
          whiteName: g.white?.name || 'White',
          whiteRating: typeof g.white?.rating === 'number' ? g.white.rating : null,
          blackName: g.black?.name || 'Black',
          blackRating: typeof g.black?.rating === 'number' ? g.black.rating : null,
          winner: g.winner === 'white' ? 'white' : g.winner === 'black' ? 'black' : 'draw',
          year: typeof g.year === 'number' ? g.year : null,
          url: `https://lichess.org/${g.id}`,
        }));

      cached = {
        expiresAt: now + EXPLORER_CACHE_TTL_MS,
        opening:
          data.opening?.eco && data.opening?.name
            ? { eco: data.opening.eco, name: data.opening.name }
            : null,
        totalGames: white + draws + black,
        white,
        draws,
        black,
        moves,
        topGames,
      };

      if (explorerCache.size >= EXPLORER_CACHE_MAX) {
        const oldestKey = explorerCache.keys().next().value;
        if (oldestKey) explorerCache.delete(oldestKey);
      }
      explorerCache.set(posKey, cached);
    } catch {
      res.status(502).json({ error: 'Unable to reach Lichess Opening Explorer right now.' });
      return;
    }
  }

  const response: OpeningExplorerResponse = {
    fen: validatedFen,
    opening: cached.opening,
    totalGames: cached.totalGames,
    white: cached.white,
    draws: cached.draws,
    black: cached.black,
    moves: cached.moves.map((m) => ({
      ...m,
      inRepertoire: repertoireUcis.has(m.uci),
    })),
    topGames: cached.topGames,
  };

  res.json(response);
});
