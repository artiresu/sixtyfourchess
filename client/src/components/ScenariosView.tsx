import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  CheckCircle2,
  Cpu,
  Eye,
  FlipVertical2,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Shuffle,
} from 'lucide-react';
import { ChessBoard, type BoardArrow, type SquareHighlight } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import { formatEvalLabel, stockfish, type MoveEvaluation } from '../lib/stockfish';
import type { OpeningSummary, SurpriseScenario } from '../../../shared/src/types.js';

interface ScenariosViewProps {
  openings: OpeningSummary[];
  initialOpeningId?: string;
  embedded?: boolean;
}

export const ScenariosView: React.FC<ScenariosViewProps> = ({
  openings,
  initialOpeningId = '',
  embedded = false,
}) => {
  const [scenarios, setScenarios] = useState<SurpriseScenario[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [filterOpening, setFilterOpening] = useState<string>(initialOpeningId);
  const [filterCategory, setFilterCategory] = useState<string>('');
  const [activeId, setActiveId] = useState<string>('');

  const [boardFen, setBoardFen] = useState<string>(new Chess().fen());
  const [flipped, setFlipped] = useState<boolean>(false);
  const [hintShown, setHintShown] = useState<boolean>(false);
  const [revealed, setRevealed] = useState<boolean>(false);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [evaluation, setEvaluation] = useState<MoveEvaluation | null>(null);
  const [lastMoveUci, setLastMoveUci] = useState<string | null>(null);

  const loadScenarios = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getScenarios({
        openingId: filterOpening || undefined,
        category: filterCategory || undefined,
      });
      setScenarios(res.scenarios);
      setActiveId((prev) =>
        res.scenarios.some((s) => s.id === prev) ? prev : res.scenarios[0]?.id ?? ''
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scenarios');
    } finally {
      setLoading(false);
    }
  }, [filterOpening, filterCategory]);

  useEffect(() => {
    void loadScenarios();
  }, [loadScenarios]);

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.id === activeId) ?? scenarios[0] ?? null,
    [scenarios, activeId]
  );

  const resetScenarioState = useCallback((sc: SurpriseScenario | null) => {
    setHintShown(false);
    setRevealed(false);
    setEvaluation(null);
    setEvaluating(false);
    setFlipped(false);
    if (sc) {
      setBoardFen(sc.fen);
      setLastMoveUci(sc.lastOpponentMoveUci);
    }
  }, []);

  const activeScenarioId = activeScenario?.id ?? '';

  useEffect(() => {
    const current = scenarios.find((s) => s.id === activeScenarioId) ?? null;
    resetScenarioState(current);
    // Reset only when switching to a different scenario id, not when attempt counters update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeScenarioId, resetScenarioState]);

  const handleMove = async (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!activeScenario || evaluation || evaluating) return;
    const chess = new Chess(activeScenario.fen);
    const move = chess.move({ from, to, promotion });
    if (!move) return;

    const uci = `${from}${to}${promotion ?? ''}`;
    boardAudio.playMove(Boolean(move.captured));
    setBoardFen(chess.fen());
    setLastMoveUci(uci);
    setEvaluating(true);

    try {
      const ev = await stockfish.evaluateUserMove(activeScenario.fen, uci);

      // Respect curated trap/opening knowledge alongside Stockfish evaluation
      const curatedAccepted = activeScenario.acceptableMovesUci.includes(uci);
      const finalClassification =
        uci === activeScenario.expectedBestUci
          ? 'best'
          : curatedAccepted && !['best', 'great'].includes(ev.classification)
            ? 'great'
            : ev.classification;

      const finalEval: MoveEvaluation = {
        ...ev,
        classification: finalClassification,
        bestMoveUci: activeScenario.expectedBestUci,
        bestMoveSan: activeScenario.expectedBestSan,
      };

      const solved = ['best', 'great', 'playable'].includes(finalClassification);
      if (solved) boardAudio.playCorrect();
      else boardAudio.playMistake();

      setEvaluation(finalEval);
      setRevealed(true);

      await api.recordScenarioAttempt({
        scenarioId: activeScenario.id,
        openingId: activeScenario.openingId,
        playedUci: uci,
        playedSan: move.san,
        classification: finalClassification,
        cpLoss: ev.cpLoss,
        solved,
      });

      setScenarios((prev) =>
        prev.map((s) =>
          s.id === activeScenario.id
            ? {
                ...s,
                attemptsCount: (s.attemptsCount ?? 0) + 1,
                solvedCount: (s.solvedCount ?? 0) + (solved ? 1 : 0),
                lastOutcome: finalClassification,
              }
            : s
        )
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleNextScenario = () => {
    if (scenarios.length <= 1 || !activeScenario) return;
    const idx = scenarios.findIndex((s) => s.id === activeScenario.id);
    const next = scenarios[(idx + 1) % scenarios.length];
    setActiveId(next.id);
  };

  const handleRandomGauntlet = () => {
    if (scenarios.length <= 1) return;
    const others = scenarios.filter((s) => s.id !== activeScenario?.id);
    const pick = others[Math.floor(Math.random() * others.length)];
    if (pick) setActiveId(pick.id);
  };

  const orientation = useMemo<'white' | 'black'>(() => {
    const base = activeScenario?.side ?? 'white';
    return flipped ? (base === 'white' ? 'black' : 'white') : base;
  }, [activeScenario?.side, flipped]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!activeScenario) return [];
    const list: BoardArrow[] = [];
    if (revealed) {
      const best = activeScenario.expectedBestUci;
      list.push({ from: best.slice(0, 2), to: best.slice(2, 4), kind: 'best' });
    }
    return list;
  }, [activeScenario, revealed]);

  const highlights = useMemo<SquareHighlight[]>(() => {
    if (!activeScenario) return [];
    const list: SquareHighlight[] = [];
    if (hintShown && !revealed) {
      list.push({ square: activeScenario.expectedBestUci.slice(0, 2), kind: 'hint' });
    }
    if (evaluation) {
      const ok = ['best', 'great', 'playable'].includes(evaluation.classification);
      list.push({
        square: evaluation.playedUci.slice(2, 4),
        kind: ok ? 'correct' : 'wrong',
      });
    }
    return list;
  }, [activeScenario, hintShown, revealed, evaluation]);

  const solvedTotal = useMemo(
    () => scenarios.filter((s) => (s.solvedCount ?? 0) > 0).length,
    [scenarios]
  );

  return (
    <div className={embedded ? '' : 'container'}>
      {!embedded ? (
        <div className="page-header">
          <div>
            <h1 className="page-header__title">Surprise scenarios</h1>
            <p className="page-header__sub">
              Handle opening traps and off-book deviations graded live by Stockfish 18 WASM.
            </p>
          </div>

          <div className="toolbar-row">
            <span className="tag tabular">
              Solved {solvedTotal} / {scenarios.length}
            </span>
            <button type="button" className="btn btn--walnut" onClick={handleRandomGauntlet}>
              <Shuffle size={15} aria-hidden="true" />
              <span>Random scenario</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="toolbar-row" style={{ marginBottom: 16, justifyContent: 'space-between' }}>
          <span className="tag tabular">
            Solved {solvedTotal} / {scenarios.length}
          </span>
          <button type="button" className="btn btn--sm btn--walnut" onClick={handleRandomGauntlet}>
            <Shuffle size={14} aria-hidden="true" />
            <span>Random scenario</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="scenario-layout">
          <div className="skeleton" style={{ height: 420 }} />
          <div className="skeleton" style={{ height: 520 }} />
        </div>
      ) : error ? (
        <div className="empty-state" role="alert">
          <h3>Could not load scenarios</h3>
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={() => void loadScenarios()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : scenarios.length === 0 ? (
        <div className="empty-state">
          <h3>No scenarios match those filters</h3>
          <p>Clear your opening or category filter to browse all 18 opening trap and deviation tests.</p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              setFilterOpening('');
              setFilterCategory('');
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="scenario-layout">
          <aside className="scenario-rail" aria-label="Scenario list">
            <div className="scenario-rail__filters">
              <select
                className="select"
                aria-label="Filter scenarios by opening"
                value={filterOpening}
                onChange={(e) => setFilterOpening(e.target.value)}
              >
                <option value="">All openings</option>
                {openings
                  .filter((o) => o.isCurated)
                  .map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.name}
                    </option>
                  ))}
              </select>

              <select
                className="select"
                aria-label="Filter scenarios by category"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
              >
                <option value="">All categories</option>
                <option value="Trap">Opening traps</option>
                <option value="Off-Book Deviation">Off-book deviations</option>
                <option value="Tactical Punishment">Tactical punishments</option>
                <option value="Sharp Sideline">Sharp sidelines</option>
              </select>
            </div>

            <div className="scenario-rail__list">
              {scenarios.map((sc) => {
                const isSolved = (sc.solvedCount ?? 0) > 0;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    className={`scenario-list-item ${
                      sc.id === activeScenario?.id ? 'scenario-list-item--active' : ''
                    }`}
                    onClick={() => setActiveId(sc.id)}
                  >
                    <span className="scenario-list-item__title">{sc.title}</span>
                    <span className="scenario-list-item__meta">
                      <span>{sc.openingName}</span>
                      {isSolved ? (
                        <span className="tag tag--mastered">Solved</span>
                      ) : (
                        <span className="tag">{sc.category}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          {activeScenario && (
            <div className="workbench workbench--nested">
              <div className="board-column">
                <div className="board-stage">
                  <EvalBar
                    evalWhiteCp={evaluation?.evalAfterWhiteCp ?? 0}
                    mateWhite={evaluation?.mateAfterWhite ?? null}
                    orientation={orientation}
                    visible={Boolean(evaluation)}
                    analyzing={evaluating}
                  />
                  <ChessBoard
                    fen={boardFen}
                    orientation={orientation}
                    interactive={!evaluation && !evaluating}
                    premoveEnabled={!evaluation && !evaluating}
                    allowedColor={activeScenario.side === 'white' ? 'w' : 'b'}
                    arrows={arrows}
                    highlights={highlights}
                    lastMoveUci={lastMoveUci}
                    onMove={handleMove}
                    ariaLabel={`${activeScenario.title} chessboard`}
                  />
                </div>

                <div className="board-toolbar">
                  <div className="meta-row">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setFlipped((f) => !f)}
                    >
                      <FlipVertical2 size={14} aria-hidden="true" />
                      <span>Flip</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => resetScenarioState(activeScenario)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>Try again</span>
                    </button>
                  </div>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                    Play as {activeScenario.side === 'white' ? 'White' : 'Black'}
                  </span>
                </div>
              </div>

              <div className="study-panel">
                <div className="study-section">
                  <div className="study-section__head">
                    <h2 className="study-section__title">{activeScenario.title}</h2>
                    <span className="tag mono">{activeScenario.eco}</span>
                  </div>
                  <div className="meta-row">
                    <span className="tag">{activeScenario.openingName}</span>
                    <span className="tag">{activeScenario.category}</span>
                    <span className="tag">{activeScenario.difficulty}</span>
                  </div>

                  <div className="move-strip" aria-label="Scenario lead-in moves">
                    {activeScenario.leadInMovesSan.map((san, idx) => {
                      const ply = idx + 1;
                      const num = Math.ceil(ply / 2);
                      const isLast = idx === activeScenario.leadInMovesSan.length - 1;
                      return (
                        <span
                          key={idx}
                          className={`move-pill ${isLast ? 'move-pill--target' : ''}`}
                        >
                          {ply % 2 === 1 ? `${num}.${san}` : san}
                        </span>
                      );
                    })}
                  </div>

                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink)' }}>
                    {activeScenario.prompt}
                  </p>
                </div>

                <div className="study-section">
                  {evaluating ? (
                    <div className="feedback-box">
                      <div className="feedback-box__headline">
                        <span>Evaluating with Stockfish 18 WASM…</span>
                        <Cpu size={16} aria-hidden="true" />
                      </div>
                      <p className="feedback-box__note">
                        Checking engine score, best continuation, and tactical refutations.
                      </p>
                    </div>
                  ) : evaluation ? (
                    <div
                      className={`feedback-box ${
                        ['best', 'great', 'playable'].includes(evaluation.classification)
                          ? 'feedback-box--correct'
                          : evaluation.classification === 'inaccuracy'
                            ? 'feedback-box--warning'
                            : 'feedback-box--error'
                      }`}
                    >
                      <div className="feedback-box__headline">
                        <span>
                          {evaluation.playedSan}:{' '}
                          {evaluation.classification === 'best'
                            ? 'Best move'
                            : evaluation.classification === 'great'
                              ? 'Strong move'
                              : evaluation.classification === 'playable'
                                ? 'Playable'
                                : evaluation.classification === 'inaccuracy'
                                  ? 'Inaccuracy'
                                  : evaluation.classification === 'mistake'
                                    ? 'Mistake'
                                    : 'Blunder'}
                        </span>
                        <span className="mono" style={{ fontSize: 'var(--text-xs)' }}>
                          {formatEvalLabel(evaluation.evalAfterWhiteCp, evaluation.mateAfterWhite)}
                          {evaluation.cpLoss > 0 ? ` (-${evaluation.cpLoss} cp)` : ''}
                        </span>
                      </div>

                      <p className="feedback-box__note">{activeScenario.explanation}</p>
                      <p className="feedback-box__note" style={{ color: 'var(--color-ink)' }}>
                        Key warning: {activeScenario.refutationNote}
                      </p>

                      <div className="engine-lines">
                        <div className="engine-line">
                          <span className="engine-line__score mono">Best</span>
                          <span className="engine-line__pv mono">
                            {activeScenario.expectedBestSan}
                            {evaluation.bestLineSan.length > 1
                              ? ` (${evaluation.bestLineSan.slice(0, 5).join(' ')})`
                              : ''}
                          </span>
                        </div>
                        {!['best', 'great'].includes(evaluation.classification) &&
                          evaluation.refutationLineSan.length > 0 && (
                            <div className="engine-line">
                              <span className="engine-line__score mono" style={{ color: 'var(--color-error)' }}>
                                Reply
                              </span>
                              <span className="engine-line__pv mono">
                                {evaluation.refutationLineSan.slice(0, 4).join(' ')}
                              </span>
                            </div>
                          )}
                      </div>
                    </div>
                  ) : revealed ? (
                    <div className="feedback-box feedback-box--warning">
                      <div className="feedback-box__headline">
                        <span>Best move: {activeScenario.expectedBestSan}</span>
                      </div>
                      <p className="feedback-box__note">{activeScenario.explanation}</p>
                      <p className="feedback-box__note">{activeScenario.refutationNote}</p>
                    </div>
                  ) : (
                    <div className="feedback-box">
                      <div className="feedback-box__headline">
                        <span>Find the best response on the board</span>
                      </div>
                      <p className="feedback-box__note">
                        Any legal move will be analyzed live by Stockfish 18 so you immediately see whether your idea works or how your opponent refutes it.
                      </p>
                    </div>
                  )}

                  <div className="toolbar-row">
                    {!revealed ? (
                      <>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => setHintShown(true)}
                          disabled={evaluating}
                        >
                          <Lightbulb size={15} aria-hidden="true" />
                          <span>Highlight piece</span>
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => setRevealed(true)}
                          disabled={evaluating}
                        >
                          <Eye size={15} aria-hidden="true" />
                          <span>Reveal solution</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn--primary"
                          onClick={handleNextScenario}
                        >
                          <CheckCircle2 size={15} aria-hidden="true" />
                          <span>Next scenario</span>
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => resetScenarioState(activeScenario)}
                        >
                          <RotateCcw size={15} aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
