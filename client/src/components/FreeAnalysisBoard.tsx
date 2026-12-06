import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  BookOpen,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FlipVertical2,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { detectEcoFromLine } from '../../../shared/src/pgn.js';
import type { ChessSide, OpeningExplorerMove, OpeningExplorerResponse } from '../../../shared/src/types.js';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import { formatEvalLabel, stockfish, type EngineAnalysis, type EngineLine } from '../lib/stockfish';
import { ChessBoard, type BoardArrow } from './ChessBoard';
import { EvalBar } from './EvalBar';

interface FreeMoveStep {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  fen: string;
  captured: boolean;
}

interface FreeAnalysisBoardProps {
  initialFen?: string;
  initialMovesSan?: string[];
  initialOrientation?: ChessSide;
}

type FreeDepthOption = 14 | 18 | 22;

const START_FEN = new Chess().fen();

function buildStepsFromSans(startFen: string, sans: string[]): FreeMoveStep[] {
  const chess = new Chess(startFen);
  const out: FreeMoveStep[] = [];
  for (let i = 0; i < sans.length; i++) {
    try {
      const m = chess.move(sans[i]);
      if (!m) break;
      out.push({
        ply: i + 1,
        moveNumber: Math.floor(i / 2) + 1,
        color: m.color,
        san: m.san,
        uci: `${m.from}${m.to}${m.promotion ?? ''}`,
        fen: chess.fen(),
        captured: Boolean(m.captured),
      });
    } catch {
      break;
    }
  }
  return out;
}

