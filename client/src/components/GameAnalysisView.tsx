import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FlipVertical2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Target,
  Undo2,
} from 'lucide-react';
import type { ChessSide, ExternalGameSummary, ExternalTimeClass } from '../../../shared/src/types.js';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import { formatEvalLabel, stockfish, type EngineAnalysis } from '../lib/stockfish';
import {
  CLASSIFICATION_META,
  SAMPLE_ANALYSIS_PGN,
  buildParsedPlies,
  evalToWhiteWinPercent,
  getSuggestedOrientation,
  parsePgnToExternalGame,
  runFullGameReview,
  type AnalyzedMove,
  type GameReviewReport,
  type ReviewClassification,
  type ReviewSpeedPreset,
} from '../lib/gameReview';
import { ChessBoard, type BoardArrow, type BoardSquareBadge, type SquareHighlight } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { EvalGraph } from './EvalGraph';
import { FreeAnalysisBoard } from './FreeAnalysisBoard';

type SourceTab = 'chesscom' | 'lichess' | 'pgn' | 'free';
type PanelTab = 'summary' | 'moves';

interface ExploreStep {
  san: string;
  uci: string;
  fen: string;
}

interface RetryFeedback {
  playedSan: string;
  playedUci: string;
  fenAfter: string;
  status: 'solved' | 'good' | 'try-again';
  message: string;
}

const SUMMARY_ROWS: ReviewClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function formatMoveTag(ply: number, san: string): string {
  const moveNum = Math.ceil(ply / 2);
  return ply % 2 === 1 ? `${moveNum}. ${san}` : `${moveNum}... ${san}`;
}

function timeClassLabel(tc: ExternalTimeClass): string {
  switch (tc) {
    case 'bullet':
      return 'Bullet';
    case 'blitz':
      return 'Blitz';
    case 'rapid':
      return 'Rapid';
    case 'daily':
      return 'Daily';
    case 'classical':
      return 'Classical';
    default:
      return 'Standard';
  }
}

