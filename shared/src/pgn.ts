import { Chess } from 'chess.js';
import type { MoveNode } from './types.js';
import { buildChildrenMap } from './tree.js';

export interface ParsedPgnNode {
  tempId: string;
  parentTempId: string | null;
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

export interface ParsedPgnResult {
  headers: Record<string, string>;
  nodes: ParsedPgnNode[];
  detectedEco: string | null;
  detectedOpeningName: string | null;
}

type Token =
  | { type: 'comment'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'nag'; value: string }
  | { type: 'word'; value: string };

const NAG_MAP: Record<string, string> = {
  '$1': '!',
  '$2': '?',
  '$3': '!!',
  '$4': '??',
  '$5': '!?',
  '$6': '?!',
};

const ECO_PREFIXES: Array<{ moves: string[]; eco: string; name: string }> = [
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], eco: 'C50', name: 'Italian Game' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], eco: 'C60', name: 'Ruy Lopez' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'c3'], eco: 'C44', name: 'Ponziani Opening' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'], eco: 'C45', name: 'Scotch Game' },
  { moves: ['e4', 'e5', 'Nc3'], eco: 'C25', name: 'Vienna Game' },
  { moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'], eco: 'B90', name: 'Sicilian Najdorf' },
  { moves: ['e4', 'c5'], eco: 'B20', name: 'Sicilian Defense' },
  { moves: ['e4', 'c6'], eco: 'B10', name: 'Caro-Kann Defense' },
  { moves: ['e4', 'e6'], eco: 'C00', name: 'French Defense' },
  { moves: ['d4', 'd5', 'c4', 'e6'], eco: 'D30', name: "Queen's Gambit Declined" },
  { moves: ['d4', 'd5', 'c4', 'c6'], eco: 'D10', name: 'Slav Defense' },
  { moves: ['d4', 'd5', 'c4'], eco: 'D06', name: "Queen's Gambit" },
  { moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'], eco: 'E60', name: "King's Indian Defense" },
  { moves: ['d4', 'Nf6', 'Bf4'], eco: 'D02', name: 'London System' },
  { moves: ['d4', 'd5', 'Bf4'], eco: 'D00', name: 'London System' },
  { moves: ['c4'], eco: 'A10', name: 'English Opening' },
  { moves: ['Nf3'], eco: 'A04', name: 'Réti Opening' },
];

export function detectEcoFromLine(sans: string[]): { eco: string; name: string } | null {
  for (const entry of ECO_PREFIXES) {
    if (sans.length >= entry.moves.length) {
      let match = true;
      for (let i = 0; i < entry.moves.length; i++) {
        if (sans[i] !== entry.moves[i]) {
          match = false;
          break;
        }
      }
      if (match) return { eco: entry.eco, name: entry.name };
    }
  }
  return null;
}

function tokenizePgnMovetext(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '{') {
      const end = text.indexOf('}', i + 1);
      const val = end === -1 ? text.slice(i + 1) : text.slice(i + 1, end);
      tokens.push({ type: 'comment', value: val.trim() });
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = text.indexOf('\n', i + 1);
      const val = end === -1 ? text.slice(i + 1) : text.slice(i + 1, end);
      tokens.push({ type: 'comment', value: val.trim() });
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === '$') {
      let j = i + 1;
      while (j < n && /\d/.test(text[j])) j++;
      tokens.push({ type: 'nag', value: text.slice(i, j) });
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !/[\s{}();]/.test(text[j])) j++;
    tokens.push({ type: 'word', value: text.slice(i, j) });
    i = j;
  }

  return tokens;
}

/**
 * Parses a PGN string (including nested RAV variations and brace comments)
 * into a deduplicated, chess.js-verified opening move tree.
 */