function formatPvWithMoveNumbers(fen: string, pvSan: string[]): string {
  const parts = fen.split(' ');
  const turn = parts[1] === 'b' ? 'b' : 'w';
  let moveNum = Math.max(1, Number(parts[5]) || 1);
  let curTurn: 'w' | 'b' = turn;
  const tokens: string[] = [];

  for (let i = 0; i < pvSan.length; i++) {
    if (curTurn === 'w') {
      tokens.push(`${moveNum}. ${pvSan[i]}`);
      curTurn = 'b';
    } else {
      if (i === 0) tokens.push(`${moveNum}... ${pvSan[i]}`);
      else tokens.push(pvSan[i]);
      curTurn = 'w';
      moveNum += 1;
    }
  }
  return tokens.join(' ');
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export const FreeAnalysisBoard: React.FC<FreeAnalysisBoardProps> = ({
  initialFen,
  initialMovesSan,
  initialOrientation = 'white',
}) => {
  const [startFen, setStartFen] = useState<string>(() => initialFen || START_FEN);
  const [steps, setSteps] = useState<FreeMoveStep[]>(() =>
    initialMovesSan && initialMovesSan.length > 0
      ? buildStepsFromSans(initialFen || START_FEN, initialMovesSan)
      : []
  );
  const [currentPly, setCurrentPly] = useState<number>(() =>
    initialMovesSan && initialMovesSan.length > 0 ? initialMovesSan.length : 0
  );
  const [orientation, setOrientation] = useState<ChessSide>(initialOrientation);

  // Engine controls
  const [engineEnabled, setEngineEnabled] = useState<boolean>(true);
  const [showArrow, setShowArrow] = useState<boolean>(true);
  const [targetDepth, setTargetDepth] = useState<FreeDepthOption>(18);
  const [analysis, setAnalysis] = useState<EngineAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);

  // Utility UI (Copy / Load FEN or PGN) & Opening Explorer
  const [bottomTab, setBottomTab] = useState<'explorer' | 'moves'>('explorer');
  const [explorer, setExplorer] = useState<OpeningExplorerResponse | null>(null);
  const [explorerLoading, setExplorerLoading] = useState<boolean>(false);
  const [explorerError, setExplorerError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<'fen' | 'pgn' | null>(null);
  const [showLoader, setShowLoader] = useState<boolean>(false);
  const [loadText, setLoadText] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  // Sync if parent hands us a new position from Game Review ("Open in free board")
  useEffect(() => {
    if (!initialFen && (!initialMovesSan || initialMovesSan.length === 0)) return;
    const base = initialFen || START_FEN;
    const rebuilt =
      initialMovesSan && initialMovesSan.length > 0 ? buildStepsFromSans(base, initialMovesSan) : [];
    setStartFen(base);
    setSteps(rebuilt);
    setCurrentPly(rebuilt.length);
    setOrientation(initialOrientation);
  }, [initialFen, initialMovesSan, initialOrientation]);

  const activeStep = currentPly >= 1 && currentPly <= steps.length ? steps[currentPly - 1] : null;
  const currentFen = activeStep ? activeStep.fen : startFen;
  const lastMoveUci = activeStep ? activeStep.uci : null;

  const boardState = useMemo(() => {
    const chess = new Chess(currentFen);
    return {
      turn: chess.turn(),
      isCheckmate: chess.isCheckmate(),
      isDraw: chess.isDraw(),
      isStalemate: chess.isStalemate(),
      isGameOver: chess.isGameOver(),
    };
  }, [currentFen]);

  const detectedOpening = useMemo(() => {
    if (explorer?.opening && explorer.fen === currentFen) {
      return explorer.opening;
    }
    if (startFen !== START_FEN || currentPly === 0) return null;
    const sans = steps.slice(0, currentPly).map((s) => s.san);
    return detectEcoFromLine(sans);
  }, [explorer, currentFen, startFen, steps, currentPly]);

  // Fetch live Masters Opening Explorer stats for the current position (debounced cleanly)
  useEffect(() => {
    if (boardState.isGameOver) {
      setExplorer(null);
      setExplorerLoading(false);
      setExplorerError(null);
      return;
    }

    let cancelled = false;
    setExplorerLoading(true);
    setExplorerError(null);

    const timer = setTimeout(() => {
      void api
        .getOpeningExplorer(currentFen)
        .then((res) => {
          if (!cancelled) {
            setExplorer(res);
            setExplorerLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setExplorerError(err instanceof Error ? err.message : 'Explorer unavailable');
            setExplorerLoading(false);
          }
        });
    }, 140);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentFen, boardState.isGameOver]);

  // Run live streaming Stockfish 18 analysis whenever position or engine settings change
  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (!engineEnabled) {
      setAnalyzing(false);
      return;
    }

    if (boardState.isGameOver) {
      const winnerSign = boardState.turn === 'w' ? -1 : 1;
      setAnalysis({
        fen: currentFen,
        evalWhiteCp: boardState.isCheckmate ? winnerSign * 10000 : 0,
        mateWhite: boardState.isCheckmate ? winnerSign : null,
        bestMoveUci: null,
        bestMoveSan: null,
        depth: 0,
        lines: [],
        engineReady: true,
        engineLabel: stockfish.getConfig().label,
      });
      setAnalyzing(false);
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAnalyzing(true);

    const movetimeMs = targetDepth >= 22 ? 9000 : targetDepth >= 18 ? 4500 : 1800;

    void stockfish
      .analyzePosition(currentFen, {
        depth: targetDepth,
        multiPv: 3,
        movetimeMs,
        signal: ctrl.signal,
        onProgress: (partial) => {
          if (!ctrl.signal.aborted) {
            setAnalysis(partial);
          }
        },
      })
      .then((finalRes) => {
        if (!ctrl.signal.aborted) {
          setAnalysis(finalRes);
          setAnalyzing(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setAnalyzing(false);
        }
      });

    return () => {
      ctrl.abort();
    };
  }, [currentFen, engineEnabled, targetDepth, boardState.isGameOver, boardState.isCheckmate, boardState.turn]);

  const playMoveOnBoard = useCallback(
    (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
      const chess = new Chess(currentFen);
      let move;
      try {
        move = chess.move({ from, to, promotion });
      } catch {
        return;
      }
      if (!move) return;

      boardAudio.playMove(Boolean(move.captured));
      const nextStep: FreeMoveStep = {
        ply: currentPly + 1,
        moveNumber: Math.floor(currentPly / 2) + 1,
        color: move.color,
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion ?? ''}`,
        fen: chess.fen(),
        captured: Boolean(move.captured),
      };

      setSteps((prev) => [...prev.slice(0, currentPly), nextStep]);
      setCurrentPly((p) => p + 1);
    },
    [currentFen, currentPly]
  );

  const playEngineLineFirstMove = (line: EngineLine) => {
    if (!line.uci || line.uci.length < 4) return;
    playMoveOnBoard(
      line.uci.slice(0, 2),
      line.uci.slice(2, 4),
      line.uci[4] as 'q' | 'r' | 'b' | 'n' | undefined
    );
  };

  const playExplorerMove = (move: OpeningExplorerMove) => {
    if (!move.uci || move.uci.length < 4) return;
    playMoveOnBoard(
      move.uci.slice(0, 2),
      move.uci.slice(2, 4),
      move.uci[4] as 'q' | 'r' | 'b' | 'n' | undefined
    );
  };

  const jumpToPly = useCallback(
    (ply: number) => {
      const clamped = Math.max(0, Math.min(steps.length, ply));
      setCurrentPly(clamped);
      if (clamped > 0 && steps[clamped - 1]) {
        boardAudio.playMove(steps[clamped - 1].captured);
      }
    },
    [steps]
  );

  const handleResetBoard = () => {
    setStartFen(START_FEN);
    setSteps([]);
    setCurrentPly(0);
    setLoadError(null);
  };

  // Auto-scroll active move in list
  useEffect(() => {
    if (activeMoveRef.current) {
      activeMoveRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [currentPly]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpToPly(currentPly - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpToPly(currentPly + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        jumpToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        jumpToPly(steps.length);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPly, steps.length, jumpToPly]);

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (!engineEnabled || !showArrow || !analysis || analysis.fen !== currentFen) return [];
    const uci = analysis.bestMoveUci;
    if (!uci || uci.length < 4) return [];
    return [{ from: uci.slice(0, 2), to: uci.slice(2, 4), kind: 'best' }];
  }, [engineEnabled, showArrow, analysis, currentFen]);

  const movePairs = useMemo(() => {
    const pairs: Array<{ moveNumber: number; white: FreeMoveStep | null; black: FreeMoveStep | null }> = [];
    for (let i = 0; i < steps.length; i += 2) {
      pairs.push({
        moveNumber: Math.floor(i / 2) + 1,
        white: steps[i] ?? null,
        black: steps[i + 1] ?? null,
      });
    }
    return pairs;
  }, [steps]);

  const handleCopy = async (kind: 'fen' | 'pgn') => {
    let text = currentFen;
    if (kind === 'pgn') {
      const chess = new Chess(startFen);
      for (const s of steps) {
        chess.move(s.san);
      }
      text = chess.pgn() || '*';
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
      setTimeout(() => setCopiedKind(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const handleLoadFenOrPgn = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = loadText.trim();
    if (!raw) return;
    setLoadError(null);

    // 1. Try FEN first
    try {
      const fenTest = new Chess(raw);
      setStartFen(fenTest.fen());
      setSteps([]);
      setCurrentPly(0);
      setShowLoader(false);
      setLoadText('');
      return;
    } catch {
      // Not a raw FEN; try PGN
    }

    // 2. Try PGN
    try {
      const pgnChess = new Chess();
      pgnChess.loadPgn(raw);
      const history = pgnChess.history();
      const fenMatch = /^\[FEN\s+"([^"]+)"\]/m.exec(raw);
      const baseFen = fenMatch ? fenMatch[1] : START_FEN;
      const rebuilt = buildStepsFromSans(baseFen, history);
      setStartFen(baseFen);
      setSteps(rebuilt);
      setCurrentPly(rebuilt.length);
      setShowLoader(false);
      setLoadText('');
    } catch {
      setLoadError('Enter a valid FEN string or PGN move sequence.');
    }
  };

  const evalVisible = engineEnabled && analysis !== null;
  const evalCp = analysis?.evalWhiteCp ?? 0;
  const evalMate = analysis?.mateWhite ?? null;

  const statusText = boardState.isCheckmate
    ? `Checkmate (${boardState.turn === 'w' ? 'Black' : 'White'} wins)`
    : boardState.isStalemate
      ? 'Stalemate (Draw)'
      : boardState.isDraw
        ? 'Draw'
        : `${boardState.turn === 'w' ? 'White' : 'Black'} to move`;

  return (
    <div className="workbench">
      {/* LEFT COLUMN: INTERACTIVE BOARD */}
      <div className="board-column">
        <div className="player-strip">
          <div className="player-strip__identity">
            <span
              className={`side-pip ${boardState.turn === 'b' ? 'side-pip--black' : 'side-pip--white'}`}
              aria-hidden="true"
            />
            <span className="player-strip__name">{statusText}</span>
          </div>
          {detectedOpening && (
            <span className="tag tag--accent">
              {detectedOpening.name} ({detectedOpening.eco})
            </span>
          )}
        </div>

        <div className="board-stage">
          <EvalBar
            evalWhiteCp={evalCp}
            mateWhite={evalMate}
            orientation={orientation}
            visible={evalVisible}
            analyzing={analyzing && analysis?.fen !== currentFen}
          />
          <ChessBoard
            fen={currentFen}
            orientation={orientation}
            interactive={!boardState.isGameOver}
            allowedColor="both"
            arrows={boardArrows}
            lastMoveUci={lastMoveUci}
            onMove={playMoveOnBoard}
            ariaLabel="Free analysis chessboard"
          />
        </div>

        <div className="review-transport">
          <div className="review-transport__btns">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => jumpToPly(0)}
              disabled={currentPly === 0}
              aria-label="Start position"
              title="Start (Home)"
            >
              <ChevronFirst size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => jumpToPly(currentPly - 1)}
              disabled={currentPly === 0}
              aria-label="Previous move"
              title="Previous move (Left Arrow)"
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => jumpToPly(currentPly + 1)}
              disabled={currentPly >= steps.length}
              aria-label="Next move"
              title="Next move (Right Arrow)"
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => jumpToPly(steps.length)}
              disabled={currentPly >= steps.length}
              aria-label="Latest move"
              title="End (End)"
            >
              <ChevronLast size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="review-transport__btns">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
              title="Flip board (F)"
            >
              <FlipVertical2 size={14} aria-hidden="true" />
              <span>Flip</span>
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={handleResetBoard}
              disabled={currentPly === 0 && steps.length === 0 && startFen === START_FEN}
              title="Reset board to starting position"
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: LIVE ENGINE & MOVE HISTORY */}
      <div className="study-panel">
        <div className="study-section">
          <div className="free-engine-head">
            <div className="free-engine-score-wrap">
              <span className="free-engine-score mono">
                {!engineEnabled ? 'Off' : evalVisible ? formatEvalLabel(evalCp, evalMate) : '...'}
              </span>
              <div className="free-engine-meta">
                <span className="free-engine-meta__name">
                  {analysis?.engineLabel || stockfish.getConfig().label}
                </span>
                <span className="free-engine-meta__depth tabular">
                  {!engineEnabled
                    ? 'Engine paused'
                    : boardState.isGameOver
                      ? statusText
                      : analyzing
                        ? `Depth ${analysis?.fen === currentFen ? analysis.depth : 0} of ${targetDepth}…`
                        : `Depth ${analysis?.depth ?? targetDepth}`}
                </span>
              </div>
            </div>

            <div className="toolbar-row">
              <button
                type="button"
                className={`btn btn--sm ${engineEnabled ? 'btn--primary' : ''}`}
                onClick={() => setEngineEnabled((v) => !v)}
                aria-pressed={engineEnabled}
              >
                {engineEnabled ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                <span>{engineEnabled ? 'Engine on' : 'Paused'}</span>
              </button>

              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setShowArrow((v) => !v)}
                aria-pressed={showArrow}
                title="Toggle best-move arrow on board"
              >
                {showArrow ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                <span>Arrow</span>
              </button>
            </div>
          </div>

          <div className="toolbar-row" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
              Click any engine line to play its move on the board.
            </span>
            <div className="segmented" role="group" aria-label="Live analysis depth">
              {([14, 18, 22] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`segmented__btn ${targetDepth === d ? 'segmented__btn--active' : ''}`}
                  onClick={() => setTargetDepth(d)}
                >
                  d{d}
                </button>
              ))}
            </div>
          </div>

          {engineEnabled && !boardState.isGameOver && (
            <div className="engine-lines-list" aria-label="Top Stockfish lines">
              {analysis && analysis.fen === currentFen && analysis.lines.length > 0 ? (
                analysis.lines.slice(0, 3).map((line) => (
                  <button
                    key={line.multipv}
                    type="button"
                    className="engine-line-btn mono"
                    onClick={() => playEngineLineFirstMove(line)}
                    title={`Play ${line.san} on the board`}
                  >
                    <span className="engine-line-row__score">
                      {formatEvalLabel(line.evalWhiteCp, line.mateWhite)}
                    </span>
                    <span className="engine-line-row__pv">
                      {formatPvWithMoveNumbers(currentFen, line.pvSan.slice(0, 8))}
                    </span>
                  </button>
                ))
              ) : (
                <div className="engine-line-row">
                  <span style={{ color: 'var(--color-ink-muted)', fontSize: 'var(--text-xs)' }}>
                    Calculating top 3 lines with Stockfish 18…
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* OPENING EXPLORER & PLAYED MOVES */}
        <div className="study-section" style={{ flex: 1 }}>
          <div className="study-section__head" style={{ marginBottom: 12 }}>
            <div className="segmented" role="tablist" aria-label="Explorer and moves">
              <button
                type="button"
                role="tab"
                aria-selected={bottomTab === 'explorer'}
                className={`segmented__btn ${bottomTab === 'explorer' ? 'segmented__btn--active' : ''}`}
                onClick={() => setBottomTab('explorer')}
              >
                <BookOpen size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: '-2px' }} />
                <span>Explorer</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={bottomTab === 'moves'}
                className={`segmented__btn ${bottomTab === 'moves' ? 'segmented__btn--active' : ''}`}
                onClick={() => setBottomTab('moves')}
              >
                Moves ({Math.ceil(steps.length / 2)})
              </button>
            </div>

            {bottomTab === 'explorer' && explorer && explorer.totalGames > 0 && (
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }} className="tabular">
                {formatCompactCount(explorer.totalGames)} master games
              </span>
            )}
          </div>

          {bottomTab === 'explorer' && (
            <div className="explorer-wrap">
              {explorerLoading && (!explorer || explorer.fen !== currentFen) ? (
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                  Loading Masters opening statistics…
                </p>
              ) : explorerError ? (
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                  {explorerError}
                </p>
              ) : !explorer || explorer.moves.length === 0 ? (
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                  Out of Masters opening book. Use the live Stockfish 18 lines above to explore this position.
                </p>
              ) : (
                <>
                  <div className="explorer-list" role="list" aria-label="Masters candidate moves">
                    {explorer.moves.slice(0, 8).map((move) => {
                      const total = Math.max(1, move.total);
                      const wPct = Math.round((move.white / total) * 100);
                      const bPct = Math.round((move.black / total) * 100);
                      const dPct = Math.max(0, 100 - wPct - bPct);

                      return (
                        <button
                          key={move.uci}
                          type="button"
                          role="listitem"
                          className="explorer-row"
                          onClick={() => playExplorerMove(move)}
                          title={`Play ${move.san} (${wPct}% White, ${dPct}% Draw, ${bPct}% Black)`}
                        >
                          <span className="explorer-row__san mono">
                            <span>{move.san}</span>
                            {move.inRepertoire && (
                              <span className="explorer-book-pip" title="In your repertoire">
                                Book
                              </span>
                            )}
                          </span>

                          <span className="explorer-row__games tabular">
                            {formatCompactCount(move.total)}
                            {move.averageRating ? ` (${move.averageRating})` : ''}
                          </span>

                          <span className="wdl-bar" aria-label={`White ${wPct}%, Draw ${dPct}%, Black ${bPct}%`}>
                            {wPct > 0 && (
                              <span className="wdl-bar__w" style={{ width: `${wPct}%` }}>
                                {wPct >= 18 ? `${wPct}%` : ''}
                              </span>
                            )}
                            {dPct > 0 && (
                              <span className="wdl-bar__d" style={{ width: `${dPct}%` }}>
                                {dPct >= 18 ? `${dPct}%` : ''}
                              </span>
                            )}
                            {bPct > 0 && (
                              <span className="wdl-bar__b" style={{ width: `${bPct}%` }}>
                                {bPct >= 18 ? `${bPct}%` : ''}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {explorer.topGames.length > 0 && (
                    <div className="explorer-top-games">
                      <span className="explorer-top-games__title">Notable master games</span>
                      {explorer.topGames.map((g) => (
                        <a
                          key={g.id}
                          href={g.url}
                          target="_blank"
                          rel="noreferrer"
                          className="explorer-game-link"
                        >
                          <span className="explorer-game-link__players">
                            {g.whiteName}
                            {g.whiteRating ? ` (${g.whiteRating})` : ''} vs {g.blackName}
                            {g.blackRating ? ` (${g.blackRating})` : ''}
                          </span>
                          <span className="explorer-game-link__meta tabular">
                            <span>
                              {g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2'}
                            </span>
                            {g.year && <span>{g.year}</span>}
                            <ExternalLink size={12} aria-hidden="true" />
                          </span>
                        </a>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {bottomTab === 'moves' && (
            steps.length === 0 ? (
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                Drag or click pieces for either side to explore openings, tactics, or endgames while Stockfish 18
                evaluates every move live.
              </p>
            ) : (
              <div className="review-moves-list" role="list" aria-label="Played analysis moves">
                {movePairs.map((pair) => (
                  <div key={pair.moveNumber} className="review-move-pair" role="listitem">
                    <span className="review-move-pair__num mono">{pair.moveNumber}.</span>

                    {pair.white ? (
                      <button
                        ref={currentPly === pair.white.ply ? activeMoveRef : null}
                        type="button"
                        className={`review-move-btn ${
                          currentPly === pair.white.ply ? 'review-move-btn--active' : ''
                        }`}
                        onClick={() => jumpToPly(pair.white!.ply)}
                      >
                        <span className="mono">{pair.white.san}</span>
                      </button>
                    ) : (
                      <span />
                    )}

                    {pair.black ? (
                      <button
                        ref={currentPly === pair.black.ply ? activeMoveRef : null}
                        type="button"
                        className={`review-move-btn ${
                          currentPly === pair.black.ply ? 'review-move-btn--active' : ''
                        }`}
                        onClick={() => jumpToPly(pair.black!.ply)}
                      >
                        <span className="mono">{pair.black.san}</span>
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
              </div>
            )
          )}

          <div className="free-board-utils">
            <div className="toolbar-row">
              <button type="button" className="btn btn--sm" onClick={() => void handleCopy('fen')}>
                {copiedKind === 'fen' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                <span>{copiedKind === 'fen' ? 'Copied FEN' : 'Copy FEN'}</span>
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void handleCopy('pgn')}
                disabled={steps.length === 0}
              >
                {copiedKind === 'pgn' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                <span>{copiedKind === 'pgn' ? 'Copied PGN' : 'Copy PGN'}</span>
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setShowLoader((v) => !v);
                  setLoadError(null);
                }}
              >
                <Upload size={13} aria-hidden="true" />
                <span>Load FEN / PGN</span>
              </button>
            </div>

            {showLoader && (
              <form className="free-loader-form" onSubmit={handleLoadFenOrPgn}>
                <textarea
                  className="textarea mono"
                  rows={3}
                  placeholder="Paste any FEN position or PGN moves…"
                  value={loadText}
                  onChange={(e) => setLoadText(e.target.value)}
                />
                {loadError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    {loadError}
                  </div>
                )}
                <div className="toolbar-row">
                  <button type="submit" className="btn btn--sm btn--primary">
                    Load position
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      setShowLoader(false);
                      setLoadError(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