export const GameAnalysisView: React.FC = () => {
  // Picker state
  const [source, setSource] = useState<SourceTab>('chesscom');
  const [freeSeed, setFreeSeed] = useState<{
    fen?: string;
    movesSan?: string[];
    orientation?: ChessSide;
  } | null>(null);
  const [chessComUser, setChessComUser] = useState<string>(
    () => window.localStorage.getItem('opening-folio-chesscom-user') || ''
  );
  const [lichessUser, setLichessUser] = useState<string>(
    () => window.localStorage.getItem('opening-folio-lichess-user') || ''
  );
  const [pgnInput, setPgnInput] = useState<string>('');
  const [fetchedGames, setFetchedGames] = useState<ExternalGameSummary[]>([]);
  const [loadedLabel, setLoadedLabel] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<ExternalTimeClass | 'all'>('all');
  const [fetching, setFetching] = useState<boolean>(false);
  const [pickerError, setPickerError] = useState<string | null>(null);

  // Active game review state
  const [selectedGame, setSelectedGame] = useState<ExternalGameSummary | null>(null);
  const [orientation, setOrientation] = useState<ChessSide>('white');
  const [speed, setSpeed] = useState<ReviewSpeedPreset>('fast');
  const [report, setReport] = useState<GameReviewReport | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [currentPly, setCurrentPly] = useState<number>(0);
  const [panelTab, setPanelTab] = useState<PanelTab>('moves');

  // Interactive sub-modes on the board
  const [exploreBasePly, setExploreBasePly] = useState<number | null>(null);
  const [exploreSteps, setExploreSteps] = useState<ExploreStep[]>([]);
  const [exploreEval, setExploreEval] = useState<EngineAnalysis | null>(null);
  const [exploreBusy, setExploreBusy] = useState<boolean>(false);

  const [pvPreviewMovePly, setPvPreviewMovePly] = useState<number | null>(null);
  const [pvPreviewIndex, setPvPreviewIndex] = useState<number>(0);

  const [retryTargetPly, setRetryTargetPly] = useState<number | null>(null);
  const [retryBusy, setRetryBusy] = useState<boolean>(false);
  const [retryFeedback, setRetryFeedback] = useState<RetryFeedback | null>(null);

  const scanAbortRef = useRef<AbortController | null>(null);
  const exploreAbortRef = useRef<AbortController | null>(null);
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  const username = source === 'chesscom' ? chessComUser : lichessUser;
  const setUsername = (val: string) => {
    if (source === 'chesscom') setChessComUser(val);
    else setLichessUser(val);
  };

  const stopActiveScan = useCallback(() => {
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
      scanAbortRef.current = null;
    }
    setScanning(false);
  }, []);

  const clearBoardSubModes = useCallback(() => {
    if (exploreAbortRef.current) {
      exploreAbortRef.current.abort();
      exploreAbortRef.current = null;
    }
    setExploreBasePly(null);
    setExploreSteps([]);
    setExploreEval(null);
    setExploreBusy(false);
    setPvPreviewMovePly(null);
    setPvPreviewIndex(0);
    setRetryTargetPly(null);
    setRetryBusy(false);
    setRetryFeedback(null);
  }, []);

  useEffect(() => {
    return () => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
      if (exploreAbortRef.current) exploreAbortRef.current.abort();
    };
  }, []);

  const startGameAnalysis = useCallback(
    (game: ExternalGameSummary, runSpeed: ReviewSpeedPreset) => {
      stopActiveScan();
      clearBoardSubModes();
      const ctrl = new AbortController();
      scanAbortRef.current = ctrl;
      setScanning(true);

      void runFullGameReview(game, {
        speed: runSpeed,
        signal: ctrl.signal,
        onProgress: (snap) => {
          setReport(snap);
        },
      })
        .then((finalReport) => {
          if (!ctrl.signal.aborted) {
            setReport(finalReport);
            setScanning(false);
            if (finalReport.complete && finalReport.totalPlies > 0) {
              setPanelTab('summary');
            }
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) {
            setScanning(false);
          }
        });
    },
    [stopActiveScan, clearBoardSubModes]
  );

  const handleOpenGame = (game: ExternalGameSummary) => {
    const parsed = buildParsedPlies(game);
    setSelectedGame(game);
    setOrientation(getSuggestedOrientation(game));
    setCurrentPly(parsed.plies.length > 0 ? 1 : 0);
    setPanelTab('moves');
    startGameAnalysis(game, speed);
  };

  const handleBackToGames = () => {
    stopActiveScan();
    clearBoardSubModes();
    setSelectedGame(null);
    setReport(null);
    setCurrentPly(0);
  };

  const handleFetchGames = async (e: React.FormEvent) => {
    e.preventDefault();
    if (source === 'pgn' || source === 'free') return;
    const trimmed = username.trim();
    if (!trimmed) return;

    setFetching(true);
    setPickerError(null);
    try {
      const res = await api.fetchRecentGames({
        platform: source,
        username: trimmed,
        maxGames: 30,
      });
      if (source === 'chesscom') {
        window.localStorage.setItem('opening-folio-chesscom-user', trimmed);
      } else {
        window.localStorage.setItem('opening-folio-lichess-user', trimmed);
      }
      setFetchedGames(res.games);
      setLoadedLabel(`${res.platform === 'chesscom' ? 'Chess.com' : 'Lichess'} games for ${res.username}`);
      setTimeFilter('all');
      if (res.games.length === 0) {
        setPickerError(`No standard chess games found in recent archives for "${trimmed}".`);
      }
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : 'Unable to fetch recent games');
    } finally {
      setFetching(false);
    }
  };

  const handleReviewPgn = (rawPgn?: string) => {
    setPickerError(null);
    try {
      const game = parsePgnToExternalGame(rawPgn ?? pgnInput);
      handleOpenGame(game);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : 'Invalid PGN');
    }
  };

  // Current move and position computation
  const moves = report?.moves ?? [];
  const totalPlies = moves.length;
  const activeMove: AnalyzedMove | null =
    currentPly >= 1 && currentPly <= totalPlies ? moves[currentPly - 1] : null;

  // Compute PV preview positions if active
  const pvPreviewData = useMemo(() => {
    if (pvPreviewMovePly === null) return null;
    const targetMove = moves[pvPreviewMovePly - 1];
    if (!targetMove || !targetMove.bestLineUci.length) return null;

    const chess = new Chess(targetMove.fenBefore);
    const steps: Array<{ san: string; uci: string; fen: string }> = [];
    for (const uci of targetMove.bestLineUci.slice(0, 6)) {
      if (!uci || uci.length < 4) break;
      try {
        const m = chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (!m) break;
        steps.push({ san: m.san, uci, fen: chess.fen() });
      } catch {
        break;
      }
    }
    if (steps.length === 0) return null;
    return {
      movePly: pvPreviewMovePly,
      baseFen: targetMove.fenBefore,
      steps,
    };
  }, [pvPreviewMovePly, moves]);

  const retryTargetMove: AnalyzedMove | null =
    retryTargetPly !== null && retryTargetPly >= 1 && retryTargetPly <= totalPlies
      ? moves[retryTargetPly - 1]
      : null;

  const isExploring = exploreBasePly !== null && exploreSteps.length > 0;
  const isPvPreviewing = pvPreviewData !== null;
  const isRetrying = retryTargetMove !== null;

  const displayedFen = useMemo(() => {
    if (!report) return new Chess().fen();
    if (isRetrying && retryTargetMove) {
      if (retryFeedback && retryFeedback.status === 'solved') {
        return retryFeedback.fenAfter;
      }
      return retryTargetMove.fenBefore;
    }
    if (isPvPreviewing && pvPreviewData) {
      const idx = Math.max(0, Math.min(pvPreviewData.steps.length - 1, pvPreviewIndex));
      return pvPreviewData.steps[idx]?.fen ?? pvPreviewData.baseFen;
    }
    if (isExploring) {
      return exploreSteps[exploreSteps.length - 1].fen;
    }
    if (activeMove) return activeMove.fenAfter;
    return report.startFen;
  }, [report, isRetrying, retryTargetMove, retryFeedback, isPvPreviewing, pvPreviewData, pvPreviewIndex, isExploring, exploreSteps, activeMove]);

  const displayedLastMoveUci = useMemo(() => {
    if (isRetrying) {
      if (retryFeedback && retryFeedback.status === 'solved') {
        return retryFeedback.playedUci;
      }
      const prevMove = retryTargetPly && retryTargetPly >= 2 ? moves[retryTargetPly - 2] : null;
      return prevMove?.uci ?? null;
    }
    if (isPvPreviewing && pvPreviewData) {
      const idx = Math.max(0, Math.min(pvPreviewData.steps.length - 1, pvPreviewIndex));
      return pvPreviewData.steps[idx]?.uci ?? null;
    }
    if (isExploring) {
      return exploreSteps[exploreSteps.length - 1].uci;
    }
    return activeMove?.uci ?? null;
  }, [isRetrying, retryFeedback, retryTargetPly, moves, isPvPreviewing, pvPreviewData, pvPreviewIndex, isExploring, exploreSteps, activeMove]);

  const displayedEval = useMemo(() => {
    if (isExploring && exploreEval) {
      return { cp: exploreEval.evalWhiteCp, mate: exploreEval.mateWhite, visible: true };
    }
    if (isRetrying && retryTargetMove) {
      return {
        cp: retryTargetMove.evalBeforeWhiteCp,
        mate: retryTargetMove.mateBeforeWhite,
        visible: true,
      };
    }
    if (activeMove && activeMove.analyzed) {
      return {
        cp: activeMove.evalAfterWhiteCp,
        mate: activeMove.mateAfterWhite,
        visible: true,
      };
    }
    if (currentPly === 0 && moves[0]?.analyzed) {
      return {
        cp: moves[0].evalBeforeWhiteCp,
        mate: moves[0].mateBeforeWhite,
        visible: true,
      };
    }
    return { cp: 0, mate: null, visible: false };
  }, [isExploring, exploreEval, isRetrying, retryTargetMove, activeMove, currentPly, moves]);

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (isRetrying) return [];
    if (isPvPreviewing && pvPreviewData) {
      const nextStep = pvPreviewData.steps[pvPreviewIndex + 1];
      if (nextStep && nextStep.uci.length >= 4) {
        return [{ from: nextStep.uci.slice(0, 2), to: nextStep.uci.slice(2, 4), kind: 'best' }];
      }
      return [];
    }
    if (isExploring) {
      const uci = exploreEval?.bestMoveUci;
      if (uci && uci.length >= 4) {
        return [{ from: uci.slice(0, 2), to: uci.slice(2, 4), kind: 'best' }];
      }
      return [];
    }
    if (
      activeMove &&
      activeMove.analyzed &&
      activeMove.bestMoveUci &&
      activeMove.bestMoveUci !== activeMove.uci &&
      (activeMove.classification === 'inaccuracy' ||
        activeMove.classification === 'mistake' ||
        activeMove.classification === 'miss' ||
        activeMove.classification === 'blunder')
    ) {
      return [
        {
          from: activeMove.bestMoveUci.slice(0, 2),
          to: activeMove.bestMoveUci.slice(2, 4),
          kind: 'best',
        },
      ];
    }
    return [];
  }, [isRetrying, isPvPreviewing, pvPreviewData, pvPreviewIndex, isExploring, exploreEval, activeMove]);

  const boardHighlights = useMemo<SquareHighlight[]>(() => {
    if (isRetrying && retryFeedback?.status === 'solved' && retryFeedback.playedUci.length >= 4) {
      return [{ square: retryFeedback.playedUci.slice(2, 4), kind: 'correct' }];
    }
    if (isRetrying || isPvPreviewing || isExploring || !activeMove || !activeMove.analyzed) return [];
    if (activeMove.classification === 'blunder' || activeMove.classification === 'miss') {
      return [{ square: activeMove.to, kind: 'wrong' }];
    }
    if (activeMove.classification === 'mistake' || activeMove.classification === 'inaccuracy') {
      return [{ square: activeMove.to, kind: 'hint' }];
    }
    if (activeMove.classification === 'brilliant' || activeMove.classification === 'great') {
      return [{ square: activeMove.to, kind: 'correct' }];
    }
    return [];
  }, [isRetrying, isPvPreviewing, isExploring, activeMove]);

  const squareBadge = useMemo<BoardSquareBadge | null>(() => {
    if (isRetrying || isPvPreviewing || isExploring || !activeMove || !activeMove.analyzed) return null;
    const meta = CLASSIFICATION_META[activeMove.classification];
    return {
      square: activeMove.to,
      symbol: meta.symbol,
      tone: meta.tone,
      label: `${meta.label}: ${activeMove.san}`,
    };
  }, [isRetrying, isPvPreviewing, isExploring, activeMove]);

  const jumpToPly = useCallback(
    (ply: number) => {
      clearBoardSubModes();
      const clamped = Math.max(0, Math.min(totalPlies, ply));
      setCurrentPly(clamped);
      if (clamped > 0 && moves[clamped - 1]) {
        const m = moves[clamped - 1];
        boardAudio.playMove(Boolean(m.captured));
      }
    },
    [clearBoardSubModes, totalPlies, moves]
  );

  const jumpToNextKeyMoment = useCallback(() => {
    if (!report || report.keyMomentPlies.length === 0) return;
    const next = report.keyMomentPlies.find((p) => p > currentPly) ?? report.keyMomentPlies[0];
    jumpToPly(next);
  }, [report, currentPly, jumpToPly]);

  // Keep active move visible in move list
  useEffect(() => {
    if (panelTab === 'moves' && activeMoveRef.current) {
      activeMoveRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [currentPly, panelTab]);

  // Keyboard navigation in review studio
  useEffect(() => {
    if (!selectedGame) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      if (isPvPreviewing && pvPreviewData) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setPvPreviewIndex((i) => Math.min(pvPreviewData.steps.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (pvPreviewIndex === 0) {
            setPvPreviewMovePly(null);
          } else {
            setPvPreviewIndex((i) => Math.max(0, i - 1));
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setPvPreviewMovePly(null);
          return;
        }
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (isExploring) {
          handleUndoExplore();
        } else {
          jumpToPly(currentPly - 1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (!isExploring) jumpToPly(currentPly + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        jumpToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        jumpToPly(totalPlies);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const analyzeSandboxPosition = (fen: string) => {
    if (exploreAbortRef.current) exploreAbortRef.current.abort();
    const ctrl = new AbortController();
    exploreAbortRef.current = ctrl;
    setExploreBusy(true);
    void stockfish
      .analyzePosition(fen, { depth: 14, multiPv: 2, movetimeMs: 900, signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setExploreEval(res);
          setExploreBusy(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setExploreBusy(false);
      });
  };

  const handleUndoExplore = () => {
    if (!isExploring) return;
    if (exploreSteps.length <= 1) {
      clearBoardSubModes();
      return;
    }
    const nextSteps = exploreSteps.slice(0, -1);
    setExploreSteps(nextSteps);
    analyzeSandboxPosition(nextSteps[nextSteps.length - 1].fen);
  };

  const handleBoardMove = (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!report) return;

    // 1. Retry mistake challenge mode
    if (isRetrying && retryTargetMove) {
      if (retryBusy || retryFeedback?.status === 'solved') return;
      const chess = new Chess(retryTargetMove.fenBefore);
      const played = chess.move({ from, to, promotion });
      if (!played) return;
      const playedUci = `${from}${to}${promotion ?? ''}`;
      const afterFen = chess.fen();
      boardAudio.playMove(Boolean(played.captured));

      if (playedUci === retryTargetMove.uci) {
        setRetryFeedback({
          playedSan: played.san,
          playedUci,
          fenAfter: afterFen,
          status: 'try-again',
          message: `That was the move played in the game (${played.san}). Look for a stronger alternative.`,
        });
        return;
      }

      if (playedUci === retryTargetMove.bestMoveUci) {
        boardAudio.playCorrect();
        setRetryFeedback({
          playedSan: played.san,
          playedUci,
          fenAfter: afterFen,
          status: 'solved',
          message: `Spot on! ${played.san} is Stockfish's top move here.`,
        });
        return;
      }

      setRetryBusy(true);
      setRetryFeedback({
        playedSan: played.san,
        playedUci,
        fenAfter: afterFen,
        status: 'good',
        message: `Checking ${played.san} with Stockfish 18…`,
      });

      const moverSign = retryTargetMove.color === 'w' ? 1 : -1;
      void stockfish
        .analyzePosition(afterFen, { depth: 12, multiPv: 1, movetimeMs: 650 })
        .then((res) => {
          const winBeforeWhite = retryTargetMove.winBeforeWhite;
          const winAfterWhite = evalToWhiteWinPercent(res.evalWhiteCp, res.mateWhite);
          const moverWinBefore = retryTargetMove.color === 'w' ? winBeforeWhite : 100 - winBeforeWhite;
          const moverWinAfter = retryTargetMove.color === 'w' ? winAfterWhite : 100 - winAfterWhite;
          const drop = Math.max(0, moverWinBefore - moverWinAfter);
          const allowsMate = res.mateWhite !== null && res.mateWhite * moverSign < 0;

          if (!allowsMate && drop <= 4.5) {
            boardAudio.playCorrect();
            setRetryFeedback({
              playedSan: played.san,
              playedUci,
              fenAfter: afterFen,
              status: 'solved',
              message: `Nice find! ${played.san} keeps a strong position (${formatEvalLabel(res.evalWhiteCp, res.mateWhite)}).`,
            });
          } else if (!allowsMate && drop <= 9.5) {
            setRetryFeedback({
              playedSan: played.san,
              playedUci,
              fenAfter: afterFen,
              status: 'good',
              message: `${played.san} is playable (${formatEvalLabel(res.evalWhiteCp, res.mateWhite)}), though an even sharper move exists.`,
            });
          } else {
            boardAudio.playMistake();
            setRetryFeedback({
              playedSan: played.san,
              playedUci,
              fenAfter: afterFen,
              status: 'try-again',
              message: `${played.san} still loses the edge (${formatEvalLabel(res.evalWhiteCp, res.mateWhite)}). Try another move or reveal the answer.`,
            });
          }
        })
        .finally(() => setRetryBusy(false));
      return;
    }

    // 2. Sandbox exploration ("What if I played this?")
    const chess = new Chess(displayedFen);
    const move = chess.move({ from, to, promotion });
    if (!move) return;

    boardAudio.playMove(Boolean(move.captured));
    const uci = `${from}${to}${promotion ?? ''}`;
    const nextFen = chess.fen();

    // Exit PV preview cleanly if entering free sandbox
    if (isPvPreviewing) {
      setPvPreviewMovePly(null);
      setPvPreviewIndex(0);
    }

    const basePly = exploreBasePly ?? currentPly;
    const nextSteps = [...exploreSteps, { san: move.san, uci, fen: nextFen }];
    setExploreBasePly(basePly);
    setExploreSteps(nextSteps);
    analyzeSandboxPosition(nextFen);
  };

  // Group moves into full move rows (White + Black)
  const movePairs = useMemo(() => {
    const pairs: Array<{ moveNumber: number; white: AnalyzedMove | null; black: AnalyzedMove | null }> = [];
    for (let i = 0; i < moves.length; i += 2) {
      pairs.push({
        moveNumber: Math.floor(i / 2) + 1,
        white: moves[i] ?? null,
        black: moves[i + 1] ?? null,
      });
    }
    return pairs;
  }, [moves]);

  // Available time classes in fetched games
  const availableTimeClasses = useMemo(() => {
    const set = new Set<ExternalTimeClass>();
    for (const g of fetchedGames) set.add(g.timeClass);
    return [...set];
  }, [fetchedGames]);

  const filteredGames = useMemo(() => {
    if (timeFilter === 'all') return fetchedGames;
    return fetchedGames.filter((g) => g.timeClass === timeFilter);
  }, [fetchedGames, timeFilter]);

  // =================== STATE 1: GAME PICKER ===================
  if (!selectedGame) {
    return (
      <div className="container">
        <div className="page-header">
          <div>
            <h1 className="page-header__title">Game Analysis</h1>
            <p className="page-header__sub">
              Free Stockfish 18 Game Review for your Chess.com, Lichess, or PGN games.
            </p>
          </div>

          <div className="segmented" role="tablist" aria-label="Game source">
            <button
              type="button"
              role="tab"
              aria-selected={source === 'chesscom'}
              className={`segmented__btn ${source === 'chesscom' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                setSource('chesscom');
                setPickerError(null);
              }}
            >
              Chess.com
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === 'lichess'}
              className={`segmented__btn ${source === 'lichess' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                setSource('lichess');
                setPickerError(null);
              }}
            >
              Lichess
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === 'pgn'}
              className={`segmented__btn ${source === 'pgn' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                setSource('pgn');
                setPickerError(null);
              }}
            >
              Paste PGN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === 'free'}
              className={`segmented__btn ${source === 'free' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                setSource('free');
                setPickerError(null);
              }}
            >
              Free board
            </button>
          </div>
        </div>

        {source === 'free' ? (
          <FreeAnalysisBoard
            initialFen={freeSeed?.fen}
            initialMovesSan={freeSeed?.movesSan}
            initialOrientation={freeSeed?.orientation}
          />
        ) : (
        <>
        <div className="study-panel" style={{ marginBottom: 24 }}>
          <div className="study-section">
            {source !== 'pgn' ? (
              <form className="toolbar-row" onSubmit={handleFetchGames}>
                <input
                  type="text"
                  className="input"
                  style={{ maxWidth: 280 }}
                  placeholder={source === 'chesscom' ? 'Chess.com username…' : 'Lichess username…'}
                  aria-label={`${source === 'chesscom' ? 'Chess.com' : 'Lichess'} username`}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
                <button type="submit" className="btn btn--primary" disabled={fetching}>
                  <Search size={15} aria-hidden="true" />
                  <span>{fetching ? 'Loading games…' : 'Load recent games'}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleReviewPgn(SAMPLE_ANALYSIS_PGN)}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>Try sample game</span>
                </button>
              </form>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label className="field">
                  <span className="field__label">Paste Chess.com, Lichess, or standard PGN</span>
                  <textarea
                    className="textarea mono"
                    rows={6}
                    placeholder="1. e4 e5 2. Nf3 Nc6 3. Bc4 ..."
                    value={pgnInput}
                    onChange={(e) => setPgnInput(e.target.value)}
                  />
                </label>
                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={!pgnInput.trim()}
                    onClick={() => handleReviewPgn()}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>Review game</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setPgnInput(SAMPLE_ANALYSIS_PGN)}
                  >
                    Load sample PGN
                  </button>
                </div>
              </div>
            )}

            {pickerError && (
              <div className="alert-banner alert-banner--error" role="alert">
                {pickerError}
              </div>
            )}
          </div>
        </div>

        {source !== 'pgn' && fetchedGames.length > 0 && (
          <section aria-label="Recent games list">
            <div className="toolbar-row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)', fontWeight: 600 }}>
                {loadedLabel} ({filteredGames.length})
              </span>

              {availableTimeClasses.length > 1 && (
                <div className="segmented" role="group" aria-label="Filter by time control">
                  <button
                    type="button"
                    className={`segmented__btn ${timeFilter === 'all' ? 'segmented__btn--active' : ''}`}
                    onClick={() => setTimeFilter('all')}
                  >
                    All
                  </button>
                  {availableTimeClasses.map((tc) => (
                    <button
                      key={tc}
                      type="button"
                      className={`segmented__btn ${timeFilter === tc ? 'segmented__btn--active' : ''}`}
                      onClick={() => setTimeFilter(tc)}
                    >
                      {timeClassLabel(tc)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="opening-hub-list">
              {filteredGames.map((game) => {
                const oppName = game.playerSide === 'white' ? game.blackName : game.whiteName;
                const oppRating = game.playerSide === 'white' ? game.blackRating : game.whiteRating;
                const myRating = game.playerSide === 'white' ? game.whiteRating : game.blackRating;
                const outcomeClass =
                  game.playerOutcome === 'win'
                    ? 'tag--correct'
                    : game.playerOutcome === 'loss'
                      ? 'tag--error'
                      : 'tag--walnut';
                const outcomeLabel =
                  game.playerOutcome === 'win'
                    ? 'Win'
                    : game.playerOutcome === 'loss'
                      ? 'Loss'
                      : game.playerOutcome === 'draw'
                        ? 'Draw'
                        : game.result;

                return (
                  <div key={game.id} className="game-pick-row">
                    <div className="game-pick-row__main">
                      <div className="opening-hub-row__title-line">
                        <span
                          className={`side-pip ${
                            game.playerSide === 'black' ? 'side-pip--black' : 'side-pip--white'
                          }`}
                          aria-label={game.playerSide === 'black' ? 'Played as Black' : 'Played as White'}
                        />
                        <span className="game-pick-row__title">
                          vs {oppName}
                          {oppRating ? ` (${oppRating})` : ''}
                        </span>
                        <span className={`tag ${outcomeClass}`}>{outcomeLabel}</span>
                        <span className="tag tabular">
                          {timeClassLabel(game.timeClass)} {game.timeControl}
                        </span>
                      </div>

                      <div className="meta-row" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                        <span>{game.openingName || 'Standard game'}</span>
                        {game.eco && <span className="mono">{game.eco}</span>}
                        <span>{game.termination}</span>
                        <span className="tabular">{game.moveCount} moves</span>
                        {myRating && <span className="tabular">You: {myRating}</span>}
                        {game.playedAt && <span>{formatShortDate(game.playedAt)}</span>}
                        {game.repertoireMatch && (
                          <span className="tag tag--accent">
                            In book: {game.repertoireMatch.openingName}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="meta-row">
                      {game.url && (
                        <a
                          href={game.url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn--sm"
                          aria-label="Open original game"
                          title="Open original game"
                        >
                          <ExternalLink size={14} aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn--sm btn--primary"
                        onClick={() => handleOpenGame(game)}
                      >
                        <Play size={14} aria-hidden="true" />
                        <span>Review</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {source !== 'pgn' && fetchedGames.length === 0 && !fetching && (
          <div className="empty-state">
            <h3>Unlimited free Game Review</h3>
            <p>
              Enter your Chess.com or Lichess username above to pull your recent games and inspect accuracy,
              blunders, missed wins, best lines, and interactive retry-mistake drills right in your browser.
            </p>
          </div>
        )}
        </>
        )}
      </div>
    );
  }

  // =================== STATE 2: GAME REVIEW WORKBENCH ===================
  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';

  const getPlayerBar = (color: 'w' | 'b') => {
    const name = color === 'w' ? selectedGame.whiteName : selectedGame.blackName;
    const rating = color === 'w' ? selectedGame.whiteRating : selectedGame.blackRating;
    const stats = color === 'w' ? report?.white : report?.black;

    // Find latest known clock for this color up to currentPly
    let clock: string | null = null;
    for (let i = Math.min(currentPly - 1, moves.length - 1); i >= 0; i--) {
      if (moves[i].color === color && moves[i].clockLabel) {
        clock = moves[i].clockLabel;
        break;
      }
    }

    return { name, rating, accuracy: stats?.accuracy ?? null, clock };
  };

  const topPlayer = getPlayerBar(topColor);
  const bottomPlayer = getPlayerBar(bottomColor);

  const scanProgressRatio =
    report && report.totalPlies > 0 ? Math.min(1, report.analyzedPlies / report.totalPlies) : 0;

  const activeMoveMeta = activeMove?.analyzed ? CLASSIFICATION_META[activeMove.classification] : null;
  const activeMoveCanRetry =
    Boolean(activeMove?.analyzed) &&
    (activeMove!.classification === 'inaccuracy' ||
      activeMove!.classification === 'mistake' ||
      activeMove!.classification === 'miss' ||
      activeMove!.classification === 'blunder');

  return (
    <div className="container">
      <div className="workbench-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--sm" onClick={handleBackToGames}>
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Games</span>
          </button>
          <div>
            <h1 className="page-header__title" style={{ fontSize: 'var(--text-lg)' }}>
              {selectedGame.whiteName} vs {selectedGame.blackName}
            </h1>
            <div className="meta-row" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
              {selectedGame.openingName && <span>{selectedGame.openingName}</span>}
              {selectedGame.eco && <span className="mono">{selectedGame.eco}</span>}
              <span>
                {selectedGame.result} ({selectedGame.termination})
              </span>
              {report && (
                <span>
                  {report.engineLabel} (depth {report.depthUsed})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="toolbar-row">
          <div className="segmented" role="group" aria-label="Review analysis speed">
            <button
              type="button"
              className={`segmented__btn ${speed === 'fast' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                if (speed !== 'fast') {
                  setSpeed('fast');
                  startGameAnalysis(selectedGame, 'fast');
                }
              }}
            >
              Fast (d12)
            </button>
            <button
              type="button"
              className={`segmented__btn ${speed === 'deep' ? 'segmented__btn--active' : ''}`}
              onClick={() => {
                if (speed !== 'deep') {
                  setSpeed('deep');
                  startGameAnalysis(selectedGame, 'deep');
                }
              }}
            >
              Deep (d16)
            </button>
          </div>

          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              const seedMoves = selectedGame.movesSan.slice(0, currentPly);
              stopActiveScan();
              clearBoardSubModes();
              setFreeSeed({
                fen: report?.startFen,
                movesSan: seedMoves,
                orientation,
              });
              setSelectedGame(null);
              setReport(null);
              setCurrentPly(0);
              setSource('free');
            }}
            title="Open this position on the Free Analysis Board"
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Free board</span>
          </button>

          {selectedGame.url && (
            <a
              href={selectedGame.url}
              target="_blank"
              rel="noreferrer"
              className="btn btn--sm"
              title="Open original game"
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>Source</span>
            </a>
          )}
        </div>
      </div>

      <div className="workbench">
        {/* LEFT COLUMN: BOARD STAGE */}
        <div className="board-column">
          <div className="player-strip">
            <div className="player-strip__identity">
              <span
                className={`side-pip ${topColor === 'b' ? 'side-pip--black' : 'side-pip--white'}`}
                aria-hidden="true"
              />
              <span className="player-strip__name">{topPlayer.name}</span>
              {topPlayer.rating && <span className="player-strip__rating tabular">({topPlayer.rating})</span>}
            </div>
            <div className="meta-row">
              {topPlayer.clock && <span className="player-strip__clock mono">{topPlayer.clock}</span>}
              {topPlayer.accuracy !== null && (
                <span className="accuracy-chip tabular">{topPlayer.accuracy.toFixed(1)}%</span>
              )}
            </div>
          </div>

          <div className="board-stage">
            <EvalBar
              evalWhiteCp={displayedEval.cp}
              mateWhite={displayedEval.mate}
              orientation={orientation}
              visible={displayedEval.visible}
              analyzing={exploreBusy || retryBusy}
            />
            <ChessBoard
              fen={displayedFen}
              orientation={orientation}
              interactive={!retryBusy && retryFeedback?.status !== 'solved'}
              allowedColor={isRetrying && retryTargetMove ? retryTargetMove.color : 'both'}
              arrows={boardArrows}
              highlights={boardHighlights}
              squareBadge={squareBadge}
              lastMoveUci={displayedLastMoveUci}
              onMove={handleBoardMove}
              ariaLabel="Game analysis chessboard"
            />
          </div>

          <div className="player-strip">
            <div className="player-strip__identity">
              <span
                className={`side-pip ${bottomColor === 'b' ? 'side-pip--black' : 'side-pip--white'}`}
                aria-hidden="true"
              />
              <span className="player-strip__name">{bottomPlayer.name}</span>
              {bottomPlayer.rating && (
                <span className="player-strip__rating tabular">({bottomPlayer.rating})</span>
              )}
            </div>
            <div className="meta-row">
              {bottomPlayer.clock && <span className="player-strip__clock mono">{bottomPlayer.clock}</span>}
              {bottomPlayer.accuracy !== null && (
                <span className="accuracy-chip tabular">{bottomPlayer.accuracy.toFixed(1)}%</span>
              )}
            </div>
          </div>

          <div className="review-transport">
            <div className="review-transport__btns">
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => jumpToPly(0)}
                disabled={currentPly === 0 && !isExploring && !isPvPreviewing && !isRetrying}
                aria-label="First position"
                title="Start (Home)"
              >
                <ChevronFirst size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => (isExploring ? handleUndoExplore() : jumpToPly(currentPly - 1))}
                disabled={currentPly === 0 && !isExploring}
                aria-label="Previous move"
                title="Previous move (Left Arrow)"
              >
                <ChevronLeft size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => jumpToPly(currentPly + 1)}
                disabled={currentPly >= totalPlies && !isExploring && !isPvPreviewing && !isRetrying}
                aria-label="Next move"
                title="Next move (Right Arrow)"
              >
                <ChevronRight size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => jumpToPly(totalPlies)}
                disabled={currentPly >= totalPlies && !isExploring && !isPvPreviewing && !isRetrying}
                aria-label="Last move"
                title="End (End)"
              >
                <ChevronLast size={15} aria-hidden="true" />
              </button>
            </div>

            <span className="review-transport__pos tabular">
              {isExploring
                ? `Exploring (+${exploreSteps.length})`
                : isRetrying
                  ? 'Retry mistake'
                  : isPvPreviewing
                    ? 'Best line'
                    : `Move ${Math.ceil(currentPly / 2)} of ${Math.ceil(totalPlies / 2)}`}
            </span>

            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
              title="Flip board (F)"
            >
              <FlipVertical2 size={14} aria-hidden="true" />
              <span>Flip</span>
            </button>
          </div>
        </div>

        {/* RIGHT COLUMN: REVIEW PANEL */}
        <div className="study-panel">
          {scanning && report && (
            <div className="scan-progress">
              <div className="scan-progress__head">
                <span className="tabular">
                  Analyzing move {Math.ceil(report.analyzedPlies / 2)} of {Math.ceil(report.totalPlies / 2)} with{' '}
                  {report.engineLabel}…
                </span>
                <button type="button" className="btn btn--sm" onClick={stopActiveScan}>
                  <Square size={12} aria-hidden="true" />
                  <span>Stop</span>
                </button>
              </div>
              <div className="progress-track" aria-hidden="true">
                <div
                  className="progress-fill"
                  style={{ transform: `scaleX(${Math.max(0.03, scanProgressRatio)})` }}
                />
              </div>
            </div>
          )}

          {/* COACH / ACTIVE MODE CARD */}
          <div className="study-section">
            {isRetrying && retryTargetMove ? (
              <div className="coach-card coach-card--retry">
                <div className="coach-card__head">
                  <span className="cls-pill cls-pill--mistake">Retry mistake</span>
                  <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                    Game move was {formatMoveTag(retryTargetMove.ply, retryTargetMove.san)}
                  </span>
                </div>
                <p className="coach-card__body">
                  {retryFeedback
                    ? retryFeedback.message
                    : `Find a stronger move for ${retryTargetMove.color === 'w' ? 'White' : 'Black'} right on the board.`}
                </p>
                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--sm btn--walnut"
                    onClick={() => {
                      const targetPly = retryTargetMove.ply;
                      clearBoardSubModes();
                      setCurrentPly(targetPly);
                      setPvPreviewMovePly(targetPly);
                      setPvPreviewIndex(0);
                    }}
                  >
                    Reveal best ({retryTargetMove.bestMoveSan})
                  </button>
                  <button type="button" className="btn btn--sm" onClick={clearBoardSubModes}>
                    Exit retry
                  </button>
                </div>
              </div>
            ) : isPvPreviewing && pvPreviewData ? (
              <div className="coach-card">
                <div className="coach-card__head">
                  <span className="cls-pill cls-pill--best">Best continuation</span>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      setPvPreviewMovePly(null);
                      setPvPreviewIndex(0);
                    }}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Back to game</span>
                  </button>
                </div>
                <div className="pv-step-row">
                  {pvPreviewData.steps.map((step, idx) => (
                    <button
                      key={`${step.uci}-${idx}`}
                      type="button"
                      className={`pv-step-chip mono ${idx === pvPreviewIndex ? 'pv-step-chip--active' : ''}`}
                      onClick={() => setPvPreviewIndex(idx)}
                    >
                      {step.san}
                    </button>
                  ))}
                </div>
                <p className="coach-card__body">
                  Use Left and Right arrows or click any move above to step through Stockfish&apos;s best line.
                </p>
              </div>
            ) : isExploring ? (
              <div className="coach-card">
                <div className="coach-card__head">
                  <span className="cls-pill cls-pill--great">Exploring line</span>
                  <div className="meta-row">
                    <button type="button" className="btn btn--sm" onClick={handleUndoExplore}>
                      <Undo2 size={13} aria-hidden="true" />
                      <span>Undo</span>
                    </button>
                    <button type="button" className="btn btn--sm btn--primary" onClick={clearBoardSubModes}>
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>Return to game</span>
                    </button>
                  </div>
                </div>
                <div className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-2)' }}>
                  {exploreSteps.map((s) => s.san).join(' ')}
                </div>
                {exploreBusy ? (
                  <p className="coach-card__body">Evaluating your variation with Stockfish 18…</p>
                ) : exploreEval && exploreEval.lines.length > 0 ? (
                  <div className="engine-lines-list">
                    {exploreEval.lines.slice(0, 2).map((line) => (
                      <div key={line.multipv} className="engine-line-row mono">
                        <span className="engine-line-row__score">
                          {formatEvalLabel(line.evalWhiteCp, line.mateWhite)}
                        </span>
                        <span className="engine-line-row__pv">{line.pvSan.slice(0, 6).join(' ')}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="coach-card__body">Play moves directly on the board to test any idea.</p>
                )}
              </div>
            ) : activeMove && activeMoveMeta ? (
              <div className="coach-card">
                <div className="coach-card__head">
                  <div className="meta-row">
                    <span className={`cls-pill cls-pill--${activeMoveMeta.tone}`}>
                      <span aria-hidden="true">{activeMoveMeta.symbol}</span>
                      <span>{activeMoveMeta.label}</span>
                    </span>
                    <span className="coach-card__move mono">
                      {formatMoveTag(activeMove.ply, activeMove.san)}
                    </span>
                  </div>
                  <span className="coach-card__eval mono">
                    {formatEvalLabel(activeMove.evalBeforeWhiteCp, activeMove.mateBeforeWhite)} →{' '}
                    {formatEvalLabel(activeMove.evalAfterWhiteCp, activeMove.mateAfterWhite)}
                  </span>
                </div>

                <p className="coach-card__body">{activeMove.coachNote}</p>

                <div className="toolbar-row">
                  {activeMoveCanRetry && (
                    <button
                      type="button"
                      className="btn btn--sm btn--primary"
                      onClick={() => {
                        clearBoardSubModes();
                        setRetryTargetPly(activeMove.ply);
                      }}
                    >
                      <Target size={13} aria-hidden="true" />
                      <span>Retry mistake</span>
                    </button>
                  )}

                  {activeMove.bestLineUci.length > 0 &&
                    activeMove.bestMoveUci &&
                    activeMove.bestMoveUci !== activeMove.uci && (
                      <button
                        type="button"
                        className="btn btn--sm btn--walnut"
                        onClick={() => {
                          clearBoardSubModes();
                          setPvPreviewMovePly(activeMove.ply);
                          setPvPreviewIndex(0);
                        }}
                      >
                        <Play size={13} aria-hidden="true" />
                        <span>Best line ({activeMove.bestMoveSan})</span>
                      </button>
                    )}

                  {report && report.keyMomentPlies.length > 0 && (
                    <button type="button" className="btn btn--sm" onClick={jumpToNextKeyMoment}>
                      <span>Next key moment</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="coach-card">
                <div className="coach-card__head">
                  <span className="coach-card__move">Starting position</span>
                </div>
                <p className="coach-card__body">
                  Step through the game with your arrow keys, click any point on the graph, or drag pieces on the
                  board to test your own variations.
                </p>
              </div>
            )}
          </div>

          {/* ADVANTAGE GRAPH */}
          {report && (
            <div className="study-section">
              <EvalGraph moves={moves} currentPly={currentPly} onSelectPly={jumpToPly} />
            </div>
          )}

          {/* SUMMARY / MOVES TABS */}
          <div className="study-section" style={{ flex: 1 }}>
            <div className="study-section__head" style={{ marginBottom: 12 }}>
              <div className="segmented" role="tablist" aria-label="Review details">
                <button
                  type="button"
                  role="tab"
                  aria-selected={panelTab === 'summary'}
                  className={`segmented__btn ${panelTab === 'summary' ? 'segmented__btn--active' : ''}`}
                  onClick={() => setPanelTab('summary')}
                >
                  Summary
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={panelTab === 'moves'}
                  className={`segmented__btn ${panelTab === 'moves' ? 'segmented__btn--active' : ''}`}
                  onClick={() => setPanelTab('moves')}
                >
                  Moves ({Math.ceil(totalPlies / 2)})
                </button>
              </div>

              {!scanning && report && !report.complete && (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => startGameAnalysis(selectedGame, speed)}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>Resume scan</span>
                </button>
              )}
            </div>

            {panelTab === 'summary' && report && (
              <div className="review-summary">
                <div className="accuracy-pair">
                  <div className="accuracy-card">
                    <div className="accuracy-card__head">
                      <span className="side-pip side-pip--white" aria-hidden="true" />
                      <span className="accuracy-card__name">{selectedGame.whiteName}</span>
                    </div>
                    <div className="accuracy-card__score tabular">
                      {report.white.accuracy !== null ? `${report.white.accuracy.toFixed(1)}%` : '...'}
                    </div>
                    <div className="accuracy-card__sub tabular">
                      {report.white.acpl !== null ? `Avg loss: ${report.white.acpl} cp` : 'Scanning…'}
                    </div>
                  </div>

                  <div className="accuracy-card">
                    <div className="accuracy-card__head">
                      <span className="side-pip side-pip--black" aria-hidden="true" />
                      <span className="accuracy-card__name">{selectedGame.blackName}</span>
                    </div>
                    <div className="accuracy-card__score tabular">
                      {report.black.accuracy !== null ? `${report.black.accuracy.toFixed(1)}%` : '...'}
                    </div>
                    <div className="accuracy-card__sub tabular">
                      {report.black.acpl !== null ? `Avg loss: ${report.black.acpl} cp` : 'Scanning…'}
                    </div>
                  </div>
                </div>

                <div className="cls-table" role="table" aria-label="Move classification breakdown">
                  {SUMMARY_ROWS.map((key) => {
                    const meta = CLASSIFICATION_META[key];
                    const wCount = report.white.counts[key];
                    const bCount = report.black.counts[key];
                    return (
                      <div key={key} className="cls-table__row" role="row">
                        <span className="cls-table__count tabular" role="cell">
                          {wCount}
                        </span>
                        <span className="cls-table__label" role="cell">
                          <span className={`cls-dot cls-dot--${meta.tone}`} aria-hidden="true">
                            {meta.symbol}
                          </span>
                          <span>{meta.label}</span>
                        </span>
                        <span className="cls-table__count tabular" role="cell">
                          {bCount}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {report.keyMomentPlies.length > 0 && (
                  <div className="key-moments">
                    <h3 className="key-moments__title">
                      Key moments ({report.keyMomentPlies.length})
                    </h3>
                    <div className="key-moments__list">
                      {report.keyMomentPlies.map((ply) => {
                        const m = moves[ply - 1];
                        if (!m) return null;
                        const meta = CLASSIFICATION_META[m.classification];
                        return (
                          <button
                            key={ply}
                            type="button"
                            className={`key-moment-row ${currentPly === ply ? 'key-moment-row--active' : ''}`}
                            onClick={() => jumpToPly(ply)}
                          >
                            <span className={`cls-dot cls-dot--${meta.tone}`} aria-hidden="true">
                              {meta.symbol}
                            </span>
                            <span className="mono" style={{ fontWeight: 600 }}>
                              {formatMoveTag(m.ply, m.san)}
                            </span>
                            <span className="key-moment-row__note">{meta.label}</span>
                            <span className="mono key-moment-row__eval">
                              {formatEvalLabel(m.evalAfterWhiteCp, m.mateAfterWhite)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {panelTab === 'moves' && (
              <div className="review-moves-list" role="list" aria-label="Game moves">
                {movePairs.map((pair) => (
                  <div key={pair.moveNumber} className="review-move-pair" role="listitem">
                    <span className="review-move-pair__num mono">{pair.moveNumber}.</span>

                    {pair.white ? (
                      <button
                        ref={currentPly === pair.white.ply ? activeMoveRef : null}
                        type="button"
                        className={`review-move-btn ${
                          currentPly === pair.white.ply && !isExploring ? 'review-move-btn--active' : ''
                        }`}
                        onClick={() => jumpToPly(pair.white!.ply)}
                      >
                        <span className="mono">{pair.white.san}</span>
                        {pair.white.analyzed && (
                          <span
                            className={`cls-mini cls-mini--${pair.white.classification}`}
                            title={CLASSIFICATION_META[pair.white.classification].label}
                          >
                            {CLASSIFICATION_META[pair.white.classification].symbol}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span />
                    )}

                    {pair.black ? (
                      <button
                        ref={currentPly === pair.black.ply ? activeMoveRef : null}
                        type="button"
                        className={`review-move-btn ${
                          currentPly === pair.black.ply && !isExploring ? 'review-move-btn--active' : ''
                        }`}
                        onClick={() => jumpToPly(pair.black!.ply)}
                      >
                        <span className="mono">{pair.black.san}</span>
                        {pair.black.analyzed && (
                          <span
                            className={`cls-mini cls-mini--${pair.black.classification}`}
                            title={CLASSIFICATION_META[pair.black.classification].label}
                          >
                            {CLASSIFICATION_META[pair.black.classification].symbol}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
