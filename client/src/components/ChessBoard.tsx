import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { ChessPiece, type PieceCode } from '../lib/pieces';
import { getPremoveTargets } from '../lib/premove';

export interface BoardArrow {
  from: string;
  to: string;
  kind: 'best' | 'hint' | 'mistake' | 'user';
}

export interface SquareHighlight {
  square: string;
  kind: 'last-move' | 'hint' | 'wrong' | 'correct' | 'concept';
}

export interface BoardSquareBadge {
  square: string;
  symbol: string;
  tone: string;
  label: string;
}

interface ChessBoardProps {
  fen: string;
  orientation: 'white' | 'black';
  interactive?: boolean;
  premoveEnabled?: boolean;
  allowedColor?: 'w' | 'b' | 'both';
  arrows?: BoardArrow[];
  highlights?: SquareHighlight[];
  squareBadge?: BoardSquareBadge | null;
  lastMoveUci?: string | null;
  onMove?: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => void;
  ariaLabel?: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

function squareToGridPos(square: string, orientation: 'white' | 'black'): { col: number; row: number } {
  const fileIdx = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rankIdx = RANKS.indexOf(square[1] as (typeof RANKS)[number]);
  return {
    col: orientation === 'white' ? fileIdx : 7 - fileIdx,
    row: orientation === 'white' ? rankIdx : 7 - rankIdx,
  };
}

function squareToCoords(square: string, orientation: 'white' | 'black'): { x: number; y: number } {
  const { col, row } = squareToGridPos(square, orientation);
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation,
  interactive = true,
  premoveEnabled = false,
  allowedColor = 'both',
  arrows = [],
  highlights = [],
  squareBadge = null,
  lastMoveUci = null,
  onMove,
  ariaLabel = 'Interactive chessboard',
}) => {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [queuedPremove, setQueuedPremove] = useState<{
    from: string;
    to: string;
    promotion?: 'q' | 'r' | 'b' | 'n';
    isDesktopMouse: boolean;
  } | null>(null);
  const queuedPremoveRef = useRef(queuedPremove);
  queuedPremoveRef.current = queuedPremove;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const [pendingPromo, setPendingPromo] = useState<{
    from: string;
    to: string;
    color: 'w' | 'b';
    isDesktopMouse: boolean;
  } | null>(null);
  const [userMarks, setUserMarks] = useState<Set<string>>(new Set());
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([]);
  const rightDragStart = useRef<string | null>(null);
  const rightClickCancelledPremoveRef = useRef<boolean>(false);
  const skipAnimateMoveUciRef = useRef<string | null>(null);
  const prevPiecesRef = useRef<Map<string, PieceCode> | null>(null);
  const prevFenRef = useRef<string>('');
  const prevOrientationRef = useRef<'white' | 'black'>(orientation);
  const pieceElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const squareElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const activeAnimsRef = useRef<Animation[]>([]);

  // Pointer drag state
  const [dragState, setDragState] = useState<{
    from: string;
    piece: PieceCode;
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
    wasAlreadySelected: boolean;
  } | null>(null);

  // Reset transient selection whenever position changes
  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromo(null);
    setDragState(null);
  }, [fen]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const boardPieces = useMemo(() => {
    const map = new Map<string, PieceCode>();
    const grid = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = grid[r][c];
        if (cell) {
          const code = `${cell.color}${cell.type.toUpperCase()}` as PieceCode;
          map.set(cell.square, code);
        }
      }
    }
    return map;
  }, [chess]);

  // Smooth GPU piece glide before first paint (supports normal moves, captures, castling, and step-back)
  useLayoutEffect(() => {
    const prevPieces = prevPiecesRef.current;
    const prevFen = prevFenRef.current;
    const prevOrient = prevOrientationRef.current;

    prevPiecesRef.current = boardPieces;
    prevFenRef.current = fen;
    prevOrientationRef.current = orientation;

    // Cancel any in-flight animations before starting new ones
    for (const anim of activeAnimsRef.current) {
      anim.cancel();
    }
    activeAnimsRef.current = [];

    if (!prevPieces || !prevFen || prevFen === fen || prevOrient !== orientation) {
      skipAnimateMoveUciRef.current = null;
      return;
    }

    // Respect the explicit in-app Settings toggle ("Piece move animations")
    if (document.documentElement.dataset.animations === 'off') {
      skipAnimateMoveUciRef.current = null;
      return;
    }

    const skipUci = skipAnimateMoveUciRef.current;
    skipAnimateMoveUciRef.current = null;

    const boardWidth = boardRef.current?.clientWidth ?? 0;
    if (boardWidth <= 0) return;
    const sqSize = boardWidth / 8;

    const movesToAnimate: Array<{ from: string; to: string }> = [];

    // 1. Primary path: match lastMoveUci (handles forward moves, captures, promotions, castling)
    if (lastMoveUci && lastMoveUci.length >= 4) {
      const fromSq = lastMoveUci.slice(0, 2);
      const toSq = lastMoveUci.slice(2, 4);
      const prevPieceAtFrom = prevPieces.get(fromSq);
      const curPieceAtTo = boardPieces.get(toSq);
      const movedAway = !boardPieces.has(fromSq) || boardPieces.get(fromSq) !== prevPieceAtFrom;
      const sameMover =
        Boolean(prevPieceAtFrom && curPieceAtTo) &&
        (prevPieceAtFrom === curPieceAtTo ||
          (prevPieceAtFrom![1] === 'P' && prevPieceAtFrom![0] === curPieceAtTo![0]));

      // Count total changed squares so multi-move jumps (like exiting Retry Mistake or jumping plies) snap cleanly
      let changedSquares = 0;
      const allSquares = new Set([...prevPieces.keys(), ...boardPieces.keys()]);
      for (const s of allSquares) {
        if (prevPieces.get(s) !== boardPieces.get(s)) changedSquares += 1;
      }
      const isCastlingMove =
        (prevPieceAtFrom === 'wK' && fromSq === 'e1' && (toSq === 'g1' || toSq === 'c1')) ||
        (prevPieceAtFrom === 'bK' && fromSq === 'e8' && (toSq === 'g8' || toSq === 'c8'));
      const maxExpectedChanges = isCastlingMove ? 4 : 3;

      if (sameMover && movedAway && changedSquares <= maxExpectedChanges) {
        // Desktop mouse move by the player: place instantaneously (no animation),
        // while opponent moves, arrow-key stepping, and mobile touch moves animate smoothly.
        if (skipUci === `${fromSq}${toSq}`) {
          return;
        }
        movesToAnimate.push({ from: fromSq, to: toSq });

        // Also glide the castling rook smoothly!
        if (prevPieceAtFrom === 'wK' && fromSq === 'e1' && toSq === 'g1' && boardPieces.get('f1') === 'wR') {
          movesToAnimate.push({ from: 'h1', to: 'f1' });
        } else if (prevPieceAtFrom === 'wK' && fromSq === 'e1' && toSq === 'c1' && boardPieces.get('d1') === 'wR') {
          movesToAnimate.push({ from: 'a1', to: 'd1' });
        } else if (prevPieceAtFrom === 'bK' && fromSq === 'e8' && toSq === 'g8' && boardPieces.get('f8') === 'bR') {
          movesToAnimate.push({ from: 'h8', to: 'f8' });
        } else if (prevPieceAtFrom === 'bK' && fromSq === 'e8' && toSq === 'c8' && boardPieces.get('d8') === 'bR') {
          movesToAnimate.push({ from: 'a8', to: 'd8' });
        }
      }
    }

    // 2. Fallback diff path: handles stepping backward or undo cleanly when 1 piece relocated
    if (movesToAnimate.length === 0 && !skipUci) {
      const vanished: Array<{ sq: string; piece: PieceCode }> = [];
      const appeared: Array<{ sq: string; piece: PieceCode }> = [];

      for (const [sq, p] of prevPieces.entries()) {
        if (boardPieces.get(sq) !== p) vanished.push({ sq, piece: p });
      }
      for (const [sq, p] of boardPieces.entries()) {
        if (prevPieces.get(sq) !== p) appeared.push({ sq, piece: p });
      }

      if (vanished.length <= 2 && appeared.length <= 2) {
        const usedFrom = new Set<string>();
        for (const app of appeared) {
          const match = vanished.find((v) => v.piece === app.piece && !usedFrom.has(v.sq));
          if (match) {
            usedFrom.add(match.sq);
            movesToAnimate.push({ from: match.sq, to: app.sq });
          }
        }
      }
    }

    for (const { from, to } of movesToAnimate) {
      const pieceEl = pieceElMapRef.current.get(to);
      const squareEl = squareElMapRef.current.get(to);
      if (!pieceEl || typeof pieceEl.animate !== 'function') continue;

      const fromPos = squareToGridPos(from, orientation);
      const toPos = squareToGridPos(to, orientation);
      const dxPx = (fromPos.col - toPos.col) * sqSize;
      const dyPx = (fromPos.row - toPos.row) * sqSize;
      if (Math.abs(dxPx) < 1 && Math.abs(dyPx) < 1) continue;

      if (squareEl) squareEl.style.zIndex = '10';
      const anim = pieceEl.animate(
        [
          { transform: `translate3d(${dxPx}px, ${dyPx}px, 0) scale(1)` },
          {
            transform: `translate3d(${dxPx * 0.45}px, ${dyPx * 0.45}px, 0) scale(1.03)`,
            offset: 0.45,
          },
          { transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        {
          duration: 140,
          easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
        }
      );

      const clearZ = () => {
        if (squareEl) squareEl.style.zIndex = '';
      };
      anim.onfinish = clearZ;
      anim.oncancel = clearZ;
      activeAnimsRef.current.push(anim);
    }
  }, [fen, lastMoveUci, orientation, boardPieces]);

  const checkedKingSquare = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    for (const [sq, code] of boardPieces.entries()) {
      if (code === `${turn}K`) return sq;
    }
    return null;
  }, [chess, boardPieces]);

  const premovesSettingOn = (): boolean =>
    typeof document === 'undefined' || document.documentElement.dataset.premoves !== 'off';

  const isPremoveWindow =
    premoveEnabled &&
    (allowedColor === 'w' || allowedColor === 'b') &&
    chess.turn() !== allowedColor &&
    premovesSettingOn();

  // Clear queued premove when premoves are disabled or the premoved piece disappears during opponent's turn
  useEffect(() => {
    if (!premoveEnabled || !premovesSettingOn()) {
      setQueuedPremove(null);
      return;
    }
    if (queuedPremove && (allowedColor === 'w' || allowedColor === 'b') && chess.turn() !== allowedColor) {
      const piece = boardPieces.get(queuedPremove.from);
      if (!piece || piece[0] !== allowedColor) {
        setQueuedPremove(null);
      }
    }
  }, [premoveEnabled, fen, allowedColor, chess, boardPieces, queuedPremove]);

  // Cancel queued premove on Escape key
  useEffect(() => {
    if (!queuedPremove) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQueuedPremove(null);
        setSelectedSquare(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queuedPremove]);

  // Auto-execute queued premove the instant it becomes the player's turn (if legal)
  useEffect(() => {
    const pm = queuedPremoveRef.current;
    if (
      !pm ||
      !premoveEnabled ||
      !interactive ||
      (allowedColor !== 'w' && allowedColor !== 'b') ||
      chess.turn() !== allowedColor
    ) {
      return;
    }

    queuedPremoveRef.current = null;
    setQueuedPremove(null);

    if (!premovesSettingOn()) return;

    const legal = chess.moves({ square: pm.from as Square, verbose: true });
    const match = legal.find(
      (m) => m.to === pm.to && (!m.promotion || m.promotion === (pm.promotion ?? 'q'))
    );
    if (!match) {
      return;
    }

    const timer = window.setTimeout(() => {
      skipAnimateMoveUciRef.current = pm.isDesktopMouse ? `${pm.from}${pm.to}` : null;
      setSelectedSquare(null);
      setUserMarks(new Set());
      setUserArrows([]);
      onMoveRef.current?.(pm.from, pm.to, match.promotion ? (pm.promotion ?? 'q') : undefined);
    }, 30);

    return () => window.clearTimeout(timer);
  }, [fen, interactive, premoveEnabled, allowedColor, chess]);

  const canMoveFrom = (sq: string): boolean => {
    const piece = boardPieces.get(sq);
    if (!piece) return false;
    const pieceColor = piece[0] as 'w' | 'b';
    if (interactive && pieceColor === chess.turn()) {
      if (allowedColor !== 'both' && pieceColor !== allowedColor) return false;
      return true;
    }
    if (isPremoveWindow && pieceColor === allowedColor) {
      return true;
    }
    return false;
  };

  const legalTargets = useMemo(() => {
    const source = dragState?.from ?? selectedSquare;
    if (!source || !interactive) return new Map<string, boolean>();
    const piece = boardPieces.get(source);
    if (!piece || piece[0] !== chess.turn()) return new Map<string, boolean>();
    if (allowedColor !== 'both' && piece[0] !== allowedColor) return new Map<string, boolean>();
    const moves = chess.moves({ square: source as Square, verbose: true });
    const map = new Map<string, boolean>();
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, selectedSquare, dragState?.from, interactive, boardPieces, allowedColor]);

  const premoveTargets = useMemo(() => {
    const source = dragState?.from ?? selectedSquare;
    if (!source || !isPremoveWindow) return new Set<string>();
    const piece = boardPieces.get(source);
    if (!piece || piece[0] !== allowedColor) return new Set<string>();
    return getPremoveTargets(piece, source);
  }, [dragState?.from, selectedSquare, isPremoveWindow, boardPieces, allowedColor]);

  const queuePremove = (from: string, to: string, pointerType: string) => {
    const piece = boardPieces.get(from);
    if (!piece) return;
    const isDesktopMouse =
      pointerType === 'mouse' && !window.matchMedia('(pointer: coarse)').matches;
    const isAutoQueenPromo =
      piece[1] === 'P' && ((piece[0] === 'w' && to[1] === '8') || (piece[0] === 'b' && to[1] === '1'));
    setQueuedPremove({
      from,
      to,
      promotion: isAutoQueenPromo ? 'q' : undefined,
      isDesktopMouse,
    });
    setSelectedSquare(null);
  };

  const attemptMove = (from: string, to: string, pointerType: string) => {
    if (!onMove || !interactive) return;
    const moves = chess.moves({ square: from as Square, verbose: true });
    const matching = moves.filter((m) => m.to === to);
    if (matching.length === 0) return;

    const isDesktopMouse =
      pointerType === 'mouse' && !window.matchMedia('(pointer: coarse)').matches;

    const needsPromo = matching.some((m) => Boolean(m.promotion));
    if (needsPromo) {
      const piece = boardPieces.get(from);
      setPendingPromo({
        from,
        to,
        color: (piece?.[0] as 'w' | 'b') ?? chess.turn(),
        isDesktopMouse,
      });
      return;
    }

    skipAnimateMoveUciRef.current = isDesktopMouse ? `${from}${to}` : null;
    setSelectedSquare(null);
    setUserMarks(new Set());
    setUserArrows([]);
    onMove(from, to);
  };

  const getSquareFromPoint = (clientX: number, clientY: number): string | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) return null;
    const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
    const fileIdx = orientation === 'white' ? col : 7 - col;
    const rankIdx = orientation === 'white' ? row : 7 - row;
    return `${FILES[fileIdx]}${RANKS[rankIdx]}`;
  };

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      setDragState((prev) =>
        prev
          ? {
              ...prev,
              x: e.clientX,
              y: e.clientY,
              moved: prev.moved || Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY) > 6,
            }
          : null
      );
    };

    const handlePointerUp = (e: PointerEvent) => {
      const targetSquare = getSquareFromPoint(e.clientX, e.clientY);
      const fromSq = dragState.from;
      const wasDrag = dragState.moved;
      const wasAlreadySelected = dragState.wasAlreadySelected;
      setDragState(null);

      if (targetSquare && targetSquare !== fromSq) {
        if (legalTargets.has(targetSquare)) {
          attemptMove(fromSq, targetSquare, e.pointerType);
          return;
        }
        if (premoveTargets.has(targetSquare)) {
          queuePremove(fromSq, targetSquare, e.pointerType);
          return;
        }
      }
      if (!wasDrag) {
        setSelectedSquare(wasAlreadySelected ? null : fromSq);
      } else {
        setSelectedSquare(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState, legalTargets, premoveTargets, orientation]);

  const handleSquarePointerDown = (sq: string, e: React.PointerEvent) => {
    if (e.button === 2) {
      e.preventDefault();
      if (queuedPremove) {
        setQueuedPremove(null);
        setSelectedSquare(null);
        rightClickCancelledPremoveRef.current = true;
        rightDragStart.current = null;
        return;
      }
      rightClickCancelledPremoveRef.current = false;
      rightDragStart.current = sq;
      return;
    }
    if (e.button !== 0) return;

    // Clear right-click annotations on left click
    if (userMarks.size > 0) setUserMarks(new Set());
    if (userArrows.length > 0) setUserArrows([]);

    // If a piece is already selected and user clicks a legal target, execute move immediately
    if (selectedSquare && selectedSquare !== sq && legalTargets.has(sq)) {
      attemptMove(selectedSquare, sq, e.pointerType);
      return;
    }

    // If a piece is already selected during opponent's turn and user clicks a premove target, queue premove
    if (selectedSquare && selectedSquare !== sq && premoveTargets.has(sq)) {
      queuePremove(selectedSquare, sq, e.pointerType);
      return;
    }

    if (canMoveFrom(sq)) {
      const piece = boardPieces.get(sq)!;
      const wasAlreadySelected = selectedSquare === sq;
      setSelectedSquare(sq);
      setDragState({
        from: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        wasAlreadySelected,
      });
    } else {
      if (queuedPremove) setQueuedPremove(null);
      setSelectedSquare(null);
    }
  };

  const handleSquarePointerUp = (sq: string, e: React.PointerEvent) => {
    if (e.button === 2) {
      if (rightClickCancelledPremoveRef.current) {
        rightClickCancelledPremoveRef.current = false;
        return;
      }
      if (rightDragStart.current) {
        e.preventDefault();
        const startSq = rightDragStart.current;
        rightDragStart.current = null;
        if (startSq === sq) {
          setUserMarks((prev) => {
            const next = new Set(prev);
            if (next.has(sq)) next.delete(sq);
            else next.add(sq);
            return next;
          });
        } else {
          setUserArrows((prev) => {
            const exists = prev.some((a) => a.from === startSq && a.to === sq);
            if (exists) return prev.filter((a) => !(a.from === startSq && a.to === sq));
            return [...prev, { from: startSq, to: sq, kind: 'user' }];
          });
        }
      }
    }
  };

  const highlightMap = useMemo(() => {
    const map = new Map<string, SquareHighlight['kind']>();
    if (lastMoveUci && lastMoveUci.length >= 4) {
      map.set(lastMoveUci.slice(0, 2), 'last-move');
      map.set(lastMoveUci.slice(2, 4), 'last-move');
    }
    for (const h of highlights) {
      map.set(h.square, h.kind);
    }
    return map;
  }, [highlights, lastMoveUci]);

  const allArrows = useMemo(() => [...arrows, ...userArrows], [arrows, userArrows]);

  const orderedRanks = orientation === 'white' ? RANKS : [...RANKS].reverse();
  const orderedFiles = orientation === 'white' ? FILES : [...FILES].reverse();

  return (
    <div className="board-shell">
      <div
        ref={boardRef}
        className="chess-board"
        role="grid"
        aria-label={ariaLabel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {orderedRanks.map((rank, rowIdx) =>
          orderedFiles.map((file, colIdx) => {
            const sq = `${file}${rank}`;
            const isLight = (FILES.indexOf(file) + RANKS.indexOf(rank)) % 2 === 0;
            const piece = boardPieces.get(sq);
            const isSelected = selectedSquare === sq;
            const isDraggedSource = dragState?.from === sq && dragState.moved;
            const isLegalTarget = legalTargets.has(sq);
            const isLegalCapture = legalTargets.get(sq) === true;
            const isPremoveTarget = premoveTargets.has(sq);
            const isQueuedPremoveSq =
              queuedPremove !== null && (queuedPremove.from === sq || queuedPremove.to === sq);
            const hlKind = highlightMap.get(sq);
            const isChecked = checkedKingSquare === sq;
            const isUserMarked = userMarks.has(sq);

            const classes = [
              'board-square',
              isLight ? 'board-square--light' : 'board-square--dark',
              hlKind ? `board-square--${hlKind}` : '',
              isSelected ? 'board-square--selected' : '',
              isQueuedPremoveSq ? 'board-square--premove' : '',
              isChecked ? 'board-square--check' : '',
              isUserMarked ? 'board-square--user-mark' : '',
              canMoveFrom(sq) || isLegalTarget || isPremoveTarget ? 'board-square--interactive' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div
                key={sq}
                ref={(el) => {
                  if (el) squareElMapRef.current.set(sq, el);
                  else squareElMapRef.current.delete(sq);
                }}
                role="gridcell"
                aria-label={`${sq}${piece ? ` ${piece}` : ''}`}
                className={classes}
                onPointerDown={(e) => handleSquarePointerDown(sq, e)}
                onPointerUp={(e) => handleSquarePointerUp(sq, e)}
              >
                {colIdx === 0 && (
                  <span
                    className={`board-coord board-coord--rank ${
                      isLight ? 'board-coord--on-light' : 'board-coord--on-dark'
                    }`}
                  >
                    {rank}
                  </span>
                )}
                {rowIdx === 7 && (
                  <span
                    className={`board-coord board-coord--file ${
                      isLight ? 'board-coord--on-light' : 'board-coord--on-dark'
                    }`}
                  >
                    {file}
                  </span>
                )}

                {isLegalTarget && !isLegalCapture && <span className="board-legal-dot" />}
                {isLegalTarget && isLegalCapture && <span className="board-legal-ring" />}
                {!isLegalTarget && isPremoveTarget && <span className="board-premove-dot" />}

                {piece && (
                  <div
                    key={piece}
                    ref={(el) => {
                      if (el) pieceElMapRef.current.set(sq, el);
                      else pieceElMapRef.current.delete(sq);
                    }}
                    className={`board-piece ${isDraggedSource ? 'board-piece--ghost' : ''}`}
                  >
                    <ChessPiece piece={piece} />
                  </div>
                )}

                {squareBadge && squareBadge.square === sq && (
                  <span
                    className={`board-move-badge board-move-badge--${squareBadge.tone}`}
                    title={squareBadge.label}
                    aria-label={squareBadge.label}
                  >
                    {squareBadge.symbol}
                  </span>
                )}
              </div>
            );
          })
        )}

        {/* Vector Arrow Overlay */}
        {allArrows.length > 0 && (
          <svg
            className="board-arrows"
            viewBox="0 0 800 800"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {allArrows.map((arrow, idx) => {
              const start = squareToCoords(arrow.from, orientation);
              const end = squareToCoords(arrow.to, orientation);
              const dx = end.x - start.x;
              const dy = end.y - start.y;
              const len = Math.hypot(dx, dy);
              if (len < 10) return null;

              const ux = dx / len;
              const uy = dy / len;
              const headLen = 28;
              const headWidth = 22;
              const shaftEndX = end.x - ux * headLen;
              const shaftEndY = end.y - uy * headLen;
              const perpX = -uy;
              const perpY = ux;

              const tipX = end.x - ux * 6;
              const tipY = end.y - uy * 6;
              const leftX = shaftEndX + perpX * headWidth;
              const leftY = shaftEndY + perpY * headWidth;
              const rightX = shaftEndX - perpX * headWidth;
              const rightY = shaftEndY - perpY * headWidth;

              const colorVar =
                arrow.kind === 'best'
                  ? 'var(--arrow-best)'
                  : arrow.kind === 'hint'
                    ? 'var(--arrow-hint)'
                    : arrow.kind === 'mistake'
                      ? 'var(--arrow-mistake)'
                      : 'var(--arrow-user)';

              return (
                <g key={`${arrow.from}-${arrow.to}-${arrow.kind}-${idx}`}>
                  <line
                    x1={start.x + ux * 16}
                    y1={start.y + uy * 16}
                    x2={shaftEndX}
                    y2={shaftEndY}
                    stroke={colorVar}
                    strokeWidth="14"
                    strokeLinecap="round"
                  />
                  <polygon
                    points={`${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`}
                    fill={colorVar}
                  />
                </g>
              );
            })}
          </svg>
        )}

        {/* Promotion Modal Overlay */}
        {pendingPromo && (
          <div className="promo-overlay" role="dialog" aria-label="Choose promotion piece">
            <div className="promo-picker">
              {(['q', 'r', 'b', 'n'] as const).map((promo) => {
                const pieceCode = `${pendingPromo.color}${promo.toUpperCase()}` as PieceCode;
                return (
                  <button
                    key={promo}
                    type="button"
                    className="promo-btn"
                    onClick={() => {
                      const { from, to, isDesktopMouse } = pendingPromo;
                      skipAnimateMoveUciRef.current = isDesktopMouse ? `${from}${to}` : null;
                      setPendingPromo(null);
                      setSelectedSquare(null);
                      onMove?.(from, to, promo);
                    }}
                    aria-label={`Promote to ${promo.toUpperCase()}`}
                  >
                    <ChessPiece piece={pieceCode} />
                  </button>
                );
              })}
              <button
                type="button"
                className="promo-cancel"
                onClick={() => setPendingPromo(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dragging piece floating layer */}
      {dragState && dragState.moved && (
        <div
          className="board-drag-floating"
          style={{
            transform: `translate3d(${dragState.x - 34}px, ${dragState.y - 34}px, 0)`,
          }}
        >
          <ChessPiece piece={dragState.piece} />
        </div>
      )}
    </div>
  );
};
