import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Cpu,
  Eye,
  FlipVertical2,
  Lightbulb,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { ChessBoard, type BoardArrow } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { boardAudio } from '../lib/sound';
import { formatEvalLabel, stockfish, type BotStrength } from '../lib/stockfish';
import type { ChessSide } from '../../../shared/src/types.js';

export interface SparringConfig {
  title: string;
  subtitle: string;
  startFen: string;
  playerSide: ChessSide;
  leadInSans?: string[];
}

interface SparringPaneProps {
  config: SparringConfig;
  onExit: () => void;
}

interface SparMove {
  san: string;
  uci: string;
  fenAfter: string;
  byPlayer: boolean;
}

export const SparringPane: React.FC<SparringPaneProps> = ({ config, onExit }) => {
  const [elo, setElo] = useState<BotStrength>(1600);
  const [fen, setFen] = useState<string>(config.startFen);
  const [moves, setMoves] = useState<SparMove[]>([]);
  const [lastMoveUci, setLastMoveUci] = useState<string | null>(null);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [botThinking, setBotThinking] = useState<boolean>(false);

  const [showEval, setShowEval] = useState<boolean>(false);
  const [evalWhiteCp, setEvalWhiteCp] = useState<number>(0);
  const [mateWhite, setMateWhite] = useState<number | null>(null);
  const [startEvalCp, setStartEvalCp] = useState<number | null>(null);

  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [hintNote, setHintNote] = useState<string | null>(null);
  const [hintLoading, setHintLoading] = useState<boolean>(false);

  const activeRequestId = useRef<number>(0);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const playerColor = config.playerSide === 'white' ? 'w' : 'b';
  const isPlayerTurn = chess.turn() === playerColor && !chess.isGameOver();

  const gameStatus = useMemo(() => {
    if (chess.isCheckmate()) {
      return chess.turn() === playerColor ? 'Checkmate: Stockfish won this spar' : 'Checkmate: You won this spar';
    }
    if (chess.isDraw()) return 'Drawn position';
    return null;
  }, [chess, playerColor]);

  // Baseline evaluation at start
  useEffect(() => {
    let cancelled = false;
    void stockfish.analyzePosition(config.startFen, { depth: 10, multiPv: 1, movetimeMs: 550 }).then((res) => {
      if (!cancelled) {
        setEvalWhiteCp(res.evalWhiteCp);
        setMateWhite(res.mateWhite);
        setStartEvalCp(res.evalWhiteCp);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [config.startFen]);

  // Trigger Stockfish bot reply whenever it is the opponent's turn
  useEffect(() => {
    if (chess.isGameOver() || chess.turn() === playerColor) return;

    const reqId = ++activeRequestId.current;
    setBotThinking(true);
    setHintArrow(null);
    setHintNote(null);

    const timer = window.setTimeout(async () => {
      try {
        const reply = await stockfish.pickBotMove(fen, elo);
        if (activeRequestId.current !== reqId || !reply) return;

        const nextChess = new Chess(fen);
        const played = nextChess.move({
          from: reply.uci.slice(0, 2),
          to: reply.uci.slice(2, 4),
          promotion: reply.uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (!played) return;

        boardAudio.playMove(Boolean(played.captured));
        const nextFen = nextChess.fen();
        setFen(nextFen);
        setLastMoveUci(reply.uci);
        setEvalWhiteCp(reply.evalWhiteCp);
        setMateWhite(reply.mateWhite);
        setMoves((prev) => [
          ...prev,
          { san: played.san, uci: reply.uci, fenAfter: nextFen, byPlayer: false },
        ]);
      } finally {
        if (activeRequestId.current === reqId) {
          setBotThinking(false);
        }
      }
    }, 340);

    return () => window.clearTimeout(timer);
  }, [fen, elo, chess, playerColor]);

  const handleRestart = useCallback(() => {
    activeRequestId.current += 1;
    setFen(config.startFen);
    setMoves([]);
    setLastMoveUci(null);
    setBotThinking(false);
    setHintArrow(null);
    setHintNote(null);
    if (startEvalCp !== null) {
      setEvalWhiteCp(startEvalCp);
      setMateWhite(null);
    }
  }, [config.startFen, startEvalCp]);

  const handleUndo = () => {
    if (moves.length === 0 || botThinking) return;
    activeRequestId.current += 1;
    // Undo back to player's previous turn
    let cut = moves.length - 1;
    while (cut > 0 && !moves[cut].byPlayer) {
      cut -= 1;
    }
    const remaining = moves.slice(0, cut);
    setMoves(remaining);
    setFen(remaining.length > 0 ? remaining[remaining.length - 1].fenAfter : config.startFen);
    setLastMoveUci(remaining.length > 0 ? remaining[remaining.length - 1].uci : null);
    setHintArrow(null);
    setHintNote(null);
  };

  const handlePlayerMove = (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!isPlayerTurn || botThinking) return;
    const nextChess = new Chess(fen);
    const played = nextChess.move({ from, to, promotion });
    if (!played) return;

    const uci = `${from}${to}${promotion ?? ''}`;
    const nextFen = nextChess.fen();
    boardAudio.playMove(Boolean(played.captured));
    setHintArrow(null);
    setHintNote(null);
    setFen(nextFen);
    setLastMoveUci(uci);
    setMoves((prev) => [
      ...prev,
      { san: played.san, uci, fenAfter: nextFen, byPlayer: true },
    ]);
  };

  const handleCoachHint = async () => {
    if (!isPlayerTurn || hintLoading) return;
    setHintLoading(true);
    try {
      const res = await stockfish.analyzePosition(fen, { depth: 12, multiPv: 2, movetimeMs: 800 });
      if (res.bestMoveUci && res.bestMoveSan) {
        setHintArrow({
          from: res.bestMoveUci.slice(0, 2),
          to: res.bestMoveUci.slice(2, 4),
          kind: 'best',
        });
        setEvalWhiteCp(res.evalWhiteCp);
        setMateWhite(res.mateWhite);
        setHintNote(
          `Stockfish suggests ${res.bestMoveSan} (${res.lines[0]?.pvSan.slice(0, 4).join(' ') || res.bestMoveSan})`
        );
      }
    } finally {
      setHintLoading(false);
    }
  };

  const orientation = flipped
    ? config.playerSide === 'white'
      ? 'black'
      : 'white'
    : config.playerSide;

  const playerMovesPlayed = moves.filter((m) => m.byPlayer).length;

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <button
            type="button"
            className="btn btn--sm"
            style={{ marginBottom: 8 }}
            onClick={onExit}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back</span>
          </button>
          <h1 className="page-header__title">Play-out sparring: {config.title}</h1>
          <p className="page-header__sub">
            {config.subtitle} Practice converting the middlegame plans past book against Stockfish 18.
          </p>
        </div>

        <div className="toolbar-row">
          <div className="segmented" role="group" aria-label="Sparring bot strength">
            {([1200, 1600, 2000, 2400, 'max'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                className={`segmented__btn ${elo === tier ? 'segmented__btn--active' : ''}`}
                onClick={() => setElo(tier)}
              >
                {tier === 'max' ? 'Max' : tier}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="workbench">
        <div className="board-column">
          <div className="board-stage">
            <EvalBar
              evalWhiteCp={evalWhiteCp}
              mateWhite={mateWhite}
              orientation={orientation}
              visible={showEval || Boolean(gameStatus)}
              analyzing={botThinking}
            />
            <ChessBoard
              fen={fen}
              orientation={orientation}
              interactive={isPlayerTurn && !botThinking}
              premoveEnabled={!gameStatus}
              allowedColor={playerColor}
              arrows={hintArrow ? [hintArrow] : []}
              lastMoveUci={lastMoveUci}
              onMove={handlePlayerMove}
              ariaLabel="Play-out sparring chessboard"
            />
          </div>

          <div className="board-toolbar">
            <div className="meta-row">
              <button type="button" className="btn btn--sm" onClick={() => setFlipped((f) => !f)}>
                <FlipVertical2 size={14} aria-hidden="true" />
                <span>Flip</span>
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={handleUndo}
                disabled={moves.length === 0 || botThinking}
              >
                <Undo2 size={14} aria-hidden="true" />
                <span>Undo</span>
              </button>
              <button type="button" className="btn btn--sm" onClick={handleRestart}>
                <RotateCcw size={14} aria-hidden="true" />
                <span>Restart</span>
              </button>
            </div>
            <span className="tabular" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
              {playerMovesPlayed} sparring moves played (target 8+)
            </span>
          </div>
        </div>

        <aside className="study-panel">
          <div className="study-section">
            <div className="study-section__head">
              <h2 className="study-section__title">Live middlegame spar</h2>
              <span className="tag mono">
                {elo === 'max' ? 'Stockfish 18 Max' : `Bot ${elo} Elo`}
              </span>
            </div>

            <div className={`feedback-box ${gameStatus ? 'feedback-box--correct' : ''}`}>
              <div className="feedback-box__headline">
                <span>
                  {gameStatus
                    ? gameStatus
                    : botThinking
                      ? `Stockfish (${elo === 'max' ? 'Max' : elo}) is thinking…`
                      : `Your turn as ${config.playerSide === 'white' ? 'White' : 'Black'}`}
                </span>
                <Cpu size={16} aria-hidden="true" />
              </div>
              <p className="feedback-box__note">
                {hintNote ||
                  (playerMovesPlayed >= 8
                    ? `Great sparring block (${playerMovesPlayed} moves past book). Current eval: ${formatEvalLabel(evalWhiteCp, mateWhite)}. Keep playing or return whenever ready.`
                    : 'Play out your thematic pawn breaks, piece maneuvers, and king-safety plans from this position.')}
              </p>
            </div>

            <div className="toolbar-row">
              <button
                type="button"
                className="btn"
                onClick={() => void handleCoachHint()}
                disabled={!isPlayerTurn || botThinking || hintLoading}
              >
                <Lightbulb size={15} aria-hidden="true" />
                <span>{hintLoading ? 'Analyzing…' : 'Coach hint'}</span>
              </button>
              <button
                type="button"
                className={`btn ${showEval ? 'icon-btn--active' : ''}`}
                onClick={() => setShowEval((v) => !v)}
              >
                <Eye size={15} aria-hidden="true" />
                <span>{showEval ? 'Hide eval bar' : 'Show eval bar'}</span>
              </button>
            </div>
          </div>

          <div className="study-section">
            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--color-ink-muted)' }}>
              Sparring move list
            </span>
            <div className="move-strip">
              {moves.length === 0 ? (
                <span style={{ color: 'var(--color-ink-muted)' }}>
                  Play your first post-book move on the board…
                </span>
              ) : (
                moves.map((m, idx) => (
                  <span
                    key={`${m.uci}-${idx}`}
                    className={`move-pill ${idx === moves.length - 1 ? 'move-pill--current' : ''}`}
                  >
                    {m.san}
                  </span>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