export function parsePgnToTree(pgnRaw: string): ParsedPgnResult {
  const headers: Record<string, string> = {};
  const lines = pgnRaw.replace(/\r\n/g, '\n').split('\n');
  const bodyLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const headerMatch = /^\[([A-Za-z0-9_]+)\s+"([^"]*)"\]$/.exec(trimmed);
    if (headerMatch) {
      headers[headerMatch[1]] = headerMatch[2];
    } else {
      bodyLines.push(line);
    }
  }

  const startFen = headers.FEN || new Chess().fen();
  const tokens = tokenizePgnMovetext(bodyLines.join('\n'));

  const nodes: ParsedPgnNode[] = [];
  const childLookup = new Map<string, ParsedPgnNode>(); // `${parentTempId ?? 'ROOT'}::${uci}` -> node
  const childCount = new Map<string, number>();
  let idSeq = 1;

  function findOrCreateNode(
    parentTempId: string | null,
    parentFen: string,
    ply: number,
    rawSan: string,
    isMainline: boolean
  ): ParsedPgnNode | null {
    // Strip trailing !? annotation symbols cleanly
    let nag: string | null = null;
    let cleanSan = rawSan;
    const nagSuffix = /([!?]{1,2})$/.exec(cleanSan);
    if (nagSuffix) {
      nag = nagSuffix[1];
      cleanSan = cleanSan.slice(0, -nag.length);
    }

    const chess = new Chess(parentFen);
    let move;
    try {
      move = chess.move(cleanSan);
    } catch {
      return null;
    }
    if (!move) return null;

    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const key = `${parentTempId ?? 'ROOT'}::${uci}`;
    const existing = childLookup.get(key);
    if (existing) {
      if (nag && !existing.nag) existing.nag = nag;
      return existing;
    }

    const parentKey = parentTempId ?? 'ROOT';
    const order = childCount.get(parentKey) ?? 0;
    childCount.set(parentKey, order + 1);

    const created: ParsedPgnNode = {
      tempId: `pgn_${idSeq++}`,
      parentTempId,
      ply,
      san: move.san,
      uci,
      fenBefore: parentFen,
      fenAfter: chess.fen(),
      variationName: null,
      comment: '',
      nag,
      isMainline: isMainline && order === 0,
      isTrap: false,
      sortOrder: order,
    };

    nodes.push(created);
    childLookup.set(key, created);
    return created;
  }

  interface ParseState {
    parentTempId: string | null;
    fen: string;
    ply: number;
    lastNode: ParsedPgnNode | null;
    prevParentTempId: string | null;
    prevFen: string;
    prevPly: number;
    isMainline: boolean;
  }

  let idx = 0;

  function parseSequence(initial: ParseState): void {
    const state: ParseState = { ...initial };

    while (idx < tokens.length) {
      const tok = tokens[idx++];
      if (tok.type === 'rparen') {
        return;
      }
      if (tok.type === 'lparen') {
        // RAV branches off the position BEFORE the last played move
        parseSequence({
          parentTempId: state.prevParentTempId,
          fen: state.prevFen,
          ply: state.prevPly,
          lastNode: null,
          prevParentTempId: state.prevParentTempId,
          prevFen: state.prevFen,
          prevPly: state.prevPly,
          isMainline: false,
        });
        continue;
      }
      if (tok.type === 'comment') {
        if (state.lastNode) {
          // Extract optional [Variation Name] prefix or plain comment
          const cleaned = tok.value.replace(/\[%[^\]]*\]/g, '').trim();
          if (cleaned) {
            state.lastNode.comment = state.lastNode.comment
              ? `${state.lastNode.comment} ${cleaned}`
              : cleaned;
          }
        }
        continue;
      }
      if (tok.type === 'nag') {
        if (state.lastNode && NAG_MAP[tok.value]) {
          state.lastNode.nag = NAG_MAP[tok.value];
        }
        continue;
      }
      if (tok.type === 'word') {
        const w = tok.value;
        // Skip results and move numbers like 1., 12..., 1-0, 0-1, 1/2-1/2, *
        if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(w)) continue;
        if (/^\d+\.+$/.test(w)) continue;

        // Handle glued move number + SAN like "1.e4" or "3...Nf6"
        const sanPart = w.replace(/^\d+\.+/, '');
        if (!sanPart) continue;

        const created = findOrCreateNode(
          state.parentTempId,
          state.fen,
          state.ply + 1,
          sanPart,
          state.isMainline
        );
        if (!created) {
          throw new Error(`Illegal or unrecognized PGN move "${w}" at ply ${state.ply + 1}`);
        }

        state.prevParentTempId = state.parentTempId;
        state.prevFen = state.fen;
        state.prevPly = state.ply;
        state.parentTempId = created.tempId;
        state.fen = created.fenAfter;
        state.ply = created.ply;
        state.lastNode = created;
      }
    }
  }

  parseSequence({
    parentTempId: null,
    fen: startFen,
    ply: 0,
    lastNode: null,
    prevParentTempId: null,
    prevFen: startFen,
    prevPly: 0,
    isMainline: true,
  });

  // Extract mainline SAN sequence for ECO detection
  const mainlineSans: string[] = [];
  let curParent: string | null = null;
  while (true) {
    const next = nodes.find((n) => n.parentTempId === curParent && n.sortOrder === 0);
    if (!next) break;
    mainlineSans.push(next.san);
    curParent = next.tempId;
  }

  const detected = detectEcoFromLine(mainlineSans);

  return {
    headers,
    nodes,
    detectedEco: headers.ECO || detected?.eco || null,
    detectedOpeningName: headers.Opening || headers.Event || detected?.name || null,
  };
}

export function exportTreeToPgn(
  openingName: string,
  eco: string,
  nodes: MoveNode[]
): string {
  const childrenMap = buildChildrenMap(nodes);

  function renderFrom(parentId: string | null, forceNumber: boolean): string {
    const kids = childrenMap.get(parentId) ?? [];
    if (kids.length === 0) return '';

    const main = kids[0];
    const alts = kids.slice(1);
    const parts: string[] = [];

    const moveNum = Math.ceil(main.ply / 2);
    const prefix =
      main.ply % 2 === 1
        ? `${moveNum}. `
        : forceNumber
          ? `${moveNum}... `
          : '';

    let mainToken = `${prefix}${main.san}${main.nag ?? ''}`;
    if (main.comment) {
      mainToken += ` {${main.comment.replace(/[{}]/g, '')}}`;
    }
    parts.push(mainToken);

    for (const alt of alts) {
      const altNum = Math.ceil(alt.ply / 2);
      const altPrefix = alt.ply % 2 === 1 ? `${altNum}. ` : `${altNum}... `;
      let altHead = `${altPrefix}${alt.san}${alt.nag ?? ''}`;
      if (alt.comment) {
        altHead += ` {${alt.comment.replace(/[{}]/g, '')}}`;
      }
      const altRest = renderFrom(alt.id, Boolean(alt.comment));
      parts.push(`(${altRest ? `${altHead} ${altRest}` : altHead})`);
    }

    const rest = renderFrom(main.id, alts.length > 0 || Boolean(main.comment));
    if (rest) parts.push(rest);

    return parts.join(' ');
  }

  const headerBlock = [
    `[Event "${openingName}"]`,
    `[Site "SixtyFour"]`,
    `[ECO "${eco || 'A00'}"]`,
    `[Result "*"]`,
  ].join('\n');

  const moves = renderFrom(null, true);
  return `${headerBlock}\n\n${moves ? `${moves} *` : '*'}\n`;
}
